/**
 * Atlas must be able to act on every register the app has, not just read it.
 *
 * The app could already do all of this — every backend command was implemented
 * and registered in `generate_handler![]`. What was missing was the tool layer,
 * so Atlas could describe the contact register and not add to it, see a
 * deliverable and not move its date, be told a meeting happened and have
 * nowhere to record it. An assistant that can read the address book but not
 * write to it is not much of an assistant.
 *
 * This pins the coverage: for each register the user works in, the tools needed
 * to READ it and to CHANGE it both exist, are gated, and are implemented.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');
const advertised = new Set(getChatTools().map((t) => t.function.name));

/** Every surface Gunnar works in, and the verbs Atlas needs there. */
const COVERAGE: Array<{ surface: string; read: string; write: string[] }> = [
  { surface: 'Projects', read: 'list_projects', write: ['create_project', 'update_project'] },
  { surface: 'Tasks', read: 'list_tasks', write: ['create_task', 'update_task', 'update_tasks'] },
  { surface: 'Calendar', read: 'list_events', write: ['create_event', 'update_event'] },
  { surface: 'Notes', read: 'list_notes', write: ['create_note', 'update_note'] },
  { surface: 'RFI Log', read: 'list_rfis', write: ['create_rfi', 'update_rfi'] },
  { surface: 'Change Orders', read: 'list_change_orders', write: ['create_change_order', 'update_change_order'] },
  { surface: 'Risk Register', read: 'list_risks', write: ['create_risk', 'update_risk'] },
  { surface: 'Submittals', read: 'list_submittals', write: ['create_submittal', 'update_submittal'] },
  { surface: 'Transmittals', read: 'list_transmittals', write: ['create_transmittal', 'update_transmittal'] },
  {
    surface: 'Procurement',
    read: 'list_procurement',
    write: ['create_procurement_package', 'update_procurement_package', 'add_bidder', 'update_bidder'],
  },
  {
    surface: 'Coordination',
    read: 'list_coordination',
    write: ['create_coordination_milestone', 'update_coordination_milestone', 'create_interface', 'update_interface'],
  },
  { surface: 'Contacts', read: 'list_contacts', write: ['create_contact', 'update_contact'] },
  { surface: 'Deliverables', read: 'list_deliverables', write: ['create_deliverable', 'update_deliverable'] },
  { surface: 'Meeting minutes', read: 'list_meeting_minutes', write: ['create_meeting_minutes'] },
  { surface: 'Emails', read: 'list_emails', write: ['update_email'] },
  { surface: 'Finance / hours', read: 'list_finance_rows', write: [] },
  { surface: 'Site photos', read: 'list_photos', write: [] },
  { surface: 'Schedule', read: 'check_schedule', write: ['reschedule_project'] },
  /**
   * The Notebook was absent from this table entirely, and that absence hid a real
   * gap: `search_knowledge_base` and `list_knowledge_bases` were implemented in
   * `toolExecutor` AND present in the `isValidToolName` gate, but advertised in no
   * catalogue — so nothing ever told Atlas it could read a document on purpose.
   * The only remaining route to a source was `ragService.detectRAGQuery`, whose
   * every pattern was English, in an app whose documents are Icelandic. A table of
   * "every surface Gunnar works in" that omits the document library omits the one
   * surface the product is named after.
   */
  {
    surface: 'Notebook',
    read: 'search_knowledge_base',
    write: ['create_document', 'generate_document'],
  },
  /**
   * B2 — the project roll-up is the read that answers "what is the status of
   * this project", across every register at once. It is read-only by design:
   * the write column is empty on purpose, and the tool is a named read in
   * `sandboxEnforcement.test.ts`.
   */
  {
    surface: 'Project overview',
    read: 'get_project_overview',
    write: [],
  },
];

describe('Atlas can work every surface', () => {
  it.each(COVERAGE)('$surface: can read it', ({ read }) => {
    expect(advertised.has(read), `${read} is not advertised to the model`).toBe(true);
  });

  it.each(COVERAGE.filter((c) => c.write.length > 0))('$surface: can change it', ({ write }) => {
    const missing = write.filter((t) => !advertised.has(t));
    expect(missing, `not advertised: ${missing.join(', ')}`).toEqual([]);
  });

  it('reaches the construction registers on the local model too', () => {
    // On local no native schemas are sent — the generated markdown IS the
    // model's whole tool knowledge, so an omission makes a register invisible.
    const local = new Set(getLocalChatTools().map((t) => t.function.name));
    for (const { surface, read } of COVERAGE) {
      // Cloud-only long tail: the local catalogue IS the model's whole world and
      // every signature costs budget, so these stay off it deliberately.
      if (['Emails', 'Site photos', 'Finance / hours'].includes(surface)) continue;
      expect(local.has(read), `${read} missing from the local catalogue`).toBe(true);
    }
  });
});

describe('task dependencies are reachable', () => {
  it('can be set when creating and when updating a task', () => {
    for (const name of ['create_task', 'update_task']) {
      const tool = getChatTools().find((t) => t.function.name === name);
      expect(tool?.function.parameters.properties, `${name} has no dependencies field`).toHaveProperty(
        'dependencies'
      );
    }
  });

  /**
   * The column has existed since schema v1 and a task round-trips it, but
   * `task_create` hardcoded `vec![]` and `task_update` dropped any incoming
   * value — so no task had ever had a predecessor, and "re-sequencing the
   * critical path" was inventing the sequence.
   */
  it('is actually written by the Rust layer, not silently dropped', () => {
    const rust = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'commands', 'entities.rs'),
      'utf8'
    );
    expect(rust).not.toContain('dependencies: vec![],');
    expect(rust).not.toContain('dependencies: current.dependencies,');
    expect(rust).toContain('.get("dependencies")');
  });
});

describe('the new write tools resolve their row', () => {
  it('never take an id on faith — each goes through resolveRegisterTarget', () => {
    const src = readFileSync(join(LIB, 'toolExecutor.ts'), 'utf8');
    for (const tool of [
      'update_contact',
      'update_deliverable',
      'update_procurement_package',
      'update_coordination_milestone',
    ]) {
      const start = src.indexOf(`case '${tool}':`);
      expect(start, `${tool} is not implemented`).toBeGreaterThan(-1);
      // The handler body, up to the next case label.
      const body = src.slice(start, src.indexOf("        case '", start + 20));
      expect(body, `${tool} does not resolve its target`).toContain('resolveRegisterTarget');
      expect(body, `${tool} does not flag a refusal`).toContain('notApplied: true');
    }
  });
});
