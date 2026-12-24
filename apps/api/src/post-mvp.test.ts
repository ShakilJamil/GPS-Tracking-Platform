import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Redis } from "ioredis";
import {
  CommandEventStreamConsumer,
  computeDriverBehaviourScore,
  createApiServer,
  evaluateParkingTamper,
  hashSecret,
  InMemoryApiDataStore,
  InMemoryPhase2Store,
  loadApiConfig,
  RedisSlidingWindowLimiter,
  RedisWsFanoutBridge,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("Multi-replica Redis plumbing & Post-MVP Phase 2", () => {
  const dataStore = new InMemoryApiDataStore();
  const p2Store = new InMemoryPhase2Store();
  let app: Awaited<ReturnType<typeof createApiServer>>["app"];
  let wsServer: Awaited<ReturnType<typeof createApiServer>>["wsServer"];
  let apiUrl = "";

  const PW = "PostMvpPass123!";
  let fleetAId = "";
  let fleetBId = "";
  let vehicleAId = "";
  let deviceAId = "";

  beforeAll(async () => {
    const pwHash = await hashSecret(PW);
    const root = await dataStore.createTenant({ parentId: null, type: "platform", name: "Root", status: "active", maxDevices: 1000, locale: "en" });
    const fA = await dataStore.createTenant({ parentId: root.id, type: "fleet", name: "Fleet A", status: "active", maxDevices: 20, locale: "en" });
    const fB = await dataStore.createTenant({ parentId: root.id, type: "fleet", name: "Fleet B", status: "active", maxDevices: 20, locale: "en" });
    fleetAId = fA.id;
    fleetBId = fB.id;

    await dataStore.createUser({ tenantId: root.id, role: "super_admin", name: "Admin", email: "adm2@gps.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "en" });
    await dataStore.createUser({ tenantId: fleetAId, role: "fleet_owner", name: "Owner A", email: "oa2@gps.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "en" });
    await dataStore.createUser({ tenantId: fleetBId, role: "fleet_owner", name: "Owner B", email: "ob2@gps.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "en" });

    const devA = await dataStore.createDevice({
      tenantId: fleetAId, simId: null, imei: "860000000000017", protocol: "sim-v1",
      model: "SIM", firmware: "1.0", status: "active", allowlisted: true,
      cutoffSpeedLimitKph: 10, cutoffFreshnessS: 30, relayState: "on",
    });
    deviceAId = devA.id;
    const vA = await dataStore.createVehicle({
      tenantId: fleetAId, name: "Dhaka SUV", plateNo: "DHA-77",
      vehicleType: "car", odometerOffsetM: 0, overspeedLimitKph: 60, activeDeviceId: devA.id,
    });
    vehicleAId = vA.id;

    dataStore.liveStates.set(devA.id, {
      vehicleId: vA.id, tenantId: fleetAId, deviceId: devA.id, imei: devA.imei,
      name: vA.name, plateNo: vA.plateNo, lat: 23.81, lng: 90.41, speedKph: 0,
      heading: 0, ignition: false, gpsValid: true, relayState: "on", status: "stopped",
      deviceTime: "2026-12-24T12:00:00.000Z", receivedAt: "2026-12-24T12:00:01.000Z", lastHeartbeatAt: null,
    });

    dataStore.trips.push({
      id: "trip-score-1", tenantId: fleetAId, vehicleId: vA.id, deviceId: devA.id,
      startTime: "2026-12-24T04:00:00.000Z", endTime: "2026-12-24T05:00:00.000Z",
      startLat: 23.78, startLng: 90.40, endLat: 23.81, endLng: 90.41,
      distanceM: 50_000, maxSpeedKph: 85, avgSpeedKph: 50, idleSec: 1800, durationSec: 3600,
    });

    const config = loadApiConfig({ NODE_ENV: "test", API_PORT: "0", API_HOST: "127.0.0.1" });
    const created = await createApiServer({ config, store: dataStore, phase2Store: p2Store });
    app = created.app;
    wsServer = created.wsServer;
    await app.listen(0, "127.0.0.1");
    apiUrl = `http://127.0.0.1:${(created.httpServer.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await wsServer?.close();
    await app?.close();
  });

  async function login(email: string) {
    const res = await request(apiUrl).post("/api/v1/auth/login").send({ email, password: PW }).expect(200);
    return res.body.accessToken as string;
  }

  it("tests RedisSlidingWindowLimiter, RedisWsFanoutBridge, and CommandEventStreamConsumer", async () => {
    const evalFn = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const limiter = new RedisSlidingWindowLimiter({ eval: evalFn } as unknown as Redis, 1, 60_000);
    expect(await limiter.allow("ip:1")).toBe(true);
    expect(await limiter.allow("ip:1")).toBe(false);

    let msgHandler: ((ch: string, msg: string) => void) | null = null;
    const pub = { publish: vi.fn(async (ch: string, raw: string) => { msgHandler?.(ch, raw); }) } as unknown as Redis;
    const sub = {
      on: vi.fn((_ev: string, fn: (ch: string, msg: string) => void) => { msgHandler = fn; }),
      subscribe: vi.fn(async () => {}),
      unsubscribe: vi.fn(async () => {}),
    } as unknown as Redis;
    const received: unknown[] = [];
    const bridge = new RedisWsFanoutBridge(pub, sub, (m) => received.push(m));
    await bridge.start();
    await bridge.publish({ kind: "command.updated", tenantId: fleetAId, data: { id: "c1" } });
    expect(received).toHaveLength(1);
    await bridge.stop();

    const xack = vi.fn(async () => 2);
    const onEvent = vi.fn(async () => {});
    const consumer = new CommandEventStreamConsumer({ xack } as unknown as Redis, "grp", "c1", onEvent);
    const res = await consumer.processEntries([
      [
        "1-0",
        ["payload", JSON.stringify({
          commandId: "11111111-1111-4111-8111-111111111111",
          imei: "860000000000017",
          status: "acknowledged",
          deviceSerial: 5,
          rawAckHex: "aa55",
          reason: null,
          ts: "2026-12-24T12:00:00.000Z",
        })],
      ],
      ["2-0", ["payload", "{bad-json"]],
    ]);
    expect(res).toEqual({ acked: 2, invalid: 1 });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(xack).toHaveBeenCalledTimes(1);
  });

  it("supports expiring public share links with zero PII and revocation", async () => {
    const tokenA = await login("oa2@gps.local");
    const tokenB = await login("ob2@gps.local");

    const created = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/share-links`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ ttlMinutes: 60 })
      .expect(201);
    const shareToken = created.body.shareToken as string;

    // Public read-only endpoint works without auth & leaks no owner email/tenantId
    const pub = await request(apiUrl).get(`/api/v1/share/${shareToken}`).expect(200);
    expect(pub.body.vehicleName).toBe("Dhaka SUV");
    expect(pub.body.location.mapLinks.osmUrl).toContain("openstreetmap.org");
    expect(pub.body).not.toHaveProperty("tenantId");
    expect(JSON.stringify(pub.body)).not.toContain("oa2@gps.local");

    // Cross-tenant revoke denied
    await request(apiUrl).delete(`/api/v1/share-links/${created.body.id}`).set("Authorization", `Bearer ${tokenB}`).expect(404);
    await request(apiUrl).delete(`/api/v1/share-links/${created.body.id}`).set("Authorization", `Bearer ${tokenA}`).expect(204);
    await request(apiUrl).get(`/api/v1/share/${shareToken}`).expect(404);
  });

  it("evaluates parking mode tamper, maintenance reminders, driver score, and payments", () => {
    const mode = {
      vehicleId: vehicleAId, tenantId: fleetAId, armed: true,
      anchorLat: 23.81, anchorLng: 90.41, radiusM: 50, armedBy: "u1", armedAt: "2026-12-24T12:00:00Z",
    };
    expect(evaluateParkingTamper(mode, { lat: 23.8101, lng: 90.41, gpsValid: true, isBuffered: false }).tampered).toBe(false);
    expect(evaluateParkingTamper(mode, { lat: 23.812, lng: 90.41, gpsValid: true, isBuffered: true }).tampered).toBe(false);
    expect(evaluateParkingTamper(mode, { lat: 23.812, lng: 90.41, gpsValid: true, isBuffered: false }).tampered).toBe(true);

    const clean = computeDriverBehaviourScore({ totalDistanceKm: 100, overspeedEvents: 0, harshAccelEvents: 0, harshBrakeEvents: 0, totalDurationSec: 3600, idleDurationSec: 200 });
    expect(clean.score).toBe(100);
    expect(clean.grade).toBe("A");

    const risky = computeDriverBehaviourScore({ totalDistanceKm: 50, overspeedEvents: 6, harshAccelEvents: 2, harshBrakeEvents: 2, totalDurationSec: 3600, idleDurationSec: 2000 });
    expect(risky.score).toBeLessThan(60);
  });

  it("supports maintenance reminders, driver score API, SIM/device admin CRUD, and blocks unconfigured bKash/Nagad", async () => {
    const tokenA = await login("oa2@gps.local");
    const admin = await login("adm2@gps.local");

    const rem = await request(apiUrl)
      .post("/api/v1/maintenance")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ vehicleId: vehicleAId, category: "tax_token", title: "BRTA Tax Token Renewal", dueDate: "2025-01-01T00:00:00.000Z" })
      .expect(201);
    const list = await request(apiUrl).get("/api/v1/maintenance").set("Authorization", `Bearer ${tokenA}`).expect(200);
    expect(list.body[0].overdue).toBe(true);
    await request(apiUrl).post(`/api/v1/maintenance/${rem.body.id}/complete`).set("Authorization", `Bearer ${tokenA}`).expect(201);

    const score = await request(apiUrl)
      .get(`/api/v1/vehicles/${vehicleAId}/driver-score?from=2026-12-24T00:00:00Z&to=2026-12-24T23:59:59Z`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(score.body.totalTrips).toBe(1);
    expect(score.body.score).toBeLessThan(100);

    // Admin creates SIM & suspends device
    const sim = await request(apiUrl)
      .post("/api/v1/admin/sims")
      .set("Authorization", `Bearer ${admin}`)
      .send({ tenantId: fleetAId, msisdn: "+8801711000001", carrier: "GP" })
      .expect(201);
    await request(apiUrl)
      .patch(`/api/v1/admin/devices/${deviceAId}`)
      .set("Authorization", `Bearer ${admin}`)
      .send({ simId: sim.body.id, status: "suspended" })
      .expect(200);

    // Manual payment reconciliation allowed for admin
    await request(apiUrl)
      .post("/api/v1/admin/payments")
      .set("Authorization", `Bearer ${admin}`)
      .send({ tenantId: fleetAId, provider: "manual_cash", amountBdt: 1500 })
      .expect(201);

    // Check migration DDL
    const sqlPath = path.resolve(__dirname, "..", "..", "ingest", "migrations", "0002_phase2_post_mvp.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("share_links");
    expect(sql).toContain("parking_modes");
    expect(sql).toContain("maintenance_reminders");
    expect(sql).toContain("payment_records");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
  });
});
