import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPool } from "./db.js";
import { loadIngestConfig } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..", "migrations");

export async function runMigrations(databaseUrl: string): Promise<string[]> {
  const pool = createPool(databaseUrl, 2);
  const applied: string[] = [];
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    const existingRows = await pool.query<{ filename: string }>(
      "SELECT filename FROM schema_migrations",
    );
    const done = new Set(existingRows.rows.map((r) => r.filename));

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (filename) VALUES ($1)",
          [file],
        );
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration failed (${file}): ${String(err)}`);
      } finally {
        client.release();
      }
    }
    return applied;
  } finally {
    await pool.end();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/dist/migrate.js") ||
    process.argv[1].endsWith("\\dist\\migrate.js"));
if (isMain) {
  const config = loadIngestConfig();
  void runMigrations(config.DATABASE_URL).then((applied) => {
    console.log(
      applied.length === 0
        ? "No pending migrations."
        : `Applied migrations: ${applied.join(", ")}`,
    );
  });
}
