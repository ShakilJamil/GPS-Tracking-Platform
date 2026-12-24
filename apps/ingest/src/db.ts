import pg from "pg";

const { Pool } = pg;

export function createPool(databaseUrl: string, max = 10): pg.Pool {
  return new Pool({
    connectionString: databaseUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}
