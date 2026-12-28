import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export interface ResolvedModel {
  provider: "google" | "groq";
  modelId: string;
  model: LanguageModel;
}

export function resolveModel(overrideModelId?: string): ResolvedModel {
  const requested = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  const hasGoogle = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());

  let provider: "google" | "groq";
  if (requested === "groq" && hasGroq) {
    provider = "groq";
  } else if (requested === "google" && hasGoogle) {
    provider = "google";
  } else if (hasGroq) {
    provider = "groq";
  } else if (hasGoogle) {
    provider = "google";
  } else {
    throw new Error(
      "No LLM API key configured. Set GROQ_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY."
    );
  }

  const configuredModel = overrideModelId?.trim() || process.env.LLM_MODEL?.trim();
  const modelId =
    configuredModel &&
    ((provider === "groq" && !configuredModel.startsWith("gemini")) ||
      (provider === "google" && configuredModel.startsWith("gemini")))
      ? configuredModel
      : provider === "groq"
        ? "openai/gpt-oss-120b"
        : "gemini-3.1-flash-lite";

  if (provider === "groq") {
    const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
    return { provider, modelId, model: groq(modelId) };
  }

  const google = createGoogleGenerativeAI({
    apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  });
  return { provider, modelId, model: google(modelId) };
}

export function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status =
    (err as { statusCode?: number; status?: number })?.statusCode ??
    (err as { status?: number })?.status;
  return status === 429 || /\b429\b|rate.?limit|tokens per day|requests per day|\bTPD\b|\bRPD\b/i.test(msg);
}

export async function retryOn429<T>(
  fn: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isRateLimitError(err) || attempt >= maxRetries) throw err;
      // Don't sleep minutes for daily quota exhaustion; let caller fall back immediately.
      if (/tokens per day|requests per day|\bTPD\b|\bRPD\b/i.test(msg)) throw err;
      attempt += 1;
      const waitMatch = msg.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
      const waitMs = waitMatch
        ? Math.min(35_000, Math.ceil(Number(waitMatch[1]) * 1000) + 1000)
        : 4000 * attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
