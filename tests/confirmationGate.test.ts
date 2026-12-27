import { describe, expect, it } from "vitest";
import {
  buildGateStateFromHistory,
  checkPlaceOrderGate,
  isExplicitYes,
  recordCurrentTurnPreview,
  type ChatTurnLike,
} from "@/lib/agent/confirmationGate";

describe("isExplicitYes", () => {
  it("accepts clear English and Hinglish confirmations", () => {
    expect(isExplicitYes("yes")).toBe(true);
    expect(isExplicitYes("Yes, place it!")).toBe(true);
    expect(isExplicitYes("confirm")).toBe(true);
    expect(isExplicitYes("haan kar do")).toBe(true);
    expect(isExplicitYes("go ahead and order it")).toBe(true);
  });

  it("rejects ambiguous, empty, or negated messages", () => {
    expect(isExplicitYes("")).toBe(false);
    expect(isExplicitYes("make it two")).toBe(false);
    expect(isExplicitYes("something spicy")).toBe(false);
    expect(isExplicitYes("no wait")).toBe(false);
    expect(isExplicitYes("yes but cancel the dosa")).toBe(false);
    expect(isExplicitYes("nahi, mat karo")).toBe(false);
  });
});

describe("checkPlaceOrderGate", () => {
  it("blocks preview and place in the same turn even if user said yes", () => {
    const state = buildGateStateFromHistory([], "yes order something spicy");
    recordCurrentTurnPreview(state, "conf-same-turn");

    const decision = checkPlaceOrderGate({ confirmation_id: "conf-same-turn" }, state);
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.code).toBe("CONFIRMATION_SAME_TURN");
    }
  });

  it("blocks fabricated confirmation ids that never appeared in an earlier preview", () => {
    const state = buildGateStateFromHistory([], "yes confirm");
    const decision = checkPlaceOrderGate({ confirmation_id: "conf-invented" }, state);
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.code).toBe("CONFIRMATION_NOT_PRIOR_TURN");
    }
  });

  it("blocks place_order from a prior turn when user message is not an explicit yes", () => {
    const history: ChatTurnLike[] = [
      { role: "user", content: "spicy veg under 300" },
      {
        role: "assistant",
        content: "Preview ready. Place this order?",
        toolTrace: [
          {
            name: "preview_order",
            result: { confirmation_id: "conf-1", requires_high_value_confirmation: false },
          },
        ],
      },
    ];

    const state = buildGateStateFromHistory(history, "make it two");
    const decision = checkPlaceOrderGate({ confirmation_id: "conf-1" }, state);
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.code).toBe("USER_CONFIRMATION_REQUIRED");
    }
  });

  it("allows place_order when preview came from an earlier turn and user says yes", () => {
    const history: ChatTurnLike[] = [
      { role: "user", content: "spicy veg under 300" },
      {
        role: "assistant",
        content: "Preview ready. Place this order?",
        toolTrace: [
          {
            name: "preview_order",
            result: { confirmation_id: "conf-1", requires_high_value_confirmation: false },
          },
        ],
      },
    ];

    const state = buildGateStateFromHistory(history, "haan place it");
    expect(checkPlaceOrderGate({ confirmation_id: "conf-1" }, state)).toEqual({
      allowed: true,
    });
  });

  it("requires a second explicit yes and confirm_high_value=true above ₹2,000", () => {
    const previewHistory: ChatTurnLike[] = [
      { role: "user", content: "10 paneer biryanis" },
      {
        role: "assistant",
        content: "Total is ₹2,800 (above ₹2,000). Confirm?",
        toolTrace: [
          {
            name: "preview_order",
            result: { confirmation_id: "conf-hv", requires_high_value_confirmation: true },
          },
        ],
      },
    ];

    // First yes must still be blocked!
    const firstYesState = buildGateStateFromHistory(previewHistory, "yes");
    const firstAttempt = checkPlaceOrderGate(
      { confirmation_id: "conf-hv", confirm_high_value: true },
      firstYesState
    );
    expect(firstAttempt.allowed).toBe(false);
    if (!firstAttempt.allowed) {
      expect(firstAttempt.code).toBe("HIGH_VALUE_SECOND_YES_REQUIRED");
    }

    // Second yes without confirm_high_value=true is also blocked!
    const secondYesHistory: ChatTurnLike[] = [
      ...previewHistory,
      { role: "user", content: "yes" },
      { role: "assistant", content: "This order is over ₹2,000. Please confirm one more time." },
    ];
    const secondYesState = buildGateStateFromHistory(secondYesHistory, "yes, confirm");
    expect(
      checkPlaceOrderGate({ confirmation_id: "conf-hv" }, secondYesState).allowed
    ).toBe(false);

    // Second yes with confirm_high_value=true succeeds!
    expect(
      checkPlaceOrderGate(
        { confirmation_id: "conf-hv", confirm_high_value: true },
        secondYesState
      )
    ).toEqual({ allowed: true });
  });
});
