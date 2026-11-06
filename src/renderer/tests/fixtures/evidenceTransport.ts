/**
 * The corpus transport — `tauriAdapter.invoke` speaking the REAL commands'
 * shapes and filter semantics over `evidenceCorpus.ts`.
 *
 * A mock that disagrees with its command certifies the bug (`mockElectron.ts`
 * taught this repo that lesson), so every route here mirrors what Rust does:
 * `task_list` filters by `project_id`, `communication_list` filters by project
 * AND association state, orders `timestamp DESC` and clamps its limit, and
 * `communication_search` matches a SUBSTRING against subject/body/sender and
 * orders `timestamp DESC, id DESC`.
 *
 * `unscopedCommands` deliberately breaks one command's project filter, which
 * is how the isolation test proves the collector's own second lock — the
 * cross-project guarantee must not rest on a single layer.
 */

import type { EvidenceCorpus } from './evidenceCorpus';

export interface TransportOptions {
  /** Commands that PRETEND not to filter by project (isolation attack). */
  unscopedCommands?: string[];
}

class CorpusTransport {
  private corpus: EvidenceCorpus | null = null;
  private options: TransportOptions = {};
  /** Command → rows returned, so a test can prove the attack really fired. */
  readonly calls: Array<{ command: string; rows: number }> = [];

  bind(corpus: EvidenceCorpus, options: TransportOptions = {}): void {
    this.corpus = corpus;
    this.options = options;
    this.calls.length = 0;
  }

  setOptions(options: TransportOptions): void {
    this.options = options;
  }

  private scoped(rows: any[], projectId: string | undefined, command: string): any[] {
    if (!projectId) return rows;
    if (this.options.unscopedCommands?.includes(command)) return rows;
    return rows.filter((row) => !row.projectId || row.projectId === projectId);
  }

  async invoke<T>(command: string, args: Record<string, any> = {}): Promise<T> {
    const corpus = this.corpus;
    if (!corpus) throw new Error(`corpus transport not bound (${command})`);
    const result = this.route(command, args, corpus);
    this.calls.push({ command, rows: Array.isArray(result) ? result.length : result ? 1 : 0 });
    return (result ?? null) as T;
  }

  private route(command: string, args: Record<string, any>, corpus: EvidenceCorpus): unknown {
    const projectId: string | undefined = args.projectId ?? undefined;
    switch (command) {
      case 'project_get':
        return corpus.projects.find((p) => p.id === args.id) ?? null;
      case 'project_get_linked_knowledge_bases': {
        const kbId = corpus.knowledgeBases[String(args.id)];
        return kbId ? [{ id: kbId, knowledgeBaseId: kbId }] : [];
      }
      case 'task_list':
        return this.scoped(corpus.tasks, projectId, command).slice(0, args.limit ?? 500);
      case 'risk_list':
        return this.scoped(corpus.risks, projectId, command);
      case 'rfi_list':
        return this.scoped(corpus.rfis, projectId, command);
      case 'deliverable_list':
        return this.scoped(corpus.deliverables, projectId, command);
      case 'event_list':
        return this.scoped(corpus.events, projectId, command).slice().sort((a, b) => a.startDate - b.startDate);
      case 'meeting_minutes_list':
        return this.scoped(corpus.minutes, projectId, command)
          .slice()
          .sort((a, b) => b.createdAt - a.createdAt);
      case 'assistant_open_loop_list':
        return this.scoped(corpus.loops, projectId, command).slice(0, args.limit ?? 50);
      // Project notes are a first-class evidence source. This corpus has none,
      // so the route returns an honest empty read rather than throwing (which
      // would make every bundle report "notes could not be read").
      case 'note:list':
      case 'note_list':
        return this.scoped((corpus as { notes?: any[] }).notes ?? [], projectId, command);
      case 'knowledgebase_list_documents':
        return corpus.documents.filter((d) => d.knowledgeBaseId === args.id);
      case 'entity_link_list': {
        let rows = corpus.links;
        if (args.projectId) rows = rows.filter((l) => !l.projectId || l.projectId === args.projectId);
        if (args.entityType && args.entityId) {
          rows = rows.filter(
            (l) =>
              (l.fromType === args.entityType && l.fromId === args.entityId) ||
              (l.toType === args.entityType && l.toId === args.entityId)
          );
        }
        return rows;
      }
      case 'communication_list': {
        let rows = corpus.communications;
        if (projectId) rows = this.scoped(rows, projectId, command) as typeof rows;
        if (args.associationState) rows = rows.filter((c) => c.associationState === args.associationState);
        if (args.analysisState) rows = rows.filter((c) => c.analysisState === args.analysisState);
        if (args.kind) rows = rows.filter((c) => c.kind === args.kind);
        return rows
          .slice()
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, Math.min(Math.max(args.limit ?? 50, 1), 500));
      }
      case 'communication_search': {
        let rows = corpus.communications;
        if (projectId) rows = this.scoped(rows, projectId, command) as typeof rows;
        const text = String(args.text ?? '').toLowerCase();
        if (text) {
          rows = rows.filter((c) =>
            [c.subject, c.bodyText, c.senderName, c.senderEmail].some((s) => String(s).toLowerCase().includes(text))
          );
        }
        if (args.subject) {
          const subject = String(args.subject).toLowerCase();
          rows = rows.filter((c) => c.subject.toLowerCase().includes(subject));
        }
        if (args.threadId) rows = rows.filter((c) => c.threadId === args.threadId);
        return rows
          .slice()
          .sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1))
          .slice(0, Math.min(Math.max(args.limit ?? 25, 1), 200));
      }
      case 'communication_thread':
        return corpus.communications
          .filter((c) => c.threadId === args.threadId && c.id !== args.excludeId)
          .slice()
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, Math.min(Math.max(args.limit ?? 25, 1), 200));
      default:
        throw new Error(`corpus transport: unrouted command ${command}`);
    }
  }
}

export const transport = new CorpusTransport();
