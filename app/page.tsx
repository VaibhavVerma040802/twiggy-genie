import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6 py-16">
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-700">
          Phase 0 · Skeleton
        </p>
        <h1 className="text-4xl font-bold tracking-tight text-stone-900">
          Twiggy Genie
        </h1>
        <p className="text-stone-600">
          Safe food ordering powered by a shared commerce core, an MCP server at{" "}
          <code className="rounded bg-stone-200 px-1.5 py-0.5 text-sm">/mcp</code>,
          and the Genie web agent.
        </p>
      </div>

      <div className="rounded-lg border border-stone-200 bg-white p-4 text-sm text-stone-700">
        <p className="font-medium text-stone-900">Health check</p>
        <p className="mt-1">
          Verify database connectivity at{" "}
          <Link
            href="/api/health"
            className="font-mono text-amber-700 underline underline-offset-2"
          >
            /api/health
          </Link>
          .
        </p>
      </div>
    </main>
  );
}
