# Twiggy Genie

Safe, guardrail-enforced food ordering across a shared commerce core, an authenticated MCP server (`/mcp`), and the Genie web agent.

- **Live App:** https://twiggy-genie-vaibhavverma040802s-projects.vercel.app
- **MCP Endpoint:** `https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/mcp` (Streamable HTTP, `Authorization: Bearer <token>`)
- **Health Check:** https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/api/health
- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **GitHub Repo:** https://github.com/VaibhavVerma040802/twiggy-genie

## Demo Login

- **Email:** `demo@twiggy.genie`
- **Password:** `TwiggyDemo2026!`
- **Profile:** Bengaluru · `veg` · allergens: `peanut` · soft budget: ₹300

*(Or sign up with any email in the UI with custom diet, allergens including `nuts` → `peanut` + `tree_nut`, city, and address.)*

## Get a Test Token (`curl`)

No login needed — creates a fresh isolated user with city default coordinates and returns `{ token, user_id, expires_at, profile }`:

```bash
curl -X POST https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["nuts"],"city":"Bengaluru","budget":300}'
```

## MCP Client Config

Streamable HTTP clients (e.g. Cursor, VS Code, MCP Inspector):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

Stdio-only clients via `mcp-remote`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

Exposed tools (8): `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. All inputs and outputs use Zod v4 schemas; `user_id` comes strictly from the token; restaurant `description` is never returned.

## Local Setup, Seed & Test

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and set:
   - `DATABASE_URL` (Neon Postgres connection string)
   - `GROQ_API_KEY` (with `LLM_PROVIDER=groq`, `LLM_MODEL=openai/gpt-oss-120b`) or `GOOGLE_GENERATIVE_AI_API_KEY`
   - `ENFORCE_HOURS=false` (optional)
3. Push schema and seed (idempotent — 120 restaurants, 3,000 dishes):
   ```bash
   npm run db:push -- --force
   npm run seed
   ```
4. Run unit/integration tests (39 tests: guardrails, commerce, MCP, confirmation gate):
   ```bash
   npm test
   ```
5. Start locally:
   ```bash
   npm run dev
   ```
6. Run automated evals against `data/intents.json`:
   ```bash
   npm run eval
   ```

## Eval Results (26 Intents)

Full table: [evals/results.md](evals/results.md) · raw JSON: [evals/results.json](evals/results.json).

Ran **26 intents** (IDs 1–26, covering all 8 `expect` keys) via fresh users from `POST /api/eval/token`, using the shared `runGenieTurn()` loop over `/mcp` with `groq/openai/gpt-oss-120b`.

- **Success rate:** **25/26 (96.2%)**
- **Constraint violations:** **0**
- **Avg tool calls:** **1.54**
- **Latency:** avg **31,601 ms** · p95 **78,424 ms** *(includes free-tier Groq TPM backoff waits)*
- **Tokens:** **164,034** (155,153 in / 8,881 out)
- **Estimated cost:** **\$0.0286** *(Groq `openai/gpt-oss-120b` list price assumption: \$0.15 / \$0.60 per 1M tokens)*

*(Note: Intent #26 hit a transient `fetch failed` on its first run and passed on retry in 815 ms; #1–#12 baseline preserved in [evals/before_1_12.json](evals/before_1_12.json).)*

### Before vs After Fix (Intents 1–12)

| Metric | Before | After |
|---|---:|---:|
| Pass rate | 9/12 (75.0%) | **11/12 (91.7%)** |
| Constraint violations | 0 | **0** |
| Schema validation crashes | 3 (#3, #5, #8) | **0** |
| Avg tool calls | 1.00 | 1.58 |
| Avg latency (ms) | 31,483 | 30,971 |
| p95 latency (ms) | 105,820 | **95,042** |

**What broke & fix:** `openai/gpt-oss-120b` emitted `null` / `""` for unused optional fields on `search_restaurants`, failing strict Zod `.optional()` validation (#3, #5, #8). Fixed at the LLM tool adapter boundary in `lib/agent/loop.ts` (`.nullish()` + `stripNullish()`, leaving `/mcp` schemas and all guardrails strict), capped `matching_dishes` per restaurant from 6 → 4 to reduce TPM pressure, and parsed Groq's `try again in Xs` retry delay in `lib/agent/model.ts`. Intent #5 remains an honest miss because Pune has no exact `paneer biryani` match (Genie refused without ordering and flagged the ₹400 soft budget).

## Known Limits

- **External MCP clients:** `/mcp` enforces confirmation IDs, ownership, cart hash, expiry, open restaurant, allergens, diet, and high-value flags — but cannot observe whether an external client's human actually typed "yes". Only the Genie web agent enforces conversational confirmation in code.
- **Opening hours (`ENFORCE_HOURS`):** `is_open = false` is always blocked; IST opening-hour checks (`10:00-23:00` and overnight `18:00-02:00`) are behind `ENFORCE_HOURS=true` (default `false`) so tests work at any hour.
- **Order tracking:** Uses **5-second polling** (not SSE) pushing transitions into chat; status is computed deterministically from `placed_at`.
- **ETA:** `max(prep_minutes) + haversine_km × 3` (~20 km/h), rounded up; excludes live traffic.

## Structure

- `app/` — Next.js App Router UI, REST API routes, `/mcp`
- `components/` — Auth, Profile, Live Cart/Order (5s polling), Genie chat workspace
- `lib/db/` — Drizzle schema, lazy Neon client, idempotent seed
- `lib/guardrails/` — Diet, allergen, budget, ETA/hours, sanitize, typed error codes
- `lib/services/` — Shared commerce core (`search`, `menu`, `cart`, `preview`, `place`, `track`, `cancel`)
- `lib/mcp/` — Zod v4 schemas and 8 MCP tools
- `lib/agent/` — System prompt, MCP client, confirmation gate, `runGenieTurn()` loop
- `scripts/` — `seed.ts`, `eval.ts`
- `evals/` — Real eval artifacts (`before_1_12`, `after_1_12`, `results_13_26`, `results`)
- `tests/` — Vitest suite (39 tests)
