/**
 * Dump the REAL Atlas tool schemas the Needle benchmark builds its toolsets from.
 *
 * Reads `getLocalChatTools()` — the same catalogue the local prompt renders — so
 * the benchmark can never drift from what production actually exposes. The
 * output is OpenAI-form (`{type:'function',function:{...}}`), which Needle
 * accepts verbatim, so no translation layer sits between Atlas and the model.
 *
 * Output: scripts/needle/corpus/schemas.json
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { getLocalChatTools } from '../../src/renderer/lib/toolSchemas';

const wanted = [
  'update_rfi',
  'create_task',
  'update_task',
  'update_tasks',
  'update_deliverable',
  'create_deliverable',
  'create_risk',
  'update_risk',
  'list_tasks',
  'list_rfis',
  'list_deliverables',
  'list_projects',
  'run_skill',
  'create_note',
  'update_note',
  'send_telegram_message',
  'delete_project',
  'create_rfi',
  'search_knowledge_base',
];

const tools = getLocalChatTools();
const byName = new Map(tools.map((t) => [(t as any).function?.name ?? (t as any).name, t]));
const out: Record<string, unknown> = {};
for (const name of wanted) {
  const found = byName.get(name);
  out[name] = found ? { found: true, schema: found } : { found: false };
}

const dir = join(process.cwd(), 'scripts', 'needle', 'corpus');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'schemas.json'), JSON.stringify(out, null, 2));

console.log(`local catalogue: ${tools.length} tools`);
for (const name of wanted) {
  const entry = out[name] as { found: boolean; schema?: any };
  if (!entry.found) {
    console.log(`  ${name}: NOT A LOCAL TOOL`);
    continue;
  }
  const fn = entry.schema.function ?? entry.schema;
  const params = fn.parameters ?? {};
  console.log(`  ${fn.name}: required=[${(params.required ?? []).join(', ')}]`);
  for (const [key, def] of Object.entries<any>(params.properties ?? {})) {
    const bits = [
      def.type,
      def.enum ? `enum:${def.enum.join('|')}` : '',
      def.format ? `format:${def.format}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    console.log(`      ${key}: ${bits}${def.description ? ` — ${String(def.description).replace(/\s+/g, ' ').slice(0, 110)}` : ''}`);
  }
}
