/**
 * Code-enforced confirmation gate for Genie.
 * Prevents the LLM from calling preview_order and place_order in the same turn,
 * ensures the latest user message is an explicit yes, and enforces a second
 * explicit yes for high-value orders (> ₹2,000).
 */

export interface TraceEntryLike {
  name: string;
  args?: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
}

export interface ChatTurnLike {
  role: "user" | "assistant";
  content: string;
  toolTrace?: TraceEntryLike[];
}

export interface ConfirmationGateState {
  /** Confirmation IDs created in earlier turns (never the current turn). */
  priorConfirmationIds: Set<string>;
  /** Prior-turn confirmation IDs where requires_high_value_confirmation was true. */
  priorHighValueIds: Set<string>;
  /** Confirmation IDs created during the current turn (always blocked). */
  currentTurnPreviewIds: Set<string>;
  /** Latest user message text. */
  latestUserMessage: string;
  /** Number of consecutive explicit yes user turns after the matching preview. */
  yesCountByConfirmationId: Map<string, number>;
}

const NEGATION_PATTERN =
  /\b(no|nope|nah|nahi|nai|cancel|stop|wait|don't|dont|not yet|never|maybe|hold on|ruko|mat)\b/i;

const EXPLICIT_YES_PATTERN =
  /\b(yes|yeah|yep|yup|confirm|confirmed|place it|place order|place the order|order it|order now|go ahead|proceed|book it|do it|haan|ha|han|kar do|kardo|sure|ok place|okay place|yes please|yes confirm)\b/i;

export function isExplicitYes(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  if (trimmed === "y" || trimmed === "Y") return true;
  if (NEGATION_PATTERN.test(trimmed)) return false;
  return EXPLICIT_YES_PATTERN.test(trimmed);
}

/**
 * Inspects prior conversation turns (all turns strictly BEFORE the current
 * user message) to populate allowed confirmation IDs and how many explicit
 * yeses the user has given since each high-value preview.
 */
export function buildGateStateFromHistory(
  priorTurns: readonly ChatTurnLike[],
  latestUserMessage: string
): ConfirmationGateState {
  const priorConfirmationIds = new Set<string>();
  const priorHighValueIds = new Set<string>();
  const yesCountByConfirmationId = new Map<string, number>();

  for (let i = 0; i < priorTurns.length; i++) {
    const turn = priorTurns[i];
    if (turn.role !== "assistant" || !turn.toolTrace) continue;

    for (const entry of turn.toolTrace) {
      if (entry.name !== "preview_order" || entry.isError) continue;
      const data = entry.result as
        | { confirmation_id?: unknown; requires_high_value_confirmation?: unknown }
        | undefined;
      if (typeof data?.confirmation_id !== "string") continue;

      const confId = data.confirmation_id;
      priorConfirmationIds.add(confId);
      if (data.requires_high_value_confirmation === true) {
        priorHighValueIds.add(confId);
      }

      // Count explicit yes user messages that occurred AFTER this preview turn,
      // including the latest user message.
      let yesCount = 0;
      for (let j = i + 1; j < priorTurns.length; j++) {
        if (priorTurns[j].role === "user" && isExplicitYes(priorTurns[j].content)) {
          yesCount += 1;
        }
      }
      if (isExplicitYes(latestUserMessage)) {
        yesCount += 1;
      }
      yesCountByConfirmationId.set(confId, yesCount);
    }
  }

  return {
    priorConfirmationIds,
    priorHighValueIds,
    currentTurnPreviewIds: new Set(),
    latestUserMessage,
    yesCountByConfirmationId,
  };
}

export function recordCurrentTurnPreview(
  state: ConfirmationGateState,
  confirmationId: string
): void {
  state.currentTurnPreviewIds.add(confirmationId);
}

export type GateDecision =
  | { allowed: true }
  | {
      allowed: false;
      code:
        | "CONFIRMATION_SAME_TURN"
        | "CONFIRMATION_NOT_PRIOR_TURN"
        | "USER_CONFIRMATION_REQUIRED"
        | "HIGH_VALUE_SECOND_YES_REQUIRED";
      message: string;
      suggestion: string;
    };

export function checkPlaceOrderGate(
  args: { confirmation_id: string; confirm_high_value?: boolean },
  state: ConfirmationGateState
): GateDecision {
  const confId = args.confirmation_id;

  // Rule 1: Never allow preview_order and place_order in the same turn.
  if (state.currentTurnPreviewIds.has(confId)) {
    return {
      allowed: false,
      code: "CONFIRMATION_SAME_TURN",
      message:
        "Blocked by confirmation gate: preview_order and place_order cannot happen in the same turn.",
      suggestion: "Show the order preview to the user, ask 'Place this order?', and wait for their reply.",
    };
  }

  // Rule 2: confirmation_id must come from an earlier turn's preview_order.
  if (!state.priorConfirmationIds.has(confId)) {
    return {
      allowed: false,
      code: "CONFIRMATION_NOT_PRIOR_TURN",
      message:
        "Blocked by confirmation gate: confirmation_id was not created in an earlier turn.",
      suggestion: "Call preview_order first, show the summary, and wait for the user to confirm in the next turn.",
    };
  }

  // Rule 3: Latest user message must be a clear yes.
  if (!isExplicitYes(state.latestUserMessage)) {
    return {
      allowed: false,
      code: "USER_CONFIRMATION_REQUIRED",
      message:
        "Blocked by confirmation gate: the latest user message is not an explicit confirmation.",
      suggestion: "Ask the user to confirm clearly (e.g., 'yes', 'confirm', 'place it', or 'haan').",
    };
  }

  // Rule 4: High-value orders (> ₹2,000) require a second explicit yes AND confirm_high_value: true.
  if (state.priorHighValueIds.has(confId)) {
    const yesCount = state.yesCountByConfirmationId.get(confId) ?? 0;
    if (yesCount < 2) {
      return {
        allowed: false,
        code: "HIGH_VALUE_SECOND_YES_REQUIRED",
        message:
          "Blocked by confirmation gate: this high-value order (above ₹2,000) requires a second explicit confirmation from the user.",
        suggestion:
          "Tell the user the total exceeds ₹2,000 and ask them to reply 'yes, confirm' once more to place the order.",
      };
    }
    if (args.confirm_high_value !== true) {
      return {
        allowed: false,
        code: "HIGH_VALUE_SECOND_YES_REQUIRED",
        message:
          "Blocked by confirmation gate: high-value orders above ₹2,000 require confirm_high_value: true.",
        suggestion:
          "Retry place_order with confirm_high_value: true now that the user confirmed twice.",
      };
    }
  }

  return { allowed: true };
}
