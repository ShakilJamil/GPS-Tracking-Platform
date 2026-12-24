import type { Pool } from "pg";
import type { TelemetryAlarm, TelemetryHeartbeat } from "@gps/shared-types";
import type {
  BatchWriteResult,
  DeviceIdentity,
  PositionRepositoryPort,
  ProcessedPosition,
} from "./ports.js";

/**
 * Production PostgreSQL + PostGIS + TimescaleDB repository.
 * Uses parameterized UNNEST batch inserts so 1,000+ pkt/s stays low-latency.
 * All writes run inside `SET LOCAL app.bypass_rls = 'true'` because ingest is
 * a trusted system worker resolving tenant_id from the DB devices table.
 */
export class PostgresPositionRepository implements PositionRepositoryPort {
  constructor(private readonly pool: Pool) {}

  async resolveDevicesByImei(imeis: string[]): Promise<Map<string, DeviceIdentity>> {
    const map = new Map<string, DeviceIdentity>();
    if (imeis.length === 0) return map;

    const unique = Array.from(new Set(imeis));
    const { rows } = await this.pool.query<{
      imei: string;
      device_id: string;
      tenant_id: string | null;
      vehicle_id: string | null;
    }>(
      `
        SELECT d.imei,
               d.id AS device_id,
               d.tenant_id,
               v.id AS vehicle_id
        FROM devices d
        LEFT JOIN vehicles v ON v.active_device_id = d.id
        WHERE d.imei = ANY($1::text[])
          AND d.allowlisted = true
          AND d.status <> 'retired'
      `,
      [unique],
    );

    for (const row of rows) {
      map.set(row.imei, {
        deviceId: row.device_id,
        tenantId: row.tenant_id,
        vehicleId: row.vehicle_id,
      });
    }
    return map;
  }

  async writePositions(positions: ProcessedPosition[]): Promise<BatchWriteResult> {
    if (positions.length === 0) {
      return { insertedPositions: 0, skippedDuplicates: 0, unknownImeis: 0 };
    }

    const identityMap = await this.resolveDevicesByImei(positions.map((p) => p.imei));
    const resolved: Array<{ id: DeviceIdentity; p: ProcessedPosition }> = [];
    let unknownImeis = 0;

    for (const p of positions) {
      const id = identityMap.get(p.imei);
      if (!id) {
        unknownImeis++;
        continue;
      }
      resolved.push({ id, p });
    }

    if (resolved.length === 0) {
      return { insertedPositions: 0, skippedDuplicates: 0, unknownImeis };
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL app.bypass_rls = 'true'");

      const insertResult = await client.query(
        `
          INSERT INTO positions (
            device_id, device_time, received_at, tenant_id, location,
            speed_kph, heading, altitude_m, satellites, hdop,
            gps_valid, ignition, external_power_mv, battery_pct,
            is_buffered, is_anomaly, relay_state, raw_alarm_code, seq, ext
          )
          SELECT
            t.device_id, t.device_time, t.received_at, t.tenant_id,
            ST_SetSRID(ST_MakePoint(t.lng, t.lat), 4326)::geography,
            t.speed_kph, t.heading, t.altitude_m, t.satellites, t.hdop,
            t.gps_valid, t.ignition, t.external_power_mv, t.battery_pct,
            t.is_buffered, t.is_anomaly, t.relay_state, t.raw_alarm_code, t.seq, t.ext
          FROM UNNEST(
            $1::uuid[], $2::timestamptz[], $3::timestamptz[], $4::uuid[],
            $5::double precision[], $6::double precision[],
            $7::real[], $8::smallint[], $9::real[], $10::smallint[], $11::real[],
            $12::boolean[], $13::boolean[], $14::int[], $15::smallint[],
            $16::boolean[], $17::boolean[], $18::text[], $19::int[], $20::int[], $21::jsonb[]
          ) AS t(
            device_id, device_time, received_at, tenant_id,
            lng, lat,
            speed_kph, heading, altitude_m, satellites, hdop,
            gps_valid, ignition, external_power_mv, battery_pct,
            is_buffered, is_anomaly, relay_state, raw_alarm_code, seq, ext
          )
          ON CONFLICT (device_id, device_time) DO NOTHING
        `,
        [
          resolved.map((r) => r.id.deviceId),
          resolved.map((r) => r.p.deviceTime),
          resolved.map((r) => r.p.receivedAt),
          resolved.map((r) => r.id.tenantId),
          resolved.map((r) => r.p.lng),
          resolved.map((r) => r.p.lat),
          resolved.map((r) => r.p.speedKph),
          resolved.map((r) => r.p.heading),
          resolved.map((r) => r.p.altitudeM),
          resolved.map((r) => r.p.satellites),
          resolved.map((r) => r.p.hdop),
          resolved.map((r) => r.p.gpsValid),
          resolved.map((r) => r.p.ignition),
          resolved.map((r) => r.p.externalPowerMv),
          resolved.map((r) => r.p.batteryPct),
          resolved.map((r) => r.p.isBuffered),
          resolved.map((r) => r.p.isAnomaly),
          resolved.map((r) => r.p.relayState),
          resolved.map((r) => r.p.rawAlarmCode),
          resolved.map((r) => r.p.seq),
          resolved.map((r) => JSON.stringify(r.p.ext)),
        ],
      );

      // Compute newest non-buffered, non-anomalous fix per device for monotonic upsert.
      const latestByDevice = new Map<string, { id: DeviceIdentity; p: ProcessedPosition }>();
      for (const item of resolved) {
        if (item.p.isOutOfOrder) continue;
        const existing = latestByDevice.get(item.id.deviceId);
        if (!existing || Date.parse(item.p.deviceTime) >= Date.parse(existing.p.deviceTime)) {
          latestByDevice.set(item.id.deviceId, item);
        }
      }

      for (const { id, p } of latestByDevice.values()) {
        await client.query(
          `
            INSERT INTO vehicle_latest_state (
              device_id, tenant_id, vehicle_id, device_time, received_at,
              location, speed_kph, heading, hdop, satellites, gps_valid,
              ignition, external_power_mv, battery_pct, relay_state, status
            )
            VALUES (
              $1, $2, $3, $4, $5,
              ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography,
              $8, $9, $10, $11, $12,
              $13, $14, $15, COALESCE($16, 'unknown'), $17
            )
            ON CONFLICT (device_id) DO UPDATE SET
              tenant_id = EXCLUDED.tenant_id,
              vehicle_id = EXCLUDED.vehicle_id,
              device_time = EXCLUDED.device_time,
              received_at = EXCLUDED.received_at,
              location = EXCLUDED.location,
              speed_kph = EXCLUDED.speed_kph,
              heading = EXCLUDED.heading,
              hdop = EXCLUDED.hdop,
              satellites = EXCLUDED.satellites,
              gps_valid = EXCLUDED.gps_valid,
              ignition = EXCLUDED.ignition,
              external_power_mv = EXCLUDED.external_power_mv,
              battery_pct = EXCLUDED.battery_pct,
              relay_state = CASE
                WHEN EXCLUDED.relay_state <> 'unknown' THEN EXCLUDED.relay_state
                ELSE vehicle_latest_state.relay_state
              END,
              status = EXCLUDED.status
            WHERE EXCLUDED.device_time >= vehicle_latest_state.device_time
          `,
          [
            id.deviceId,
            id.tenantId,
            id.vehicleId,
            p.deviceTime,
            p.receivedAt,
            p.lng,
            p.lat,
            p.speedKph,
            p.heading,
            p.hdop,
            p.satellites,
            p.gpsValid,
            p.ignition,
            p.externalPowerMv,
            p.batteryPct,
            p.relayState,
            p.status,
          ],
        );
      }

      await client.query("COMMIT");
      const insertedPositions = insertResult.rowCount ?? 0;
      return {
        insertedPositions,
        skippedDuplicates: resolved.length - insertedPositions,
        unknownImeis,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async writeHeartbeats(heartbeats: TelemetryHeartbeat[]): Promise<number> {
    if (heartbeats.length === 0) return 0;
    const identityMap = await this.resolveDevicesByImei(heartbeats.map((h) => h.imei));
    let updated = 0;

    for (const h of heartbeats) {
      const id = identityMap.get(h.imei);
      if (!id) continue;
      const res = await this.pool.query(
        `
          UPDATE vehicle_latest_state SET
            last_heartbeat_at = $2,
            ignition = COALESCE($3, ignition),
            external_power_mv = COALESCE($4, external_power_mv),
            battery_pct = COALESCE($5, battery_pct),
            gsm_signal = COALESCE($6, gsm_signal),
            relay_state = CASE
              WHEN $7::text IS NOT NULL AND $7::text <> 'unknown' THEN $7::text
              ELSE relay_state
            END
          WHERE device_id = $1
        `,
        [
          id.deviceId,
          h.receivedAt,
          h.ignition,
          h.externalPowerMv,
          h.batteryPct,
          h.gsmSignal,
          h.relayState,
        ],
      );
      updated += res.rowCount ?? 0;
    }
    return updated;
  }

  async writeAlarms(alarms: TelemetryAlarm[]): Promise<number> {
    if (alarms.length === 0) return 0;
    const identityMap = await this.resolveDevicesByImei(alarms.map((a) => a.imei));
    const client = await this.pool.connect();
    let inserted = 0;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL app.bypass_rls = 'true'");
      for (const a of alarms) {
        const id = identityMap.get(a.imei);
        if (!id || !id.tenantId) continue;
        const severity =
          a.alarmType === "sos" || a.alarmType === "power_cut"
            ? "critical"
            : "warning";
        await client.query(
          `
            INSERT INTO alerts (
              tenant_id, vehicle_id, device_id, type, severity,
              device_time, location, speed_kph, payload
            ) VALUES (
              $1, $2, $3, $4, $5, $6,
              CASE WHEN $7::double precision IS NOT NULL AND $8::double precision IS NOT NULL
                   THEN ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography
                   ELSE NULL END,
              $9, $10::jsonb
            )
          `,
          [
            id.tenantId,
            id.vehicleId,
            id.deviceId,
            a.alarmType,
            severity,
            a.deviceTime,
            a.lng,
            a.lat,
            a.speedKph,
            JSON.stringify({ rawAlarmCode: a.rawAlarmCode, protocol: a.protocol }),
          ],
        );
        inserted++;
      }
      await client.query("COMMIT");
      return inserted;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}
