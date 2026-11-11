/**
 * 3.78.1 — a document-context turn that ASKS FOR A WRITE stays tool-capable.
 *
 * Reported live (first construction pilot): two Notebook images selected, an
 * explicit "Create a NEW WORK PRODUCT / ARTIFACT … Actually CREATE the Work
 * Product Artifact", and Atlas answered "✓ Analysis complete — results shown in
 * results panel." with no Artifact. Two layers forbade the very call the
 * capability router had decided on:
 *
 *   • the Notebook prompt said "Do NOT use action blocks or tool calls", and
 *   • the heavy cloud branch appended "Do NOT use show_result or action blocks".
 *
 * These tests pin the decisions and the wiring. The behavioural proof (a real
 * Artifact created from a document turn) is the native/live journey; this file
 * is what fails the moment the read-only road is re-opened for a write turn.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  claimWriteFamilyFor,
  documentWriteInstruction,
  isDocumentWriteCapability,
  notebookSourceManifestEntries,
  renderNotebookSourceIdsForPrompt,
  rewriteReadOnlyDocumentInstruction,
  DOCUMENT_WRITE_INSTRUCTION_CLOUD,
  DOCUMENT_WRITE_INSTRUCTION_LOCAL,
} from '../lib/atlasRuntime/documentWriteTurn';

describe('which document turns are WRITE turns', () => {
  it('create / edit / publish artifact and tasks-from-document', () => {
    for (const target of ['create_artifact', 'edit_artifact', 'publish_artifact']) {
      expect(isDocumentWriteCapability({ target })).toBe(true);
    }
    expect(isDocumentWriteCapability({ target: 'create_canonical_records', tasksFromDocument: true })).toBe(true);
  });

  it('read-only targets stay read-only', () => {
    expect(isDocumentWriteCapability({ target: 'review_source_material' })).toBe(false);
    expect(isDocumentWriteCapability({ target: 'answer_in_chat' })).toBe(false);
    expect(isDocumentWriteCapability({ target: 'search_project_knowledge' })).toBe(false);
    expect(isDocumentWriteCapability(null)).toBe(false);
  });

  it('the correction family follows the artifact targets only', () => {
    expect(claimWriteFamilyFor({ target: 'create_artifact' })).toBe('artifact');
    expect(claimWriteFamilyFor({ target: 'edit_artifact' })).toBe('artifact');
    expect(claimWriteFamilyFor({ target: 'publish_artifact' })).toBe('artifact');
    expect(claimWriteFamilyFor({ target: 'update_canonical_records' })).toBe('register');
    expect(claimWriteFamilyFor({ target: 'create_canonical_records', tasksFromDocument: true })).toBe(
      'register'
    );
  });
});

describe('the read-only instruction is replaced, never supplemented', () => {
  const DOC_ANALYSIS_TAIL =
    '[DOCUMENT ANALYSIS MODE]\nDocuments provided (2): a.png, b.png\n\n' +
    '[DOCUMENT: a.png]\nDuctwork and trays.\n\n---\n\nUser question: Create the Artifact.\n\n' +
    'Produce a thorough, source-grounded analysis, then call show_result with the complete Markdown output.';

  const MAP_REDUCE_TAIL =
    '[DOCUMENT ANALYSIS MODE]\nSynthesize the document extractions below.\n\n' +
    'User question: Create the Artifact.\n\n' +
    'OUTPUT FORMAT (CRITICAL): Wrap your ENTIRE analysis in these XML tags:\n<RESULT>\n' +
    '[your full markdown analysis here]\n</RESULT>\n' +
    'Do NOT use action blocks or tool calls. Use ONLY the <RESULT> XML tags above.';

  it('the journey-2 tail is replaced by the create instruction', () => {
    const messages = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'older turn' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: DOC_ANALYSIS_TAIL },
    ];
    const out = rewriteReadOnlyDocumentInstruction(messages, 'cloud', { target: 'create_artifact' });
    const rewritten = out[3].content;
    expect(rewritten).toContain('create_artifact');
    expect(rewritten).toContain(DOCUMENT_WRITE_INSTRUCTION_CLOUD.trim().slice(0, 40));
    // The prohibition must be GONE — both together is the defect.
    expect(rewritten).not.toContain('call show_result');
    // History is untouched.
    expect(out[1].content).toBe('older turn');
    expect(out[0].content).toBe('system');
  });

  it('the map-reduce tail is replaced the same way', () => {
    const out = rewriteReadOnlyDocumentInstruction(
      [{ role: 'user', content: MAP_REDUCE_TAIL }],
      'cloud',
      { target: 'create_artifact' }
    );
    expect(out[0].content).not.toContain('Do NOT use action blocks');
    expect(out[0].content).not.toContain('<RESULT>');
    expect(out[0].content).toContain('create_artifact');
  });

  it('an explicit Local stack is told the truth, not given a tool it does not have', () => {
    const out = rewriteReadOnlyDocumentInstruction(
      [{ role: 'user', content: MAP_REDUCE_TAIL }],
      'local',
      { target: 'create_artifact' }
    );
    expect(out[0].content).toContain(DOCUMENT_WRITE_INSTRUCTION_LOCAL.trim().slice(0, 40));
    expect(out[0].content).toContain('LOCAL MODEL CANNOT AUTHOR');
    expect(out[0].content).not.toContain('create_artifact`');
  });

  it('leaves a message with no read-only instruction exactly as it was', () => {
    const messages = [{ role: 'user', content: 'Búðu til framkvæmdaáætlun.' }];
    expect(
      rewriteReadOnlyDocumentInstruction(messages, 'cloud', { target: 'create_artifact' })
    ).toBe(messages);
  });

  // 3.78.1 independent review: the instruction follows the CAPABILITY. The
  // first version planted the create instruction for every document write, so
  // an edit turn was told to create a duplicate document (refused, edit undone)
  // and a tasks-from-document turn was told to create an artifact instead of
  // the tasks — which the envelope ALLOWS, so the wrong write could land.
  it('an EDIT turn is told to edit, never to create a second document', () => {
    const cloud = documentWriteInstruction({ target: 'edit_artifact' }, 'cloud');
    expect(cloud).toContain('`edit_artifact`');
    expect(cloud).not.toContain('calls `create_artifact`');
    expect(cloud).toMatch(/never\s+edit a different document/);
    // Edit is not in the local catalogue — the honest note, not the tool.
    const local = documentWriteInstruction({ target: 'edit_artifact' }, 'local');
    expect(local).toBe(DOCUMENT_WRITE_INSTRUCTION_LOCAL);
  });

  it('a PUBLISH turn is told to publish, never to create', () => {
    const cloud = documentWriteInstruction({ target: 'publish_artifact' }, 'cloud');
    expect(cloud).toContain('`publish_artifact`');
    expect(cloud).not.toContain('calls `create_artifact`');
    expect(documentWriteInstruction({ target: 'publish_artifact' }, 'local')).toBe(
      DOCUMENT_WRITE_INSTRUCTION_LOCAL
    );
  });

  it('a tasks-from-document turn is told the tasks tool — on BOTH runtimes', () => {
    // `create_artifact_tasks` is in the LOCAL catalogue, so an explicit Local
    // stack must not be told "the local model cannot author".
    for (const runtime of ['cloud', 'local'] as const) {
      const instruction = documentWriteInstruction(
        { target: 'create_canonical_records', tasksFromDocument: true },
        runtime
      );
      expect(instruction).toContain('`create_artifact_tasks`');
      expect(instruction).not.toContain('LOCAL MODEL CANNOT AUTHOR');
    }
  });

  it('an explicit image request rides the create instruction with the block shape (3.79.0)', () => {
    const instruction = documentWriteInstruction(
      { target: 'create_artifact', visualInclusion: 'explicit_include' },
      'cloud'
    );
    expect(instruction).toContain('`create_artifact`');
    expect(instruction).toContain('visual_evidence');
    expect(instruction).toContain('sourceType');
    expect(instruction).toContain('sourceId');
    expect(instruction).toMatch(/exactly as written/i);
    expect(instruction).toMatch(/never put a file name, path or url/i);
  });

  it('a text-only request forbids image blocks and adds nothing else', () => {
    const instruction = documentWriteInstruction(
      { target: 'create_artifact', visualInclusion: 'explicit_exclude' },
      'cloud'
    );
    expect(instruction).toMatch(/do NOT add `visual_evidence` blocks/i);
    expect(instruction).not.toMatch(/THE REQUEST ASKS FOR THE SOURCE IMAGES/);
  });

  it('an ordinary document turn carries neither clause', () => {
    const instruction = documentWriteInstruction({ target: 'create_artifact' }, 'cloud');
    expect(instruction).not.toContain('visual_evidence');
  });
});

/**
 * 3.79.23 — the write channel follows the EFFECTIVE ROUTE, not the mode. On a
 * route whose live metadata says provider-native tool calling is supported, the
 * document-write instruction must name the TOOL; the textual action block is the
 * fallback for every other route and must not be presented as preferred where
 * native calling is enabled. These are what failed the ambiguity live.
 */
describe('the write mechanism follows the EFFECTIVE ROUTE (3.79.23)', () => {
  it('a native-capable route is told to CALL the tool — never to prefer the action block', () => {
    for (const target of ['create_artifact', 'edit_artifact', 'publish_artifact'] as const) {
      const native = documentWriteInstruction({ target }, 'cloud', true);
      expect(native).toContain(`\`${target}\``);
      expect(native).not.toMatch(/action block/i);
      const textual = documentWriteInstruction({ target }, 'cloud', false);
      expect(textual).toMatch(/action block/i);
    }
  });

  it('the tasks-from-document instruction is route-aware too', () => {
    const tasks = { target: 'create_canonical_records', tasksFromDocument: true };
    expect(documentWriteInstruction(tasks, 'cloud', true)).toContain('`create_artifact_tasks`');
    expect(documentWriteInstruction(tasks, 'cloud', true)).not.toMatch(/action block/i);
    expect(documentWriteInstruction(tasks, 'cloud', false)).toMatch(/action block/i);
  });

  it('the textual default is unchanged — the exported cloud constant leads it', () => {
    expect(documentWriteInstruction({ target: 'create_artifact' }, 'cloud')).toContain(
      DOCUMENT_WRITE_INSTRUCTION_CLOUD.trim().slice(0, 40)
    );
  });

  it('the local route is untouched on either route capability (honest limitation)', () => {
    expect(documentWriteInstruction({ target: 'edit_artifact' }, 'local', false)).toBe(DOCUMENT_WRITE_INSTRUCTION_LOCAL);
    expect(documentWriteInstruction({ target: 'edit_artifact' }, 'local', true)).toBe(DOCUMENT_WRITE_INSTRUCTION_LOCAL);
  });

  it('rewriteReadOnlyDocumentInstruction carries the route into the rewritten turn', () => {
    const messages = [
      { role: 'user', content: 'Do NOT use action blocks or tool calls. Use ONLY the <RESULT> XML tags above.' },
    ];
    const native = rewriteReadOnlyDocumentInstruction(messages, 'cloud', { target: 'edit_artifact' }, true);
    expect(native[0].content).toContain('`edit_artifact`');
    expect(native[0].content).not.toMatch(/action block/i);
    const textual = rewriteReadOnlyDocumentInstruction(messages, 'cloud', { target: 'edit_artifact' }, false);
    expect(textual[0].content).toMatch(/action block/i);
  });
});

describe('notebook sources become provenance, not authority', () => {
  it('maps the documents really shown, deduped, with labels', () => {
    const entries = notebookSourceManifestEntries([
      { id: 'doc-1', name: 'Léttur veggur (Vestur).png', type: 'image/png' },
      { id: 'doc-1', name: 'duplicate', type: 'image/png' },
      { id: '', name: 'no id' },
      { name: 'no id either' },
      null,
    ]);
    expect(entries).toEqual([
      // `source` is the app's entity vocabulary for a notebook document
      // (`ARTIFACT_ENTITY_TYPES`); anything else is refused by Rust at write time.
      { sourceType: 'source', sourceId: 'doc-1', label: 'Léttur veggur (Vestur).png', note: 'notebook source supplied to this turn' },
    ]);
    expect(notebookSourceManifestEntries(undefined)).toEqual([]);
    expect(notebookSourceManifestEntries('nope')).toEqual([]);
  });
});

describe('the ids of the documents the turn was built from are given to the model (3.79.0)', () => {
  it('renders each document id next to the name it can already see', () => {
    const text = renderNotebookSourceIdsForPrompt([
      { id: 'doc-west', name: 'Léttur veggur (Vestur) sem á að rífa.png' },
      { id: 'doc-east', name: 'Léttur veggur (austur) sem á að rífa.png' },
    ]);
    expect(text).toContain('sourceId: doc-west');
    expect(text).toContain('sourceId: doc-east');
    expect(text).toContain('Léttur veggur (Vestur) sem á að rífa.png');
    // The model is told the block shapes, and told to use the id, never the name.
    expect(text).toContain('visual_evidence');
    expect(text).toContain('source_reference');
    expect(text).toMatch(/never the name/i);
  });

  it('adds nothing when the turn was built from no documents', () => {
    expect(renderNotebookSourceIdsForPrompt(undefined)).toBe('');
    expect(renderNotebookSourceIdsForPrompt([])).toBe('');
    expect(renderNotebookSourceIdsForPrompt([{ name: 'no id' }])).toBe('');
  });

  it('agentController appends it on a document-authoring turn (source wiring)', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');
    expect(src).toContain('renderNotebookSourceIdsForPrompt(sourceDocuments)');
  });
});

describe('agentController wires the decisions, and gates the read-only road', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');

  it('the heavy <RESULT> instruction is off for a document write turn', () => {
    expect(src).toMatch(/const isHeavyTier = hasInlineDocContext && useCloud && !documentWriteTurn;/);
  });

  it('the Results-panel substitution cannot fire for a document write turn', () => {
    const gate = src.slice(src.indexOf('if (!showResultCalled && hasInlineDocContext'), src.indexOf('if (!showResultCalled && hasInlineDocContext') + 120);
    expect(gate).toContain('&& !documentWriteTurn');
  });

  it('every provider call receives the prepared messages', () => {
    expect(src).not.toMatch(/buildCloudMessages\(chatMessages/);
    // 3.79.23: three stream/fallback calls plus the NATIVE tool-result
    // continuation, which also builds from `preparedMessages` (never chatMessages).
    expect(src.match(/buildCloudMessages\(preparedMessages/g)?.length).toBe(4);
    expect(src).toContain('streamChatResponse(\n          preparedMessages');
    // 3.78.1 review: the instruction is chosen from THIS turn's capability.
    // 3.79.23: the write MECHANISM is also chosen from the effective route —
    // native-capable gets the tool, textual keeps the action block.
    expect(src).toContain('rewriteReadOnlyDocumentInstruction(chatMessages, useCloud ? \'cloud\' : \'local\', capability, nativeToolsEnabled)');
  });

  it('the capability line already told the model to create — and now the turn can', () => {
    expect(src).toContain('isDocumentWriteCapability(capability)');
  });

  it('the correction family is passed to the shared verifier that owns all three notices', () => {
    // A READ-ONLY turn (including a project analysis) must never be corrected
    // with the register family's "tell me which row" wording.
    expect(src).toContain("turnIntent.verb === 'write'");
    expect(src).toContain('claimWriteFamilyFor(capability)');
    expect(src).toContain("('read_only' as const)");
    // Stage 4: the three notices moved to the ONE shared mapping
    // (`atlasRuntime/claimVerification`); agentController passes the family in.
    expect(src).toMatch(/correctionNotesFor\(\s*claim,\s*turnIntent\.language,\s*executedToolCalls\.length > 0,\s*claimWriteFamily\s*\)/);
    const shared = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'atlasRuntime', 'claimVerification.ts'), 'utf8');
    expect(shared).toContain('unattemptedWriteNotice(language, family)');
    expect(shared).toContain('unfulfilledIntentNotice(language, toolsRan, family)');
    expect(shared).toContain('fabricationNotice(language, toolsRan, family)');
  });

  it('notebook sources reach the artifact manifest through one mapper', () => {
    expect(src).toContain('notebookSourceManifestEntries(sourceDocuments)');
  });
});

describe('the dormant routedChat surface derives the write family (Telegram does not use routedChat)', () => {
  it('routedChat derives it from the capability router and passes it to the shared verifier', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'routedChat.ts'), 'utf8');
    expect(src).toContain('claimWriteFamilyFor(routeCapability(prompt, intent))');
    // Stage 4: the family is passed to the ONE shared verifier, which owns the
    // notice wording for every surface.
    expect(src).toMatch(/claimCorrection\(\s*\{[\s\S]*?\},\s*family\s*\)/);
  });
});
