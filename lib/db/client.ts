import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

/**
 * Returns a Drizzle client backed by Neon's HTTP serverless driver.
 * Reads DATABASE_URL lazily so Next.js build doesn't fail when env vars
 * aren't loaded yet.
 */
export function getDb() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not configured");
  }
  const sql = neon(url);
  return drizzle({ client: sql, schema });
}

export type DbClient = ReturnType<typeof getDb>;
