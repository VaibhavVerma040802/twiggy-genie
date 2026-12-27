import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { ok: false, db: "unconfigured", error: "DATABASE_URL is not set" },
      { status: 503 }
    );
  }

  try {
    const db = getDb();
    await db.execute(sql`select 1`);
    return NextResponse.json({ ok: true, db: "connected" }, { status: 200 });
  } catch (err) {
    console.error("Health check failed:", err);
    return NextResponse.json(
      { ok: false, db: "error", error: "Database connection failed" },
      { status: 503 }
    );
  }
}
