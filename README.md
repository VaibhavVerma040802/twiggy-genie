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
