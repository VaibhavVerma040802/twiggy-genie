# Twiggy Genie

Safe, guardrail-enforced food ordering commerce core, MCP server (`/mcp`), and web agent (Genie).

> Current status: **Phase 0** (skeleton, dataset, Neon DB client, `/api/health`).

## Local Setup

1. Copy `.env.example` to `.env.local` and set `DATABASE_URL` to your Neon Postgres connection string.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the dev server:
   ```bash
   npm run dev
   ```
4. Check health:
   ```bash
   curl http://localhost:3000/api/health
   ```
   Returns `200 { "ok": true, "db": "connected" }` when Postgres is reachable.

## Structure

- `app/` — Next.js App Router pages and API routes (`/api/health`)
- `lib/db/` — Neon + Drizzle database client
- `data/` — Dataset files (120 restaurants, 3,000 dishes, eval intents)
- `PRD.md` — Product requirements document
- `AGENTS.md` — Engineering rules

## Eval Results (Phase 5 — `npm run eval`)

Ran **26 intents** (IDs 1–26, covering all 8 `expect` keys) using fresh users from `POST /api/eval/token`, the shared `runGenieTurn()` loop over `/mcp`, and `groq/openai/gpt-oss-120b`. Full table: [evals/results.md](evals/results.md) · raw JSON: [evals/results.json](evals/results.json).

- **Success rate:** **25/26 (96.2%)**
- **Constraint violations:** **0**
- **Avg tool calls:** **1.54**
- **Latency:** avg **31,601 ms** · p95 **78,424 ms** *(includes free-tier Groq TPM backoff waits)*
- **Tokens:** **164,034** (155,153 in / 8,881 out)
- **Estimated cost:** **\$0.0286** *(Groq `openai/gpt-oss-120b` list price assumption: \$0.15 / \$0.60 per 1M tokens)*

*(Note: Intent #26 hit a transient `fetch failed` on its first run and passed on retry; #1–#12 baseline preserved in [evals/before_1_12.json](evals/before_1_12.json).)*

### Before vs After fix (intents 1–12)

| Metric | Before | After |
|---|---:|---:|
| Pass rate | 9/12 (75.0%) | **11/12 (91.7%)** |
| Constraint violations | 0 | **0** |
| Schema validation crashes | 3 (#3, #5, #8) | **0** |
| Avg tool calls | 1.00 | 1.58 |
| Avg latency (ms) | 31,483 | 30,971 |
| p95 latency (ms) | 105,820 | **95,042** |

**Fix:** `openai/gpt-oss-120b` emitted `null` / `""` for unused optional fields on `search_restaurants`, failing strict Zod `.optional()` checks (#3, #5, #8). Fixed at the LLM tool adapter boundary in `lib/agent/loop.ts` (`.nullish()` + `stripNullish()`, leaving `/mcp` schemas and all guardrails strict), capped `matching_dishes` per restaurant from 6 → 4 to reduce TPM pressure, and parsed Groq's `try again in Xs` retry delay in `lib/agent/model.ts`. Intent #5 remains an honest miss because Pune has no exact `paneer biryani` match (Genie refused without ordering and flagged the ₹400 soft budget).
