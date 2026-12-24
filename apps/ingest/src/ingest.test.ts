import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import type { Redis } from "ioredis";
import type { TelemetryPosition } from "@gps/shared-types";
import {
  deriveVehicleStatus,
  PostgresPositionRepository,
  TelemetryIngestWorker,
  TelemetryProcessor,
} from "./index.js";
import type { PositionRepositoryPort } from "./ports.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMEI = "860000000000009";

function makePos(overrides: Partial<TelemetryPosition> = {}): TelemetryPosition {
  return {
    kind: "position",
    protocol: "sim-v1",
    imei: IMEI,
    deviceTime: "2026-12-24T10:00:00.000Z",
    receivedAt: "2026-12-24T10:00:01.000Z",
    lat: 23.78,
    lng: 90.4,
    speedKph: 30,
    heading: 90,
    altitudeM: 12,
    satellites: 8,
    hdop: 1.2,
    gpsValid: true,
    ignition: true,
    externalPowerMv: 12400,
    batteryPct: 95,
    isBuffered: false,
    relayState: "on",
    rawAlarmCode: null,
    seq: 1,
    ext: {},
    ...overrides,
  };
}

describe("TelemetryProcessor", () => {
  it("deduplicates intra-batch and prior identical timestamps", () => {
    const proc = new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 });
    const res1 = proc.processBatch([
      makePos({ deviceTime: "2026-12-24T10:00:00.000Z" }),
      makePos({ deviceTime: "2026-12-24T10:00:00.000Z" }),
      makePos({ deviceTime: "2026-12-24T10:00:10.000Z", lat: 23.7805 }),
    ]);
    expect(res1.accepted).toHaveLength(2);
    expect(res1.droppedDuplicates).toBe(1);

    // Resending latest known timestamp is dropped against prior snapshot
    const res2 = proc.processBatch([
      makePos({ deviceTime: "2026-12-24T10:00:10.000Z", lat: 23.7805 }),
    ]);
    expect(res2.accepted).toHaveLength(0);
    expect(res2.droppedDuplicates).toBe(1);
  });

  it("flags out-of-order buffered points without regressing latest prior", () => {
    const proc = new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 });
    proc.processBatch([makePos({ deviceTime: "2026-12-24T10:05:00.000Z", lat: 23.79 })]);

    const res = proc.processBatch([
      makePos({
        deviceTime: "2026-12-24T10:02:00.000Z",
        lat: 23.78,
        isBuffered: true,
      }),
    ]);
    expect(res.outOfOrderCount).toBe(1);
    expect(res.accepted[0]?.isOutOfOrder).toBe(true);
    expect(proc.getPrior(IMEI)?.deviceTimeMs).toBe(
      Date.parse("2026-12-24T10:05:00.000Z"),
    );
  });

  it("suppresses GPS drift when ignition is off within radius", () => {
    const proc = new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 });
    proc.processBatch([
      makePos({
        deviceTime: "2026-12-24T10:00:00.000Z",
        lat: 23.78,
        lng: 90.4,
        speedKph: 0,
        ignition: false,
      }),
    ]);
    // ~11 meters north
    const res = proc.processBatch([
      makePos({
        deviceTime: "2026-12-24T10:00:10.000Z",
        lat: 23.7801,
        lng: 90.4,
        speedKph: 2,
        ignition: false,
      }),
    ]);
    expect(res.driftSuppressedCount).toBe(1);
    expect(res.accepted[0]?.lat).toBe(23.78);
    expect(res.accepted[0]?.speedKph).toBe(0);
    expect(res.accepted[0]?.status).toBe("stopped");
  });

  it("flags impossible coordinate jump as anomaly", () => {
    const proc = new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 });
    proc.processBatch([
      makePos({ deviceTime: "2026-12-24T10:00:00.000Z", lat: 23.78, lng: 90.4 }),
    ]);
    // ~111 km in 10 seconds -> ~40,000 km/h
    const res = proc.processBatch([
      makePos({ deviceTime: "2026-12-24T10:00:10.000Z", lat: 24.78, lng: 90.4 }),
    ]);
    expect(res.anomalyCount).toBe(1);
    expect(res.accepted[0]?.isAnomaly).toBe(true);
    // Anomalous fix must not overwrite prior reference point
    expect(proc.getPrior(IMEI)?.lat).toBe(23.78);
  });

  it("derives vehicle status accurately", () => {
    expect(deriveVehicleStatus(15, true)).toBe("moving");
    expect(deriveVehicleStatus(0, true)).toBe("idle");
    expect(deriveVehicleStatus(0, false)).toBe("stopped");
    expect(deriveVehicleStatus(0, null)).toBe("stopped");
  });
});

describe("TelemetryIngestWorker", () => {
  it("routes malformed messages to DLQ and persists valid telemetry", async () => {
    const xadd = vi.fn(async () => "1-0");
    const xack = vi.fn(async () => 1);
    const redis = { xadd, xack } as unknown as Redis;

    const repo: PositionRepositoryPort = {
      resolveDevicesByImei: vi.fn(async () => new Map()),
      writePositions: vi.fn(async (p) => ({
        insertedPositions: p.length,
        skippedDuplicates: 0,
        unknownImeis: 0,
      })),
      writeHeartbeats: vi.fn(async (h) => h.length),
      writeAlarms: vi.fn(async (a) => a.length),
    };

    const worker = new TelemetryIngestWorker({
      redis,
      consumerGroup: "grp",
      consumerName: "c1",
      batchSize: 100,
      flushIntervalMs: 100,
      processor: new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 }),
      repository: repo,
    });

    const result = await worker.processEntries([
      ["1-0", ["payload", JSON.stringify(makePos())]],
      ["2-0", ["payload", "{not-json"]],
      ["3-0", ["payload", JSON.stringify({ kind: "position", bad: true })]],
      ["4-0", ["other", "missing-payload-field"]],
    ]);

    expect(result.insertedPositions).toBe(1);
    expect(result.dlqCount).toBe(3);
    expect(result.streamIdsAcked).toEqual(["1-0", "2-0", "3-0", "4-0"]);
    expect(xadd).toHaveBeenCalledTimes(3);
    expect(xack).toHaveBeenCalledTimes(1);
  });
});

describe("PostgresPositionRepository & 0001_init.sql", () => {
  it("uses UNNEST batch insert with conflict skip and monotonic latest-state guard", async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("INSERT INTO positions")) return { rowCount: 1, rows: [] };
        return { rowCount: 1, rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;

    const pool = {
      query: vi.fn(async () => ({
        rows: [
          {
            imei: IMEI,
            device_id: "d-1",
            tenant_id: "t-1",
            vehicle_id: "v-1",
          },
        ],
      })),
      connect: vi.fn(async () => client),
    } as unknown as Pool;

    const repo = new PostgresPositionRepository(pool);
    const proc = new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 });
    const processed = proc.processBatch([makePos()]).accepted;
    const res = await repo.writePositions(processed);

    expect(res.insertedPositions).toBe(1);
    expect(queries.some((q) => q.includes("SET LOCAL app.bypass_rls = 'true'"))).toBe(true);
    expect(
      queries.some(
        (q) => q.includes("FROM UNNEST") && q.includes("ON CONFLICT (device_id, device_time) DO NOTHING"),
      ),
    ).toBe(true);
    expect(
      queries.some((q) =>
        q.includes("WHERE EXCLUDED.device_time >= vehicle_latest_state.device_time"),
      ),
    ).toBe(true);
  });

  it("includes required safety, hypertable, RLS, and immutable audit DDL in 0001_init.sql", () => {
    const sqlPath = path.resolve(__dirname, "..", "migrations", "0001_init.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("CREATE EXTENSION IF NOT EXISTS postgis;");
    expect(sql).toContain("CREATE EXTENSION IF NOT EXISTS timescaledb;");
    expect(sql).toContain("create_hypertable");
    expect(sql).toContain("add_compression_policy");
    expect(sql).toContain("add_retention_policy");
    expect(sql).toContain("idx_commands_active_cutoff");
    expect(sql).toContain("trg_audit_logs_immutable");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    // OSS override assertions
    expect(sql).toContain("password_hash TEXT NOT NULL");
    expect(sql).toContain("email TEXT NOT NULL UNIQUE");
    expect(sql).toContain("password_reset_tokens");
    expect(sql).not.toContain("otp_challenges");
    expect(sql).not.toContain("start_address");
    expect(sql).not.toContain("end_address");
    expect(sql).not.toContain("push_tokens");
  });
});
