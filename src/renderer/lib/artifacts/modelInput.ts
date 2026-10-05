/**
 * Reading what a MODEL wrote into the app's block model.
 *
 * Every rule in this file was derived from a live failure — twenty-odd shapes
 * recorded in `docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md` (D-21, D-22,
 * D-26–D-35), each captured byte-for-byte from a real provider before it was
 * read. It lived in `toolExecutor.ts`; the review (limitation 9) recorded that
 * pure model-output readers belong beside the block model, and Phase 1 needs
 * them testable in isolation, so they moved here **verbatim** — the behaviour
 * is 3.69.1's, and `artifactToolScope369` is the regression net for the move.
 *
 * The division of labour this file sits inside:
 *
 *   model output
 *     → READ (this file: tolerant, structural only — never invents content)
 *     → `normalizeArtifactDraft` / `normalizeArtifactPatch` (pure classification)
 *     → `validateBlocks` (strict, final authority)
 *     → one optional structural REPAIR (`repair.ts`) when validation is structural
 *     → apply.
 *
 * Nothing here validates, persists or calls a model. A shape it cannot name is
 * passed through untouched so the strict validator refuses it with a reason.
 */

import { type ArtifactBlock, isBlockType, isEntityType, newBlockId, validateBlocks } from './blocks';
import type { ArtifactEditOp } from './editOps';

/**
 * The SHAPE a model writes a block in, read into the app's block model.
 *
 * Found live (3.69.1): Gemini 3.1 Flash-Lite — the documented model — writes a
 * plan as {"heading":"1. Undirbúningur"}, {"text":"…"}: no type, no level. Every
 * such document was refused whole ("unknown type", "empty heading", "invalid
 * heading level"), so live artifact creation never worked. The KEY names the
 * type; an h1/h2 type, a string level, text under content/title are all the same
 * block. Only the shape is read generously: a block this cannot name is still
 * refused by validateBlocks, with the reason.
 */
export const BLOCK_TYPE_ALIASES: Record<string, string> = {
  // A list of tasks is what a checklist is (live, Flash-Lite: "task_list").
  task_list: 'checklist',
  todo_list: 'checklist',
  action_list: 'checklist',
  title: 'heading',
  header: 'heading',
  section: 'heading',
  subheading: 'heading',
  text: 'paragraph',
  para: 'paragraph',
  p: 'paragraph',
  note: 'callout',
  warning: 'callout',
  bullets: 'bullet_list',
  bullet: 'bullet_list',
  list: 'bullet_list',
  ul: 'bullet_list',
  unordered_list: 'bullet_list',
  numbered: 'numbered_list',
  ordered_list: 'numbered_list',
  ol: 'numbered_list',
  steps: 'numbered_list',
  todo: 'checklist',
  check_list: 'checklist',
  hr: 'divider',
  separator: 'divider',
  // ── Visual evidence (3.79.0) ──────────────────────────────────────────
  // Every photograph-shaped name a model reaches for. The block is still the
  // app's `visual_evidence`: it names ONE canonical source id (resolved and
  // re-validated by the application) and never a path, url or bytes.
  image: 'visual_evidence',
  img: 'visual_evidence',
  photo: 'visual_evidence',
  photograph: 'visual_evidence',
  picture: 'visual_evidence',
  figure: 'visual_evidence',
  visual: 'visual_evidence',
  image_evidence: 'visual_evidence',
  photo_evidence: 'visual_evidence',
};

export function textOf(block: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = block[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

/** "1.2 Rafmagnsrof" is a second-level heading; an unnumbered one is first-level. */
export function headingLevelFromNumbering(text: unknown): number {
  const t = String(text ?? '');
  if (/^\s*\d+\.\d+\.\d+/.test(t)) return 3;
  if (/^\s*\d+\.\d+/.test(t)) return 2;
  return 1;
}

/** Lines of a body string: "- a" bullets, "1. a" numbered items, anything else prose. */
export const BULLET_LINE = /^\s*[-*•–]\s+(.*)$/;
export const NUMBERED_LINE = /^\s*\d+[.)]\s+(.*)$/;

/**
 * Markdown emphasis is formatting, not content: "**Mæling:**" prints its
 * asterisks in a formal document otherwise. Bold and single-star italics only —
 * underscores are left alone, because ids carry them.
 */
export function plainText(value: string): string {
  return value
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|[\s(—–-])\*(?!\s)([^*\n]+?)\*(?=[\s).,;:!?—–-]|$)/g, '$1$2');
}

/**
 * The display format (renderBlocksForModel) is one block per line, each
 * prefixed "[blk_…]". A model mirroring it sometimes packs several on ONE line
 * (live, Flash-Lite: "[blk_new_001] # 2.1 … [blk_new_002] Nauðsynlegar …"), and
 * the markers were stored as text. A block marker is a line break; the id it
 * carried is the model's (a new block gets its own).
 */
export function unmarkViewBlocks(text: string): string {
  return String(text ?? '')
    .replace(/\s*\[(?:blk|lnk)_[^\]\s]*\]\s*/g, '\n')
    .replace(/^\n+/, '');
}

/**
 * A body string read into blocks — consecutive bullet lines are one bullet list,
 * consecutive numbered lines one numbered list, other lines paragraphs (a blank
 * line ends a paragraph). Nothing in the string is dropped.
 */
export function blocksFromText(text: string): Record<string, any>[] {
  text = unmarkViewBlocks(text);
  const out: Record<string, any>[] = [];
  let paragraph: string[] = [];
  let list: { type: string; items: string[] } | null = null;
  const flushParagraph = () => {
    if (paragraph.length) out.push({ type: 'paragraph', text: plainText(paragraph.join(' ')) });
    paragraph = [];
  };
  const flushList = () => {
    if (list && list.items.length) out.push({ type: list.type, items: list.items });
    list = null;
  };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    // A markdown heading line opens a section: models write "# Frágangur" in a
    // body as readily as a list — it is never prose.
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      out.push({ type: 'heading', level: Math.min(heading[1].length, 3), text: plainText(heading[2].trim()) });
      continue;
    }
    // A line in the display format is that block, not prose.
    if (/^(?:bullets|numbered|checklist|table columns|callout\((?:info|warning|attention)\)):/i.test(line)) {
      const view = parseModelView(line);
      if (view) {
        flushParagraph();
        flushList();
        out.push(view);
        continue;
      }
    }
    // A markdown rule is a divider, not a paragraph reading "---".
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flushParagraph();
      flushList();
      out.push({ type: 'divider' });
      continue;
    }
    const bullet = line.match(BULLET_LINE);
    const numbered = bullet ? null : line.match(NUMBERED_LINE);
    const kind = bullet ? 'bullet_list' : numbered ? 'numbered_list' : null;
    if (kind) {
      flushParagraph();
      if (!list || list.type !== kind) {
        flushList();
        list = { type: kind, items: [] };
      }
      list.items.push(plainText(((bullet ?? numbered) as RegExpMatchArray)[1].trim()));
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return out;
}

/** List items given as one string ("- a\n- b") — one item per line, markers dropped. */
export function listItemsFromText(text: string): string[] {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.match(BULLET_LINE) ?? line.match(NUMBERED_LINE))?.[1]?.trim() ?? line);
}

/**
 * The document as the app SHOWS it to the model (renderBlocksForModel), read
 * back. A model mirrors the format it is shown: live, Gemini wrote every edit as
 * {"blockId":…, "content":"bullets: (item itm_1) … | (item itm_2) …"}. Item and
 * row ids are kept, so an edit to one item leaves the others' identity intact.
 * Returns null when the text is not in the view format.
 */
export function parseModelView(text: string, existing?: ArtifactBlock): Record<string, any> | null {
  const t = String(text ?? '')
    .trim()
    .replace(/^\[[^\]\s]+\]\s*/, '');
  // The view format is ONE line per block. Several lines are a section or a
  // body ("# Frágangur\nbody\n- item"), which the section reader handles — a
  // heading pattern run across lines swallowed the whole body into the title.
  if (t.includes('\n')) return null;
  const itemsOf = (body: string, withCheck = false) =>
    body
      .split(/\s+\|\s+/)
      .map((part) => {
        const m = part.match(/^\(item\s+([^)\s]+)\)\s*([\s\S]*)$/);
        let rest = (m ? m[2] : part).trim();
        let checked = false;
        if (withCheck) {
          const c = rest.match(/^\[( |x|X)\]\s*([\s\S]*)$/);
          if (c) {
            checked = c[1].toLowerCase() === 'x';
            rest = c[2].trim();
          }
        }
        return { ...(m ? { id: m[1] } : {}), text: rest, ...(withCheck ? { checked } : {}) };
      })
      .filter((item) => item.text);
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^bullets:\s*([\s\S]*)$/i))) return { type: 'bullet_list', items: itemsOf(m[1]) };
  if ((m = t.match(/^numbered:\s*([\s\S]*)$/i))) return { type: 'numbered_list', items: itemsOf(m[1]) };
  if ((m = t.match(/^checklist:\s*([\s\S]*)$/i))) return { type: 'checklist', items: itemsOf(m[1], true) };
  if ((m = t.match(/^callout\((info|warning|attention)\):\s*([\s\S]*)$/i))) {
    return { type: 'callout', tone: m[1].toLowerCase(), text: m[2].trim() };
  }
  if ((m = t.match(/^table columns:\s*([\s\S]*?);\s*rows:\s*([\s\S]*)$/i))) {
    const columns = m[1].split(/\s*\|\s*/).map((c) => c.trim());
    const rows = m[2]
      .split(/\s*;;\s*/)
      .filter((r) => r.trim())
      .map((r) => {
        const rm = r.match(/^\(row\s+([^)\s]+)\)\s*([\s\S]*)$/);
        return { ...(rm ? { id: rm[1] } : {}), cells: (rm ? rm[2] : r).split(/\s*\|\s*/).map((c) => c.trim()) };
      });
    return { type: 'table', columns, rows };
  }
  if ((m = t.match(/^(#{1,3})\s+([\s\S]+)$/))) return { type: 'heading', level: m[1].length, text: m[2].trim() };
  if (existing) {
    if (existing.type === 'heading') return { type: 'heading', level: existing.level, text: t };
    if (existing.type === 'paragraph') return { type: 'paragraph', text: t };
    if (existing.type === 'callout') return { type: 'callout', tone: (existing as any).tone, text: t };
    if (existing.type === 'bullet_list' || existing.type === 'numbered_list' || existing.type === 'checklist') {
      return { type: existing.type, items: t.includes(' | ') ? itemsOf(t, existing.type === 'checklist') : listItemsFromText(t) };
    }
  }
  return null;
}

export const LIST_KEYS: Array<[string, string]> = [
  ['items', 'bullet_list'],
  ['bullets', 'bullet_list'],
  ['bullet_list', 'bullet_list'],
  // {"list": [...]} — the third shape Gemini wrote a plan in (live).
  ['list', 'bullet_list'],
  ['numbered_list', 'numbered_list'],
  ['ordered_list', 'numbered_list'],
  ['numbered', 'numbered_list'],
  ['steps', 'numbered_list'],
  ['checklist', 'checklist'],
  ['todo', 'checklist'],
];

/**
 * The column header array of a model-written table, under any of the names the
 * app has evidence for.
 *
 * Live (Gemini 3.1 Flash-Lite, the 3.79.1 visual-survey failure): the model
 * wrote the inventory as {"type":"table","headers":[…],"rows":[[…]]}. The
 * reader only knew `columns`, so the table arrived with no columns and the
 * strict validator refused the WHOLE document ("has no columns") — and the one
 * bounded repair could not restore what the reader had dropped, because the
 * repair model is handed the readers' best reading, not the raw JSON. A field
 * rename is representation, and representation is what deterministic
 * normalization exists to read. Bounded: `columns` first; `headers`/`header`
 * accepted only as an array.
 */
export function tableColumnsOf(block: Record<string, unknown>): unknown[] | undefined {
  for (const key of ['columns', 'headers', 'header']) {
    const value = block[key];
    if (Array.isArray(value)) return value;
  }
  return undefined;
}

/**
 * The keys a model nests a whole table object under. `table` is the literal
 * name; `content` is how Gemini Direct wrote it in the 3.79.4 Icelandic
 * acceptance (`{"type":"table","content":{"headers":[…],"rows":[…]}}`) — the
 * block's own type was right and the grid sat one level down, which the strict
 * validator then refused as "no columns".
 */
const NESTED_TABLE_KEYS = ['table', 'content'] as const;

function nestedTableOf(block: Record<string, unknown>): Record<string, unknown> | undefined {
  for (const key of NESTED_TABLE_KEYS) {
    const value = block[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      if (tableColumnsOf(nested) || Array.isArray(nested.rows)) return nested;
    }
  }
  return undefined;
}

/**
 * A list written UNDER ITS OWN TYPE NAME — `{"bullet_list":{"items":[…]}}`.
 * Captured live (Gemini Direct, the 3.79.4 Icelandic acceptance run 3): the
 * reader knew `{"bullet_list":[…]}` (an array) and `{"list":[…]}`, so the object
 * form arrived as an untyped block and the strict validator refused the whole
 * document. The nested array is what `items` is.
 */
function listPayloadOf(value: unknown): unknown[] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const nested = value as Record<string, unknown>;
  for (const key of ['items', 'list', 'bullets', 'points', 'entries', 'values']) {
    if (Array.isArray(nested[key])) return nested[key] as unknown[];
  }
  return undefined;
}

/**
 * A block whose TYPE is the KEY and whose payload is nested inside it —
 * `{"id":"b1","heading":{"level":1,"text":"…"}}`.
 *
 * Captured live (Gemini Direct, the 3.79.4 Icelandic acceptance run 1): EVERY
 * block of a complete document arrived in this shape — heading, paragraph,
 * table, visual_evidence, bullet_list — and the reader knew none of them, so the
 * whole document had to be converted by the one bounded repair call. The key
 * names the block and the value IS the block: merging them is representation,
 * not interpretation.
 */
function wrappedBlockPayload(
  block: Record<string, unknown>
): { key: string; type: string; payload: Record<string, unknown> } | null {
  for (const [key, value] of Object.entries(block)) {
    if (key === 'id' || key === 'type') continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const name = key.trim().toLowerCase();
    const canonical = BLOCK_TYPE_ALIASES[name] ?? name;
    if (isBlockType(canonical)) return { key, type: canonical, payload: value as Record<string, unknown> };
  }
  return null;
}

/**
 * One model-written block read as the app's block(s). A SECTION — a heading that
 * carries its own body ({"heading":"1. Undirbúningur","content":"- …\n- …"}, the
 * shape Gemini writes a plan in) — becomes the heading AND its body. Found live:
 * the first version of this reader kept the heading and dropped "content", so a
 * plan was created as three empty headings with every item silently gone.
 */
export function canonicalBlocks(input: unknown): unknown[] {
  if (typeof input === 'string') {
    if (!input.trim()) return [];
    const unmarked = unmarkViewBlocks(input);
    const view = parseModelView(unmarked);
    return view ? [view] : blocksFromText(unmarked);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [input];
  const block: Record<string, any> = { ...(input as Record<string, unknown>) };
  let type = typeof block.type === 'string' ? block.type.trim().toLowerCase() : '';
  let impliedLevel: number | undefined;
  // The type written as the KEY ("{"id":"b1","heading":{…}}"): unwrap the payload
  // and read it as that block (3.79.4 — see wrappedBlockPayload). A LOOP, not a
  // recursive call: the guard against self-recursive helpers cannot tell a
  // bounded unwrap from a runaway one, and each unwrap sets `type`, so it cannot
  // repeat.
  while (!type) {
    const wrapped = wrappedBlockPayload(block);
    if (!wrapped) break;
    const id = block.id;
    delete block[wrapped.key];
    Object.assign(block, wrapped.payload, { type: wrapped.type });
    if (id !== undefined) block.id = id;
    type = wrapped.type;
  }
  const numbered = type.match(/^(?:h|heading[_ -]?)([1-6])$/);
  if (numbered) {
    type = 'heading';
    impliedLevel = Number(numbered[1]);
  } else if (type === 'list' && block.ordered === true) {
    type = 'numbered_list';
  } else if (BLOCK_TYPE_ALIASES[type]) {
    if (type === 'warning' && !block.tone) block.tone = 'warning';
    if (type === 'subheading') impliedLevel = 2;
    type = BLOCK_TYPE_ALIASES[type];
  }

  // ── A whole document as one markdown body ──────────────────────────────
  // Live (google/gemini-3.5-flash): the entire plan arrived as ONE block,
  // {"type":"markdown","value":"# …\n## 1. …\n* **…**"}. It is a body like any
  // other: headings, lists and paragraphs, read by the same reader.
  if (type === 'markdown' || type === 'md') {
    const text = textOf(block, ['value', 'content', 'text', 'markdown', 'body']);
    return text ? blocksFromText(text) : [];
  }

  // ── Visual evidence: one canonical source id, never a path or bytes ─────
  //
  // The synonyms ("image", "photo", …) are representation; the canonical keys
  // are what storage reads. Forbidden keys (path/base64/url/src/data) are
  // deliberately LEFT in place: the strict validator is what refuses them, with
  // its reason, and a reader that quietly dropped a path would hide the exact
  // attempt the refusal exists to make visible.
  //
  // 3.79.4 — a visual block written with NO type at all, carrying the app's own
  // required keys ({id:"ve_01", sourceType:"source", sourceId:"…", caption:"…"}),
  // was refused as `unknown type "undefined"` and took the WHOLE document with
  // it: captured live on the Icelandic acceptance (runs 2 and 3 of four), where
  // the two images are exactly this shape. The keys name the block; the id is
  // resolved and stamped by the application either way.
  if (!type && textOf(block, ['sourceId', 'source_id', 'documentId', 'docId'])) {
    type = 'visual_evidence';
  }
  if (type === 'visual_evidence') {
    block.type = 'visual_evidence';
    const sourceType = textOf(block, ['sourceType', 'source_type']);
    if (!sourceType) {
      block.sourceType = 'source';
    } else if (['image', 'document', 'notebook', 'photo'].includes(sourceType.trim().toLowerCase())) {
      // The close synonyms a model writes for "a Notebook image source".
      block.sourceType = 'source';
    }
    const sourceId = textOf(block, ['sourceId', 'source_id', 'documentId', 'docId']);
    if (sourceId) block.sourceId = sourceId;
    if (typeof block.caption !== 'string' || !block.caption.trim()) {
      const cap = textOf(block, ['text', 'description', 'note', 'summary']);
      if (cap) block.caption = cap;
    }
    if (typeof block.viewLabel !== 'string' || !block.viewLabel.trim()) {
      const label = textOf(block, ['label', 'title', 'name']);
      if (label) block.viewLabel = label;
    }
    for (const key of ['text', 'description', 'note', 'summary', 'label', 'title', 'name', 'source_id', 'documentId', 'docId']) {
      delete block[key];
    }
    return [block];
  }

  // ── A heading, possibly carrying its section body ──────────────────────
  const shorthandHeadingKey = ['heading', 'subheading', 'section', 'title'].find(
    (key) => typeof block[key] === 'string' && block[key].trim()
  );
  // 3.79.2 — live (acceptance run 3): Gemini wrote every section title as
  // `{"level":1,"text":"Purpose and Scope"}` — no `type`, no shorthand key.
  // A `level` in the heading range plus a text key IS a heading; without this
  // the reader silently demoted a whole section structure to plain paragraphs
  // (the document stored, the outline and the DOCX headings gone — structure
  // is meaning, not decoration).
  const levelField = Number((block as Record<string, unknown>).level);
  const levelHeading =
    !type &&
    (block as Record<string, unknown>).level !== undefined &&
    Number.isFinite(levelField) &&
    levelField >= 1 &&
    levelField <= 6 &&
    !!textOf(block, ['text', 'title', 'heading', 'content', 'value']);
  if (type === 'heading' || (!type && shorthandHeadingKey) || levelHeading) {
    const titleKey =
      type === 'heading'
        ? ['text', 'heading', 'title', 'content', 'value'].find((key) => typeof block[key] === 'string' && block[key].trim())
        : (shorthandHeadingKey ??
          ['text', 'title', 'heading', 'content', 'value'].find((key) => typeof block[key] === 'string' && block[key].trim()));
    const title = titleKey ? String(block[titleKey]) : '';
    if (!type && shorthandHeadingKey === 'subheading') impliedLevel = 2;
    const body: unknown[] = [];
    for (const key of ['content', 'body', 'text', 'paragraph', 'description']) {
      if (key === titleKey) continue;
      const value = block[key];
      if (typeof value === 'string' && value.trim()) body.push(...blocksFromText(value));
      // A section whose body is an ARRAY of blocks under `content`/`body` is the
      // same body one level deeper. The reader kept `blocks`/`children`/
      // `sections` arrays and `content` STRINGS but silently DROPPED the array
      // form — so the heading arrived empty, the strict validator refused it, and
      // the one bounded repair was handed a candidate whose body was already
      // gone and could not restore it (AR-002). A reader never drops content.
      else if (Array.isArray(value) && value.length > 0 && (key === 'content' || key === 'body')) {
        body.push(...value.flatMap(canonicalBlocks));
      }
    }
    for (const [key, listType] of LIST_KEYS) {
      const value = block[key];
      if (Array.isArray(value) && value.length > 0) body.push({ type: listType, items: value });
    }
    for (const key of ['blocks', 'children', 'sections']) {
      const value = block[key];
      if (Array.isArray(value)) body.push(...value.flatMap(canonicalBlocks));
    }
    // A titled table or link is a heading over it, never a heading instead of it.
    if (Array.isArray(block.columns) && Array.isArray(block.rows)) {
      body.push({ type: 'table', columns: block.columns, rows: block.rows });
    } else if (Array.isArray(block.rows)) {
      const titled = tableColumnsOf(block);
      if (titled) body.push({ type: 'table', columns: titled, rows: block.rows });
    }
    if (typeof block.entityType === 'string' && typeof block.entityId === 'string') {
      body.push({ type: 'entity_reference', entityType: block.entityType, entityId: block.entityId, ...(block.note ? { note: block.note } : {}) });
    }
    const level = parseInt(String(block.level ?? ''), 10);
    const heading: Record<string, any> = {
      ...(block.id ? { id: block.id } : {}),
      type: 'heading',
      text: title,
      level: Number.isFinite(level) ? Math.min(3, Math.max(1, level)) : impliedLevel ?? headingLevelFromNumbering(title),
    };
    return [heading, ...body];
  }

  // ── Lists whose items arrive as a string, or under another key ─────────
  const isList = (t: string) => t === 'bullet_list' || t === 'numbered_list' || t === 'checklist';
  if (!type) {
    const listKey = LIST_KEYS.find(([key]) => Array.isArray(block[key]));
    // The same list one level down: {"bullet_list": {"items": […]}} (3.79.4).
    const nestedListKey = listKey ? undefined : LIST_KEYS.find(([key]) => listPayloadOf(block[key]) !== undefined);
    if (typeof block.paragraph === 'string') {
      type = 'paragraph';
      block.text = block.paragraph;
      delete block.paragraph;
    } else if (listKey || nestedListKey) {
      const [key, listType] = (listKey ?? nestedListKey) as [string, string];
      type = listType;
      block.items = listKey ? block[key] : listPayloadOf(block[key]);
      if (key !== 'items') delete block[key];
    } else if (Array.isArray(block.columns) && Array.isArray(block.rows)) {
      type = 'table';
    } else if (Array.isArray(block.rows) && tableColumnsOf(block)) {
      type = 'table';
      block.columns = tableColumnsOf(block);
    } else if (nestedTableOf(block)) {
      // {"table": {"columns": […], "rows": […]}} — and the same shape one level
      // down under `content`, with either column vocabulary.
      const nested = nestedTableOf(block) as Record<string, unknown>;
      type = 'table';
      const columns = tableColumnsOf(nested);
      if (columns) block.columns = columns;
      block.rows = Array.isArray(nested.rows) ? nested.rows : [];
      for (const key of NESTED_TABLE_KEYS) delete block[key];
    } else if (['callout', 'note', 'warning'].some((key) => typeof block[key] === 'string' && block[key].trim())) {
      const key = ['callout', 'warning', 'note'].find((k) => typeof block[k] === 'string' && block[k].trim()) as string;
      type = 'callout';
      block.text = block[key];
      if (key === 'warning' && !block.tone) block.tone = 'warning';
      delete block[key];
    } else if (typeof block.entityType === 'string' && typeof block.entityId === 'string') {
      type = 'entity_reference';
    } else {
      // Untyped text: read it as what it is — prose, a list, or both.
      const raw = textOf(block, ['text', 'content', 'body', 'value']);
      if (raw !== undefined) {
        const text = unmarkViewBlocks(raw);
        const view = parseModelView(text);
        const read = view ? [view] : blocksFromText(text);
        // The block's own id stays on the first block read from it — a
        // replacement must keep the id it replaces.
        if (block.id && read[0]) read[0].id = block.id;
        return read;
      }
    }
  }
  if (type) block.type = type;
  // A table whose headers arrived under another name (`headers`/`header`), or
  // nested under a `table` object, is the same table — see `tableColumnsOf`
  // for the live evidence.
  if (block.type === 'table' && !Array.isArray(block.columns)) {
    const nested = nestedTableOf(block);
    const columns = tableColumnsOf(block) ?? (nested ? tableColumnsOf(nested) : undefined);
    if (columns) {
      block.columns = columns;
      if (!Array.isArray(block.rows) && nested && Array.isArray(nested.rows)) block.rows = nested.rows;
      if (nested) for (const key of NESTED_TABLE_KEYS) delete block[key];
    }
  }
  if (isList(block.type) && !Array.isArray(block.items)) {
    const source = [block.items, block.content, block.text, block.body].find((v) => typeof v === 'string' || Array.isArray(v));
    if (typeof source === 'string') block.items = listItemsFromText(source);
    else if (Array.isArray(source)) block.items = source;
  }
  if (block.type === 'paragraph' || block.type === 'callout') {
    if (typeof block.text !== 'string' || !block.text.trim()) {
      const text = textOf(block, ['content', 'body', 'value']);
      if (text !== undefined) block.text = text;
    }
  }
  if (block.type === 'callout' && !['info', 'warning', 'attention'].includes(block.tone)) block.tone = 'info';
  return [block];
}

// "[id:…]" (the bundle's own marker), or a typed marker a model writes from it
// ("[task:uuid]", "[rfi:rfi_abc123]") — typed only when the value is id-shaped,
// so "[note: TBD]" in real text is never touched. Round brackets too, with an
// id-shaped value only — live (Gemini 3.5 Flash): "…Framleiðslugólf (id: 64a2…)"
// printed the project's id in the formal DOCX; "(sjá kafla 3)" is never touched.
export const INLINE_ID_MARKER = /\s*(?:\[(?:id:\s*([^\]\s]+)|[a-z_]{2,24}:\s*([0-9a-f]{8}-[0-9a-f-]{4,}|[a-z]{2,6}_[0-9a-z-]{6,}))\s*\]|\((?:id|ID|Id|[a-z_]{2,24}):\s*([0-9a-f]{8}-[0-9a-f-]{4,}|[a-z]{2,6}_[0-9a-z-]{6,})\s*\))/g;

/**
 * 3.79.4 — the provider dispatched a WHOLE artifact document with no action
 * wrapper.
 *
 * Captured live (Gemini Direct / `gemini-3.1-flash-lite`, the Icelandic
 * visual-survey acceptance, twice of three runs): the model wrote
 *
 *     ```artifact
 *     { "title": "Úttekt …", "artifactType": "checklist", "blocks": [ … ] }
 *     ```
 *
 * — the fence named after what it is dispatching, the arguments as the body,
 * no `{"tool", "args"}` wrapper at all. Every consumer only looked for a tool
 * key, so a complete, correctly shaped document executed nothing and the raw
 * JSON became the answer.
 *
 * This predicate recognises the SHAPE (a titled object carrying a `blocks`
 * array — exactly `create_artifact`'s own arguments) so the dispatch can be read
 * as that call. It grants nothing: the write envelope, the capability routing,
 * the project/lifecycle scope and `validateBlocks` all still decide whether the
 * create may happen.
 */
export function isBareArtifactDocument(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const doc = value as Record<string, unknown>;
  const title = typeof doc.title === 'string' ? doc.title : typeof doc.name === 'string' ? doc.name : '';
  return title.trim().length > 0 && Array.isArray(doc.blocks);
}

/**
 * Lift every inline id marker out of a block tree's text.
 *
 * The grounding bundle marks every row "[id:…]" so the model can LINK it. Models
 * copy the marker into prose, and a formal document must never print an id.
 * Each marker is lifted out of the text; a row the model was actually shown
 * (the turn's grounding manifest, for this project) becomes an entity_reference
 * after the block — rendered as its live label — and any other id is dropped.
 */
export function liftInlineIdMarkers(blocks: ArtifactBlock[], knownRows: Map<string, string>): ArtifactBlock[] {
  const out: ArtifactBlock[] = [];
  const linked = new Set(
    blocks.filter((b) => b && (b as any).type === 'entity_reference').map((b: any) => `${b.entityType}:${b.entityId}`)
  );
  let counter = 0;
  const strip = (value: unknown, ids: string[]): string =>
    String(value ?? '')
      .replace(INLINE_ID_MARKER, (_match, marked: string | undefined, typed: string | undefined, rounded: string | undefined) => {
        const id = marked ?? typed ?? rounded;
        if (id) ids.push(id);
        return '';
      })
      // "(Verkefni: [task:…], Ábyrgð: X)" leaves "Verkefni: ," — a label whose
      // value was the marker goes with it.
      .replace(/(?<!\p{L})\p{L}+:\s*(?=[,;)])/gu, '')
      .replace(/\(\s*[,;]\s*/g, '(')
      .replace(/\s*[,;]\s*\)/g, ')')
      .replace(/\(\s*\)/g, '')
      .replace(/\s+([.,;:!?)])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  for (const block of blocks) {
    // A model can write a hole in its own array — `[{…}, null]` is what a
    // dangling comma or a filtered list comes out as. 3.69.1 dereferenced it
    // here and threw `Cannot read properties of null`, so an unreadable shape
    // crashed the turn instead of being refused with its reason. It passes
    // through untouched; `validateBlocks` is what refuses it.
    if (!block || typeof block !== 'object') {
      out.push(block as ArtifactBlock);
      continue;
    }
    const ids: string[] = [];
    let next: any = block;
    if (typeof (block as any).text === 'string') next = { ...next, text: strip((block as any).text, ids) };
    if (Array.isArray((block as any).items)) {
      next = { ...next, items: (block as any).items.map((item: any) => ({ ...item, text: strip(item?.text, ids) })) };
    }
    if (block.type === 'table' && Array.isArray((block as any).rows)) {
      next = {
        ...next,
        rows: (block as any).rows.map((row: any) => ({
          ...row,
          cells: Array.isArray(row?.cells) ? row.cells.map((cell: unknown) => strip(cell, ids)) : row?.cells,
        })),
      };
    }
    if (block.type === 'visual_evidence') {
      // A caption must never print an id marker into a formal document; and a
      // marker that names a SOURCE row the turn showed the model is how the
      // image itself gets named when the model wrote the id inline instead of
      // in `sourceId` ("West wall [id:doc-1]"). Any other marker is dropped.
      const captionIds: string[] = [];
      if (typeof (next as any).caption === 'string') {
        next = { ...next, caption: strip((next as any).caption, captionIds) };
      }
      if (typeof (next as any).viewLabel === 'string') {
        next = { ...next, viewLabel: strip((next as any).viewLabel, captionIds) };
      }
      if (!String((next as any).sourceId ?? '').trim()) {
        const fromMarker = captionIds.find((id) => knownRows.get(id) === 'source');
        if (fromMarker) next = { ...next, sourceId: fromMarker };
      }
      out.push(next as ArtifactBlock);
      continue;
    }
    out.push(next as ArtifactBlock);
    for (const id of ids) {
      const entityType = knownRows.get(id);
      if (!entityType) continue;
      const key = `${entityType}:${id}`;
      if (linked.has(key)) continue;
      linked.add(key);
      out.push({
        id: `lnk_${Date.now().toString(36)}_${(counter++).toString(36)}`,
        type: 'entity_reference',
        entityType,
        entityId: id,
      } as ArtifactBlock);
    }
  }
  return out;
}

/**
 * The keys a document may be WRAPPED under, one or two levels deep.
 *
 * Deliberately a bounded list of names with evidence as a document container.
 * An unknown wrapper (`{"mystery":{"payload":…}}`) is absent on purpose: it is
 * what the ONE bounded repair exists for, and normalizing it here would make the
 * repair — and its content-preservation guard — unreachable.
 */
const DOCUMENT_CONTAINER_KEYS = ['blocks', 'sections', 'document', 'plan', 'elements', 'children'] as const;

/**
 * The only keys that may sit beside a document container without being content.
 * Anything else is text this reader would silently DROP by unwrapping, so an
 * object carrying it is refused here and left to the repair path.
 */
const DOCUMENT_METADATA_KEYS = new Set(['title', 'name', 'artifactType', 'artifactId', 'id', 'type']);

/**
 * The block array a top-level object wraps — when it wraps exactly ONE and the
 * object is not itself a block (AR-002).
 *
 * A model asked to write a plan commonly answers with the DOCUMENT as an object
 * (`{"sections":[…]}` or `{"document":{"blocks":[…]}}`) rather than a bare block
 * array. That is a wrapper, not a different document. It is read only when the
 * answer is UNAMBIGUOUS: exactly one container holds an array. Two candidates
 * (`{"sections":[…],"document":[…]}`) are refused here and fall to the repair
 * path — never guessed. An object that IS a block (a `type`, or a heading
 * shorthand) is never unwrapped, or its own heading would be dropped.
 *
 * `content` is the one ambiguous key: it is a section's OWN body when the object
 * is titled (`{"title":"Undirbúningur","content":[…]}`) but the document array
 * when the object carries only a document name (`{"title":"Áætlun",…}`) — so a
 * named object's `content` is never treated as the whole document.
 */
function wrappedDocumentBlocks(value: unknown): unknown[] | null {
  // A loop, not recursion: `noSelfRecursiveHelpers` exists because a recursive
  // helper that loses its base case takes the page down, and a walker over model
  // output has no business being on its allowlist. The chain is at most two
  // wrappers deep, so an explicit loop is trivially bounded.
  let current: unknown = value;
  for (let depth = 0; depth <= 2; depth++) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return null;
    const obj = current as Record<string, unknown>;
    // The object names itself as a block or a section — reading past it would
    // discard its own content.
    if (typeof obj.type === 'string' && obj.type.trim()) return null;
    for (const key of ['heading', 'subheading', 'section', 'entityType']) {
      if (typeof obj[key] === 'string' && (obj[key] as string).trim()) return null;
    }
    const named =
      (typeof obj.title === 'string' && obj.title.trim().length > 0) ||
      (typeof obj.name === 'string' && obj.name.trim().length > 0);
    let chosenKey: string | null = null;
    for (const key of DOCUMENT_CONTAINER_KEYS) {
      const child = obj[key];
      const isContainer = Array.isArray(child) || (!!child && typeof child === 'object');
      if (!isContainer) continue;
      if (chosenKey !== null) return null; // more than one container — ambiguous, never guessed
      chosenKey = key;
    }
    // An UNNAMED object whose only array is `content` is the document wrapper; a
    // named one is a section (its title is its heading) and is left to the repair.
    if (chosenKey === null && !named && Array.isArray(obj.content)) chosenKey = 'content';
    if (chosenKey === null) return null;
    // The unwrap drops every sibling key but the container. Only recognized
    // metadata may be dropped; any other non-empty sibling is content, and this
    // reader refuses rather than lose it.
    for (const key of Object.keys(obj)) {
      if (key === chosenKey || DOCUMENT_METADATA_KEYS.has(key)) continue;
      const sibling = obj[key];
      if (sibling === null || sibling === undefined) continue;
      if (typeof sibling === 'string' && !sibling.trim()) continue;
      return null;
    }
    const chosen = obj[chosenKey];
    if (Array.isArray(chosen)) return chosen;
    // The chosen value is a nested wrapper object — follow it.
    current = chosen;
  }
  return null;
}

/**
 * Read model-written blocks into the app's shape, BEFORE validation.
 *
 * Split out of `normalizeModelBlocks` (Phase 1): the repair path needs the
 * best-canonical-reading the app could make (`candidates`) even when that
 * reading is structurally invalid, because it is both the repair MODEL's input
 * and the baseline of the content-preservation fingerprint. Validation is not
 * this function's job.
 */
export type ModelBlockRead =
  | { ok: true; candidates: ArtifactBlock[]; rawItems: unknown[] }
  | { ok: false; code: 'parse_error' | 'not_array'; message: string };

export function readModelBlocks(raw: unknown, knownRows: Map<string, string> = new Map()): ModelBlockRead {
  let value = raw as any;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { ok: false, code: 'parse_error', message: 'the blocks were a string that is not JSON.' };
    }
  }
  if (value && !Array.isArray(value)) {
    if (Array.isArray(value.blocks)) {
      // The canonical shape: the document under the `blocks` key.
      value = value.blocks;
    } else if (value.blocks && typeof value.blocks === 'object') {
      // A singleton block where the schema expects an array.
      value = [value.blocks];
    } else {
      // A document wrapped in an object — read only when it is unambiguous.
      const inner = wrappedDocumentBlocks(value);
      if (inner) value = inner;
    }
  }
  if (!Array.isArray(value)) return { ok: false, code: 'not_array', message: 'no blocks array was provided.' };
  const rawItems = value.slice();

  let counter = 0;
  const nextId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${(counter++).toString(36)}`;
  const coerce = (input: any): any => {
    const shaped = input as any;
    if (!shaped || typeof shaped !== 'object') return shaped;
    const block = { ...shaped };
    if (!block.id) block.id = nextId('blk');
    if (block.type === 'bullet_list' || block.type === 'numbered_list' || block.type === 'checklist') {
      if (Array.isArray(block.items)) {
        block.items = block.items.map((item: any) =>
          typeof item === 'string'
            ? { id: nextId('itm'), text: item, checked: false }
            : {
                ...item,
                id: item?.id || nextId('itm'),
                ...(typeof item?.text !== 'string' && typeof item?.content === 'string' ? { text: item.content } : {}),
                ...(block.type === 'checklist' ? { checked: item?.checked === true } : {}),
              }
        );
      }
    }
    if (block.type === 'table' && Array.isArray(block.rows)) {
      block.rows = block.rows.map((row: any) =>
        Array.isArray(row) ? { id: nextId('row'), cells: row.map((c: any) => String(c ?? '')) } : { ...row, id: row?.id || nextId('row') }
      );
    }
    return block;
  };

  // A LINK written without a type — live (Gemini, build l): six blocks shaped
  // {id: <a row's uuid>, …} and nothing else, refused as 'unknown type
  // "undefined"'. Read as a link only when it points at a row the turn SHOWED
  // the model, or names an explicit entityType + entityId; the link validation
  // below still refuses a row of another project, and anything else stays
  // refused with its reason.
  // A link sent back under another type name ("link", "reference" — live,
  // Gemini 3.5 Flash) is read by the same rule as an untyped one.
  // So is an entity_reference with no entityId whose `id` names the row (live,
  // DeepSeek Direct: "links no entity id"); a well-formed link passes untouched.
  const LINK_TYPE_NAMES = new Set(['link', 'entity_link', 'entity', 'reference', 'ref', 'row', 'entity_reference']);
  const untypedLink = (input: any): any => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
    if (typeof input.type === 'string' && !LINK_TYPE_NAMES.has(input.type.trim().toLowerCase())) return input;
    if (input.type === 'entity_reference' && typeof input.entityId === 'string' && input.entityId.trim()) {
      // A row the model was SHOWN decides its own type when the model misnamed
      // it (live, 3.5 Flash: "links an unknown entity type"); anything else is
      // left for the validator to refuse.
      if (isEntityType(input.entityType)) return input;
      const known = knownRows.get(input.entityId);
      return known && isEntityType(known) ? { ...input, entityType: known } : input;
    }
    const candidates = [input.entityId, input.entity_id, input.ref, input.rowId, input.id].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    const known = candidates.find((v) => knownRows.has(v));
    const explicitType = typeof input.entityType === 'string' && isEntityType(input.entityType) ? input.entityType : undefined;
    const entityId = known ?? (explicitType ? candidates[0] : undefined);
    if (!entityId) return input;
    const entityType = explicitType ?? knownRows.get(entityId);
    if (!entityType || !isEntityType(entityType)) return input;
    const label = textOf(input, ['label', 'title', 'name', 'text', 'content']);
    return { type: 'entity_reference', id: nextId('blk'), entityType, entityId, ...(label ? { label } : {}) };
  };

  const lifted = liftInlineIdMarkers(
    value.flatMap(canonicalBlocks).map(untypedLink).map(coerce) as ArtifactBlock[],
    knownRows
  );
  // The same row linked twice in one run of links (a marker lifted from the
  // prose AND the model's own link — live, "→ RFI-012" printed twice) is one link.
  const runKeys = new Set<string>();
  const blocks = lifted.filter((b) => {
    if (!b || typeof b !== 'object' || (b as any).type !== 'entity_reference') {
      runKeys.clear();
      return true;
    }
    const key = `${(b as any).entityType}:${(b as any).entityId}`;
    if (runKeys.has(key)) return false;
    runKeys.add(key);
    return true;
  });
  return { ok: true, candidates: blocks, rawItems };
}

/**
 * The 3.69.1 entry point, preserved: read + validate, with a message.
 * New callers that need classification or a repair path use
 * `normalizeArtifactDraft` in `normalize.ts`.
 */
export function normalizeModelBlocks(
  raw: unknown,
  knownRows: Map<string, string> = new Map()
): { ok: true; blocks: ArtifactBlock[] } | { ok: false; message: string } {
  const read = readModelBlocks(raw, knownRows);
  if (!read.ok) return { ok: false, message: read.message };
  const issues = validateBlocks(read.candidates);
  if (issues.length > 0) {
    return { ok: false, message: `${issues[0].message}${issues.length > 1 ? ` (and ${issues.length - 1} more)` : ''}.` };
  }
  return { ok: true, blocks: read.candidates };
}

/**
 * An edit operation as a model writes it, read into the patch vocabulary.
 *
 * Found live (Gemini 3.1 Flash-Lite): "Unknown operation \"replace\"", and an
 * operation named under "operation"/"action" rejected as malformed. Only an
 * UNAMBIGUOUS alias is mapped — "replace" with a blockId is replace_block, with a
 * headingId replace_section — and the patch is still validated whole against the
 * real block ids, so a mapped name can never reach a block that does not exist.
 */
export const BLOCK_TYPE_NAMES: ReadonlySet<string> = new Set([
  'heading',
  'paragraph',
  'bullet_list',
  'numbered_list',
  'checklist',
  'table',
  'callout',
  'divider',
  'entity_reference',
  'source_reference',
  'visual_evidence',
]);

export const OP_ALIASES: Record<string, string> = {
  insert: 'insert_blocks',
  add: 'insert_blocks',
  add_blocks: 'insert_blocks',
  add_block: 'insert_blocks',
  add_section: 'insert_blocks',
  append: 'insert_blocks',
  append_block: 'insert_blocks',
  append_blocks: 'insert_blocks',
  append_section: 'insert_blocks',
  insert_block: 'insert_blocks',
  insert_section: 'insert_blocks',
  move: 'move_block',
  delete: 'delete_block',
  remove: 'delete_block',
  remove_block: 'delete_block',
  rename: 'set_title',
  title: 'set_title',
  update_title: 'set_title',
  link: 'link_entity',
  add_link: 'link_entity',
  check: 'update_checklist_item',
  update_checklist: 'update_checklist_item',
  add_rows: 'append_table_rows',
  append_rows: 'append_table_rows',
};

export const REAL_OPS: ReadonlySet<string> = new Set([
  'insert_blocks',
  'replace_block',
  'replace_section',
  'move_block',
  'delete_block',
  'update_table',
  'append_table_rows',
  'update_checklist_item',
  'update_list_item',
  'link_entity',
  'set_title',
]);

/** A replace verb + a block-type noun: "replace_list", "update_paragraph", "edit_heading". */
export const TYPED_REPLACE =
  /^(?:replace|update|edit|rewrite|change)_(?:block|list|bullets?|bullet_list|numbered_list|ordered_list|paragraph|text|heading|title_block|callout|note|checklist|table|content|item|items)$/;

/**
 * An operation named as the object's KEY — `{"insert_blocks": {…}}` — read
 * deterministically into the canonical `{ op: "insert_blocks", … }` form.
 *
 * Captured LIVE (Gemini Direct / `gemini-3.1-flash-lite`, the 3.79.6 Attempt 1
 * on the canonical V01 work product): the model emitted a fully-specified,
 * semantically correct operation with its name in the KEY and its arguments as
 * the value. The reader only looked in `op`/`operation`/`action`, so the payload
 * was `malformed_op` and the ONE bounded repair call was spent merely moving the
 * name from a key into `op` — deterministic work that must never cost a model.
 *
 * Applies ONLY when every safety condition holds:
 *   • no explicit `op` / `operation` / `action` (those keep precedence and are
 *     never reinterpreted);
 *   • no operation-bearing `type` (already read by the name path below);
 *   • EXACTLY ONE key drawn from the canonical (`REAL_OPS`) or alias
 *     (`OP_ALIASES`) registries — a second known key is a conflict, refused;
 *   • that key's value is a plain object of operation arguments, and it does not
 *     itself carry an explicit operation name.
 * The key is then confirmed to resolve to a real operation by the SAME resolver,
 * so there is no second operation-name list to drift. Structure only: no
 * argument is altered, invented or dropped, and existing validation, target
 * resolution and authority all run afterwards unchanged.
 */
function keyedOperationShape(op: Record<string, unknown>): { key: string; args: Record<string, unknown> } | null {
  for (const k of ['op', 'operation', 'action']) {
    if (typeof op[k] === 'string' && (op[k] as string).trim()) return null;
  }
  if (typeof op.type === 'string' && op.type.trim()) return null;
  const keys = Object.keys(op).filter((k) => REAL_OPS.has(k) || !!OP_ALIASES[k]);
  if (keys.length !== 1) return null;
  const key = keys[0];
  const value = op[key];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const args = value as Record<string, unknown>;
  for (const k of ['op', 'operation', 'action']) {
    if (typeof args[k] === 'string' && (args[k] as string).trim()) return null;
  }
  // Ask the ONE resolver whether the key names a real operation; an ambiguous
  // verb ("replace" with no target) resolves to nothing and stays unread.
  const probe = canonicalOpBody({ op: key, ...args });
  if (!probe || typeof probe.op !== 'string' || !REAL_OPS.has(probe.op)) return null;
  return { key, args };
}

export function canonicalOpShape(raw: unknown): any {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const source = { ...(raw as Record<string, unknown>) };
  const keyed = keyedOperationShape(source);
  if (keyed) {
    const merged: Record<string, any> = { ...source, op: keyed.key, ...keyed.args };
    delete merged[keyed.key];
    return canonicalOpBody(merged);
  }
  return canonicalOpBody(source);
}

function canonicalOpBody(op: Record<string, any>): any {
  const typeAsName = typeof op.type === 'string' && !BLOCK_TYPE_NAMES.has(op.type.trim().toLowerCase()) ? op.type : undefined;
  const name = [op.op, op.operation, op.action, typeAsName].find((v) => typeof v === 'string' && v.trim());
  if (typeAsName && name === typeAsName) delete op.type;
  if (typeof name !== 'string') return op;

  // The fields an op names, under the other names a model gives them — read as
  // NAMES only (the patch is still validated whole against real ids), and
  // assigned PER OPERATION: "target" is the block a replace edits but the
  // DESTINATION of a move, so one global mapping would move the wrong block.
  // An ambiguous name ("to", "destination", a move's "target") is not read, and
  // the op is refused with its reason.
  const pick = (...values: unknown[]): string | undefined =>
    values.find((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const ownBlock = pick(op.blockId, op.block_id, op.id);
  // For a replace or delete, the replacement block's OWN id names the target
  // when nothing else does (Gemini writes {"block": {"id": …}} for adds too).
  const nestedId = op.block && typeof op.block === 'object' && !Array.isArray(op.block) ? op.block.id : undefined;
  const editTarget = pick(op.blockId, op.block_id, op.targetId, op.target_id, op.target, op.id, nestedId);
  // An insert's anchor never comes from its own block — that id is the NEW block.
  const anchorTarget = pick(op.blockId, op.block_id, op.targetId, op.target_id, op.target, op.id);
  const sectionRef = pick(op.sectionHeadingId, op.headingId, op.sectionId, op.section_id, op.heading_id, op.section);
  const afterRef = pick(op.afterId, op.after, op.after_id, op.afterBlockId);
  const beforeRef = pick(op.beforeId, op.before, op.before_id, op.beforeBlockId);

  let canonical = name.trim().toLowerCase();
  if (canonical === 'replace' || canonical === 'update' || canonical === 'update_block' || canonical === 'edit') {
    if (!pick(op.blockId, op.block_id, op.targetId, op.target_id, op.target, op.id) && sectionRef) {
      canonical = 'replace_section';
    } else if (editTarget) {
      canonical = 'replace_block';
    }
  } else if (!REAL_OPS.has(canonical) && editTarget && TYPED_REPLACE.test(canonical)) {
    // "replace_list", "update_paragraph", "edit_block" (live, Gemini): the verb
    // says replace and the target says which block. The real ops that share a
    // prefix (update_table, update_checklist_item) keep their own contracts.
    canonical = 'replace_block';
  } else if (/^(?:insert|add|append)_(?:after|below)$/.test(canonical)) {
    // "insert_after" (live, Gemini 3.5 Flash) — the anchor arrives as the block.
    op.afterId = afterRef ?? anchorTarget;
    canonical = 'insert_blocks';
  } else if (/^(?:insert|add)_(?:before|above)$/.test(canonical)) {
    // After the block BEFORE the anchor; resolved in normalizeModelOps, which
    // knows the order.
    op.insertBefore = beforeRef ?? anchorTarget;
    canonical = 'insert_blocks';
  } else if (OP_ALIASES[canonical]) {
    canonical = OP_ALIASES[canonical];
  }

  switch (canonical) {
    case 'replace_block':
    case 'delete_block':
      if (editTarget) op.blockId = editTarget;
      break;
    case 'replace_section':
      if (sectionRef ?? ownBlock) op.headingId = sectionRef ?? ownBlock;
      break;
    case 'move_block':
      if (ownBlock) op.blockId = ownBlock;
      if (sectionRef) op.sectionHeadingId = sectionRef;
      if (afterRef) op.afterId = afterRef;
      if (beforeRef) op.beforeId = beforeRef;
      break;
    case 'insert_blocks':
    case 'link_entity':
      if (sectionRef && !op.sectionHeadingId) op.sectionHeadingId = sectionRef;
      if (afterRef && op.afterId === undefined) op.afterId = afterRef;
      if (canonical === 'insert_blocks' && beforeRef && op.afterId === undefined && !op.insertBefore) op.insertBefore = beforeRef;
      delete op.blockId;
      break;
    case 'update_table':
    case 'append_table_rows':
    case 'update_checklist_item':
    case 'update_list_item':
      if (!op.blockId) {
        const table = pick(op.block_id, op.targetId, op.target_id, op.target);
        if (table) op.blockId = table;
      }
      break;
  }
  delete op.operation;
  delete op.action;
  op.op = canonical;
  return op;
}

/**
 * A PATCH written as JSON-Patch — `{"op":"replace","path":"/blocks/3/text",
 * "value":"…"}`.
 *
 * Captured LIVE (3.70.0 compatibility run, Gemini 3.1 Flash-Lite answering "Notaðu
 * þessar nýju vettvangsnótur til að uppfæra áætlunina"): shapeKeys [op, path,
 * value]. The readers knew the verbs but not the ADDRESSING, so the whole patch
 * was unreadable and the one bounded repair was spent on it — and refused, for
 * content, by the fingerprint. A path addresses by INDEX, which the app can
 * resolve because it holds the document; the resolved block keeps its id, so the
 * change is targeted by construction.
 *
 * Narrow on purpose: only a path that names a block index (optionally with a
 * text field) is read, and only for the verbs whose meaning is unambiguous at an
 * index. Anything else stays unread, for the repair path or an honest refusal.
 */
export function pathAddressedOp(
  op: Record<string, any>,
  existing: ArtifactBlock[]
): Record<string, any> | null {
  const path = typeof op.path === 'string' ? op.path : typeof op.targetPath === 'string' ? op.targetPath : undefined;
  if (!path) return null;
  const name = String(op.op ?? '').trim().toLowerCase();
  const verbs: Record<string, 'replace' | 'insert' | 'delete'> = {
    replace: 'replace',
    update: 'replace',
    set: 'replace',
    add: 'insert',
    insert: 'insert',
    append: 'insert',
    remove: 'delete',
    delete: 'delete',
  };
  const kind = verbs[name];
  if (!kind) return null;

  // "/blocks/3/text", "blocks[3].text", "/sections/2/content", "/3" — an index
  // into the document, optionally followed by a text field name.
  const match =
    path.match(/^\/?(?:blocks?|sections?|content)?\/?\[?(\d+)\]?(?:\/(text|content|value|title))?$/i) ??
    path.match(/^\/?(?:blocks?|sections?)\[(\d+)\](?:\.(?:text|content|value|title))?$/i);
  if (!match) return null;
  const index = Number(match[1]);
  if (!Number.isInteger(index) || index < 0 || index >= existing.length) return null;

  const rawValue = op.value ?? op.text ?? op.content ?? op.new_value;
  const asText = typeof rawValue === 'string' ? rawValue : undefined;
  const asBlock = rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue) ? rawValue : undefined;

  if (kind === 'replace') {
    const current = existing[index];
    if (asBlock) {
      const read = canonicalBlocks({ ...asBlock, id: current.id });
      const first = read[0] as Record<string, any> | undefined;
      if (!first) return null;
      return { op: 'replace_block', blockId: current.id, block: { ...first, id: current.id } };
    }
    if (asText === undefined) return null;
    if (current.type === 'heading') return { op: 'replace_block', blockId: current.id, block: { ...current, text: asText } };
    if (current.type === 'paragraph') return { op: 'replace_block', blockId: current.id, block: { ...current, text: asText } };
    if (current.type === 'callout') return { op: 'replace_block', blockId: current.id, block: { ...current, text: asText } };
    // A list, checklist or table addressed by index alone with a text value is
    // not a text replacement — leave it for the repair path.
    return null;
  }

  if (kind === 'insert') {
    const blocks = asBlock ? canonicalBlocks(asBlock) : asText !== undefined ? canonicalBlocks(asText) : [];
    if (blocks.length === 0) return null;
    return { op: 'insert_blocks', afterId: index === 0 ? null : existing[index - 1]?.id ?? null, blocks };
  }

  return { op: 'delete_block', blockId: existing[index].id };
}

/**
 * Read model-written patch operations into the patch vocabulary, BEFORE the
 * patch is applied. Split out of `normalizeModelOps` for the same reason
 * `readModelBlocks` was split from `normalizeModelBlocks`: the repair path needs
 * the best reading of an unusable patch.
 */
export type ModelOpRead =
  | { ok: true; ops: ArtifactEditOp[]; rawItems: unknown[] }
  | { ok: false; code: 'parse_error' | 'not_array' | 'malformed_op' | 'unresolved_target'; message: string };

// ── Structural references resolve to canonical ids BEFORE mutation ───────────
//
// The live failure: a reorder turn reached the mutation layer as
// `No block with id "undefined" exists.` — the model named a block by a field the
// reader did not map, so `blockId` was `undefined` and it crossed the deterministic
// boundary. Nothing corrupted (the applier refused), but the user got a message
// about `undefined` instead of about their request.
//
// The rule this enforces: a structural operation addresses a REAL block id.
// The app owns the resolution:
//   • an existing id is accepted;
//   • "section 4" / "kafli 4" / a bare ordinal resolves to that heading;
//   • an exact heading (or block) text resolves to its id, and an AMBIGUOUS name
//     is refused rather than guessed;
//   • a missing/empty reference is refused BEFORE the applier;
//   • an id-shaped reference that no longer exists is left for the applier to
//     report verbatim (a stale-id message, not an invented one).

const STRUCTURAL_ID_PREFIX = /^(?:blk|row|itm|ref)_/i;
const UUID_SHAPE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function looksLikeBlockId(ref: string): boolean {
  return STRUCTURAL_ID_PREFIX.test(ref) || UUID_SHAPE.test(ref);
}

function collapseName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

type RefResolution =
  | { ok: true; id: string }
  | { ok: false; kind: 'missing' | 'ambiguous' | 'notfound' | 'stale-id'; ref: string };

function resolveBlockRef(ref: unknown, existing: ArtifactBlock[]): RefResolution {
  const raw = typeof ref === 'string' ? ref.trim() : '';
  if (!raw || raw === 'undefined' || raw === 'null') return { ok: false, kind: 'missing', ref: '' };
  if (existing.some((b) => b.id === raw)) return { ok: true, id: raw };
  // A stale canonical id is the applier's to report, with the id verbatim.
  if (looksLikeBlockId(raw)) return { ok: false, kind: 'stale-id', ref: raw };
  // "section 4" / "kafli 4" / "4." — the Nth heading.
  const ordinal = raw.match(
    /^\s*(?:(?:section|sect|chapter|part|kafli|hluti|hlutur|li[ðd]ur)\s*)?(\d+)\s*[.)]?\s*$/iu
  );
  if (ordinal) {
    const headings = existing.filter((b) => b.type === 'heading');
    const n = Number(ordinal[1]);
    if (n >= 1 && n <= headings.length) return { ok: true, id: headings[n - 1].id };
    return { ok: false, kind: 'notfound', ref: raw };
  }
  const target = collapseName(raw);
  const headingMatches = existing.filter(
    (b) => b.type === 'heading' && collapseName(String((b as { text?: unknown }).text ?? '')) === target
  );
  if (headingMatches.length === 1) return { ok: true, id: headingMatches[0].id };
  if (headingMatches.length > 1) return { ok: false, kind: 'ambiguous', ref: raw };
  const textMatches = existing.filter(
    (b) => typeof (b as { text?: unknown }).text === 'string' && collapseName((b as { text: string }).text) === target
  );
  if (textMatches.length === 1) return { ok: true, id: textMatches[0].id };
  if (textMatches.length > 1) return { ok: false, kind: 'ambiguous', ref: raw };
  return { ok: false, kind: 'notfound', ref: raw };
}

function refFailure(label: string, res: { kind: string; ref: string }): string {
  if (res.kind === 'missing') return `The ${label} did not name which block to change. Nothing was changed.`;
  if (res.kind === 'ambiguous') {
    return `More than one block matches "${res.ref}", so the ${label} was refused rather than guessed. Nothing was changed.`;
  }
  return `No block in the document matches "${res.ref}", so the ${label} was refused. Nothing was changed.`;
}

/**
 * Resolve every structural reference in a read patch against the CURRENT
 * document snapshot, before the patch reaches mutation. Returns the patch with
 * canonical ids, or a precise refusal. `stale-id` references are left untouched
 * so the applier reports the unknown id verbatim.
 */
export function resolveStructuralRefs(
  ops: ArtifactEditOp[],
  existing: ArtifactBlock[]
): { ok: true; ops: ArtifactEditOp[] } | { ok: false; message: string } {
  const out: ArtifactEditOp[] = [];
  for (const rawOp of ops) {
    const op = { ...rawOp } as any;
    const firstString = (...fields: string[]): string | undefined =>
      fields.map((f) => op[f]).find((v): v is string => typeof v === 'string' && v.trim().length > 0);

    const required = (label: string, fields: string[]): string | null => {
      const res = resolveBlockRef(firstString(...fields), existing);
      if (res.ok) {
        op.blockId = res.id;
        return null;
      }
      if (res.kind === 'stale-id') return null; // applier reports the unknown id
      return refFailure(label, res);
    };
    const optionalAnchor = (field: string): string | null => {
      const value = op[field];
      if (typeof value !== 'string' || !value.trim()) return null;
      const res = resolveBlockRef(value, existing);
      if (res.ok) {
        op[field] = res.id;
        return null;
      }
      if (res.kind === 'stale-id') return null;
      return refFailure('insertion anchor', res);
    };

    switch (op.op) {
      case 'move_block': {
        const failure = required('move', ['blockId', 'targetName', 'blockName', 'heading', 'from', 'target']);
        if (failure) return { ok: false, message: failure };
        for (const field of ['beforeId', 'afterId', 'sectionHeadingId']) {
          const f = optionalAnchor(field);
          if (f) return { ok: false, message: f };
        }
        break;
      }
      case 'replace_block':
      case 'delete_block':
      case 'update_table':
      case 'append_table_rows': {
        const failure = required('change', ['blockId', 'targetName', 'blockName', 'target']);
        if (failure) return { ok: false, message: failure };
        break;
      }
      case 'update_checklist_item': {
        const failure = required('change', ['blockId', 'targetName', 'blockName', 'target']);
        if (failure) return { ok: false, message: failure };
        if (typeof op.itemId !== 'string' || !op.itemId.trim()) {
          return { ok: false, message: 'The checklist change did not name which item to change. Nothing was changed.' };
        }
        break;
      }
      case 'update_list_item': {
        const failure = required('change', ['blockId', 'targetName', 'blockName', 'target']);
        if (failure) return { ok: false, message: failure };
        if (typeof op.itemId !== 'string' || !op.itemId.trim()) {
          return { ok: false, message: 'The list change did not name which item to change. Nothing was changed.' };
        }
        break;
      }
      case 'replace_section': {
        const res = resolveBlockRef(firstString('headingId', 'blockId', 'targetName', 'target'), existing);
        if (res.ok) op.headingId = res.id;
        else if (res.kind !== 'stale-id') return { ok: false, message: refFailure('section replace', res) };
        break;
      }
      case 'insert_blocks':
      case 'link_entity': {
        for (const field of ['afterId', 'sectionHeadingId']) {
          const f = optionalAnchor(field);
          if (f) return { ok: false, message: f };
        }
        break;
      }
      default:
        break;
    }
    out.push(op as ArtifactEditOp);
  }
  return { ok: true, ops: out };
}

export function readModelOps(
  raw: unknown,
  knownRows: Map<string, string> = new Map(),
  existing: ArtifactBlock[] = []
): ModelOpRead {
  let value = raw as any;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { ok: false, code: 'parse_error', message: 'The edit operations were a string that is not JSON. Nothing was changed.' };
    }
  }
  if (value && !Array.isArray(value) && Array.isArray(value.ops)) value = value.ops;
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, code: 'not_array', message: 'The edit carried no operations. Nothing was changed.' };
  }
  const rawItems = value.slice();
  const ops: ArtifactEditOp[] = [];
  // Every id already in use across the WHOLE patch: the document's, and each one
  // assigned to a block inserted by an earlier op. Generated ids restart their
  // counter per call, so two inserts in one patch could collide with each other.
  const taken = new Set(existing.map((b) => b.id));
  const fresh = (blocks: ArtifactBlock[]): ArtifactBlock[] =>
    blocks.map((b) => {
      const out = taken.has(b.id) ? ({ ...b, id: newBlockId() } as ArtifactBlock) : b;
      taken.add(out.id);
      return out;
    });
  for (const rawOp of value) {
    // A path-addressed patch (JSON-Patch) is resolved against the DOCUMENT
    // first: the index IS the address, and it must win over the verb aliases —
    // `{"op":"add","path":"/blocks/2"}` means "insert BEFORE index 2", not "add
    // somewhere", and `{"op":"remove","path":"/blocks/2"}` names its target only
    // by index. Captured live; see `pathAddressedOp`.
    const pathOp =
      rawOp && typeof rawOp === 'object' && !Array.isArray(rawOp)
        ? pathAddressedOp(rawOp as Record<string, any>, existing)
        : null;
    const op = canonicalOpShape(pathOp ?? rawOp);
    if (!op || typeof op !== 'object' || typeof op.op !== 'string') {
      return { ok: false, code: 'malformed_op', message: 'An edit operation was malformed. Nothing was changed.' };
    }
    const normalized: any = { ...op };
    // Content given as TEXT rather than as a block: a replacement keeps the
    // replaced block's own type; an insertion is read like any body.
    const rawContent = [op.content, op.text, op.new_content, op.value].find((v) => typeof v === 'string' && v.trim());
    const contentText = typeof rawContent === 'string' ? unmarkViewBlocks(rawContent) : rawContent;
    if (op.op === 'replace_block' && (!op.block || typeof op.block === 'string')) {
      const current = existing.find((b) => b.id === op.blockId);
      const source = typeof op.block === 'string' ? unmarkViewBlocks(op.block) : contentText;
      const read = typeof source === 'string' ? parseModelView(source, current) : null;
      if (read) op.block = { ...read, id: op.blockId };
      else if (typeof source === 'string' && source.trim().includes('\n')) {
        // Several lines: read as a body. The first block keeps the replaced id;
        // the rest are inserted after it (the expansion below).
        op.block = { id: op.blockId, content: source };
      } else if (typeof source === 'string') op.block = { type: current?.type ?? 'paragraph', text: source, id: op.blockId };
    }
    if ((op.op === 'insert_blocks' || op.op === 'replace_section') && !Array.isArray(op.blocks)) {
      if (op.block && typeof op.block === 'object' && !Array.isArray(op.block)) {
        // One block under "block" (live: {"op":"add","block":{…}}).
        op.blocks = [op.block];
        delete normalized.block;
      } else if (typeof contentText === 'string') {
        op.blocks = canonicalBlocks(contentText);
      }
    }
    if (op.op === 'insert_blocks' && typeof op.insertBefore === 'string') {
      const at = existing.findIndex((b) => b.id === op.insertBefore);
      if (at === -1) return { ok: false, code: 'malformed_op', message: `No block with id "${op.insertBefore}" exists. Nothing was changed.` };
      op.afterId = at === 0 ? null : existing[at - 1].id;
      normalized.afterId = op.afterId;
    }
    delete normalized.insertBefore;
    if (
      op.op === 'insert_blocks' &&
      op.afterId === undefined &&
      !op.sectionHeadingId &&
      existing.length > 0
    ) {
      // No anchor at all: "add a section" means at the END of the document —
      // the model left the position out (live: "Bættu stuttum kafla aftast …"
      // arrived with no afterId), and the start, above the first chapter, is
      // the one place it almost never means. An explicit `afterId: null` still
      // inserts at the start.
      normalized.afterId = existing[existing.length - 1].id;
    }
    // `content`/`text`/`new_content`/`value` are the generic content aliases a
    // replacement or insertion carries as free text — they are lifted into
    // `block`/`blocks` above and must not leak onto the operation. `text` is a
    // REAL field on `update_checklist_item` and `update_list_item` (the new
    // wording of one item), so it is preserved for those two ops.
    const contentAliasKeys = ['content', 'new_content', 'value'];
    if (op.op !== 'update_checklist_item' && op.op !== 'update_list_item') contentAliasKeys.push('text');
    for (const key of contentAliasKeys) delete normalized[key];
    if (Array.isArray(op.blocks)) {
      const coerced = normalizeModelBlocks(op.blocks, knownRows);
      if (!coerced.ok) return { ok: false, code: 'malformed_op', message: coerced.message + ' Nothing was changed.' };
      normalized.blocks = coerced.blocks;
      if (op.op === 'insert_blocks') {
        // An INSERTED block is new; an id it carries that is already in use is
        // the model's guess (live, Gemini 3.5 Flash: a move written as insert +
        // delete re-used the moved block's id and the whole patch was refused).
        // It gets a fresh id; the patch's own delete still removes the original.
        normalized.blocks = fresh(normalized.blocks as ArtifactBlock[]);
      }
    }
    if (op.op === 'replace_block' && op.block && typeof op.block === 'object') {
      // The replacement keeps the id it replaces; its shape is read like any
      // block. A section (a heading with its body) replaces the block with the
      // heading and inserts the body after it — nothing the model wrote is lost.
      // `blockId` names the block being replaced; an id the model put on the
      // replacement itself is its guess (live: a fresh id there refused the
      // whole site-notes edit). The replacement always takes the target's id.
      const expanded = normalizeModelBlocks([{ ...op.block, id: op.blockId || op.block.id }], knownRows);
      if (!expanded.ok) return { ok: false, code: 'malformed_op', message: expanded.message + ' Nothing was changed.' };
      normalized.block = expanded.blocks[0];
      ops.push(normalized);
      if (expanded.blocks.length > 1) {
        ops.push({ op: 'insert_blocks', afterId: op.blockId, blocks: fresh(expanded.blocks.slice(1)) } as any);
      }
      continue;
    }
    ops.push(normalized);
  }
  // Every structural reference is resolved against the document BEFORE the
  // patch can reach mutation, so an undefined/null/ambiguous name becomes a
  // precise refusal instead of `No block with id "undefined" exists.`
  const resolved = resolveStructuralRefs(ops, existing);
  if (!resolved.ok) return { ok: false, code: 'unresolved_target', message: resolved.message };
  return { ok: true, ops: resolved.ops, rawItems };
}

/**
 * The 3.69.1 entry point, preserved: read + message.
 * New callers that need classification or a repair path use
 * `normalizeArtifactPatch` in `normalize.ts`.
 */
export function normalizeModelOps(
  raw: unknown,
  knownRows: Map<string, string> = new Map(),
  existing: ArtifactBlock[] = []
): { ok: true; ops: ArtifactEditOp[] } | { ok: false; message: string } {
  const read = readModelOps(raw, knownRows, existing);
  return read.ok ? { ok: true, ops: read.ops } : { ok: false, message: read.message };
}

// ── A WHOLE-DOCUMENT payload, converted deterministically (3.79.6 follow-up) ──
//
// The live release failure (Gemini Direct / `gemini-3.1-flash-lite`, the
// certification Attempt 1 on the canonical V01 work product) is the failure mode
// this section closes. Asked to append a section "while keeping all existing
// content", the model sometimes answers with the WHOLE DOCUMENT as its edit
// payload instead of a small patch. Every item is then a block, not an operation,
// so `readModelOps` refuses it as `malformed_op`; the ONE bounded repair is asked
// to convert a bare block list into a patch the model cannot target, and the
// content-preservation fingerprint — comparing a WHOLE-DOCUMENT baseline against
// a small repaired patch — reports `repair_content_changed`. Nothing is written
// and the user is told "converting the structure would have altered the text".
//
// The application already owns the current revision, so an append must never
// require the model to reproduce existing content. When the payload demonstrably
// IS the document plus new blocks, the app converts it itself: it proves every
// existing block is present, in order, unchanged (identity, type, text, source
// references and visual evidence), and emits only `insert_blocks` for the new
// runs. When that proof cannot be made — a changed paragraph, a reordered or
// dropped block, a replaced id — the payload is refused deterministically and NO
// repair is attempted, because a repair cannot see the document and could only
// guess. The repair path is untouched for every other shape.

/** Whitespace-collapsed text — a local copy of `normalize.ts`'s
 * `canonicalizeToken`, which cannot be imported here without a cycle (that
 * module imports this one). */
function collapse(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function sameText(a: unknown, b: unknown): boolean {
  return collapse(a) === collapse(b);
}

function opNameOf(item: any): string {
  const name = [item?.op, item?.operation, item?.action].find((v) => typeof v === 'string' && v.trim());
  if (typeof name === 'string') return name.trim().toLowerCase();
  // An operation name written under `type` when it is NOT a block type
  // ("update_block" — live; `canonicalOpShape` reads it the same way).
  const type = typeof item?.type === 'string' ? item.type.trim().toLowerCase() : '';
  if (type && !BLOCK_TYPE_NAMES.has(type)) return type;
  return '';
}

function isPlainBlockObject(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  return opNameOf(item as any) === '';
}

function isBlockLikeItem(item: unknown): boolean {
  if (typeof item === 'string') return item.trim().length > 0;
  return isPlainBlockObject(item);
}

/**
 * Would the NORMAL patch readers turn this into a real operation? If so it is
 * not a whole-document wrapper and must be left to them — the check defers to
 * `canonicalOpShape`, so every alias it understands (`replace` + a block,
 * `insert_after`, `update_block`, a bare `add`, …) is recognised without a
 * second hand-maintained list.
 */
function isKnownOpName(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const name = opNameOf(item as any);
  if (!name) return false;
  if (REAL_OPS.has(name) || OP_ALIASES[name]) return true;
  const shaped = canonicalOpShape(item) as any;
  return !!shaped && typeof shaped.op === 'string' && REAL_OPS.has(shaped.op);
}

/** Keys a wrapper object may carry the document under (one nesting level). */
const ECHO_BLOCK_KEYS = ['blocks', 'document', 'content', 'body', 'sections', 'elements', 'items', 'children'];

/** The block-array a wrapper object carries under a known key. */
function blockArrayInside(value: unknown): unknown[] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  for (const key of ECHO_BLOCK_KEYS) {
    const v = o[key];
    if (Array.isArray(v) && v.length > 0) return v;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = (v as Record<string, unknown>).blocks;
      if (Array.isArray(nested) && nested.length > 0) return nested;
    }
  }
  if (o.block && typeof o.block === 'object' && !Array.isArray(o.block)) return [o.block];
  return null;
}

/**
 * The block list a payload expresses as the WHOLE DOCUMENT, or null when the
 * payload is not that shape.
 *
 * Shapes read — each evidenced live, or directly derivable from how the app
 * SHOWS a document to the model:
 *   (A) the `ops` array is a bare list of block objects or display strings;
 *   (B) a single wrapper carrying the document under `blocks`/`document`/
 *       `content`/`body`/…, with an operation NAME the app does not recognise
 *       (a REAL operation name is left to the readers above, so a legitimate
 *       `insert_blocks` is never reinterpreted here);
 *   (C) a bare wrapper object with no operation name at all.
 */
export function documentEchoBlockList(raw: unknown): unknown[] | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const name = opNameOf(value as any);
    if (!name || !isKnownOpName(value)) return blockArrayInside(value);
    return null;
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  if (value.length === 1) {
    const only = value[0];
    if (only && typeof only === 'object' && !Array.isArray(only)) {
      const name = opNameOf(only as any);
      const unknown = !name || !isKnownOpName(only);
      if (unknown) {
        const inner = blockArrayInside(only);
        if (inner) return inner;
        if (typeof (only as any).content === 'string' && (only as any).content.trim()) return [(only as any).content];
      }
    }
  }
  if (value.every(isBlockLikeItem)) return value;
  return null;
}

/**
 * A display line (the format `renderBlocksForModel` shows) read back into a
 * block WITH its recovered id.
 *
 * The document is handed to the model as `[blk_…] <display line>`, and models
 * mirror that format back — as display strings, or as `{blockId, content}`
 * records (both recorded live; see `parseModelView`). The general readers drop
 * the id in both cases, which is exactly what made an otherwise faithful echo
 * look like a whole-document REWRITE. The id is recovered here; the CONTENT is
 * still read by the same readers, so nothing is invented.
 */
function displayLineToBlock(text: string, id: string): unknown[] {
  const view = parseModelView(text);
  if (view) return [{ ...view, id }];
  const rest = text.trim();
  const visual = rest.match(/^visual evidence:\s*source:([^\s—]+)(?:\s+—\s+([\s\S]+))?$/i);
  if (visual) {
    return [
      {
        id,
        type: 'visual_evidence',
        sourceType: 'source',
        sourceId: visual[1],
        ...(visual[2] ? { viewLabel: visual[2].trim() } : {}),
      },
    ];
  }
  const link = rest.match(/^link\s+([a-z_]+):([^\s—]+)/i);
  if (link) return [{ id, type: 'entity_reference', entityType: link[1], entityId: link[2] }];
  const source = rest.match(/^source\s+([a-z_]+):([^\s—]+)/i);
  if (source) return [{ id, type: 'source_reference', sourceType: source[1], sourceId: source[2] }];
  if (/^divider$/i.test(rest)) return [{ id, type: 'divider' }];
  const read = blocksFromText(rest);
  if (read.length === 0) return [];
  read[0] = { ...read[0], id };
  return read;
}

function normalizeEchoItem(item: unknown): unknown[] {
  if (typeof item === 'string') {
    const m = item.match(/^\s*\[([^\]\s]+)\]\s*([\s\S]*)$/);
    if (m) return displayLineToBlock(m[2], m[1]);
    return [item];
  }
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const o = item as Record<string, any>;
    if (opNameOf(o) === '' && typeof o.blockId === 'string' && o.blockId.trim() && !o.id) {
      const content = [o.content, o.text, o.value, o.body, o.markdown].find(
        (v) => typeof v === 'string' && v.trim()
      );
      if (typeof content === 'string') return displayLineToBlock(content, o.blockId.trim());
    }
  }
  return [item];
}

/** Recover ids from the display/carried forms, flattening multi-block reads. */
function normalizeEchoItems(items: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const item of items) out.push(...normalizeEchoItem(item));
  return out;
}

/**
 * Is the echoed block an EXACT copy of the document's block?
 *
 * Strict on purpose: identity (`id`), type, text, list/table membership, source
 * references and visual identity must all match. The app-stamped visual fields
 * (`contentSha256` / `imageFormat` / dimensions) are deliberately NOT required —
 * they are written by the application from the resolved bytes and the model was
 * never shown them, so demanding them would refuse every honest echo of a
 * document that contains a photograph.
 */
function sameExistingBlock(doc: any, echo: any, ignoreId = false): boolean {
  if (!doc || !echo || typeof echo !== 'object') return false;
  if (doc.type !== echo.type) return false;
  if (!ignoreId && doc.id !== echo.id) return false;
  switch (doc.type) {
    case 'heading':
      return Number(doc.level) === Number(echo.level) && sameText(doc.text, echo.text);
    case 'paragraph':
      return sameText(doc.text, echo.text);
    case 'callout':
      return doc.tone === echo.tone && sameText(doc.text, echo.text);
    case 'divider':
      return true;
    case 'bullet_list':
    case 'numbered_list':
      return sameListItems(doc.items, echo.items, false);
    case 'checklist':
      return sameListItems(doc.items, echo.items, true);
    case 'table': {
      const docCols = doc.columns;
      const echoCols = echo.columns;
      if (!Array.isArray(docCols) || !Array.isArray(echoCols) || docCols.length !== echoCols.length) return false;
      if (!docCols.every((c: unknown, i: number) => sameText(c, echoCols[i]))) return false;
      const docRows = doc.rows;
      const echoRows = echo.rows;
      if (!Array.isArray(docRows) || !Array.isArray(echoRows) || docRows.length !== echoRows.length) return false;
      return docRows.every((row: any, i: number) => {
        const e = echoRows[i];
        // Row identity (`row_…`) is structural: the stored existing block is
        // copied VERBATIM from the document by `applyArtifactPatch` — the echo's
        // own representation of an existing block is never adopted — so the
        // proof only needs the cells to be unchanged, in order.
        return (
          !!e &&
          Array.isArray(e.cells) &&
          e.cells.length === row.cells.length &&
          row.cells.every((c: unknown, j: number) => sameText(c, e.cells[j]))
        );
      });
    }
    case 'entity_reference':
      return doc.entityType === echo.entityType && doc.entityId === echo.entityId;
    case 'source_reference':
      return doc.sourceType === echo.sourceType && doc.sourceId === echo.sourceId;
    case 'visual_evidence': {
      // The display shows ONE label ("… — <viewLabel or caption>"), so the model
      // may echo it as either field. Compare the combined label: dropping it is a
      // content change and is refused; WHICH field holds it is representation.
      // The app-stamped fields (contentSha256 / format / dimensions) are not
      // model-authored and are deliberately not required of the echo.
      const docLabel = [doc.viewLabel, doc.caption].filter((v: unknown) => String(v ?? '').trim()).join(' — ');
      const echoLabel = [echo.viewLabel, echo.caption].filter((v: unknown) => String(v ?? '').trim()).join(' — ');
      return doc.sourceId === echo.sourceId && sameText(docLabel, echoLabel);
    }
    default:
      return false;
  }
}

function sameListItems(docItems: any, echoItems: any, withChecked: boolean): boolean {
  if (!Array.isArray(docItems) || !Array.isArray(echoItems) || docItems.length !== echoItems.length) return false;
  for (let i = 0; i < docItems.length; i++) {
    const d = docItems[i];
    const e = echoItems[i];
    // Item identity (`itm_…`) is structural for the same reason as a table row:
    // the stored existing block is the DOCUMENT's, verbatim. Content, order and
    // semantic state must match exactly.
    if (!d || !e || !sameText(d.text, e.text)) return false;
    if (withChecked) {
      if ((d.checked === true) !== (e.checked === true)) return false;
      if (!sameText(d.owner ?? '', e.owner ?? '')) return false;
      if (!sameText(d.dueDate ?? '', e.dueDate ?? '')) return false;
    }
  }
  return true;
}

export type DocumentEchoResult = { ok: true; ops: ArtifactEditOp[] } | { ok: false; reason: string };

function echoRefusal(kind: 'order' | 'content' | 'missing' | 'unchanged' | 'unreadable' | 'invalid' | 'collision', detail?: string): string {
  switch (kind) {
    case 'order':
      return 'That payload repeated the document with its blocks in a different order, so it was refused. Nothing was changed.';
    case 'content':
      return 'That payload repeated an existing block with different content, so it was refused. Nothing was changed.';
    case 'missing':
      return 'That payload did not contain every existing block, so it was refused. Nothing was changed.';
    case 'unreadable':
      return 'That payload contained a new block the app could not read, so it was refused. Nothing was changed.';
    case 'unchanged':
      return 'That payload repeated the document with no new blocks, so there was nothing to insert. Nothing was changed.';
    case 'collision':
      return 'That payload reused an existing block id for new content, so it was refused. Nothing was changed.';
    case 'invalid':
    default:
      return `The inserted blocks were invalid${detail ? `: ${detail}` : ''}. Nothing was changed.`;
  }
}

/**
 * Interpret a whole-document payload as the insertion(s) it expresses.
 *
 * Returns `null` when the payload is not a document echo (so the existing
 * readers/repair path runs unchanged), a success with the `insert_blocks` ops
 * when preservation is PROVED, or a refusal reason when it is demonstrably an
 * echo that cannot be proved safe.
 */
export function wholeDocumentEchoToOps(
  raw: unknown,
  existing: ArtifactBlock[],
  knownRows: Map<string, string> = new Map()
): DocumentEchoResult | null {
  if (!existing || existing.length === 0) return null;
  const list = documentEchoBlockList(raw);
  if (!list) return null;

  const read = readModelBlocks(normalizeEchoItems(list), knownRows);
  if (!read.ok) return null;
  const echo = read.candidates;
  if (echo.length === 0) return null;

  const docIndex = new Map<string, number>();
  existing.forEach((b, i) => docIndex.set(b.id, i));

  // Only divert a payload that demonstrably refers to THIS document. A blocks
  // payload sharing no id with the document is normally not an echo — but a
  // model that reproduces the document WITHOUT its `[id]` markers is a real,
  // observed shape (the live "converting the structure would have altered the
  // text" refusal: the reader assigned every block a fresh id, so no id matched
  // and the one bounded repair was asked to reassemble a document it could not
  // see). When the payload is LONGER than the document and its LEADING blocks are
  // content-identical, in order, the remainder is new content: an append the app
  // can convert deterministically, with no repair. Anything else (a changed or
  // reordered leading block, a shorter payload) stays on the readers/repair path
  // exactly as before — this only ever ADDS a safe conversion.
  const looksLikeEcho = echo.some((b) => !!b && typeof b === 'object' && docIndex.has((b as any).id));
  if (!looksLikeEcho) {
    if (echo.length <= existing.length) return null;
    const leading = echo.slice(0, existing.length);
    const leadingMatches = leading.every((b, i) => sameExistingBlock(existing[i], b, true));
    if (!leadingMatches) return null;
    const tail = echo.slice(existing.length) as ArtifactBlock[];
    if (tail.some((b) => docIndex.has(b.id))) return { ok: false, reason: echoRefusal('collision') };
    const tailIssues = validateBlocks(tail);
    if (tailIssues.length > 0) return { ok: false, reason: echoRefusal('invalid', tailIssues[0].message) };
    return {
      ok: true,
      ops: [{ op: 'insert_blocks', afterId: existing[existing.length - 1].id, blocks: tail }],
    };
  }

  const runs: Array<{ afterId: string | null; blocks: ArtifactBlock[] }> = [];
  let current: ArtifactBlock[] | null = null;
  let expected = 0;

  // Presence first, so a dropped block is reported as MISSING rather than as an
  // order discontinuity (both refuse; the reason should be true).
  const seenDoc = new Set<number>();
  for (const block of echo) {
    if (!block || typeof block !== 'object') continue;
    const idx = docIndex.get((block as any).id);
    if (idx === undefined) continue;
    if (seenDoc.has(idx)) return { ok: false, reason: echoRefusal('order') };
    seenDoc.add(idx);
  }
  if (seenDoc.size !== existing.length) return { ok: false, reason: echoRefusal('missing') };

  for (const block of echo) {
    const idx = block && typeof block === 'object' ? docIndex.get((block as any).id) : undefined;
    if (idx !== undefined) {
      if (idx !== expected) return { ok: false, reason: echoRefusal('order') };
      if (!sameExistingBlock(existing[idx], block)) return { ok: false, reason: echoRefusal('content') };
      current = null;
      expected = idx + 1;
      continue;
    }
    if (!block || typeof block !== 'object') return { ok: false, reason: echoRefusal('unreadable') };
    if (!current) {
      // A run of new blocks sits after the last existing block seen (or at the
      // head, when nothing has been seen yet).
      const afterId = expected === 0 ? null : existing[expected - 1].id;
      current = [];
      runs.push({ afterId, blocks: current });
    }
    current.push(block as ArtifactBlock);
  }

  if (runs.length === 0) return { ok: false, reason: echoRefusal('unchanged') };
  if (expected !== existing.length) return { ok: false, reason: echoRefusal('missing') };

  const inserted = runs.flatMap((run) => run.blocks);
  if (inserted.some((b) => docIndex.has(b.id))) return { ok: false, reason: echoRefusal('collision') };
  const issues = validateBlocks(inserted);
  if (issues.length > 0) return { ok: false, reason: echoRefusal('invalid', issues[0].message) };

  const ops: ArtifactEditOp[] = runs.map((run) => ({ op: 'insert_blocks', afterId: run.afterId, blocks: run.blocks }));
  return { ok: true, ops };
}
