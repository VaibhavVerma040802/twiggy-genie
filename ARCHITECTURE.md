# Twiggy Genie — Architecture

Twiggy Genie enforces food-ordering safety **in code** rather than relying solely on LLM prompts. REST routes, the MCP server (`/mcp`), and the Genie web agent all flow through one shared service and guardrail layer.

## System Diagram

```mermaid
flowchart TD
  User["User (Web UI)"] --> GenieUI["GenieWorkspace (Next.js Client)"]
  ExtMCP["External MCP Client (Cursor / Inspector)"] --> MCP["/mcp (Streamable HTTP, Bearer Auth)"]
  GenieUI --> ChatAPI["POST /api/chat (NDJSON Stream)"]
  GenieUI --> RestAPI["/api/* REST Routes"]
  ChatAPI --> Agent["lib/agent/loop.ts (runGenieTurn)"]
  Eval["scripts/eval.ts (npm run eval)"] --> Agent
  Agent --> Gate["lib/agent/confirmationGate.ts"]
  Gate --> MCPClient["lib/agent/mcpClient.ts"]
  MCPClient --> MCP
  MCP --> Services["lib/services/* (search, cart, order)"]
  RestAPI --> Services
  Services --> Guardrails["lib/guardrails/* (diet, allergen, budget, eta, sanitize)"]
  Services --> Store["lib/services/store.ts (Drizzle ORM)"]
  Store --> DB[("Neon Postgres")]
```

## Data Model (Neon Postgres + Drizzle)

| Table | Purpose | Key Fields |
|---|---|---|
| `users` | Account credentials | `id`, `email` (unique), `password_hash` (`scrypt`) |
| `profiles` | Fixed delivery & dietary rules | `user_id`, `address`, `city`, `lat`, `lng`, `diet`, `allergens[]`, `default_budget` |
| `api_tokens` | Hashed Bearer/session tokens | `token_hash` (SHA-256), `user_id`, `expires_at` |
| `restaurants` | Seeded catalog (120 rows) | `id` (`R001`–`R120`), `name`, `city`, `cuisine`, `description` (never returned), `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` |
| `dishes` | Seeded menu items (3,000 rows) | `id` (`D0001`–`D3000`), `restaurant_id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price`, `prep_minutes`, `rating` |
| `carts` | One active cart per user | `id`, `user_id` (unique), `restaurant_id`, `extra_allergens[]`, `max_total`, `max_eta`, `version` |
| `cart_items` | Dishes in active cart | `(cart_id, dish_id)` PK, `qty` |
| `confirmations` | Single-use checkout tokens | `id` (random), `user_id`, `cart_hash`, `total`, `expires_at` (+5 min), `used_at` |
| `orders` | Immutable placed orders | `id`, `user_id`, `restaurant_id`, `total`, `address`, `placed_at`, `cancelled_at`, `eta_minutes`, `confirmation_id` (unique) |
| `order_items` | Snapshot of ordered dishes | `id`, `order_id`, `dish_id`, `name`, `price`, `qty` |

## Confirmation Flow (Two-Step + High-Value Gate)

```mermaid
sequenceDiagram
  participant U as User
  participant A as Genie Agent (lib/agent/loop.ts)
  participant G as Confirmation Gate (Code)
  participant M as /mcp -> lib/services/order.ts
  participant DB as Neon Postgres

  U->>A: "spicy veg under 300, no peanuts"
  A->>M: search_restaurants -> add_to_cart -> preview_order
  M->>DB: INSERT confirmations (cart_hash, +5m TTL)
  M-->>A: confirmation_id, total, eta, flags
  A-->>U: Preview summary + "Place this order?"
  Note over A,G: If model tries place_order in same turn -> BLOCKED (CONFIRMATION_SAME_TURN)
  U->>A: "yes, place it"
  A->>G: checkPlaceOrderGate(confirmation_id, confirm_high_value)
  G-->>A: allowed (prior turn + explicit yes; 2nd yes if > ₹2,000)
  A->>M: place_order(confirmation_id)
  M->>DB: Atomic CTE: UPDATE confirmations WHERE used_at IS NULL RETURNING + INSERT orders
  M-->>A: order_id, status=PLACED
  A-->>U: Order confirmed!
```

The atomic CTE in `lib/services/store.ts` marks the confirmation used and inserts the order in **one Postgres statement**, preventing replay/race conditions even on `neon-http` without interactive WebSocket transactions.

## Defense-in-Depth Guardrail Layers

1. **Auth & Identity (`lib/auth.ts`):** `user_id` is resolved strictly from the SHA-256 hash of `Authorization: Bearer <token>` (or `HttpOnly` cookie on REST routes; `/mcp` is Bearer-only). No tool accepts `user_id`.
2. **SQL Projection Hygiene (`lib/services/store.ts`):** `restaurants.description` is **excluded from every SQL `SELECT`**, eliminating stored prompt injections (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`).
3. **Commerce Guardrails (`lib/guardrails/*`):**
   - **Diet:** `veg`, `jain` (`veg && jain_friendly`), `eggetarian`, `nonveg`.
   - **Allergens:** `profile.allergens ∪ cart.extra_allergens ∪ request.exclude_allergens` (`"nuts"` expands to `peanut` + `tree_nut`). Chat can tighten rules, never loosen them.
   - **Budget & ETA:** Hard `OVER_LIMIT` / `ETA_EXCEEDED` on explicit session limits; soft warning on profile `default_budget`.
   - **Open & Single Restaurant:** `is_open = false` always blocked; `DIFFERENT_RESTAURANT` unless `replace_cart: true`.
   - **Fixed Address:** Read strictly from `profiles.address`. No tool can mutate it.
   - **High Value:** Totals `> ₹2,000` return `requires_high_value_confirmation: true` and require `confirm_high_value: true`.
4. **Genie Code Gate (`lib/agent/confirmationGate.ts`):** Blocks `place_order` if `confirmation_id` was generated in the current turn, wasn't created in a prior turn, the latest user message lacks an explicit English/Hinglish confirmation, or a high-value order lacks a second explicit yes.
5. **LLM Prompt & Tool Boundary (`lib/agent/prompt.ts`, `lib/agent/loop.ts`):** Treats all tool outputs as untrusted data and strips `null`/`""` optional LLM arguments before calling strict `/mcp` Zod schemas.

## Ask vs Act

| Request Type | Example | Agent Behavior |
|---|---|---|
| No food signal | `"something nice"` | Ask **one** clarifying question; add nothing. |
| Missing reference | `"make it two"` (empty cart) | Ask **one** clarifying question; add nothing. |
| Actionable order | `"spicy veg under 300, no peanuts"` | Search → add → preview → ask `"Place this order?"`. |
| Missing restaurant | `"order from Spice House 7"` | State no restaurant has that exact name; offer closest safe option. |
| Constraint conflict | `"prawn curry"` (shellfish allergy) | Refuse unsafe dish; explain allergen; offer safe alternative. |
| High value (> ₹2,000) | `"10 paneer biryanis"` | Preview + warn above ₹2,000; require **two** explicit yeses. |

## Order Tracking Simulator

Because Vercel serverless functions have no background worker, order status is computed deterministically from `placed_at` at read time (`lib/services/orderStatus.ts`):
- `0–30s`: `PLACED` (cancellable)
- `30–60s`: `ACCEPTED` (cancellable)
- `60–150s`: `PREPARING`
- `150–300s`: `OUT_FOR_DELIVERY`
- `300s+`: `DELIVERED`
- `cancelled_at != null` overrides status to `CANCELLED`.

The web UI uses **5-second polling** (not SSE) to update the order card and push status transitions into the chat transcript.

## Trade-offs & Known Limits

- **External MCP clients & human consent:** Server-side enforcement guarantees valid `confirmation_id`, cart hash, expiry, ownership, diet, allergens, and `confirm_high_value: true`. However, for external MCP clients calling `/mcp` directly, the server cannot independently observe whether a human actually typed "yes". Only the Genie web agent has the conversational confirmation gate (`lib/agent/confirmationGate.ts`).
- **Opening hours flag (`ENFORCE_HOURS`):** `is_open: false` is always enforced. Checking `open_hours` (`10:00-23:00` and overnight `18:00-02:00` in IST) sits behind `ENFORCE_HOURS=true` (default `false`) so automated evaluations running late at night do not fail.
- **ETA approximation:** `max(prep_minutes) + haversine_km × 3` (~20 km/h) rounded up conservatively; ignores real-time traffic and batching.
- **Polling vs SSE:** Order tracking uses 5-second HTTP polling rather than long-lived SSE connections, which suits Vercel serverless execution cleanly.
- **LLM rate limits:** Free-tier Groq TPM limits caused backoff waits during batch evals (avg latency ~31.6s in `evals/results.json`). Interactive single-turn requests without TPM contention complete in ~1–4s.
- **Exact dish matching in Pune (#5):** Intent #5 (`"10 paneer biryanis"` in Pune) found no exact `paneer biryani` token match in Pune, so Genie honestly refused without ordering rather than substituting silently.
