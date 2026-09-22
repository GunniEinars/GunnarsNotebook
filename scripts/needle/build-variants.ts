/**
 * Needle 3 Atlas benchmark — presentation variants.
 *
 * The production Atlas tool descriptions were written for a 4B model reading a
 * MARKDOWN catalogue: long, instructional, sometimes contradicting themselves.
 * The vendor's own "designing tools for Needle" guidance is the opposite — one
 * action per tool, a short description, formats in the description, constraints
 * in the grammar.
 *
 * This emits the SAME tools with the SAME names, parameters, types, enums and
 * required lists, and only the descriptions rewritten short. That isolates one
 * variable: presentation. `--triggers` additionally attaches the deterministic
 * request regexes the vendor documents, which the deterministic Atlas router
 * could legitimately supply.
 *
 * Usage: node scripts/needle/run-ts.mjs scripts/needle/build-variants.ts
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'scripts', 'needle', 'corpus');
const toolsets: Array<{ name: string; tools: any[]; diagnostic?: boolean }> = JSON.parse(
  readFileSync(join(DIR, 'toolsets.json'), 'utf8'),
);

/** Short, action-first descriptions. Format and enum hints stay in the schema. */
const SHORT_DESCRIPTIONS: Record<string, string> = {
  update_rfi: 'Set the status of an existing RFI, or record its answer.',
  create_rfi: 'Create a NEW RFI that does not exist yet.',
  create_task: 'Create a new task in the named project.',
  update_task: 'Change an existing task (status, date, assignee, title).',
  update_tasks: 'Change several existing tasks at once.',
  update_deliverable: 'Change an existing deliverable (status or planned date).',
  create_deliverable: 'Create a new deliverable.',
  create_risk: 'Record a new risk.',
  update_risk: 'Change an existing risk (status, mitigation).',
  list_tasks: 'List the project\'s tasks.',
  list_rfis: 'List the project\'s RFIs.',
  list_deliverables: 'List the project\'s deliverables.',
  list_projects: 'List the projects.',
  create_note: 'Save a note on the project.',
  update_note: 'Change an existing note.',
  run_skill: 'Run one of the app\'s registered reviews by its skill id.',
};

/** Deterministic request regexes — the router's own vocabulary, given to the engine. */
const TRIGGERS: Record<string, string[]> = {
  update_rfi: [String.raw`\bRFI[- ]?\d`, String.raw`\bsvar(a|að|anlegt)`, String.raw`\blok(a|aðu|ið)`, String.raw`\byfirfer`, String.raw`\bhafn`, String.raw`\bsent\b`, String.raw`\bsubmitted\b`, String.raw`\banswered\b`, String.raw`\bclosed\b`],
  create_rfi: [String.raw`\b(stofna|skráðu|ný)\w*\s+(fyrirspurn|RFI)`, String.raw`\braise an? rfI`, String.raw`\bnew rfI`, String.raw`\bRFI um\b`],
  create_task: [String.raw`\b(búðu til|skráðu|nýtt)\w*\s+(verkefni|verkþátt)`, String.raw`\b(create|add|make|new) (a )?task`, String.raw`\bverkefni:`],
  update_task: [String.raw`\b(færðu|uppfærðu|settu|merktu|breyttu)\b`, String.raw`\b(set|move|mark|update|change)\b`],
  update_deliverable: [String.raw`\bAF[- ]?\d`, String.raw`\b(afhend|samþykk|yfirferð|endurskoðun)`],
  create_risk: [String.raw`\b(skráðu|ný)\w*\s+áhætt`, String.raw`\b(log|add|new) (a )?risk`, String.raw`\báhætta:`],
  update_risk: [String.raw`\báhætt`, String.raw`\brisk\b`],
  run_skill: [String.raw`\b(skilafrest|frest|tímaáætlun|stöðumat|áhri[fv])`, String.raw`\b(deadline|impact|pulse|status review)\b`],
};

function shorten(tools: any[], name: string, withTriggers: boolean): any[] {
  return tools.map((entry) => {
    const fn = entry.function ?? entry;
    const clone = JSON.parse(JSON.stringify(entry));
    const target = clone.function ?? clone;
    if (SHORT_DESCRIPTIONS[fn.name]) target.description = SHORT_DESCRIPTIONS[fn.name];
    if (withTriggers && TRIGGERS[fn.name]) target.triggers = TRIGGERS[fn.name];
    return clone;
  });
}

const short = toolsets.map((t) => ({
  name: t.name,
  diagnostic: t.diagnostic,
  tools: shorten(t.tools, t.name, false),
}));

const shortTriggered = toolsets.map((t) => ({
  name: t.name,
  diagnostic: t.diagnostic,
  tools: shorten(t.tools, t.name, true),
}));

writeFileSync(join(DIR, 'toolsets-short.json'), JSON.stringify(short, null, 2));
writeFileSync(join(DIR, 'toolsets-short-triggers.json'), JSON.stringify(shortTriggered, null, 2));

console.log(`wrote toolsets-short.json and toolsets-short-triggers.json (${short.length} families)`);
for (const family of short) {
  console.log(`  ${family.name}: ${family.tools.map((t: any) => (t.function ?? t).name).join(', ')}`);
}
