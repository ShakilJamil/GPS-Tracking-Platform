import type { CommandState, DownlinkCommand, RelayState } from "@gps/shared-types";
import { REDIS_KEYS } from "@gps/shared-types";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import { newUuid } from "./crypto.js";
import { withRlsTx } from "./db.js";
import type {
  CommandRecord,
  CommandStorePort,
  CommandTransitionPatch,
  CommandTransportPort,
  PrecheckSnapshot,
} from "./command-ports.js";

/**
 * Production PostgreSQL `CommandStorePort`.
 * Enforces `idx_commands_active_cutoff` and optimistic `state = ANY($allowed)`.
 */
export class PostgresCommandStore implements CommandStorePort {
  constructor(private readonly pool: Pool) {}

  async createCommand(input: Omit<CommandRecord, "id">): Promise<CommandRecord> {
    return withRlsTx(this.pool, { tenantId: input.tenantId }, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO commands (
           idempotency_key, tenant_id, device_id, vehicle_id, issued_by,
           type, state, expires_at, requested_at, sent_at, ack_at,
           attempt_count, precheck_snapshot, failure_reason, device_serial, raw_ack_hex
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10, $11,
           $12, $13::jsonb, $14, $15, $16
         ) RETURNING *`,
        [
          input.idempotencyKey,
          input.tenantId,
          input.deviceId,
          input.vehicleId,
          input.issuedBy,
          input.type,
          input.state,
          input.expiresAt,
          input.requestedAt,
          input.sentAt,
          input.ackAt,
          input.attemptCount,
          JSON.stringify(input.precheckSnapshot),
          input.failureReason,
          input.deviceSerial,
          input.rawAckHex,
        ],
      );
      return mapCommandRow(rows[0]);
    });
  }

  async getCommandById(id: string): Promise<CommandRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(`SELECT * FROM commands WHERE id = $1`, [id]);
      return rows[0] ? mapCommandRow(rows[0]) : null;
    });
  }

  async getCommandByIdempotencyKey(key: string): Promise<CommandRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM commands WHERE idempotency_key = $1`,
        [key],
      );
      return rows[0] ? mapCommandRow(rows[0]) : null;
    });
  }

  async getActiveCutoffForDevice(deviceId: string): Promise<CommandRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM commands
         WHERE device_id = $1 AND type = 'engine_cutoff'
           AND state IN ('requested', 'queued', 'sent')
         LIMIT 1`,
        [deviceId],
      );
      return rows[0] ? mapCommandRow(rows[0]) : null;
    });
  }

  async listQueuedCutoffsForDevice(deviceId: string): Promise<CommandRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM commands
         WHERE device_id = $1 AND type = 'engine_cutoff' AND state = 'queued'
         ORDER BY requested_at ASC`,
        [deviceId],
      );
      return rows.map(mapCommandRow);
    });
  }

  async listCommandsForVehicle(vehicleId: string, limit: number): Promise<CommandRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM commands WHERE vehicle_id = $1 ORDER BY requested_at DESC LIMIT $2`,
        [vehicleId, limit],
      );
      return rows.map(mapCommandRow);
    });
  }

  async listDueQueuedCommands(nowIso: string): Promise<CommandRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM commands WHERE state = 'queued' AND expires_at <= $1`,
        [nowIso],
      );
      return rows.map(mapCommandRow);
    });
  }

  async listDueSentCommands(sentBeforeIso: string): Promise<CommandRecord[]> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM commands WHERE state = 'sent' AND sent_at <= $1`,
        [sentBeforeIso],
      );
      return rows.map(mapCommandRow);
    });
  }

  async transitionCommand(
    id: string,
    allowedFromStates: CommandState[],
    patch: CommandTransitionPatch,
  ): Promise<CommandRecord | null> {
    return withRlsTx(this.pool, { bypassRls: true }, async (client) => {
      const { rows } = await client.query(
        `UPDATE commands SET
           state = $3,
           sent_at = COALESCE($4, sent_at),
           ack_at = COALESCE($5, ack_at),
           attempt_count = COALESCE($6, attempt_count),
           precheck_snapshot = COALESCE($7::jsonb, precheck_snapshot),
           failure_reason = COALESCE($8, failure_reason),
           device_serial = COALESCE($9, device_serial),
           raw_ack_hex = COALESCE($10, raw_ack_hex)
         WHERE id = $1 AND state = ANY($2::text[])
         RETURNING *`,
        [
          id,
          allowedFromStates,
          patch.state,
          patch.sentAt ?? null,
          patch.ackAt ?? null,
          patch.attemptCount ?? null,
          patch.precheckSnapshot ? JSON.stringify(patch.precheckSnapshot) : null,
          patch.failureReason ?? null,
          patch.deviceSerial ?? null,
          patch.rawAckHex ?? null,
        ],
      );
      return rows[0] ? mapCommandRow(rows[0]) : null;
    });
  }

  async setDeviceRelayState(deviceId: string, relayState: RelayState): Promise<void> {
    await this.pool.query(
      `UPDATE devices SET relay_state = $2, relay_updated_at = now(), updated_at = now() WHERE id = $1`,
      [deviceId, relayState],
    );
    await this.pool.query(
      `UPDATE vehicle_latest_state SET relay_state = $2 WHERE device_id = $1`,
      [deviceId, relayState],
    );
  }

  async getLiveStateByDeviceId(deviceId: string) {
    const { rows } = await this.pool.query(
      `SELECT ST_Y(location::geometry) AS lat,
              ST_X(location::geometry) AS lng,
              speed_kph, gps_valid, hdop, device_time, relay_state
       FROM vehicle_latest_state WHERE device_id = $1`,
      [deviceId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      lat: Number(r.lat),
      lng: Number(r.lng),
      speedKph: Number(r.speed_kph),
      gpsValid: Boolean(r.gps_valid),
      hdop: r.hdop === null ? null : Number(r.hdop),
      deviceTime: new Date(r.device_time).toISOString(),
      relayState: r.relay_state as RelayState,
    };
  }
}

export class RedisCommandTransport implements CommandTransportPort {
  constructor(private readonly redis: Redis) {}

  async getPresenceNode(imei: string): Promise<string | null> {
    const nodeId = await this.redis.hget(REDIS_KEYS.presenceHash(imei), "nodeId");
    return nodeId ?? null;
  }

  async dispatch(nodeId: string, command: DownlinkCommand): Promise<void> {
    await this.redis.publish(
      REDIS_KEYS.gatewayCommandChannel(nodeId),
      JSON.stringify(command),
    );
  }
}

/**
 * TEST & DEMO ONLY in-memory command store backed by an existing `InMemoryApiDataStore`.
 */
export class InMemoryCommandStore implements CommandStorePort {
  public readonly commands = new Map<string, CommandRecord>();

  constructor(
    private readonly getDevice: (deviceId: string) => { relayState: RelayState } | undefined,
    private readonly getLive: (deviceId: string) =>
      | {
          lat: number;
          lng: number;
          speedKph: number;
          gpsValid: boolean;
          hdop: number | null;
          deviceTime: string;
          relayState: RelayState;
        }
      | null,
    private readonly onRelayUpdate?: (deviceId: string, state: RelayState) => void,
  ) {}

  async createCommand(input: Omit<CommandRecord, "id">): Promise<CommandRecord> {
    // Mirror DB partial unique index `idx_commands_active_cutoff`
    if (
      input.type === "engine_cutoff" &&
      (input.state === "requested" || input.state === "queued" || input.state === "sent")
    ) {
      const active = await this.getActiveCutoffForDevice(input.deviceId);
      if (active) {
        const err = new Error("duplicate key value violates unique constraint idx_commands_active_cutoff");
        throw err;
      }
    }
    const rec: CommandRecord = { ...input, id: newUuid() };
    this.commands.set(rec.id, rec);
    return rec;
  }

  async getCommandById(id: string) {
    return this.commands.get(id) ?? null;
  }

  async getCommandByIdempotencyKey(key: string) {
    return Array.from(this.commands.values()).find((c) => c.idempotencyKey === key) ?? null;
  }

  async getActiveCutoffForDevice(deviceId: string) {
    return (
      Array.from(this.commands.values()).find(
        (c) =>
          c.deviceId === deviceId &&
          c.type === "engine_cutoff" &&
          (c.state === "requested" || c.state === "queued" || c.state === "sent"),
      ) ?? null
    );
  }

  async listQueuedCutoffsForDevice(deviceId: string) {
    return Array.from(this.commands.values()).filter(
      (c) => c.deviceId === deviceId && c.type === "engine_cutoff" && c.state === "queued",
    );
  }

  async listCommandsForVehicle(vehicleId: string, limit: number) {
    return Array.from(this.commands.values())
      .filter((c) => c.vehicleId === vehicleId)
      .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt))
      .slice(0, limit);
  }

  async listDueQueuedCommands(nowIso: string) {
    const now = Date.parse(nowIso);
    return Array.from(this.commands.values()).filter(
      (c) => c.state === "queued" && Date.parse(c.expiresAt) <= now,
    );
  }

  async listDueSentCommands(sentBeforeIso: string) {
    const cutoff = Date.parse(sentBeforeIso);
    return Array.from(this.commands.values()).filter(
      (c) => c.state === "sent" && c.sentAt !== null && Date.parse(c.sentAt) <= cutoff,
    );
  }

  async transitionCommand(
    id: string,
    allowedFromStates: CommandState[],
    patch: CommandTransitionPatch,
  ): Promise<CommandRecord | null> {
    const existing = this.commands.get(id);
    if (!existing || !allowedFromStates.includes(existing.state)) return null;
    const updated: CommandRecord = {
      ...existing,
      state: patch.state,
      sentAt: patch.sentAt !== undefined ? patch.sentAt : existing.sentAt,
      ackAt: patch.ackAt !== undefined ? patch.ackAt : existing.ackAt,
      attemptCount: patch.attemptCount !== undefined ? patch.attemptCount : existing.attemptCount,
      precheckSnapshot: patch.precheckSnapshot ?? existing.precheckSnapshot,
      failureReason: patch.failureReason !== undefined ? patch.failureReason : existing.failureReason,
      deviceSerial: patch.deviceSerial !== undefined ? patch.deviceSerial : existing.deviceSerial,
      rawAckHex: patch.rawAckHex !== undefined ? patch.rawAckHex : existing.rawAckHex,
    };
    this.commands.set(id, updated);
    return updated;
  }

  async setDeviceRelayState(deviceId: string, relayState: RelayState): Promise<void> {
    const dev = this.getDevice(deviceId);
    if (dev) dev.relayState = relayState;
    this.onRelayUpdate?.(deviceId, relayState);
  }

  async getLiveStateByDeviceId(deviceId: string) {
    return this.getLive(deviceId);
  }
}

function mapCommandRow(r: Record<string, unknown>): CommandRecord {
  const iso = (v: unknown) => new Date(String(v)).toISOString();
  const optIso = (v: unknown) => (v === null || v === undefined ? null : iso(v));
  return {
    id: String(r.id),
    idempotencyKey: String(r.idempotency_key),
    tenantId: String(r.tenant_id),
    deviceId: String(r.device_id),
    vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
    issuedBy: String(r.issued_by),
    type: r.type as CommandRecord["type"],
    state: r.state as CommandRecord["state"],
    expiresAt: iso(r.expires_at),
    requestedAt: iso(r.requested_at),
    sentAt: optIso(r.sent_at),
    ackAt: optIso(r.ack_at),
    attemptCount: Number(r.attempt_count),
    precheckSnapshot: (r.precheck_snapshot ?? {}) as PrecheckSnapshot,
    failureReason: r.failure_reason ? String(r.failure_reason) : null,
    deviceSerial: r.device_serial === null ? null : Number(r.device_serial),
    rawAckHex: r.raw_ack_hex ? String(r.raw_ack_hex) : null,
  };
}
