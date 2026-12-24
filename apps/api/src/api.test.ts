import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import {
  buildMapLinks,
  createApiServer,
  hashSecret,
  InMemoryApiDataStore,
  loadApiConfig,
  type TokenService,
  type LiveWebSocketServer,
} from "./index.js";

describe("Phase 2 Core API & Multi-Tenancy", () => {
  const store = new InMemoryApiDataStore();
  let app: Awaited<ReturnType<typeof createApiServer>>["app"];
  let wsServer: LiveWebSocketServer;
  let tokens: TokenService;
  let apiUrl = "";
  let wsUrl = "";

  let platformTenantId = "";
  let resellerTenantId = "";
  let fleetATenantId = "";
  let fleetBTenantId = "";

  let superAdminId = "";
  let resellerUserId = "";
  let ownerAId = "";
  let ownerBId = "";
  let subUserAId = "";

  let vehicleA1Id = "";
  let vehicleA2Id = "";
  let vehicleB1Id = "";
  let deviceA1Id = "";
  let deviceStockImei = "860000000000009"; // valid Luhn

  const PASSWORD = "CorrectHorseBattery1!";
  const PIN = "482910";

  beforeAll(async () => {
    const pwHash = await hashSecret(PASSWORD);
    const pinHash = await hashSecret(PIN);

    const platform = await store.createTenant({
      parentId: null,
      type: "platform",
      name: "Platform Root",
      status: "active",
      maxDevices: 10000,
      locale: "en",
    });
    const reseller = await store.createTenant({
      parentId: platform.id,
      type: "reseller",
      name: "Dhaka Reseller",
      status: "active",
      maxDevices: 1000,
      locale: "bn",
    });
    const fleetA = await store.createTenant({
      parentId: reseller.id,
      type: "fleet",
      name: "Fleet Alpha",
      status: "active",
      maxDevices: 50,
      locale: "en",
    });
    const fleetB = await store.createTenant({
      parentId: platform.id,
      type: "fleet",
      name: "Fleet Beta",
      status: "active",
      maxDevices: 50,
      locale: "en",
    });
    platformTenantId = platform.id;
    resellerTenantId = reseller.id;
    fleetATenantId = fleetA.id;
    fleetBTenantId = fleetB.id;

    superAdminId = (
      await store.createUser({
        tenantId: platformTenantId,
        role: "super_admin",
        name: "Super Admin",
        email: "admin@gps.local",
        passwordHash: pwHash,
        phone: null,
        pinHash,
        locale: "en",
      })
    ).id;

    resellerUserId = (
      await store.createUser({
        tenantId: resellerTenantId,
        role: "reseller",
        name: "Reseller User",
        email: "reseller@gps.local",
        passwordHash: pwHash,
        phone: null,
        pinHash: null,
        locale: "bn",
      })
    ).id;

    ownerAId = (
      await store.createUser({
        tenantId: fleetATenantId,
        role: "fleet_owner",
        name: "Owner A",
        email: "ownera@gps.local",
        passwordHash: pwHash,
        phone: null,
        pinHash,
        locale: "en",
      })
    ).id;

    ownerBId = (
      await store.createUser({
        tenantId: fleetBTenantId,
        role: "fleet_owner",
        name: "Owner B",
        email: "ownerb@gps.local",
        passwordHash: pwHash,
        phone: null,
        pinHash,
        locale: "en",
      })
    ).id;

    subUserAId = (
      await store.createUser({
        tenantId: fleetATenantId,
        role: "sub_user",
        name: "Driver A1",
        email: "drivera1@gps.local",
        passwordHash: pwHash,
        phone: null,
        pinHash: null,
        locale: "bn",
      })
    ).id;

    // Devices & vehicles
    const devA1 = await store.createDevice({
      tenantId: fleetATenantId,
      simId: null,
      imei: "860000000000017",
      protocol: "sim-v1",
      model: "SIM",
      firmware: "1.0",
      status: "active",
      allowlisted: true,
      cutoffSpeedLimitKph: 10,
      cutoffFreshnessS: 30,
      relayState: "on",
    });
    deviceA1Id = devA1.id;

    await store.createDevice({
      tenantId: null,
      simId: null,
      imei: deviceStockImei,
      protocol: "sim-v1",
      model: "SIM",
      firmware: "1.0",
      status: "stock",
      allowlisted: true,
      cutoffSpeedLimitKph: 10,
      cutoffFreshnessS: 30,
      relayState: "unknown",
    });

    const vA1 = await store.createVehicle({
      tenantId: fleetATenantId,
      name: "Dhaka Truck 1",
      plateNo: "DHA-11-1234",
      vehicleType: "truck",
      odometerOffsetM: 0,
      overspeedLimitKph: 80,
      activeDeviceId: devA1.id,
    });
    const vA2 = await store.createVehicle({
      tenantId: fleetATenantId,
      name: "Dhaka Van 2",
      plateNo: "DHA-11-5678",
      vehicleType: "van",
      odometerOffsetM: 0,
      overspeedLimitKph: 80,
      activeDeviceId: null,
    });
    const vB1 = await store.createVehicle({
      tenantId: fleetBTenantId,
      name: "Beta Car 1",
      plateNo: "CTG-22-9999",
      vehicleType: "car",
      odometerOffsetM: 0,
      overspeedLimitKph: 100,
      activeDeviceId: null,
    });
    vehicleA1Id = vA1.id;
    vehicleA2Id = vA2.id;
    vehicleB1Id = vB1.id;

    await store.upsertVehiclePermission({
      userId: subUserAId,
      vehicleId: vehicleA1Id,
      tenantId: fleetATenantId,
      canView: true,
      canManageGeofence: false,
      canCutoff: false,
      canRestore: false,
    });

    const now = Date.now();
    store.liveStates.set(deviceA1Id, {
      vehicleId: vehicleA1Id,
      tenantId: fleetATenantId,
      deviceId: deviceA1Id,
      imei: devA1.imei,
      name: vA1.name,
      plateNo: vA1.plateNo,
      lat: 23.7809,
      lng: 90.3995,
      speedKph: 35,
      heading: 90,
      ignition: true,
      gpsValid: true,
      relayState: "on",
      status: "moving",
      deviceTime: new Date(now - 5_000).toISOString(),
      receivedAt: new Date(now - 4_000).toISOString(),
      lastHeartbeatAt: null,
    });

    // Seed positions for cursor pagination
    for (let i = 0; i < 5; i++) {
      store.positions.push({
        deviceId: deviceA1Id,
        deviceTime: new Date(Date.parse("2026-12-24T10:00:00.000Z") + i * 10_000).toISOString(),
        receivedAt: new Date(Date.parse("2026-12-24T10:00:01.000Z") + i * 10_000).toISOString(),
        lat: 23.78 + i * 0.001,
        lng: 90.4 + i * 0.001,
        speedKph: 20 + i,
        heading: 90,
        altitudeM: 12,
        hdop: 1.1,
        satellites: 8,
        gpsValid: true,
        ignition: true,
        isBuffered: false,
        isAnomaly: false,
      });
    }

    const config = loadApiConfig({
      NODE_ENV: "test",
      API_PORT: "0",
      API_HOST: "127.0.0.1",
      WS_THROTTLE_MS: "0",
      OFFLINE_THRESHOLD_S: "300",
    });
    const created = await createApiServer({ config, store });
    app = created.app;
    wsServer = created.wsServer;
    tokens = created.tokens;
    await app.listen(0, "127.0.0.1");
    const addr = created.httpServer.address() as { port: number };
    apiUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws/v1`;
  });

  afterAll(async () => {
    await wsServer?.close();
    await app?.close();
  });

  async function loginAs(email: string, password = PASSWORD) {
    const res = await request(apiUrl).post("/api/v1/auth/login").send({ email, password });
    return res;
  }

  it("reports OSS config on /api/v1/health (no Google Maps, no geocoding, no SMS OTP)", async () => {
    const res = await request(apiUrl).get("/api/v1/health").expect(200);
    expect(res.body).toMatchObject({
      ok: true,
      geocodingEnabled: false,
      smsOtpEnabled: false,
    });
    expect(String(res.body.mapStyleUrl)).toContain("openfreemap");
  });

  it("builds open geo:/OSM map links with zero Google URLs", () => {
    const links = buildMapLinks(23.7809, 90.3995);
    expect(links.geoUri).toBe("geo:23.780900,90.399500?q=23.780900,90.399500");
    expect(links.osmUrl).toContain("openstreetmap.org");
    expect(links.osmUrl).not.toContain("google");
  });

  it("authenticates email+password, rotates refresh token, and detects reuse", async () => {
    const login = await loginAs("ownera@gps.local");
    expect(login.status).toBe(200);
    const rt1 = login.body.refreshToken as string;

    const r1 = await request(apiUrl).post("/api/v1/auth/refresh").send({ refreshToken: rt1 }).expect(200);
    const rt2 = r1.body.refreshToken as string;
    expect(rt2).not.toBe(rt1);

    // Reusing rt1 triggers family revocation
    const reuse = await request(apiUrl).post("/api/v1/auth/refresh").send({ refreshToken: rt1 }).expect(401);
    expect(reuse.body.code).toBe("REFRESH_REUSED");

    // Subsequent rt2 in same family must also now be revoked
    await request(apiUrl).post("/api/v1/auth/refresh").send({ refreshToken: rt2 }).expect(401);
  });

  it("locks account after repeated failed logins", async () => {
    const tempEmail = "lockme@gps.local";
    await store.createUser({
      tenantId: fleetATenantId,
      role: "sub_user",
      name: "Lock Test",
      email: tempEmail,
      passwordHash: await hashSecret(PASSWORD),
      phone: null,
      pinHash: null,
      locale: "en",
    });

    for (let i = 0; i < 5; i++) {
      await loginAs(tempEmail, "WrongPassword!").then((r) => expect(r.status).toBe(401));
    }
    const locked = await loginAs(tempEmail, PASSWORD);
    expect(locked.status).toBe(423);
    expect(locked.body.code).toBe("ACCOUNT_LOCKED");
  });

  it("issues scoped step-up token on password or PIN", async () => {
    const login = await loginAs("ownera@gps.local");
    const access = login.body.accessToken as string;

    await request(apiUrl)
      .post("/api/v1/auth/step-up")
      .set("Authorization", `Bearer ${access}`)
      .send({ vehicleId: vehicleA1Id, action: "engine_cutoff", method: "pin", secret: "000000" })
      .expect(401);

    const ok = await request(apiUrl)
      .post("/api/v1/auth/step-up")
      .set("Authorization", `Bearer ${access}`)
      .send({ vehicleId: vehicleA1Id, action: "engine_cutoff", method: "pin", secret: PIN })
      .expect(200);
    const claims = await tokens.verifyStepUpToken(ok.body.stepUpToken as string);
    expect(claims).toMatchObject({
      sub: ownerAId,
      tenantId: fleetATenantId,
      vehicleId: vehicleA1Id,
      action: "engine_cutoff",
    });
  });

  it("enforces strict cross-tenant isolation across owner, reseller, sub_user, and super_admin", async () => {
    const ownerA = (await loginAs("ownera@gps.local")).body.accessToken as string;
    const ownerB = (await loginAs("ownerb@gps.local")).body.accessToken as string;
    const driverA1 = (await loginAs("drivera1@gps.local")).body.accessToken as string;
    const reseller = (await loginAs("reseller@gps.local")).body.accessToken as string;
    const admin = (await loginAs("admin@gps.local")).body.accessToken as string;

    // Owner A sees A1 & A2, never B1
    const listA = await request(apiUrl).get("/api/v1/vehicles").set("Authorization", `Bearer ${ownerA}`).expect(200);
    expect(listA.body.map((v: { id: string }) => v.id).sort()).toEqual([vehicleA1Id, vehicleA2Id].sort());

    // Owner A reading B1 returns 404 (no existence leak)
    await request(apiUrl).get(`/api/v1/vehicles/${vehicleB1Id}`).set("Authorization", `Bearer ${ownerA}`).expect(404);
    await request(apiUrl)
      .get(`/api/v1/vehicles/${vehicleB1Id}/positions?from=2026-12-24T00:00:00Z&to=2026-12-25T00:00:00Z`)
      .set("Authorization", `Bearer ${ownerA}`)
      .expect(404);

    // Owner B cannot access admin endpoints
    await request(apiUrl).get("/api/v1/admin/tenants").set("Authorization", `Bearer ${ownerB}`).expect(403);

    // Sub-user sees ONLY explicitly granted vehicle A1
    const driverList = await request(apiUrl).get("/api/v1/vehicles").set("Authorization", `Bearer ${driverA1}`).expect(200);
    expect(driverList.body.map((v: { id: string }) => v.id)).toEqual([vehicleA1Id]);
    await request(apiUrl).get(`/api/v1/vehicles/${vehicleA2Id}`).set("Authorization", `Bearer ${driverA1}`).expect(404);
    await request(apiUrl).get("/api/v1/devices").set("Authorization", `Bearer ${driverA1}`).expect(403);

    // Reseller sees own tenant + child Fleet Alpha, NOT unrelated Fleet Beta
    const resTenants = await request(apiUrl).get("/api/v1/admin/tenants").set("Authorization", `Bearer ${reseller}`).expect(200);
    const resIds = resTenants.body.map((t: { id: string }) => t.id);
    expect(resIds).toContain(resellerTenantId);
    expect(resIds).toContain(fleetATenantId);
    expect(resIds).not.toContain(fleetBTenantId);

    // Reseller cannot create another reseller
    await request(apiUrl)
      .post("/api/v1/admin/tenants")
      .set("Authorization", `Bearer ${reseller}`)
      .send({ name: "Sub Reseller", type: "reseller" })
      .expect(403);

    // Super admin sees all 4 tenants
    const allTenants = await request(apiUrl).get("/api/v1/admin/tenants").set("Authorization", `Bearer ${admin}`).expect(200);
    expect(allTenants.body.length).toBeGreaterThanOrEqual(4);

    // Super admin creates a complete customer (tenant + owner login) and owner logs in immediately
    const cust = await request(apiUrl)
      .post("/api/v1/admin/customers")
      .set("Authorization", `Bearer ${admin}`)
      .send({
        companyName: "Padma Logistics",
        type: "fleet",
        maxDevices: 25,
        ownerName: "Tariq Rahman",
        ownerEmail: "tariq@padma.local",
        ownerPassword: "PadmaStrongPassword1!",
        ownerPhone: "+8801711000099",
      })
      .expect(201);
    expect(cust.body.owner.role).toBe("fleet_owner");

    // Duplicate email rejected cleanly
    await request(apiUrl)
      .post("/api/v1/admin/customers")
      .set("Authorization", `Bearer ${admin}`)
      .send({
        companyName: "Dup Co",
        type: "fleet",
        ownerName: "Dup",
        ownerEmail: "tariq@padma.local",
        ownerPassword: "PadmaStrongPassword1!",
      })
      .expect(409);

    // New customer logs in right away
    const custLogin = await loginAs("tariq@padma.local", "PadmaStrongPassword1!");
    expect(custLogin.status).toBe(200);
    expect(custLogin.body.user.tenantId).toBe(cust.body.tenant.id);
  });

  it("claims allowlisted device, rejects cross-tenant claim, and returns cursor-paginated history + mapLinks", async () => {
    const ownerA = (await loginAs("ownera@gps.local")).body.accessToken as string;
    const ownerB = (await loginAs("ownerb@gps.local")).body.accessToken as string;

    const claimed = await request(apiUrl)
      .post("/api/v1/devices/claim")
      .set("Authorization", `Bearer ${ownerA}`)
      .send({ imei: deviceStockImei, vehicleName: "Claimed Bike", plateNo: "DHA-HA-01" })
      .expect(201);
    expect(claimed.body.device.tenantId).toBe(fleetATenantId);

    // Fleet B cannot steal already-claimed device
    await request(apiUrl)
      .post("/api/v1/devices/claim")
      .set("Authorization", `Bearer ${ownerB}`)
      .send({ imei: deviceStockImei })
      .expect(409);

    // Live vehicle includes mapLinks
    const live = await request(apiUrl).get("/api/v1/vehicles/live").set("Authorization", `Bearer ${ownerA}`).expect(200);
    expect(live.body[0].mapLinks.geoUri).toContain("geo:");
    expect(live.body[0].status).toBe("moving");

    // Cursor pagination over 5 seeded points (limit 2)
    const p1 = await request(apiUrl)
      .get(`/api/v1/vehicles/${vehicleA1Id}/positions?from=2026-12-24T09:59:00Z&to=2026-12-24T10:10:00Z&limit=2`)
      .set("Authorization", `Bearer ${ownerA}`)
      .expect(200);
    expect(p1.body.points).toHaveLength(2);
    expect(p1.body.nextCursor).toBeTruthy();

    const p2 = await request(apiUrl)
      .get(`/api/v1/vehicles/${vehicleA1Id}/positions?from=2026-12-24T09:59:00Z&to=2026-12-24T10:10:00Z&limit=2&cursor=${p1.body.nextCursor}`)
      .set("Authorization", `Bearer ${ownerA}`)
      .expect(200);
    expect(p2.body.points).toHaveLength(2);
    expect(p2.body.points[0].deviceTime).not.toBe(p1.body.points[0].deviceTime);
  });

  it("supports admin-issued one-time password reset and in-app account deletion", async () => {
    const u = await store.createUser({
      tenantId: fleetATenantId,
      role: "sub_user",
      name: "Reset Target",
      email: "resetme@gps.local",
      passwordHash: await hashSecret(PASSWORD),
      phone: null,
      pinHash: null,
      locale: "en",
    });
    const admin = (await loginAs("admin@gps.local")).body.accessToken as string;

    const issued = await request(apiUrl)
      .post(`/api/v1/admin/users/${u.id}/password-reset`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(201);
    const resetToken = issued.body.resetToken as string;

    await request(apiUrl)
      .post("/api/v1/auth/password-reset/consume")
      .send({ resetToken, newPassword: "BrandNewStrongPassword99!" })
      .expect(204);

    // Reusing reset token fails
    await request(apiUrl)
      .post("/api/v1/auth/password-reset/consume")
      .send({ resetToken, newPassword: "AnotherPassword99!" })
      .expect(400);

    // Login with new password succeeds, then delete account
    const loginNew = await loginAs("resetme@gps.local", "BrandNewStrongPassword99!");
    expect(loginNew.status).toBe(200);
    await request(apiUrl)
      .delete("/api/v1/account")
      .set("Authorization", `Bearer ${loginNew.body.accessToken}`)
      .send({ password: "BrandNewStrongPassword99!" })
      .expect(204);

    // Deleted user cannot log in & PII is scrubbed
    await loginAs("resetme@gps.local", "BrandNewStrongPassword99!").then((r) => expect(r.status).toBe(401));
    const scrubbed = await store.getUserById(u.id);
    expect(scrubbed?.isDeleted).toBe(true);
    expect(scrubbed?.name).toBe("Deleted User");
  });

  it("enforces first-frame JWT auth and tenant isolation on /ws/v1", async () => {
    const ownerA = (await loginAs("ownera@gps.local")).body.accessToken as string;
    const ownerB = (await loginAs("ownerb@gps.local")).body.accessToken as string;

    // Query-string token must be rejected immediately
    const rejectedCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${wsUrl}?token=${ownerA}`);
      ws.once("close", (code) => resolve(code));
    });
    expect(rejectedCode).toBe(4001);

    // Connect both A and B using first-frame auth
    const msgsA: unknown[] = [];
    const msgsB: unknown[] = [];
    const wsA = await connectAndAuth(wsUrl, ownerA, msgsA);
    const wsB = await connectAndAuth(wsUrl, ownerB, msgsB);

    const delivered = wsServer.broadcastPositionDelta({
      vehicleId: vehicleA1Id,
      tenantId: fleetATenantId,
      lat: 23.79,
      lng: 90.41,
      speedKph: 40,
      heading: 120,
      ignition: true,
      status: "moving",
      deviceTime: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 50));

    expect(delivered).toBe(1);
    expect(msgsA).toHaveLength(1);
    expect(msgsB).toHaveLength(0);

    wsA.close();
    wsB.close();
  });

  it("blocks weak/dev JWT secrets in production config", () => {
    expect(() => loadApiConfig({ NODE_ENV: "production" })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      loadApiConfig({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "a".repeat(32),
        JWT_STEP_UP_SECRET: "a".repeat(32),
      }),
    ).toThrow(/distinct/);
  });
});

async function connectAndAuth(
  url: string,
  token: string,
  receivedDeltas: unknown[],
): Promise<WebSocket> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => {
      ws.send(JSON.stringify({ type: "auth", token }));
    });
    ws.on("message", (buf) => {
      const msg = JSON.parse(buf.toString("utf8")) as { type: string; data?: unknown };
      if (msg.type === "auth.ok") resolve();
      if (msg.type === "position.delta") receivedDeltas.push(msg.data);
    });
    ws.once("error", reject);
  });
  return ws;
}
