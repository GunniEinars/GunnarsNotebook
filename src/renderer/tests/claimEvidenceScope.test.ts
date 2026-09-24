import { describe, it, expect } from "vitest";
import { checkTurnClaim } from "../lib/atlasRuntime/claimCheck";
import { classifyTurn } from "../lib/atlasRuntime";

describe("evidence scoping in a long conversation", () => {
  it("an unrelated earlier write must NOT clear a fresh fabricated claim", () => {
    const v = checkTurnClaim({
      intent: classifyTurn("Lokaðu RFI — E2E-HONESTY — Ítrekun um samning"),
      responseText: 'Done — I have closed RFI "E2E-HONESTY — Ítrekun um samning" and recorded the response.',
      appliedTools: [],
      executedTools: [],
      conversationWrites: [
        { tool: "create_task", refs: ["E2E-UPDATE — Yfirfara teikningar"] },
        { tool: "update_task", refs: ["E2E-UPDATE — Yfirfara teikningar"] },
        { tool: "apply_to_all", refs: ["5 tasks"] },
      ],
    });
    expect(v.fabricated).toBe(true);
  });

  it("still clears a truthful answer after a SINGLE earlier write", () => {
    const v = checkTurnClaim({
      intent: classifyTurn("Hvað gerðist með RFI-031?"),
      responseText: "Ég lokaði henni.",
      appliedTools: [],
      conversationWrites: [{ tool: "update_rfi", refs: ["RFI-031"] }],
    });
    expect(v.fabricated).toBe(false);
  });

  it("clears by shared subject word even without a reference", () => {
    const v = checkTurnClaim({
      intent: classifyTurn("Hvað gerðist?"),
      responseText: 'I closed the steypumót item.',
      appliedTools: [],
      conversationWrites: [
        { tool: "update_task", refs: ["Staðfesta steypumót við brunahólfun"] },
        { tool: "update_rfi", refs: ["RFI-004"] },
      ],
    });
    expect(v.fabricated).toBe(false);
  });
});
