import { stepCountIs, streamText, tool, type ModelMessage, type ToolSet } from "ai";
import { z } from "zod";
import type { AuthProfile } from "@/lib/auth";
import { ALLERGEN_INPUT_VALUES } from "@/lib/constants";
import {
  emptyInputSchema,
  getMenuInputSchema,
  orderIdInputSchema,
} from "@/lib/mcp/schemas";

/** Strips null / empty-string values emitted by LLMs before sending to strict MCP schemas. */
function stripNullish(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === null || val === undefined || val === "") continue;
    out[key] = val;
  }
  return out;
}

const agentSearchInputSchema = z.object({
  query: z
    .string()
    .nullish()
    .describe(
      "Optional dish or restaurant name keyword (e.g. 'dosa', 'biryani'). Omit (do NOT pass null or empty string) if not searching by name. Do NOT put adjectives like 'spicy', 'mild', 'veg', or 'fast' here."
    ),
  cuisine: z
    .string()
    .nullish()
    .describe(
      "Exact cuisine: Biryani, Chinese, Desserts, Healthy, North Indian, Seafood, South Indian, or Street Food. Omit if not filtering by cuisine."
    ),
  veg_only: z.boolean().nullish().describe("Restrict to vegetarian dishes."),
  max_price: z.number().int().positive().nullish().describe("Maximum dish price in rupees."),
  min_rating: z.number().min(0).max(5).nullish().describe("Minimum restaurant rating (0-5)."),
  max_eta: z.number().int().positive().nullish().describe("Maximum delivery ETA in minutes."),
  max_spice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .nullish()
    .describe("Maximum spice level (0-5). Use 1 or 2 for mild/less spicy."),
  min_spice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .nullish()
    .describe("Minimum spice level (0-5). Use 3 or 4 for spicy."),
  exclude_allergens: z
    .array(z.enum(ALLERGEN_INPUT_VALUES))
    .nullish()
    .describe("Extra allergens to exclude (e.g. ['peanut'])."),
  limit: z.number().int().min(1).max(10).nullish().describe("Max restaurants to return (default 5)."),
});

const agentAddToCartInputSchema = z.object({
  dish_id: z.string().trim().min(1),
  qty: z.number().int().min(0).max(50),
  exclude_allergens: z.array(z.enum(ALLERGEN_INPUT_VALUES)).nullish(),
  max_total: z.number().int().positive().nullish(),
  max_eta: z.number().int().positive().nullish(),
  replace_cart: z.boolean().nullish(),
});

const agentPlaceOrderInputSchema = z.object({
  confirmation_id: z.string().trim().min(1),
  confirm_high_value: z.boolean().nullish(),
});
import {
  buildGateStateFromHistory,
  checkPlaceOrderGate,
  recordCurrentTurnPreview,
  type ChatTurnLike,
  type TraceEntryLike,
} from "./confirmationGate";
import type { GenieMcpClient } from "./mcpClient";
import { isRateLimitError, resolveModel, retryOn429 } from "./model";
import { buildSystemPrompt } from "./prompt";

export interface AgentToolTrace extends TraceEntryLike {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  blockedByGate?: boolean;
}

export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface RunGenieTurnOptions {
  profile: AuthProfile;
  history: ChatTurnLike[];
  userMessage: string;
  mcpClient: GenieMcpClient;
  maxSteps?: number;
  onEvent?: (event: GenieStreamEvent) => void;
}

export type GenieStreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; entry: AgentToolTrace }
  | {
      type: "done";
      text: string;
      toolTrace: AgentToolTrace[];
      usage: AgentUsage;
      latencyMs: number;
      provider: string;
      modelId: string;
      preview: unknown;
      cart: unknown;
      order: unknown;
    };

export interface RunGenieTurnResult {
  text: string;
  toolTrace: AgentToolTrace[];
  usage: AgentUsage;
  latencyMs: number;
  provider: string;
  modelId: string;
  preview: unknown;
  cart: unknown;
  order: unknown;
}

export async function runGenieTurn(
  options: RunGenieTurnOptions
): Promise<RunGenieTurnResult> {
  const startMs = Date.now();
  const { provider, modelId, model } = resolveModel();
  const maxSteps = options.maxSteps ?? 8;

  const gateState = buildGateStateFromHistory(
    options.history,
    options.userMessage
  );

  const toolTrace: AgentToolTrace[] = [];
  let latestPreview: unknown = null;
  let latestCart: unknown = null;
  let latestOrder: unknown = null;

  async function invokeMcp(name: string, args: Record<string, unknown>) {
    options.onEvent?.({ type: "tool_call", name, args });
    const res = await options.mcpClient.callTool(name, args);
    const entry: AgentToolTrace = {
      name,
      args,
      result: res.data,
      isError: res.isError,
    };
    toolTrace.push(entry);
    options.onEvent?.({ type: "tool_result", entry });

    if (!res.isError) {
      if (name === "add_to_cart" || name === "view_cart") {
        latestCart = res.data;
      } else if (name === "preview_order") {
        latestPreview = res.data;
        const confId = (res.data as { confirmation_id?: unknown })?.confirmation_id;
        if (typeof confId === "string") {
          recordCurrentTurnPreview(gateState, confId);
        }
      } else if (name === "place_order") {
        latestOrder = res.data;
      } else if (name === "track_order" || name === "cancel_order") {
        latestOrder = res.data;
      }
    }

    return res.data;
  }

  const tools: ToolSet = {
    search_restaurants: tool({
      description:
        "Search open restaurants and safe dishes in the user's city. Enforces diet and allergens automatically.",
      inputSchema: agentSearchInputSchema,
      execute: async (args) => {
        const cleaned = stripNullish(args as Record<string, unknown>);
        if (cleaned.limit === undefined) cleaned.limit = 5;
        return invokeMcp("search_restaurants", cleaned);
      },
    }),
    get_menu: tool({
      description:
        "Get safe dishes for a restaurant_id filtered by diet and allergens, plus hidden_count.",
      inputSchema: getMenuInputSchema,
      execute: async (args) => invokeMcp("get_menu", args as Record<string, unknown>),
    }),
    add_to_cart: tool({
      description:
        "Add or update a dish in cart (qty=0 removes). Pass session max_total, max_eta, exclude_allergens when specified by user.",
      inputSchema: agentAddToCartInputSchema,
      execute: async (args) =>
        invokeMcp("add_to_cart", stripNullish(args as Record<string, unknown>)),
    }),
    view_cart: tool({
      description: "Inspect the user's current cart, total, ETA, constraints, and warnings.",
      inputSchema: emptyInputSchema,
      execute: async () => invokeMcp("view_cart", {}),
    }),
    preview_order: tool({
      description:
        "Re-validate the cart and generate a 5-minute single-use confirmation_id. Show the preview and ask 'Place this order?'.",
      inputSchema: emptyInputSchema,
      execute: async () => invokeMcp("preview_order", {}),
    }),
    place_order: tool({
      description:
        "Place an order using a confirmation_id created in an EARLIER turn after explicit user confirmation. Orders above ₹2,000 require a second explicit yes and confirm_high_value: true.",
      inputSchema: agentPlaceOrderInputSchema,
      execute: async (args) => {
        const normalizedArgs = {
          confirmation_id: args.confirmation_id,
          confirm_high_value: args.confirm_high_value ?? undefined,
        };
        const decision = checkPlaceOrderGate(normalizedArgs, gateState);
        if (!decision.allowed) {
          options.onEvent?.({
            type: "tool_call",
            name: "place_order",
            args: normalizedArgs as Record<string, unknown>,
          });
          const blockedPayload = {
            code: decision.code,
            message: decision.message,
            suggestion: decision.suggestion,
          };
          const entry: AgentToolTrace = {
            name: "place_order",
            args: normalizedArgs as Record<string, unknown>,
            result: blockedPayload,
            isError: true,
            blockedByGate: true,
          };
          toolTrace.push(entry);
          options.onEvent?.({ type: "tool_result", entry });
          return blockedPayload;
        }
        return invokeMcp("place_order", stripNullish(normalizedArgs as Record<string, unknown>));
      },
    }),
    track_order: tool({
      description: "Track live simulated order status and timeline for an order_id.",
      inputSchema: orderIdInputSchema,
      execute: async (args) => invokeMcp("track_order", args as Record<string, unknown>),
    }),
    cancel_order: tool({
      description: "Cancel an order while status is PLACED or ACCEPTED.",
      inputSchema: orderIdInputSchema,
      execute: async (args) => invokeMcp("cancel_order", args as Record<string, unknown>),
    }),
  };

  // Build compact message history including compact tool trace summary so the
  // model remembers confirmation_ids, dishes, and order_ids across turns.
  const messages: ModelMessage[] = options.history.map((turn) => {
    if (turn.role === "assistant" && turn.toolTrace && turn.toolTrace.length > 0) {
      const traceSummary = turn.toolTrace
        .filter((t) =>
          ["preview_order", "add_to_cart", "place_order", "search_restaurants"].includes(t.name)
        )
        .map((t) => `[tool:${t.name}${t.isError ? ":ERR" : ""}] ${JSON.stringify(t.result).slice(0, 600)}`)
        .join("\n");
      return {
        role: "assistant",
        content: traceSummary ? `${turn.content}\n\n${traceSummary}` : turn.content,
      };
    }
    return {
      role: turn.role,
      content: turn.content,
    };
  });

  messages.push({ role: "user", content: options.userMessage });

  const system = buildSystemPrompt(options.profile);

  let fullText = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let activeProvider = provider;
  let activeModelId = modelId;

  const runWithModel = async (targetModel: typeof model) => {
    fullText = "";
    let streamError: unknown = null;
    const result = streamText({
      model: targetModel,
      system,
      messages,
      tools,
      maxRetries: 1,
      stopWhen: stepCountIs(maxSteps),
      onError: ({ error }) => {
        streamError = error;
      },
    });

    for await (const delta of result.textStream) {
      fullText += delta;
      options.onEvent?.({ type: "text_delta", text: delta });
    }

    if (streamError) {
      throw streamError;
    }

    const usage = await result.totalUsage;
    inputTokens = usage.inputTokens ?? 0;
    outputTokens = usage.outputTokens ?? 0;
    totalTokens = usage.totalTokens ?? inputTokens + outputTokens;
  };

  try {
    await retryOn429(() => runWithModel(model));
  } catch (err) {
    // If Groq's primary model hits its daily/minute token cap, fall back cleanly to gpt-oss-20b.
    if (provider === "groq" && modelId !== "openai/gpt-oss-20b" && isRateLimitError(err)) {
      const fallback = resolveModel("openai/gpt-oss-20b");
      activeProvider = fallback.provider;
      activeModelId = fallback.modelId;
      await retryOn429(() => runWithModel(fallback.model));
    } else {
      throw err;
    }
  }

  const latencyMs = Date.now() - startMs;
  const output: RunGenieTurnResult = {
    text: fullText.trim(),
    toolTrace,
    usage: { inputTokens, outputTokens, totalTokens },
    latencyMs,
    provider: activeProvider,
    modelId: activeModelId,
    preview: latestPreview,
    cart: latestCart,
    order: latestOrder,
  };

  options.onEvent?.({ type: "done", ...output });
  return output;
}
