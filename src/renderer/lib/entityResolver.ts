/**
 * Entity Resolver — Phase 4: Structured Entity Resolution
 *
 * Centralizes all entity name/ID resolution logic.
 * Instead of each tool handler doing its own name lookup with
 * different fallback behaviors, they all use this service.
 *
 * Resolution priority:
 * 1. UUID verification (if input looks like a UUID)
 * 2. AI operations log lookup ("the one I just created")
 * 3. Exact name match (case-insensitive)
 * 4. Partial name match (min 3 chars, case-insensitive)
 * 5. Return null (NO silent fallback to "most recent")
 *
 * Key principle: Operating on the WRONG entity is worse than asking the user to clarify.
 */

import { tauriAdapter } from './tauriAdapter';

export interface ResolvedEntity {
  id: string;
  name: string;
  confidence: number; // 0.0 - 1.0
  matchMethod: 'uuid' | 'ai_op_log' | 'exact_name' | 'partial_name';
}

export type EntityType =
  | 'project'
  | 'task'
  | 'note'
  | 'event'
  | 'rfi'
  | 'time_entry'
  | 'notebook'
  | 'deliverable'
  | 'finance_row';

class EntityResolver {
  /**
   * Resolve a reference to a concrete entity ID.
   * Handles: UUID, exact name, partial name, "the one I just created".
   *
   * @returns ResolvedEntity with confidence score, or null if no match
   */
  async resolve(
    reference: string,
    entityType: EntityType,
    context?: { sessionId?: string; projectId?: string }
  ): Promise<ResolvedEntity | null> {
    if (!reference || typeof reference !== 'string') return null;
    const ref = reference.trim();
    if (!ref) return null;

    // 1. UUID verification — if it looks like a UUID, verify it exists
    if (this.isUuid(ref)) {
      const entity = await this.fetchById(entityType, ref);
      if (entity) {
        return { id: ref, name: this.getEntityName(entity), confidence: 1.0, matchMethod: 'uuid' };
      }
      // UUID was provided but doesn't exist — don't fall through to name search
      return null;
    }

    // 2. AI operations log — "the one I just created"
    if (context?.sessionId) {
      const recentOp = await this.findRecentOperation(entityType, context.sessionId);
      if (recentOp) {
        return {
          id: recentOp.entityId,
          name: recentOp.name || recentOp.entityId,
          confidence: 0.9,
          matchMethod: 'ai_op_log',
        };
      }
    }

    // 3. Exact name match
    const entities = await this.fetchAll(entityType, context?.projectId);
    const exact = entities.find(
      (e: any) => this.getEntityName(e).toLowerCase() === ref.toLowerCase()
    );
    if (exact) {
      return {
        id: exact.id,
        name: this.getEntityName(exact),
        confidence: 0.95,
        matchMethod: 'exact_name',
      };
    }

    // 4. Partial name match (min 3 chars)
    if (ref.length >= 3) {
      const partial = entities.find((e: any) =>
        this.getEntityName(e).toLowerCase().includes(ref.toLowerCase())
      );
      if (partial) {
        return {
          id: partial.id,
          name: this.getEntityName(partial),
          confidence: 0.7,
          matchMethod: 'partial_name',
        };
      }
    }

    // 5. No match — return null instead of silently falling back
    return null;
  }

  /**
   * Resolve with a minimum confidence threshold.
   * If confidence is below the threshold, returns null (ask the user to clarify).
   */
  async resolveWithConfidence(
    reference: string,
    entityType: EntityType,
    minConfidence: number = 0.7,
    context?: { sessionId?: string; projectId?: string }
  ): Promise<ResolvedEntity | null> {
    const result = await this.resolve(reference, entityType, context);
    if (result && result.confidence >= minConfidence) {
      return result;
    }
    return null;
  }

  /**
   * Check if a string looks like a UUID
   */
  private isUuid(s: string): boolean {
    return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
  }

  /**
   * Fetch a single entity by ID
   */
  private async fetchById(entityType: EntityType, id: string): Promise<any | null> {
    try {
      const commandMap: Record<EntityType, string> = {
        project: 'project:get',
        task: 'task:get',
        note: 'note:get',
        event: 'event:get',
        rfi: 'rfi:get',
        time_entry: 'time_entry:list', // No single get, use list
        notebook: 'knowledgebase:list',
        deliverable: 'deliverable_list',
        finance_row: 'finance_row_list',
      };
      const cmd = commandMap[entityType];
      if (!cmd) return null;

      if (
        entityType === 'time_entry' ||
        entityType === 'notebook' ||
        entityType === 'deliverable' ||
        entityType === 'finance_row'
      ) {
        // These don't have a single get endpoint — fetch all and filter
        const all = await tauriAdapter.invoke<any[]>(cmd, {});
        return all?.find((e: any) => e.id === id) || null;
      }
      return await tauriAdapter.invoke<any>(cmd, id);
    } catch {
      return null;
    }
  }

  /**
   * Fetch all entities of a type, optionally filtered by project
   */
  private async fetchAll(entityType: EntityType, projectId?: string): Promise<any[]> {
    try {
      const commandMap: Record<EntityType, string> = {
        project: 'project:list',
        task: 'task:list',
        note: 'note:list',
        event: 'event:list',
        rfi: 'rfi:list',
        time_entry: 'time_entry:list',
        notebook: 'knowledgebase:list',
        deliverable: 'deliverable_list',
        finance_row: 'finance_row_list',
      };
      const cmd = commandMap[entityType];
      if (!cmd) return [];

      const params: any = {};
      if (projectId) {
        params.projectId = projectId;
      }

      const result = await tauriAdapter.invoke<any[]>(
        cmd,
        Object.keys(params).length > 0 ? params : undefined
      );
      return result || [];
    } catch {
      return [];
    }
  }

  /**
   * Find the most recent AI operation for this entity type in the session
   */
  private async findRecentOperation(
    entityType: EntityType,
    sessionId: string
  ): Promise<{ entityId: string; name?: string } | null> {
    try {
      const ops = await tauriAdapter.invoke<any[]>('ai:opLogGetRecent', {
        sessionId,
        entityType,
        limit: 1,
      });
      if (ops && ops.length > 0 && ops[0].entityId) {
        // Try to extract name from args
        const args = ops[0].argsJson ? JSON.parse(ops[0].argsJson) : {};
        return {
          entityId: ops[0].entityId,
          name: args.name || args.title || args.subject || undefined,
        };
      }
    } catch {
      // Operations log may not be available yet
    }
    return null;
  }

  /**
   * Get the name/title of an entity (varies by entity type)
   */
  private getEntityName(entity: any): string {
    if (!entity) return '';
    return entity.name || entity.title || entity.subject || entity.description || '';
  }
}

export const entityResolver = new EntityResolver();
