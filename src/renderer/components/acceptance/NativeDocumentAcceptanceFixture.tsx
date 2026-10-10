/**
 * Native document acceptance fixture (Checkpoint 2b-3B0-N3A).
 *
 * A MODEL-FREE, acceptance-only surface that exercises the REAL production
 * document "Save as file" path:
 *
 *   this fixture  →  the REAL `ResultPanel`  →  the REAL `toolExecutor`
 *   →  the one-shot bounded user-click authority  →  `knowledgebase:generateDocument`
 *   →  the REAL Rust `knowledgebase_generate_document`  →  the OS Save dialog.
 *
 * It deliberately does NOT reimplement any of that: it seeds deterministic
 * synthetic content into the existing result store and renders the existing
 * `ResultPanel`, so the genuine user-click authority and the nested Rust `data`
 * contract are exactly the production ones. The human operator performs the save
 * through the actual operating-system dialog; nothing here writes a file by
 * itself.
 *
 * SAFETY
 *   • Rendered by `App` ONLY after the native `acceptance_mode_status` resolves to
 *     the fully validated ACCEPTANCE state; it also refuses to render its panel
 *     for any other state (defence in depth).
 *   • No model/provider call, no warm-up, no watcher, no autonomous agent, no
 *     project data, no database read: it touches only an in-memory UI store.
 *   • No automatic write: mounting the fixture generates nothing; a save happens
 *     only on a real operator click in the OS dialog.
 */

import React from 'react';
import { ResultPanel } from '../notebook/ResultPanel';
import { useNotebookResultStore } from '../../store/useNotebookResultStore';
import { getAcceptanceModeState, type AcceptanceModeState } from '../../lib/acceptanceMode';

/** A fixed, unmistakably synthetic notebook id — never a real knowledge base. */
export const ACCEPTANCE_FIXTURE_KB_ID = 'acceptance-fixture-kb';

/** The deterministic synthetic document title (Icelandic, clearly a test). */
export const ACCEPTANCE_FIXTURE_TITLE = 'ACCEPTANCE PRÓF — gerviskjal (ekki raunverulegt)';

/**
 * The deterministic synthetic document body. Pure data — the fixture never asks
 * a model to produce it.
 */
export const ACCEPTANCE_FIXTURE_CONTENT = [
  '## ACCEPTANCE PRÓF',
  '',
  'Þetta er tilbúið gervigagn. Það prófar aðeins „Vista sem skrá“ flæðið í',
  'gegnum raunverulega ResultPanel og raunverulega native Save-gluggann.',
  '',
  '- Ekkert Atlas-líkan er ræst.',
  '- Engin verkefnagögn eru lesin.',
  '- Engin skrá er skrifuð án þess að stjórnandi velji hana sjálfur.',
  '',
  'Veldu „Vista sem skrá“ og vistaðu í samþykkt tímabundið prófsvæði undir',
  'einangruðu acceptance-rótinni. Hætta við gluggann er skráð sem EKKI FRAMKVÆMT.',
].join('\n');

/**
 * The ONE eligibility predicate: the fixture may render only in the fully
 * validated ACCEPTANCE state. Exported so the gate is unit-testable and so no
 * other state can activate it.
 */
export function acceptanceFixtureEligible(state: AcceptanceModeState): boolean {
  return state === 'ACCEPTANCE';
}

const frameStyle: React.CSSProperties = {
  minHeight: '100vh',
  padding: '16px',
  // N3B-2B2C: theme TOKENS, never forced colors. The ACCEPTANCE branch in `App`
  // returns BEFORE `ThemeProvider` mounts, so the document is at its `:root`
  // (light) palette on this path. The REAL `ResultPanel` styles itself with
  // theme tokens (`text-foreground`, `bg-muted`, `bg-background`); a hard-coded
  // dark frame therefore rendered dark-on-dark text in the panel. Using the SAME
  // tokens keeps the fixture frame and the embedded production panel consistent
  // in BOTH light and dark themes.
  background: 'hsl(var(--background))',
  color: 'hsl(var(--foreground))',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

const bannerStyle: React.CSSProperties = {
  // A destructive-token BORDER supplies the warning affordance; the text uses
  // the foreground token so it has maximum contrast in either theme (a coloured
  // text token would fail contrast in one of the two palettes).
  border: '2px solid hsl(var(--destructive))',
  borderRadius: '8px',
  padding: '12px 16px',
  marginBottom: '16px',
  background: 'hsl(var(--muted))',
  color: 'hsl(var(--foreground))',
};

/**
 * The acceptance fixture. Renders nothing effectful when it is not eligible.
 */
export const NativeDocumentAcceptanceFixture: React.FC = () => {
  const state = getAcceptanceModeState();
  const eligible = acceptanceFixtureEligible(state);
  const seeded = React.useRef(false);

  // Seed the deterministic synthetic result exactly once, and only in the
  // trusted ACCEPTANCE state. This is an in-memory store write — not a file
  // write and not an automatic document generation.
  React.useEffect(() => {
    if (!eligible || seeded.current) return;
    seeded.current = true;
    useNotebookResultStore
      .getState()
      .setResult(ACCEPTANCE_FIXTURE_TITLE, ACCEPTANCE_FIXTURE_CONTENT);
  }, [eligible]);

  if (!eligible) {
    // Unreachable from `App` (which mounts this only for ACCEPTANCE), but a
    // second, independent refusal so the fixture can never render its panel for
    // NORMAL / UNRESOLVED / FAILED if it were mounted by mistake.
    return (
      <div data-acceptance-fixture="refused" role="alert" style={frameStyle}>
        <div style={bannerStyle}>
          <strong>ACCEPTANCE FIXTURE REFUSED</strong>
          <div style={{ marginTop: 8 }}>
            Þessi prófun má aðeins keyra í staðfestu ACCEPTANCE ástandi. Núverandi
            ástand: {state}. Ekkert er ræst og ekkert er skrifað.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-acceptance-fixture="active" style={frameStyle}>
      <div data-acceptance-indicator="native-document-save" style={bannerStyle}>
        <div style={{ fontSize: 16, fontWeight: 700, color: 'hsl(var(--foreground))' }}>
          ⚠ ACCEPTANCE PRÓF — EINGÖNGU PRÓFUN
        </div>
        <div style={{ marginTop: 8, lineHeight: 1.5 }}>
          Þetta er einangrað acceptance-keyrsla. Ekkert Atlas-líkan, engin
          verkefnagögn og engin þjónustusamtenging er virk. Prófið nær í
          raunverulega <code>ResultPanel</code> og raunverulega native{' '}
          <code>knowledgebase_generate_document</code> gegnum raunverulega
          notendasmellheimild.
        </div>
        <div style={{ marginTop: 8, lineHeight: 1.5 }}>
          Notaðu <strong>„Vista sem skrá“</strong> hér að neðan og vistaðu í
          samþykkt tímabundið prófsvæði. Hætta við í glugganum er skráð sem EKKI
          FRAMKVÆMT — ekkert er þá skrifað.
        </div>
      </div>
      <ResultPanel knowledgeBaseId={ACCEPTANCE_FIXTURE_KB_ID} />
    </div>
  );
};

export default NativeDocumentAcceptanceFixture;
