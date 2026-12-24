import type { Pool } from "pg";
import { withRlsTx } from "./db.js";
import type {
  ApiDataStore,
  AuditLogRecord,
  DeviceAssignmentRecord,
  DeviceRecord,
  LiveVehicleState,
  PasswordResetTokenRecord,
  PositionPoint,
  RefreshTokenRecord,
  SimRecord,
  TenantRecord,
  TripRecord,
  UserRecord,
  VehiclePermissionRecord,
  VehicleRecord,
} from "./ports.js";

/**
 * Production PostgreSQL implementation of `ApiDataStore`.
 * Executes tenant-scoped queries inside RLS transactions where applicable.
 */
export class PostgresApiDataStore implements ApiDataStore {
  constructor(private readonly pool: Pool) {}

  async createTenant(input: Omit<TenantRecord, "id" | "createdAt">): Promise<TenantRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO tenants (parent_id, type, name, status, max_devices, locale)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, parent_id, type, name, status, max_devices, locale, created_at`,
      [input.parentId, input.type, input.name, input.status, input.maxDevices, input.locale],
    );
    return mapTenant(rows[0]);
  }

  async getTenantById(id: string): Promise<TenantRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT id, parent_id, type, name, status, max_devices, locale, created_at
       FROM tenants WHERE id = $1`,
      [id],
    );
    return rows[0] ? mapTenant(rows[0]) : null;
  }

  async listTenants(accessibleIds: string[] | null): Promise<TenantRecord[]> {
    const { rows } =
      accessibleIds === null
        ? await this.pool.query(
            `SELECT id, parent_id, type, name, status, max_devices, locale, created_at FROM tenants ORDER BY created_at DESC`,
          )
        : await this.pool.query(
            `SELECT id, parent_id, type, name, status, max_devices, locale, created_at FROM tenants WHERE id = ANY($1::uuid[]) ORDER BY created_at DESC`,
            [accessibleIds],
          );
    return rows.map(mapTenant);
  }

  async listChildTenantIds(parentTenantId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM tenants WHERE parent_id = $1`,
      [parentTenantId],
    );
    return rows.map((r) => r.id);
  }

  async createUser(
    input: Omit<UserRecord, "id" | "createdAt" | "failedLoginAttempts" | "lockedUntil" | "isDeleted" | "deletedAt">,
  ): Promise<UserRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO users (tenant_id, role, name, email, password_hash, phone, pin_hash, locale)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [input.tenantId, input.role, input.name, input.email.toLowerCase(), input.passwordHash, input.phone, input.pinHash, input.locale],
    );
    return mapUser(rows[0]);
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM users WHERE LOWER(email) = LOWER($1)`, [email]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async updateUserLoginFailure(id: string, failedAttempts: number, lockedUntil: string | null): Promise<void> {
    await this.pool.query(
      `UPDATE users SET failed_login_attempts = $2, locked_until = $3, updated_at = now() WHERE id = $1`,
      [id, failedAttempts, lockedUntil],
    );
  }

  async resetUserLoginFailures(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1`,
      [id],
    );
  }

  async updateUserPassword(id: string, passwordHash: string): Promise<void> {
    await this.pool.query(
      `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
      [id, passwordHash],
    );
  }

  async anonymizeAndDeleteUser(id: string, deletedAt: string): Promise<void> {
    await this.pool.query(
      `UPDATE users SET
         name = 'Deleted User',
         email = 'deleted-' || id::text || '@deleted.local',
         phone = NULL,
         pin_hash = NULL,
         password_hash = 'REVOKED',
         is_deleted = true,
         deleted_at = $2,
         updated_at = now()
       WHERE id = $1`,
      [id, deletedAt],
    );
  }

  async createRefreshToken(input: Omit<RefreshTokenRecord, "id" | "createdAt" | "revokedAt">): Promise<RefreshTokenRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [input.userId, input.familyId, input.tokenHash, input.expiresAt],
    );
    return mapRefresh(rows[0]);
  }

  async getRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM refresh_tokens WHERE token_hash = $1`, [tokenHash]);
    return rows[0] ? mapRefresh(rows[0]) : null;
  }

  async revokeRefreshToken(id: string, revokedAt: string): Promise<void> {
    await this.pool.query(`UPDATE refresh_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL`, [id, revokedAt]);
  }

  async revokeRefreshFamily(familyId: string, revokedAt: string): Promise<void> {
    await this.pool.query(`UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL`, [familyId, revokedAt]);
  }

  async revokeAllUserRefreshTokens(userId: string, revokedAt: string): Promise<void> {
    await this.pool.query(`UPDATE refresh_tokens SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL`, [userId, revokedAt]);
  }

  async createPasswordResetToken(
    input: Omit<PasswordResetTokenRecord, "id" | "createdAt" | "consumedAt">,
  ): Promise<PasswordResetTokenRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, issued_by, expires_at)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [input.userId, input.tokenHash, input.issuedBy, input.expiresAt],
    );
    return mapPasswordReset(rows[0]);
  }

  async getPasswordResetTokenByHash(tokenHash: string): Promise<PasswordResetTokenRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM password_reset_tokens WHERE token_hash = $1`, [tokenHash]);
    return rows[0] ? mapPasswordReset(rows[0]) : null;
  }

  async consumePasswordResetToken(id: string, consumedAt: string): Promise<void> {
    await this.pool.query(`UPDATE password_reset_tokens SET consumed_at = $2 WHERE id = $1`, [id, consumedAt]);
  }

  async createSim(input: Omit<SimRecord, "id">): Promise<SimRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO sims (tenant_id, msisdn, iccid, carrier, apn, plan_expiry, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [input.tenantId, input.msisdn, input.iccid, input.carrier, input.apn, input.planExpiry, input.status],
    );
    return mapSim(rows[0]);
  }

  async getSimById(id: string): Promise<SimRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM sims WHERE id = $1`, [id]);
    return rows[0] ? mapSim(rows[0]) : null;
  }

  async listSims(tenantIds: string[] | null): Promise<SimRecord[]> {
    const { rows } =
      tenantIds === null
        ? await this.pool.query(`SELECT * FROM sims ORDER BY created_at DESC`)
        : await this.pool.query(`SELECT * FROM sims WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC`, [tenantIds]);
    return rows.map(mapSim);
  }

  async createDevice(input: Omit<DeviceRecord, "id">): Promise<DeviceRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO devices (tenant_id, sim_id, imei, protocol, model, firmware, status, allowlisted, cutoff_speed_limit_kph, cutoff_freshness_s, relay_state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [
        input.tenantId,
        input.simId,
        input.imei,
        input.protocol,
        input.model,
        input.firmware,
        input.status,
        input.allowlisted,
        input.cutoffSpeedLimitKph,
        input.cutoffFreshnessS,
        input.relayState,
      ],
    );
    return mapDevice(rows[0]);
  }

  async getDeviceByImei(imei: string): Promise<DeviceRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM devices WHERE imei = $1`, [imei]);
    return rows[0] ? mapDevice(rows[0]) : null;
  }

  async getDeviceById(id: string): Promise<DeviceRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM devices WHERE id = $1`, [id]);
    return rows[0] ? mapDevice(rows[0]) : null;
  }

  async listDevices(tenantIds: string[] | null): Promise<DeviceRecord[]> {
    const { rows } =
      tenantIds === null
        ? await this.pool.query(`SELECT * FROM devices ORDER BY created_at DESC`)
        : await this.pool.query(`SELECT * FROM devices WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC`, [tenantIds]);
    return rows.map(mapDevice);
  }

  async updateDevice(
    id: string,
    patch: Partial<Pick<DeviceRecord, "tenantId" | "simId" | "status" | "allowlisted" | "cutoffSpeedLimitKph" | "cutoffFreshnessS">>,
  ): Promise<DeviceRecord> {
    const { rows } = await this.pool.query(
      `UPDATE devices SET
         tenant_id = COALESCE($2, tenant_id),
         sim_id = COALESCE($3, sim_id),
         status = COALESCE($4, status),
         allowlisted = COALESCE($5, allowlisted),
         cutoff_speed_limit_kph = COALESCE($6, cutoff_speed_limit_kph),
         cutoff_freshness_s = COALESCE($7, cutoff_freshness_s),
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        id,
        patch.tenantId ?? null,
        patch.simId ?? null,
        patch.status ?? null,
        patch.allowlisted ?? null,
        patch.cutoffSpeedLimitKph ?? null,
        patch.cutoffFreshnessS ?? null,
      ],
    );
    return mapDevice(rows[0]);
  }

  async createVehicle(input: Omit<VehicleRecord, "id" | "createdAt">): Promise<VehicleRecord> {
    return withRlsTx(this.pool, { tenantId: input.tenantId }, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO vehicles (tenant_id, name, plate_no, vehicle_type, odometer_offset_m, overspeed_limit_kph, active_device_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [input.tenantId, input.name, input.plateNo, input.vehicleType, input.odometerOffsetM, input.overspeedLimitKph, input.activeDeviceId],
      );
      return mapVehicle(rows[0]);
    });
  }

  async getVehicleById(id: string): Promise<VehicleRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(`SELECT * FROM vehicles WHERE id = $1`, [id]);
      return rows[0] ? mapVehicle(rows[0]) : null;
    });
  }

  async listVehicles(tenantIds: string[] | null, allowedVehicleIds: string[] | null): Promise<VehicleRecord[]> {
    const scope =
      tenantIds !== null && tenantIds.length === 1
        ? { tenantId: tenantIds[0] }
        : { bypassRls: true };
    return withRlsTx(this.pool, scope, async (client) => {
      if (allowedVehicleIds !== null) {
        const { rows } = await client.query(
          `SELECT * FROM vehicles WHERE tenant_id = ANY($1::uuid[]) AND id = ANY($2::uuid[]) ORDER BY created_at DESC`,
          [tenantIds, allowedVehicleIds],
        );
        return rows.map(mapVehicle);
      }
      if (tenantIds !== null) {
        const { rows } = await client.query(
          `SELECT * FROM vehicles WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC`,
          [tenantIds],
        );
        return rows.map(mapVehicle);
      }
      const { rows } = await client.query(`SELECT * FROM vehicles ORDER BY created_at DESC`);
      return rows.map(mapVehicle);
    });
  }

  async updateVehicle(
    id: string,
    patch: Partial<Pick<VehicleRecord, "name" | "plateNo" | "vehicleType" | "overspeedLimitKph" | "activeDeviceId">>,
  ): Promise<VehicleRecord> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `UPDATE vehicles SET
           name = COALESCE($2, name),
           plate_no = COALESCE($3, plate_no),
           vehicle_type = COALESCE($4, vehicle_type),
           overspeed_limit_kph = COALESCE($5, overspeed_limit_kph),
           active_device_id = COALESCE($6, active_device_id),
           updated_at = now()
         WHERE id = $1 RETURNING *`,
        [id, patch.name ?? null, patch.plateNo ?? null, patch.vehicleType ?? null, patch.overspeedLimitKph ?? null, patch.activeDeviceId ?? null],
      );
      return mapVehicle(rows[0]);
    });
  }

  async recordDeviceAssignment(input: {
    tenantId: string;
    deviceId: string;
    vehicleId: string;
    simId: string | null;
    assignedBy: string | null;
  }): Promise<DeviceAssignmentRecord> {
    return withRlsTx(this.pool, { tenantId: input.tenantId }, async (client) => {
      await client.query(
        `UPDATE device_assignments SET unassigned_at = now()
         WHERE (vehicle_id = $1 OR device_id = $2) AND unassigned_at IS NULL`,
        [input.vehicleId, input.deviceId],
      );
      const { rows } = await client.query(
        `INSERT INTO device_assignments (tenant_id, device_id, vehicle_id, sim_id, assigned_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [input.tenantId, input.deviceId, input.vehicleId, input.simId, input.assignedBy],
      );
      return mapAssignment(rows[0]);
    });
  }

  async listDeviceAssignments(vehicleId: string): Promise<DeviceAssignmentRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM device_assignments WHERE vehicle_id = $1 ORDER BY assigned_at DESC`,
      [vehicleId],
    );
    return rows.map(mapAssignment);
  }

  async upsertVehiclePermission(perm: VehiclePermissionRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_vehicle_permissions (user_id, vehicle_id, tenant_id, can_view, can_manage_geofence, can_cutoff, can_restore)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, vehicle_id) DO UPDATE SET
         can_view = EXCLUDED.can_view,
         can_manage_geofence = EXCLUDED.can_manage_geofence,
         can_cutoff = EXCLUDED.can_cutoff,
         can_restore = EXCLUDED.can_restore`,
      [perm.userId, perm.vehicleId, perm.tenantId, perm.canView, perm.canManageGeofence, perm.canCutoff, perm.canRestore],
    );
  }

  async getVehiclePermission(userId: string, vehicleId: string): Promise<VehiclePermissionRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM user_vehicle_permissions WHERE user_id = $1 AND vehicle_id = $2`,
      [userId, vehicleId],
    );
    return rows[0] ? mapPermission(rows[0]) : null;
  }

  async listUserVehicleIds(userId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ vehicle_id: string }>(
      `SELECT vehicle_id FROM user_vehicle_permissions WHERE user_id = $1 AND can_view = true`,
      [userId],
    );
    return rows.map((r) => r.vehicle_id);
  }

  async listLiveVehicles(tenantIds: string[] | null, allowedVehicleIds: string[] | null): Promise<LiveVehicleState[]> {
    const scope =
      tenantIds !== null && tenantIds.length === 1
        ? { tenantId: tenantIds[0] }
        : { bypassRls: true };
    return withRlsTx(this.pool, scope, async (client) => {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (tenantIds !== null) {
        params.push(tenantIds);
        clauses.push(`v.tenant_id = ANY($${params.length}::uuid[])`);
      }
      if (allowedVehicleIds !== null) {
        params.push(allowedVehicleIds);
        clauses.push(`v.id = ANY($${params.length}::uuid[])`);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const { rows } = await client.query(
        `SELECT v.id AS vehicle_id, v.tenant_id, v.name, v.plate_no,
                d.id AS device_id, d.imei,
                ST_Y(s.location::geometry) AS lat,
                ST_X(s.location::geometry) AS lng,
                s.speed_kph, s.heading, s.ignition, s.gps_valid, s.relay_state,
                s.status, s.device_time, s.received_at, s.last_heartbeat_at
         FROM vehicle_latest_state s
         JOIN devices d ON d.id = s.device_id
         JOIN vehicles v ON v.active_device_id = d.id
         ${where}
         ORDER BY s.device_time DESC`,
        params,
      );
      return rows.map((r) => ({
        vehicleId: String(r.vehicle_id),
        tenantId: String(r.tenant_id),
        deviceId: String(r.device_id),
        imei: String(r.imei),
        name: String(r.name),
        plateNo: r.plate_no ? String(r.plate_no) : null,
        lat: Number(r.lat),
        lng: Number(r.lng),
        speedKph: Number(r.speed_kph),
        heading: Number(r.heading),
        ignition: r.ignition === null ? null : Boolean(r.ignition),
        gpsValid: Boolean(r.gps_valid),
        relayState: r.relay_state as LiveVehicleState["relayState"],
        status: r.status as LiveVehicleState["status"],
        deviceTime: new Date(r.device_time).toISOString(),
        receivedAt: new Date(r.received_at).toISOString(),
        lastHeartbeatAt: r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toISOString() : null,
      }));
    });
  }

  async queryPositions(input: {
    deviceId: string;
    from: string;
    to: string;
    cursor: string | null;
    limit: number;
  }): Promise<{ points: PositionPoint[]; nextCursor: string | null }> {
    const cursorTime = input.cursor ? Buffer.from(input.cursor, "base64url").toString("utf8") : null;
    const { rows } = await this.pool.query(
      `SELECT device_id, device_time, received_at,
              ST_Y(location::geometry) AS lat,
              ST_X(location::geometry) AS lng,
              speed_kph, heading, altitude_m, hdop, satellites,
              gps_valid, ignition, is_buffered, is_anomaly
       FROM positions
       WHERE device_id = $1
         AND device_time >= $2
         AND device_time <= $3
         AND ($4::timestamptz IS NULL OR device_time > $4::timestamptz)
       ORDER BY device_time ASC
       LIMIT $5`,
      [input.deviceId, input.from, input.to, cursorTime, input.limit + 1],
    );
    const hasMore = rows.length > input.limit;
    const sliced = hasMore ? rows.slice(0, input.limit) : rows;
    const points: PositionPoint[] = sliced.map((r) => ({
      deviceId: String(r.device_id),
      deviceTime: new Date(r.device_time).toISOString(),
      receivedAt: new Date(r.received_at).toISOString(),
      lat: Number(r.lat),
      lng: Number(r.lng),
      speedKph: Number(r.speed_kph),
      heading: Number(r.heading),
      altitudeM: r.altitude_m === null ? null : Number(r.altitude_m),
      hdop: r.hdop === null ? null : Number(r.hdop),
      satellites: r.satellites === null ? null : Number(r.satellites),
      gpsValid: Boolean(r.gps_valid),
      ignition: r.ignition === null ? null : Boolean(r.ignition),
      isBuffered: Boolean(r.is_buffered),
      isAnomaly: Boolean(r.is_anomaly),
    }));
    const last = points[points.length - 1];
    return {
      points,
      nextCursor: hasMore && last ? Buffer.from(last.deviceTime, "utf8").toString("base64url") : null,
    };
  }

  async listTrips(vehicleId: string, from: string, to: string): Promise<TripRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT id, tenant_id, vehicle_id, device_id, start_time, end_time,
                ST_Y(start_loc::geometry) AS start_lat, ST_X(start_loc::geometry) AS start_lng,
                ST_Y(end_loc::geometry) AS end_lat, ST_X(end_loc::geometry) AS end_lng,
                distance_m, max_speed_kph, avg_speed_kph, idle_sec, duration_sec
         FROM trips
         WHERE vehicle_id = $1 AND start_time >= $2 AND start_time <= $3
         ORDER BY start_time DESC`,
        [vehicleId, from, to],
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        vehicleId: String(r.vehicle_id),
        deviceId: String(r.device_id),
        startTime: new Date(r.start_time).toISOString(),
        endTime: new Date(r.end_time).toISOString(),
        startLat: Number(r.start_lat),
        startLng: Number(r.start_lng),
        endLat: Number(r.end_lat),
        endLng: Number(r.end_lng),
        distanceM: Number(r.distance_m),
        maxSpeedKph: Number(r.max_speed_kph),
        avgSpeedKph: Number(r.avg_speed_kph),
        idleSec: Number(r.idle_sec),
        durationSec: Number(r.duration_sec),
      }));
    });
  }

  async appendAuditLog(entry: Omit<AuditLogRecord, "id" | "createdAt">): Promise<AuditLogRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO audit_logs (tenant_id, actor_id, action, target_type, target_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING *`,
      [entry.tenantId, entry.actorId, entry.action, entry.targetType, entry.targetId, JSON.stringify(entry.metadata)],
    );
    return mapAudit(rows[0]);
  }

  async listAuditLogs(tenantIds: string[] | null, limit: number): Promise<AuditLogRecord[]> {
    const { rows } =
      tenantIds === null
        ? await this.pool.query(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1`, [limit])
        : await this.pool.query(
            `SELECT * FROM audit_logs WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC LIMIT $2`,
            [tenantIds, limit],
          );
    return rows.map(mapAudit);
  }
}

// Row mappers
const iso = (v: unknown) => new Date(String(v)).toISOString();
const optIso = (v: unknown) => (v === null || v === undefined ? null : iso(v));

function mapTenant(r: Record<string, unknown>): TenantRecord {
  return {
    id: String(r.id),
    parentId: r.parent_id ? String(r.parent_id) : null,
    type: r.type as TenantRecord["type"],
    name: String(r.name),
    status: r.status as TenantRecord["status"],
    maxDevices: Number(r.max_devices),
    locale: r.locale as TenantRecord["locale"],
    createdAt: iso(r.created_at),
  };
}
function mapUser(r: Record<string, unknown>): UserRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    role: r.role as UserRecord["role"],
    name: String(r.name),
    email: String(r.email),
    passwordHash: String(r.password_hash),
    phone: r.phone ? String(r.phone) : null,
    pinHash: r.pin_hash ? String(r.pin_hash) : null,
    locale: r.locale as UserRecord["locale"],
    failedLoginAttempts: Number(r.failed_login_attempts),
    lockedUntil: optIso(r.locked_until),
    isDeleted: Boolean(r.is_deleted),
    deletedAt: optIso(r.deleted_at),
    createdAt: iso(r.created_at),
  };
}
function mapRefresh(r: Record<string, unknown>): RefreshTokenRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    familyId: String(r.family_id),
    tokenHash: String(r.token_hash),
    expiresAt: iso(r.expires_at),
    revokedAt: optIso(r.revoked_at),
    createdAt: iso(r.created_at),
  };
}
function mapPasswordReset(r: Record<string, unknown>): PasswordResetTokenRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    tokenHash: String(r.token_hash),
    issuedBy: r.issued_by ? String(r.issued_by) : null,
    expiresAt: iso(r.expires_at),
    consumedAt: optIso(r.consumed_at),
    createdAt: iso(r.created_at),
  };
}
function mapSim(r: Record<string, unknown>): SimRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    msisdn: String(r.msisdn),
    iccid: r.iccid ? String(r.iccid) : null,
    carrier: r.carrier as SimRecord["carrier"],
    apn: r.apn ? String(r.apn) : null,
    planExpiry: optIso(r.plan_expiry),
    status: r.status as SimRecord["status"],
  };
}
function mapDevice(r: Record<string, unknown>): DeviceRecord {
  return {
    id: String(r.id),
    tenantId: r.tenant_id ? String(r.tenant_id) : null,
    simId: r.sim_id ? String(r.sim_id) : null,
    imei: String(r.imei),
    protocol: String(r.protocol),
    model: r.model ? String(r.model) : null,
    firmware: r.firmware ? String(r.firmware) : null,
    status: r.status as DeviceRecord["status"],
    allowlisted: Boolean(r.allowlisted),
    cutoffSpeedLimitKph: Number(r.cutoff_speed_limit_kph),
    cutoffFreshnessS: Number(r.cutoff_freshness_s),
    relayState: r.relay_state as DeviceRecord["relayState"],
  };
}
function mapVehicle(r: Record<string, unknown>): VehicleRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    name: String(r.name),
    plateNo: r.plate_no ? String(r.plate_no) : null,
    vehicleType: String(r.vehicle_type),
    odometerOffsetM: Number(r.odometer_offset_m),
    overspeedLimitKph: r.overspeed_limit_kph === null ? null : Number(r.overspeed_limit_kph),
    activeDeviceId: r.active_device_id ? String(r.active_device_id) : null,
    createdAt: iso(r.created_at),
  };
}
function mapAssignment(r: Record<string, unknown>): DeviceAssignmentRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    deviceId: String(r.device_id),
    vehicleId: String(r.vehicle_id),
    simId: r.sim_id ? String(r.sim_id) : null,
    assignedAt: iso(r.assigned_at),
    unassignedAt: optIso(r.unassigned_at),
    assignedBy: r.assigned_by ? String(r.assigned_by) : null,
  };
}
function mapPermission(r: Record<string, unknown>): VehiclePermissionRecord {
  return {
    userId: String(r.user_id),
    vehicleId: String(r.vehicle_id),
    tenantId: String(r.tenant_id),
    canView: Boolean(r.can_view),
    canManageGeofence: Boolean(r.can_manage_geofence),
    canCutoff: Boolean(r.can_cutoff),
    canRestore: Boolean(r.can_restore),
  };
}
function mapAudit(r: Record<string, unknown>): AuditLogRecord {
  return {
    id: String(r.id),
    tenantId: r.tenant_id ? String(r.tenant_id) : null,
    actorId: r.actor_id ? String(r.actor_id) : null,
    action: String(r.action),
    targetType: String(r.target_type),
    targetId: String(r.target_id),
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    createdAt: iso(r.created_at),
  };
}
