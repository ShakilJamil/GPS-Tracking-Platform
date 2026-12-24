import pg from "pg";

const { Pool } = pg;

export function createApiPool(databaseUrl: string, max = 15): pg.Pool {
  return new Pool({
    connectionString: databaseUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

/**
 * Execute a DB transaction with explicit Postgres Row-Level Security context.
 * `tenantId` scopes tenant-owned tables; `bypassRls = true` is strictly for
 * authenticated `super_admin` or internal system lookup paths.
 */
export async function withRlsTx<T>(
  pool: pg.Pool,
  scope: { tenantId?: string | null; bypassRls?: boolean },
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (scope.bypassRls) {
      await client.query("SET LOCAL app.bypass_rls = 'true'");
    } else if (scope.tenantId) {
      await client.query("SET LOCAL app.tenant_id = $1", [scope.tenantId]);
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
