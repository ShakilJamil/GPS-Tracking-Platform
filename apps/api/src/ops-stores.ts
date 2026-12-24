import type { Pool } from "pg";
import { newUuid } from "./crypto.js";
import { withRlsTx } from "./db.js";
import type {
  AlertRecord,
  AlertRuleRecord,
  AlertType,
  ExportJobRecord,
  GeofenceRecord,
  OpsStorePort,
  SubscriptionRecord,
} from "./ops-ports.js";

/**
 * TEST & DEMO ONLY in-memory implementation of `OpsStorePort`.
 */
export class InMemoryOpsStore implements OpsStorePort {
  public readonly geofences = new Map<string, GeofenceRecord>();
  public readonly alertRules = new Map<string, AlertRuleRecord>();
  public readonly alerts = new Map<string, AlertRecord>();
  public readonly subscriptions = new Map<string, SubscriptionRecord>();
  public readonly exports = new Map<string, ExportJobRecord>();

  async createGeofence(input: Omit<GeofenceRecord, "id" | "createdAt">): Promise<GeofenceRecord> {
    const rec: GeofenceRecord = { ...input, id: newUuid(), createdAt: new Date().toISOString() };
    this.geofences.set(rec.id, rec);
    return rec;
  }
  async getGeofenceById(id: string) { return this.geofences.get(id) ?? null; }
  async listGeofences(tenantIds: string[] | null) {
    const all = Array.from(this.geofences.values());
    return tenantIds === null ? all : all.filter((g) => tenantIds.includes(g.tenantId));
  }
  async updateGeofence(id: string, patch: Partial<Pick<GeofenceRecord, "name" | "vehicleIds" | "alertOnEnter" | "alertOnExit" | "radiusM" | "centerLat" | "centerLng" | "polygon">>) {
    const prev = this.geofences.get(id);
    if (!prev) throw new Error("geofence not found");
    const next = { ...prev, ...patch };
    this.geofences.set(id, next);
    return next;
  }
  async deleteGeofence(id: string) { this.geofences.delete(id); }

  async listAlertRules(tenantIds: string[] | null) {
    const all = Array.from(this.alertRules.values());
    return tenantIds === null ? all : all.filter((r) => tenantIds.includes(r.tenantId));
  }
  async upsertAlertRule(input: Omit<AlertRuleRecord, "id" | "createdAt">): Promise<AlertRuleRecord> {
    const existing = Array.from(this.alertRules.values()).find(
      (r) => r.tenantId === input.tenantId && r.vehicleId === input.vehicleId && r.type === input.type,
    );
    if (existing) {
      const updated = { ...existing, enabled: input.enabled, threshold: input.threshold };
      this.alertRules.set(existing.id, updated);
      return updated;
    }
    const created: AlertRuleRecord = { ...input, id: newUuid(), createdAt: new Date().toISOString() };
    this.alertRules.set(created.id, created);
    return created;
  }

  async createAlert(input: Omit<AlertRecord, "id" | "createdAt" | "acknowledgedBy" | "acknowledgedAt">): Promise<AlertRecord> {
    const rec: AlertRecord = { ...input, id: newUuid(), acknowledgedBy: null, acknowledgedAt: null, createdAt: new Date().toISOString() };
    this.alerts.set(rec.id, rec);
    return rec;
  }
  async getAlertById(id: string) { return this.alerts.get(id) ?? null; }
  async listAlerts(tenantIds: string[] | null, opts?: { type?: AlertType; unackedOnly?: boolean; limit?: number }) {
    return Array.from(this.alerts.values())
      .filter((a) => {
        if (tenantIds !== null && !tenantIds.includes(a.tenantId)) return false;
        if (opts?.type && a.type !== opts.type) return false;
        if (opts?.unackedOnly && a.acknowledgedAt !== null) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, opts?.limit ?? 100);
  }
  async acknowledgeAlert(id: string, userId: string, ackedAt: string) {
    const prev = this.alerts.get(id);
    if (!prev) throw new Error("alert not found");
    const next = { ...prev, acknowledgedBy: userId, acknowledgedAt: ackedAt };
    this.alerts.set(id, next);
    return next;
  }

  async createSubscription(input: Omit<SubscriptionRecord, "id">): Promise<SubscriptionRecord> {
    const rec: SubscriptionRecord = { ...input, id: newUuid() };
    this.subscriptions.set(rec.id, rec);
    return rec;
  }
  async getSubscriptionById(id: string) { return this.subscriptions.get(id) ?? null; }
  async listSubscriptions(tenantIds: string[] | null) {
    const all = Array.from(this.subscriptions.values());
    return tenantIds === null ? all : all.filter((s) => tenantIds.includes(s.tenantId));
  }
  async updateSubscription(id: string, patch: Partial<Pick<SubscriptionRecord, "planCode" | "expiresAt" | "status">>) {
    const prev = this.subscriptions.get(id);
    if (!prev) throw new Error("subscription not found");
    const next = { ...prev, ...patch };
    this.subscriptions.set(id, next);
    return next;
  }

  async createExportJob(input: Omit<ExportJobRecord, "id" | "createdAt">): Promise<ExportJobRecord> {
    const rec: ExportJobRecord = { ...input, id: newUuid(), createdAt: new Date().toISOString() };
    this.exports.set(rec.id, rec);
    return rec;
  }
  async getExportJobById(id: string) { return this.exports.get(id) ?? null; }
  async listExportJobs(tenantIds: string[] | null) {
    const all = Array.from(this.exports.values());
    return (tenantIds === null ? all : all.filter((e) => tenantIds.includes(e.tenantId)))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }
  async updateExportJob(id: string, patch: Partial<Pick<ExportJobRecord, "status" | "fileName" | "contentType" | "error" | "expiresAt">>) {
    const prev = this.exports.get(id);
    if (!prev) throw new Error("export job not found");
    const next = { ...prev, ...patch };
    this.exports.set(id, next);
    return next;
  }
}

/**
 * Production PostgreSQL + PostGIS implementation of `OpsStorePort`.
 */
export class PostgresOpsStore implements OpsStorePort {
  constructor(private readonly pool: Pool) {}

  async createGeofence(input: Omit<GeofenceRecord, "id" | "createdAt">): Promise<GeofenceRecord> {
    return withRlsTx(this.pool, { tenantId: input.tenantId }, async (client) => {
      const geoJsonPoly =
        input.shapeType === "polygon" && input.polygon
          ? JSON.stringify({ type: "Polygon", coordinates: [closeRing(input.polygon)] })
          : null;
      const { rows } = await client.query(
        `INSERT INTO geofences (tenant_id, name, shape_type, center, radius_m, geom)
         VALUES (
           $1, $2, $3,
           CASE WHEN $4::double precision IS NOT NULL AND $5::double precision IS NOT NULL
                THEN ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography ELSE NULL END,
           $6,
           CASE WHEN $7::text IS NOT NULL
                THEN ST_SetSRID(ST_GeomFromGeoJSON($7), 4326)::geography ELSE NULL END
         )
         RETURNING id, tenant_id, name, shape_type,
                   ST_Y(center::geometry) AS center_lat, ST_X(center::geometry) AS center_lng,
                   radius_m, ST_AsGeoJSON(geom) AS geom_json, created_at`,
        [input.tenantId, input.name, input.shapeType, input.centerLat, input.centerLng, input.radiusM, geoJsonPoly],
      );
      const id = String(rows[0].id);
      for (const vid of input.vehicleIds) {
        await client.query(
          `INSERT INTO geofence_vehicles (geofence_id, vehicle_id, alert_on_enter, alert_on_exit)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [id, vid, input.alertOnEnter, input.alertOnExit],
        );
      }
      return mapGeofence(rows[0], input.vehicleIds, input.alertOnEnter, input.alertOnExit);
    });
  }

  async getGeofenceById(id: string): Promise<GeofenceRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT id, tenant_id, name, shape_type,
                ST_Y(center::geometry) AS center_lat, ST_X(center::geometry) AS center_lng,
                radius_m, ST_AsGeoJSON(geom) AS geom_json, created_at
         FROM geofences WHERE id = $1`,
        [id],
      );
      if (!rows[0]) return null;
      const gv = await client.query<{ vehicle_id: string; alert_on_enter: boolean; alert_on_exit: boolean }>(
        `SELECT vehicle_id, alert_on_enter, alert_on_exit FROM geofence_vehicles WHERE geofence_id = $1`,
        [id],
      );
      return mapGeofence(
        rows[0],
        gv.rows.map((r) => r.vehicle_id),
        gv.rows[0]?.alert_on_enter ?? true,
        gv.rows[0]?.alert_on_exit ?? true,
      );
    });
  }

  async listGeofences(tenantIds: string[] | null): Promise<GeofenceRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } =
        tenantIds === null
          ? await client.query(
              `SELECT id, tenant_id, name, shape_type, ST_Y(center::geometry) AS center_lat, ST_X(center::geometry) AS center_lng, radius_m, ST_AsGeoJSON(geom) AS geom_json, created_at FROM geofences ORDER BY created_at DESC`,
            )
          : await client.query(
              `SELECT id, tenant_id, name, shape_type, ST_Y(center::geometry) AS center_lat, ST_X(center::geometry) AS center_lng, radius_m, ST_AsGeoJSON(geom) AS geom_json, created_at FROM geofences WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC`,
              [tenantIds],
            );
      return rows.map((r) => mapGeofence(r, [], true, true));
    });
  }

  async updateGeofence(
    id: string,
    patch: Partial<Pick<GeofenceRecord, "name" | "vehicleIds" | "alertOnEnter" | "alertOnExit" | "radiusM" | "centerLat" | "centerLng" | "polygon">>,
  ): Promise<GeofenceRecord> {
    await this.pool.query(`UPDATE geofences SET name = COALESCE($2, name), radius_m = COALESCE($3, radius_m) WHERE id = $1`, [
      id,
      patch.name ?? null,
      patch.radiusM ?? null,
    ]);
    if (patch.vehicleIds) {
      await this.pool.query(`DELETE FROM geofence_vehicles WHERE geofence_id = $1`, [id]);
      for (const vid of patch.vehicleIds) {
        await this.pool.query(
          `INSERT INTO geofence_vehicles (geofence_id, vehicle_id, alert_on_enter, alert_on_exit) VALUES ($1, $2, $3, $4)`,
          [id, vid, patch.alertOnEnter ?? true, patch.alertOnExit ?? true],
        );
      }
    }
    const updated = await this.getGeofenceById(id);
    if (!updated) throw new Error("geofence not found");
    return updated;
  }

  async deleteGeofence(id: string): Promise<void> {
    await this.pool.query(`DELETE FROM geofences WHERE id = $1`, [id]);
  }

  async listAlertRules(tenantIds: string[] | null): Promise<AlertRuleRecord[]> {
    const { rows } =
      tenantIds === null
        ? await this.pool.query(`SELECT * FROM alert_rules ORDER BY created_at DESC`)
        : await this.pool.query(`SELECT * FROM alert_rules WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC`, [tenantIds]);
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
      type: r.type as AlertType,
      enabled: Boolean(r.enabled),
      threshold: (r.threshold ?? {}) as Record<string, number | boolean>,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async upsertAlertRule(input: Omit<AlertRuleRecord, "id" | "createdAt">): Promise<AlertRuleRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO alert_rules (tenant_id, vehicle_id, type, enabled, threshold)
       VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
      [input.tenantId, input.vehicleId, input.type, input.enabled, JSON.stringify(input.threshold)],
    );
    const r = rows[0];
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
      type: r.type as AlertType,
      enabled: Boolean(r.enabled),
      threshold: (r.threshold ?? {}) as Record<string, number | boolean>,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async createAlert(input: Omit<AlertRecord, "id" | "createdAt" | "acknowledgedBy" | "acknowledgedAt">): Promise<AlertRecord> {
    return withRlsTx(this.pool, { tenantId: input.tenantId }, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO alerts (tenant_id, vehicle_id, device_id, type, severity, device_time, location, speed_kph, payload)
         VALUES ($1, $2, $3, $4, $5, $6,
           CASE WHEN $7::double precision IS NOT NULL AND $8::double precision IS NOT NULL
                THEN ST_SetSRID(ST_MakePoint($8, $7), 4326)::geography ELSE NULL END,
           $9, $10::jsonb)
         RETURNING id, tenant_id, vehicle_id, device_id, type, severity, device_time,
                   ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
                   speed_kph, payload, acknowledged_by, acknowledged_at, created_at`,
        [input.tenantId, input.vehicleId, input.deviceId, input.type, input.severity, input.deviceTime, input.lat, input.lng, input.speedKph, JSON.stringify(input.payload)],
      );
      return mapAlert(rows[0]);
    });
  }

  async getAlertById(id: string): Promise<AlertRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT id, tenant_id, vehicle_id, device_id, type, severity, device_time,
                ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
                speed_kph, payload, acknowledged_by, acknowledged_at, created_at
         FROM alerts WHERE id = $1`,
        [id],
      );
      return rows[0] ? mapAlert(rows[0]) : null;
    });
  }

  async listAlerts(tenantIds: string[] | null, opts?: { type?: AlertType; unackedOnly?: boolean; limit?: number }): Promise<AlertRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (tenantIds !== null) {
        params.push(tenantIds);
        clauses.push(`tenant_id = ANY($${params.length}::uuid[])`);
      }
      if (opts?.type) {
        params.push(opts.type);
        clauses.push(`type = $${params.length}`);
      }
      if (opts?.unackedOnly) clauses.push(`acknowledged_at IS NULL`);
      params.push(opts?.limit ?? 100);
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const { rows } = await client.query(
        `SELECT id, tenant_id, vehicle_id, device_id, type, severity, device_time,
                ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
                speed_kph, payload, acknowledged_by, acknowledged_at, created_at
         FROM alerts ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
        params,
      );
      return rows.map(mapAlert);
    });
  }

  async acknowledgeAlert(id: string, userId: string, ackedAt: string): Promise<AlertRecord> {
    await this.pool.query(`UPDATE alerts SET acknowledged_by = $2, acknowledged_at = $3 WHERE id = $1`, [id, userId, ackedAt]);
    const updated = await this.getAlertById(id);
    if (!updated) throw new Error("alert not found");
    return updated;
  }

  async createSubscription(input: Omit<SubscriptionRecord, "id">): Promise<SubscriptionRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO subscriptions (tenant_id, vehicle_id, plan_code, starts_at, expires_at, status)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [input.tenantId, input.vehicleId, input.planCode, input.startsAt, input.expiresAt, input.status],
    );
    return mapSub(rows[0]);
  }
  async getSubscriptionById(id: string) {
    const { rows } = await this.pool.query(`SELECT * FROM subscriptions WHERE id = $1`, [id]);
    return rows[0] ? mapSub(rows[0]) : null;
  }
  async listSubscriptions(tenantIds: string[] | null) {
    const { rows } =
      tenantIds === null
        ? await this.pool.query(`SELECT * FROM subscriptions ORDER BY expires_at ASC`)
        : await this.pool.query(`SELECT * FROM subscriptions WHERE tenant_id = ANY($1::uuid[]) ORDER BY expires_at ASC`, [tenantIds]);
    return rows.map(mapSub);
  }
  async updateSubscription(id: string, patch: Partial<Pick<SubscriptionRecord, "planCode" | "expiresAt" | "status">>) {
    const { rows } = await this.pool.query(
      `UPDATE subscriptions SET plan_code = COALESCE($2, plan_code), expires_at = COALESCE($3, expires_at), status = COALESCE($4, status) WHERE id = $1 RETURNING *`,
      [id, patch.planCode ?? null, patch.expiresAt ?? null, patch.status ?? null],
    );
    return mapSub(rows[0]);
  }

  async createExportJob(input: Omit<ExportJobRecord, "id" | "createdAt">): Promise<ExportJobRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO export_jobs (tenant_id, requested_by, report_type, format, locale, status, object_key, error, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [input.tenantId, input.requestedBy, input.reportType, input.format, input.locale, input.status, input.fileName, input.error, input.expiresAt],
    );
    return mapExport(rows[0], input.fromIso, input.toIso, input.contentType);
  }
  async getExportJobById(id: string) {
    const { rows } = await this.pool.query(`SELECT * FROM export_jobs WHERE id = $1`, [id]);
    return rows[0] ? mapExport(rows[0], "", "", null) : null;
  }
  async listExportJobs(tenantIds: string[] | null) {
    const { rows } =
      tenantIds === null
        ? await this.pool.query(`SELECT * FROM export_jobs ORDER BY created_at DESC LIMIT 50`)
        : await this.pool.query(`SELECT * FROM export_jobs WHERE tenant_id = ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 50`, [tenantIds]);
    return rows.map((r) => mapExport(r, "", "", null));
  }
  async updateExportJob(id: string, patch: Partial<Pick<ExportJobRecord, "status" | "fileName" | "contentType" | "error" | "expiresAt">>) {
    const { rows } = await this.pool.query(
      `UPDATE export_jobs SET status = COALESCE($2, status), object_key = COALESCE($3, object_key), error = COALESCE($4, error), expires_at = COALESCE($5, expires_at) WHERE id = $1 RETURNING *`,
      [id, patch.status ?? null, patch.fileName ?? null, patch.error ?? null, patch.expiresAt ?? null],
    );
    return mapExport(rows[0], "", "", patch.contentType ?? null);
  }
}

function closeRing(ring: Array<[number, number]>): Array<[number, number]> {
  if (ring.length < 3) return ring;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, first];
}

function mapGeofence(r: Record<string, unknown>, vehicleIds: string[], alertOnEnter: boolean, alertOnExit: boolean): GeofenceRecord {
  let polygon: Array<[number, number]> | null = null;
  if (typeof r.geom_json === "string") {
    try {
      const geo = JSON.parse(r.geom_json) as { coordinates?: Array<Array<[number, number]>> };
      polygon = geo.coordinates?.[0] ?? null;
    } catch {
      polygon = null;
    }
  }
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    name: String(r.name),
    shapeType: r.shape_type as GeofenceRecord["shapeType"],
    centerLat: r.center_lat === null ? null : Number(r.center_lat),
    centerLng: r.center_lng === null ? null : Number(r.center_lng),
    radiusM: r.radius_m === null ? null : Number(r.radius_m),
    polygon,
    vehicleIds,
    alertOnEnter,
    alertOnExit,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

function mapAlert(r: Record<string, unknown>): AlertRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
    deviceId: String(r.device_id),
    type: r.type as AlertType,
    severity: r.severity as AlertRecord["severity"],
    deviceTime: new Date(String(r.device_time)).toISOString(),
    lat: r.lat === null ? null : Number(r.lat),
    lng: r.lng === null ? null : Number(r.lng),
    speedKph: r.speed_kph === null ? null : Number(r.speed_kph),
    payload: (r.payload ?? {}) as Record<string, unknown>,
    acknowledgedBy: r.acknowledged_by ? String(r.acknowledged_by) : null,
    acknowledgedAt: r.acknowledged_at ? new Date(String(r.acknowledged_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

function mapSub(r: Record<string, unknown>): SubscriptionRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
    planCode: String(r.plan_code),
    startsAt: new Date(String(r.starts_at)).toISOString(),
    expiresAt: new Date(String(r.expires_at)).toISOString(),
    status: r.status as SubscriptionRecord["status"],
  };
}

function mapExport(r: Record<string, unknown>, fromIso: string, toIso: string, contentType: string | null): ExportJobRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    requestedBy: String(r.requested_by),
    reportType: r.report_type as ExportJobRecord["reportType"],
    format: r.format as ExportJobRecord["format"],
    locale: r.locale as ExportJobRecord["locale"],
    status: r.status as ExportJobRecord["status"],
    fileName: r.object_key ? String(r.object_key) : null,
    contentType,
    error: r.error ? String(r.error) : null,
    fromIso,
    toIso,
    expiresAt: r.expires_at ? new Date(String(r.expires_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}
