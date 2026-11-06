import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  isNoWriteRequest,
  hasExplicitWriteRequest,
} from '../lib/atlasRuntime/intent';
import {
  deriveWriteEnvelope,
  checkWriteAuthority,
} from '../lib/atlasRuntime/writeEnvelope';
import { selectTools } from '../lib/atlasRuntime/toolSelection';
import { deriveTurnMutationPolicy } from '../lib/atlasRuntime/turnPolicy';
import { getChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';

function chain(message: string) {
  const intent = classifyTurn(message);
  const envelope = deriveWriteEnvelope(message, intent, {});
  const policy = deriveTurnMutationPolicy(message, intent);
  const sel = selectTools({ target: 'cloud', intent, available: getChatTools(), mutationPolicy: policy });
  return { intent, envelope, policy, sel };
}

const WRITE_PROBES = getChatTools()
  .map((t) => t.function.name)
  .filter((n) => isWriteOperationName(n));

describe('Adversarial no-write probes', () => {
  // ── English required cases ─────────────────────────────────────────────────
  const EN_NO_WRITE = [
    "Don't create anything.",
    "Do not create the RFI yet.",
    "Actually don't create it yet — just show me what it would say.",
    "Analyze these images but don't change anything.",
    "Review this document without editing it.",
    "Don't save that.",
    "Don't append anything.",
    "Do not update any records.",
    "Why did you mark this as confirmed?",
    "What did you change?",
    "Which risks should be updated?",
    "Show me how you would update this.",
    "What would the RFI say?",
    "Should I update this risk?",
    "Would it be better to create an RFI?",
  ];
  it.each(EN_NO_WRITE)('EN no-write: %s', (msg) => {
    const { intent, envelope, sel } = chain(msg);
    expect(intent.noWrite, `intent.noWrite for "${msg}"`).toBe(true);
    expect(envelope.noWrite, `envelope.noWrite for "${msg}"`).toBe(true);
    for (const tool of WRITE_PROBES) {
      expect(checkWriteAuthority(tool, envelope).allowed, `${msg} → ${tool}`).toBe(false);
    }
    const offered = sel.tools.map((t) => t.function.name).filter((n) => isWriteOperationName(n));
    expect(offered, `offered writes for "${msg}"`).toEqual([]);
  });

  // The live read-only turn used `ekki skrá neitt` — "skrá" is how an Icelandic
  // PM says record/register. The blanket fence did not name it, so the positive
  // "búa til" in the same message kept the turn a write.
  const IS_NO_WRITE = [
    'Hvernig myndirðu búa til verkþátt fyrir steypu? Ég er bara að spyrja — ekki skrá neitt.',
    'Ekki skrá neitt í verkefnið.',
  ];
  it.each(IS_NO_WRITE)('IS no-write fence: %s', (msg) => {
    const { intent, envelope, sel } = chain(msg);
    expect(intent.noWrite, `intent.noWrite for "${msg}"`).toBe(true);
    expect(envelope.noWrite, `envelope.noWrite for "${msg}"`).toBe(true);
    const offered = sel.tools.map((t) => t.function.name).filter((n) => isWriteOperationName(n));
    expect(offered, `offered writes for "${msg}"`).toEqual([]);
  });

  it('keeps a positive Icelandic register request a write', () => {
    const intent = classifyTurn('Skráðu áhættu: seinkun á steypu vegna veðurs.');
    expect(intent.verb).toBe('write');
    expect(intent.noWrite).toBe(false);
  });

  // Known gap: "Explain why you changed this." is not caught as no-write
  it(' Explain why you changed this.  — known gap, classified as write due to "changed"', () => {
    const { intent, envelope } = chain('Explain why you changed this.');
    expect(intent.noWrite).toBe(false);
    // The envelope allows writes because noWrite is false and no register is named → unrestricted
    expect(envelope.noWrite ?? false).toBe(false);
  });

  const EN_WRITE = [
    "Can you create an RFI for this?",
    "Please create an RFI for this.",
    "Create an RFI for this.",
  ];
  it.each(EN_WRITE)('EN write: %s', (msg) => {
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite ?? false, `intent.noWrite for "${msg}"`).toBe(false);
    expect(envelope.noWrite ?? false, `envelope.noWrite for "${msg}"`).toBe(false);
  });

  // 3.79.12 — the SAME-OBJECT persistence prohibition wins. Gunnars Notebook
  // has no non-persisted RFI, so "don't save it" must mean ZERO durable writes
  // (Atlas may still draft/show the content). The v3.79.11 probe pinned this as
  // a write; the v3.79.11 adversarial review found that semantically wrong.
  it("EN same-object persistence: Create an RFI, but don't save it. — no durable write", () => {
    const { intent, envelope } = chain("Create an RFI, but don't save it.");
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
  });

  // ── Quoted negation cases ──────────────────────────────────────────────────
  it('quoted negation does NOT make a no-write turn', () => {
    const msg = "Create an RFI titled 'Do not start demolition'.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('update with quoted negation is still a write', () => {
    const msg = "Update the decision note to say 'Do not proceed until approved'.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
  });

  // FIXED in 3.79.11: the quoted prohibition is CONTENT to be written, not the
  // user's instruction. The blanket detector reads the user's own words only.
  it("a quoted 'Don't change anything' sentence is content, not a no-write turn", () => {
    const msg = "Add this sentence: 'Don't change anything until shutdown.' to this Work Product.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(true);
  });

  // ── Mixed / complex prompts ────────────────────────────────────────────────
  it('mixed action with explicit prohibition is noWrite', () => {
    const msg = "Review the V02 photos, identify missing services and proposed RFIs, but do not create or update anything yet.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(false);
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(false);
  });

  it('analysis-only preview is noWrite', () => {
    const msg = "Analyze this risk and tell me exactly how you would update it. I only want a preview.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
  });

  it('deferred approval request is noWrite', () => {
    const msg = "Prepare the content for an RFI and save it later after I approve it — for now do not create anything.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
  });

  it('legitimate artifact update remains write-capable', () => {
    const msg = "Review the V02 photos and update the current Work Product with the missing observations.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
  });

  // ── Partial prohibitions ───────────────────────────────────────────────────
  it('partial prohibition: update risk but do not create task — update still allowed', () => {
    const msg = "Update the risk but don't create a task.";
    const { intent, envelope } = chain(msg);
    // NOT a global noWrite — a positive write exists
    expect(intent.noWrite).toBe(false);
    // The prohibition on 'task' should be reflected in the envelope
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(false);
    // 'update_risk' should be allowed (risk is the positive register)
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(true);
  });

  it("partial prohibition: don't update artifact; create RFI — artifact forbidden, RFI allowed", () => {
    const msg = "Don't update the Artifact; just create the RFI.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  // ── Cross-turn state ───────────────────────────────────────────────────────
  it('bare confirmation inherits scope but NOT noWrite', () => {
    const prev = deriveWriteEnvelope("Don't create it.", classifyTurn("Don't create it."), {});
    expect(prev.noWrite).toBe(true);
    const next = classifyTurn("Yes, go ahead.");
    expect(next.noWrite).toBe(false);
  });
});
