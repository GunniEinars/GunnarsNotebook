/**
 * v3.79.23 — the NATIVE ARTIFACT / DOCUMENT tool path.
 *
 * The final Luna qualification failed on the artifact path because the capability
 * runner measured it through the textual ```action protocol only. Production is
 * capability-driven: a route whose LIVE metadata supports provider-native tools
 * is sent the authorized schemas, and a DOCUMENT/WORK-PRODUCT turn is narrowed to
 * the artifact tools and the reads the artifact contract names
 * (`selectDocumentTools`) rather than the whole catalogue. Both channels converge
 * on the SAME pure normalization/validation/repair pipeline; there is no second
 * executor and no Luna-specific branch.
 *
 * This file pins the PRODUCTION decision (targeted selection + capability gate);
 * the runner parity is pinned in `atlasCapabilityHybrid.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DOCUMENT_TOOL_NAMES,
  selectDocumentTools,
  selectTools,
} from '../lib/atlasRuntime/toolSelection';
import { getChatTools } from '../lib/toolSchemas';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { deriveTurnMutationPolicy } from '../lib/atlasRuntime/turnPolicy';
import type { ToolSchema } from '../lib/toolSchemas';

const LIB = join(__dirname, '..', 'lib');
const read = (f: string) => readFileSync(join(LIB, f), 'utf8');

const byName = (tools: ToolSchema[]) => tools.map((t) => t.function.name);

const CREATE_USER = 'Búðu til framkvæmdaáætlun fyrir verkefnið. Notaðu create_artifact.';
const EDIT_USER = 'Breyttu texta blokkarinnar p_intro í „nýr texti". Notaðu edit_artifact.';

function selectionFor(user: string): string[] {
  const intent = classifyTurn(user);
  return byName(
    selectTools({
      target: 'cloud',
      intent,
      available: getChatTools(),
      mutationPolicy: deriveTurnMutationPolicy(user, intent),
    }).tools,
  );
}

describe('selectDocumentTools — the targeted document/artifact tool set', () => {
  it('keeps only the document tools, including both artifact writes', () => {
    const kept = byName(selectDocumentTools(getChatTools()));
    expect(kept).toContain('create_artifact');
    expect(kept).toContain('edit_artifact');
    expect(kept).toContain('read_artifact');
    expect(kept).toContain('list_artifacts');
    // Everything kept is inside the declared set.
    for (const name of kept) expect(DOCUMENT_TOOL_NAMES).toContain(name);
    // It is a genuine narrowing of the full catalogue.
    expect(kept.length).toBeLessThan(getChatTools().length);
  });

  it('can only NARROW — a write-kind constraint removing create_artifact is preserved', () => {
    const intent = classifyTurn(EDIT_USER);
    const authorized = selectTools({
      target: 'cloud',
      intent,
      available: getChatTools(),
      mutationPolicy: deriveTurnMutationPolicy(EDIT_USER, intent),
    }).tools;
    const kept = byName(selectDocumentTools(authorized));
    // An update turn is never offered create_artifact, and the narrowing does
    // not re-grant it.
    expect(kept).not.toContain('create_artifact');
    expect(kept).toContain('edit_artifact');
  });

  it('returns the empty input unchanged (never invents tools)', () => {
    expect(selectDocumentTools([])).toEqual([]);
  });
});

describe('the document turn selection is production-faithful', () => {
  it('a create-artifact turn authorizes create_artifact before narrowing', () => {
    expect(selectionFor(CREATE_USER)).toContain('create_artifact');
  });

  it('the narrowed create turn contains create_artifact and no other-register write', () => {
    const intent = classifyTurn(CREATE_USER);
    const authorized = selectTools({
      target: 'cloud',
      intent,
      available: getChatTools(),
      mutationPolicy: deriveTurnMutationPolicy(CREATE_USER, intent),
    }).tools;
    const kept = byName(selectDocumentTools(authorized));
    expect(kept).toContain('create_artifact');
    expect(kept).not.toContain('create_task');
    expect(kept).not.toContain('create_rfi');
  });

  it('an edit turn authorizes edit_artifact and the reads needed to name block ids', () => {
    const intent = classifyTurn(EDIT_USER);
    const authorized = selectTools({
      target: 'cloud',
      intent,
      available: getChatTools(),
      mutationPolicy: deriveTurnMutationPolicy(EDIT_USER, intent),
    }).tools;
    const kept = byName(selectDocumentTools(authorized));
    expect(kept).toContain('edit_artifact');
    expect(kept).toContain('read_artifact');
    expect(kept).toContain('list_artifacts');
  });
});

describe('agentController wires the native artifact path, capability-driven', () => {
  const src = read('agentController.ts');

  it('enables native tools for a document WRITE turn, excluding only the heavy <RESULT> road', () => {
    expect(src).toContain('const heavyDocAnalysisTurn = hasInlineDocContext && !documentWriteTurn;');
    expect(src).toContain('const documentCapabilityTurn = isDocumentWriteCapability(capability) && !fileWorkWrite;');
    // The pre-3.79.23 blanket exclusion of every document turn is gone.
    expect(src).not.toContain('nativeRouteCapability === \'supported\' && !hasInlineDocContext');
  });

  it('narrows a PURE document turn to the targeted document tools, on top of the authorized set', () => {
    expect(src).toContain('const pureDocumentTurn = documentCapabilityTurn && (capability.canonicalAsks?.length ?? 0) === 0;');
    expect(src).toContain('const cloudNativeTools: ToolSchema[] = pureDocumentTurn');
    expect(src).toContain('? selectDocumentTools(authorizedCloudTools)');
    expect(src).toContain(': authorizedCloudTools;');
  });

  it('never hardcodes a model — capability is read from the route', () => {
    expect(src).not.toContain('gpt-6-luna');
    expect(src).not.toContain('openai/gpt-6');
    // No `model === '…'` branch: capability is never assumed from a name.
    expect(src).not.toMatch(/model\s*===\s*['"`]/);
  });
});

describe('the shared tool-name gate covers every document tool', () => {
  it('every DOCUMENT_TOOL_NAME is a real advertised tool', () => {
    const advertised = new Set(byName(getChatTools()));
    for (const name of DOCUMENT_TOOL_NAMES) expect(advertised.has(name)).toBe(true);
  });
});
