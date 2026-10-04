/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0H: PROJECT_STATE IS NOT RAW AMBIENT CONTEXT.
 *
 * FROZEN FUTURE CONTRACT (architecture §21, Corrections 10 & 11):
 *   `PROJECT_STATE` is a derived, classified view/document. It may only reach a
 *   model through classified retrieval/context — never as raw ambient
 *   injection. When model-generated it carries
 *   `model_narrative` / `model_interpretation` / `inferred` / `[model-generated]`
 *   and `manifestEligible = false`. Legacy items with insufficient provenance
 *   stay `unknown`.
 *
 * CURRENT v3.79.18 BEHAVIOUR (the defect):
 *   `EnhancedChatPanel` calls `digestService.getProjectStateContent(documents)`
 *   and interpolates the RAW text into the prompt under
 *   `[PROJECT MEMORY — auto-injected, do not reference as a "document"]`.
 *
 * The second test documents the raw, UNCLASSIFIED extractor the panel relies on;
 * the first encodes the FUTURE contract and is RED today.
 *
 * Expected green phase: Phase 6 (architecture §31).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestService } from '../lib/digestService';

const ENHANCED_CHAT_PANEL = join(
  process.cwd(),
  'src',
  'renderer',
  'components',
  'notebook',
  'EnhancedChatPanel.tsx'
);

describe('PROJECT_STATE is not raw ambient context (RED — Phase 6)', () => {
  it('the Notebook panel does not inject raw PROJECT_STATE as ambient project memory', () => {
    const src = readFileSync(ENHANCED_CHAT_PANEL, 'utf8');

    expect(
      src,
      'raw ambient PROJECT_STATE injection is still present in EnhancedChatPanel'
    ).not.toContain('auto-injected');
    expect(src).not.toContain('[PROJECT MEMORY');
  });

  it('current behaviour: the raw extractor returns UNCLASSIFIED PROJECT_STATE text', () => {
    const content = digestService.getProjectStateContent([
      {
        id: 'doc-project-state',
        name: 'PROJECT_STATE.md',
        type: 'project_state',
        content: '# PROJECT STATE\nStaðan er góð: 12 verkefni, 3 á eftir.',
        metadata: { isProjectState: true },
      } as any,
    ]);

    expect(content).toContain('Staðan er góð');
    // No Stage-5 classification travels with it — it is raw model narrative.
    expect(content).not.toContain('[model-generated]');
    expect(content).not.toContain('[class:model_narrative]');
    expect(content).not.toContain('[basis:model_interpretation]');
  });
});
