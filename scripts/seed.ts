import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { seedDatabase } from "../lib/db/seed";

function loadEnvFile(filename: string) {
  const filePath = path.join(process.cwd(), filename);
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    const val = rawVal.replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvFile(".env.local");
  loadEnvFile(".env");

  if (!process.env.DATABASE_URL) {
    console.error("ERROR: DATABASE_URL is not set. Add it to .env.local.");
    process.exit(1);
  }

  const counts = await seedDatabase();
  console.log(
    `Seed complete: ${counts.restaurants} restaurants, ${counts.dishes} dishes.`
  );
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
