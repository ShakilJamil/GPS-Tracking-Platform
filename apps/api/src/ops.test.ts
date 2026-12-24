import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import {
  createApiServer,
  evaluateGeofenceTransition,
  evaluateTelemetryAlerts,
  hashSecret,
  InMemoryApiDataStore,
  InMemoryOpsStore,
  isPointInCircle,
  isPointInPolygon,
  loadApiConfig,
} from "./index.js";

describe("Phase 5 Geofences, Alerts, Reports & Admin", () => {
  const dataStore = new InMemoryApiDataStore();
  const opsStore = new InMemoryOpsStore();
  const exportsDir = fs.mkdtempSync(path.join(os.tmpdir(), "gps-exports-"));
  let app: Awaited<ReturnType<typeof createApiServer>>["app"];
  let wsServer: Awaited<ReturnType<typeof createApiServer>>["wsServer"];
  let apiUrl = "";

  const PW = "StrongPhase5Pass!";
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

    await dataStore.createUser({ tenantId: root.id, role: "super_admin", name: "Admin", email: "admin5@gps.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "en" });
    await dataStore.createUser({ tenantId: fleetAId, role: "fleet_owner", name: "Owner A", email: "a5@gps.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "en" });
    await dataStore.createUser({ tenantId: fleetBId, role: "fleet_owner", name: "Owner B", email: "b5@gps.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "bn" });

    const devA = await dataStore.createDevice({
      tenantId: fleetAId, simId: null, imei: "860000000000017", protocol: "sim-v1",
      model: "SIM", firmware: "1.0", status: "active", allowlisted: true,
      cutoffSpeedLimitKph: 10, cutoffFreshnessS: 30, relayState: "on",
    });
    deviceAId = devA.id;
    const vA = await dataStore.createVehicle({
      tenantId: fleetAId, name: "Dhaka Van", plateNo: "DHA-55",
      vehicleType: "van", odometerOffsetM: 0, overspeedLimitKph: 60, activeDeviceId: devA.id,
    });
    vehicleAId = vA.id;

    dataStore.trips.push({
      id: "t-1",
      tenantId: fleetAId,
      vehicleId: vehicleAId,
      deviceId: deviceAId,
      startTime: "2026-12-24T04:00:00.000Z",
      endTime: "2026-12-24T05:00:00.000Z",
      startLat: 23.78,
      startLng: 90.40,
      endLat: 23.81,
      endLng: 90.42,
      distanceM: 12450,
      maxSpeedKph: 58,
      avgSpeedKph: 31,
      idleSec: 300,
      durationSec: 3600,
    });

    const config = loadApiConfig({ NODE_ENV: "test", API_PORT: "0", API_HOST: "127.0.0.1" });
    const created = await createApiServer({ config, store: dataStore, opsStore, exportsDir });
    app = created.app;
    wsServer = created.wsServer;
    await app.listen(0, "127.0.0.1");
    apiUrl = `http://127.0.0.1:${(created.httpServer.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await wsServer?.close();
    await app?.close();
    fs.rmSync(exportsDir, { recursive: true, force: true });
  });

  async function login(email: string) {
    const res = await request(apiUrl).post("/api/v1/auth/login").send({ email, password: PW }).expect(200);
    return res.body.accessToken as string;
  }

  it("evaluates circle & polygon geofences and enter/exit transitions", () => {
    expect(isPointInCircle(23.8103, 90.4125, 23.8103, 90.4125, 100)).toBe(true);
    expect(isPointInCircle(23.82, 90.4125, 23.8103, 90.4125, 100)).toBe(false);

    const gulshanPoly: Array<[number, number]> = [
      [90.40, 23.77],
      [90.43, 23.77],
      [90.43, 23.81],
      [90.40, 23.81],
    ];
    expect(isPointInPolygon(23.79, 90.415, gulshanPoly)).toBe(true);
    expect(isPointInPolygon(23.75, 90.415, gulshanPoly)).toBe(false);

    expect(evaluateGeofenceTransition(undefined, true, true, true)).toBeNull();
    expect(evaluateGeofenceTransition(false, true, true, true)).toBe("geofence_enter");
    expect(evaluateGeofenceTransition(true, false, true, true)).toBe("geofence_exit");
    expect(evaluateGeofenceTransition(false, true, false, true)).toBeNull();
  });

  it("evaluates overspeed, ignition, power cut, low battery and ignores buffered fixes", () => {
    expect(
      evaluateTelemetryAlerts({
        isBuffered: true,
        gpsValid: true,
        speedKph: 140,
        overspeedLimitKph: 60,
        prevIgnition: false,
        ignition: true,
        externalPowerMv: 0,
        prevExternalPowerMv: 12400,
        batteryPct: 5,
      }),
    ).toEqual([]);

    const alerts = evaluateTelemetryAlerts({
      isBuffered: false,
      gpsValid: true,
      speedKph: 95,
      overspeedLimitKph: 60,
      prevIgnition: false,
      ignition: true,
      externalPowerMv: 0,
      prevExternalPowerMv: 12400,
      batteryPct: 12,
    });
    expect(alerts.map((a) => a.type)).toEqual([
      "overspeed",
      "ignition_on",
      "power_cut",
      "low_battery",
    ]);
  });

  it("enforces tenant isolation on geofences, alerts, subscriptions, and exports", async () => {
    const tokenA = await login("a5@gps.local");
    const tokenB = await login("b5@gps.local");
    const admin = await login("admin5@gps.local");

    const fence = await request(apiUrl)
      .post("/api/v1/geofences")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Gulshan Depot", shapeType: "circle", centerLat: 23.79, centerLng: 90.41, radiusM: 400 })
      .expect(201);

    // Owner B cannot see or delete Fleet A geofence
    const listB = await request(apiUrl).get("/api/v1/geofences").set("Authorization", `Bearer ${tokenB}`).expect(200);
    expect(listB.body).toHaveLength(0);
    await request(apiUrl).delete(`/api/v1/geofences/${fence.body.id}`).set("Authorization", `Bearer ${tokenB}`).expect(404);

    // Seed alert for Fleet A and confirm B cannot ack it
    const alert = await opsStore.createAlert({
      tenantId: fleetAId,
      vehicleId: vehicleAId,
      deviceId: deviceAId,
      type: "power_cut",
      severity: "critical",
      deviceTime: "2026-12-24T05:00:00.000Z",
      lat: 23.81,
      lng: 90.42,
      speedKph: 0,
      payload: {},
    });
    await request(apiUrl).post(`/api/v1/alerts/${alert.id}/ack`).set("Authorization", `Bearer ${tokenB}`).expect(404);
    const acked = await request(apiUrl).post(`/api/v1/alerts/${alert.id}/ack`).set("Authorization", `Bearer ${tokenA}`).expect(201);
    expect(acked.body.acknowledgedAt).toBeTruthy();

    // Admin subscription management blocked for fleet owner
    await request(apiUrl).get("/api/v1/admin/subscriptions").set("Authorization", `Bearer ${tokenA}`).expect(403);
    const sub = await request(apiUrl)
      .post("/api/v1/admin/subscriptions")
      .set("Authorization", `Bearer ${admin}`)
      .send({ tenantId: fleetAId, planCode: "FLEET_PRO", startsAt: "2026-12-01T00:00:00Z", expiresAt: "2027-12-01T00:00:00Z" })
      .expect(201);
    expect(sub.body.status).toBe("active");
  });

  it("generates real Excel (.xlsx) and Bangla UTF-8 HTML/PDF reports with tenant isolation", async () => {
    const tokenA = await login("a5@gps.local");
    const tokenB = await login("b5@gps.local");

    const xlsxJob = await request(apiUrl)
      .post("/api/v1/reports/exports")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        reportType: "trips",
        format: "xlsx",
        locale: "en",
        from: "2026-12-24T00:00:00.000Z",
        to: "2026-12-24T23:59:59.000Z",
      })
      .expect(201);
    expect(xlsxJob.body.status).toBe("ready");

    // Cross-tenant download must return 404
    await request(apiUrl)
      .get(`/api/v1/reports/exports/${xlsxJob.body.id}/download`)
      .set("Authorization", `Bearer ${tokenB}`)
      .expect(404);

    const xlsxDl = await request(apiUrl)
      .get(`/api/v1/reports/exports/${xlsxJob.body.id}/download`)
      .set("Authorization", `Bearer ${tokenA}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    // ZIP/XLSX magic bytes PK\x03\x04
    expect((xlsxDl.body as Buffer).subarray(0, 2).toString("ascii")).toBe("PK");

    // Bangla print-ready HTML/PDF export with BST time & OSM link
    const bnJob = await request(apiUrl)
      .post("/api/v1/reports/exports")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        reportType: "trips",
        format: "pdf",
        locale: "bn",
        from: "2026-12-24T00:00:00.000Z",
        to: "2026-12-24T23:59:59.000Z",
      })
      .expect(201);
    const bnDl = await request(apiUrl)
      .get(`/api/v1/reports/exports/${bnJob.body.id}/download`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(bnDl.text).toContain("ট্রিপ প্রতিবেদন");
    expect(bnDl.text).toContain("Noto Sans Bengali");
    expect(bnDl.text).toContain("BST");
    expect(bnDl.text).toContain("openstreetmap.org");
    expect(bnDl.text).not.toContain("google");
  });
});
