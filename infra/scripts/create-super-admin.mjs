/**
 * One-shot production bootstrap script to create the root platform tenant and
 * initial `super_admin` user in PostgreSQL (Argon2id password hash, zero defaults).
 *
 * Usage:
 *   DATABASE_URL=postgres://... \
 *   SUPER_ADMIN_EMAIL=you@example.com \
 *   SUPER_ADMIN_PASSWORD='StrongPassword123!' \
 *   SUPER_ADMIN_NAME='Owner Admin' \
 *   node infra/scripts/create-super-admin.mjs
 */
import pg from "pg";
import { hashSecret } from "../../apps/api/dist/index.js";

const { DATABASE_URL, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD, SUPER_ADMIN_NAME } = process.env;

if (!DATABASE_URL || !SUPER_ADMIN_EMAIL || !SUPER_ADMIN_PASSWORD) {
  console.error("ERROR: DATABASE_URL, SUPER_ADMIN_EMAIL, and SUPER_ADMIN_PASSWORD are required.");
  process.exit(1);
}
if (SUPER_ADMIN_PASSWORD.length < 12) {
  console.error("ERROR: SUPER_ADMIN_PASSWORD must be at least 12 characters.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: DATABASE_URL });
try {
  const email = SUPER_ADMIN_EMAIL.trim().toLowerCase();
  const existingUser = await pool.query(`SELECT id, email FROM users WHERE LOWER(email) = LOWER($1)`, [email]);
  if (existingUser.rows.length > 0) {
    console.log(`[bootstrap] super_admin already exists: ${email} (id=${existingUser.rows[0].id})`);
    process.exit(0);
  }

  const rootRes = await pool.query(`SELECT id FROM tenants WHERE type = 'platform' LIMIT 1`);
  let platformId;
  if (rootRes.rows.length > 0) {
    platformId = rootRes.rows[0].id;
  } else {
    const inserted = await pool.query(
      `INSERT INTO tenants (parent_id, type, name, status, max_devices, locale)
       VALUES (NULL, 'platform', 'Platform Root', 'active', 100000, 'en')
       RETURNING id`,
    );
    platformId = inserted.rows[0].id;
  }

  const passwordHash = await hashSecret(SUPER_ADMIN_PASSWORD);
  const userRes = await pool.query(
    `INSERT INTO users (tenant_id, role, name, email, password_hash, locale)
     VALUES ($1, 'super_admin', $2, $3, $4, 'en')
     RETURNING id, email, role`,
    [platformId, SUPER_ADMIN_NAME?.trim() || "Super Admin", email, passwordHash],
  );
  console.log("[bootstrap] Created:", userRes.rows[0]);
} finally {
  await pool.end();
}
