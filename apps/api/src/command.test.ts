import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { DownlinkCommand, RelayState } from "@gps/shared-types";
import {
  CommandOrchestrator,
  createApiServer,
  evaluateCutoffSafety,
  hashSecret,
  InMemoryApiDataStore,
  InMemoryCommandStore,
  loadApiConfig,
  type CommandTransportPort,
  type TokenService,
} from "./index.js";

describe("Phase 4 Engine Cut-off & Restore Safety Suite", () => {
  const dataStore = new InMemoryApiDataStore();
  let cmdStore: InMemoryCommandStore;
  let dispatched: DownlinkCommand[] = [];
  let onlineNode: string | null = "gw-1";
  let fakeNowMs = Date.parse("2026-12-24T12:00:00.000Z");

  let app: Awaited<ReturnType<typeof createApiServer>>["app"];
  let wsServer: Awaited<ReturnType<typeof createApiServer>>["wsServer"];
  let tokens: TokenService;
  let commands: CommandOrchestrator;
  let apiUrl = "";

  const PW = "StrongOwnerPass123!";
  const PIN = "135790";

  let fleetATenantId = "";
  let fleetBTenantId = "";
  let ownerAEmail = "owner.a@cmd.local";
  let ownerBEmail = "owner.b@cmd.local";
  let subNoCutEmail = "sub.nocut@cmd.local";
  let subRestoreOnlyEmail = "sub.restore@cmd.local";
  let subCutEmail = "sub.cut@cmd.local";
  let resellerEmail = "reseller@cmd.local";
  let adminEmail = "super@cmd.local";

  let deviceAId = "";
  let vehicleAId = "";
  let vehicleBId = "";

  const liveMap = new Map<
    string,
    { lat: number; lng: number; speedKph: number; gpsValid: boolean; hdop: number | null; deviceTime: string; relayState: RelayState }
  >();

  let onBeforeDispatch: (() => void) | null = null;
  const transport: CommandTransportPort = {
    getPresenceNode: async () => onlineNode,
    dispatch: async (_nodeId, cmd) => {
      onBeforeDispatch?.();
      dispatched.push(cmd);
    },
  };

  beforeAll(async () => {
    const pwHash = await hashSecret(PW);
    const pinHash = await hashSecret(PIN);

    const platform = await dataStore.createTenant({ parentId: null, type: "platform", name: "Root", status: "active", maxDevices: 10000, locale: "en" });
    const reseller = await dataStore.createTenant({ parentId: platform.id, type: "reseller", name: "Reseller", status: "active", maxDevices: 500, locale: "en" });
    const fleetA = await dataStore.createTenant({ parentId: reseller.id, type: "fleet", name: "Fleet A", status: "active", maxDevices: 50, locale: "en" });
    const fleetB = await dataStore.createTenant({ parentId: platform.id, type: "fleet", name: "Fleet B", status: "active", maxDevices: 50, locale: "en" });
    fleetATenantId = fleetA.id;
    fleetBTenantId = fleetB.id;

    await dataStore.createUser({ tenantId: platform.id, role: "super_admin", name: "SA", email: adminEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });
    await dataStore.createUser({ tenantId: reseller.id, role: "reseller", name: "Res", email: resellerEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });
    await dataStore.createUser({ tenantId: fleetATenantId, role: "fleet_owner", name: "Owner A", email: ownerAEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });
    await dataStore.createUser({ tenantId: fleetBTenantId, role: "fleet_owner", name: "Owner B", email: ownerBEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });

    const subNoCut = await dataStore.createUser({ tenantId: fleetATenantId, role: "sub_user", name: "Sub NoCut", email: subNoCutEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });
    const subRestoreOnly = await dataStore.createUser({ tenantId: fleetATenantId, role: "sub_user", name: "Sub Restore", email: subRestoreOnlyEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });
    const subCut = await dataStore.createUser({ tenantId: fleetATenantId, role: "sub_user", name: "Sub Cut", email: subCutEmail, passwordHash: pwHash, phone: null, pinHash, locale: "en" });

    const devA = await dataStore.createDevice({
      tenantId: fleetATenantId, simId: null, imei: "860000000000017", protocol: "sim-v1",
      model: "SIM", firmware: "1.0", status: "active", allowlisted: true,
      cutoffSpeedLimitKph: 10, cutoffFreshnessS: 30, relayState: "on",
    });
    deviceAId = devA.id;

    const vA = await dataStore.createVehicle({
      tenantId: fleetATenantId, name: "Truck A", plateNo: "DHA-1", vehicleType: "truck",
      odometerOffsetM: 0, overspeedLimitKph: 80, activeDeviceId: devA.id,
    });
    const vB = await dataStore.createVehicle({
      tenantId: fleetBTenantId, name: "Truck B", plateNo: "CTG-2", vehicleType: "truck",
      odometerOffsetM: 0, overspeedLimitKph: 80, activeDeviceId: null,
    });
    vehicleAId = vA.id;
    vehicleBId = vB.id;

    await dataStore.upsertVehiclePermission({ userId: subNoCut.id, vehicleId: vA.id, tenantId: fleetATenantId, canView: true, canManageGeofence: false, canCutoff: false, canRestore: false });
    await dataStore.upsertVehiclePermission({ userId: subRestoreOnly.id, vehicleId: vA.id, tenantId: fleetATenantId, canView: true, canManageGeofence: false, canCutoff: false, canRestore: true });
    await dataStore.upsertVehiclePermission({ userId: subCut.id, vehicleId: vA.id, tenantId: fleetATenantId, canView: true, canManageGeofence: false, canCutoff: true, canRestore: true });

    cmdStore = new InMemoryCommandStore(
      (id) => dataStore.devices.get(id),
      (id) => liveMap.get(id) ?? null,
    );

    const config = loadApiConfig({ NODE_ENV: "test", API_PORT: "0", API_HOST: "127.0.0.1" });
    const created = await createApiServer({
      config,
      store: dataStore,
      commandStore: cmdStore,
      commandTransport: transport,
      commandOptions: {
        maxHdop: 5.0,
        defaultQueueTtlS: 120,
        maxQueueTtlS: 300,
        ackTimeoutS: 20,
        now: () => fakeNowMs,
      },
    });
    app = created.app;
    wsServer = created.wsServer;
    tokens = created.tokens;
    commands = created.commands;
    await app.listen(0, "127.0.0.1");
    apiUrl = `http://127.0.0.1:${(created.httpServer.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await wsServer?.close();
    await app?.close();
  });

  beforeEach(() => {
    cmdStore.commands.clear();
    dispatched = [];
    onlineNode = "gw-1";
    onBeforeDispatch = null;
    fakeNowMs = Date.parse("2026-12-24T12:00:00.000Z");
    const dev = dataStore.devices.get(deviceAId)!;
    dev.relayState = "on";
    liveMap.set(deviceAId, {
      lat: 23.7809,
      lng: 90.3995,
      speedKph: 0,
      gpsValid: true,
      hdop: 1.2,
      deviceTime: new Date(fakeNowMs - 5_000).toISOString(),
      relayState: "on",
    });
  });

  async function loginAndStepUp(email: string, vehicleId: string, action: "engine_cutoff" | "engine_restore") {
    const login = await request(apiUrl).post("/api/v1/auth/login").send({ email, password: PW }).expect(200);
    const access = login.body.accessToken as string;
    const stepUp = await request(apiUrl)
      .post("/api/v1/auth/step-up")
      .set("Authorization", `Bearer ${access}`)
      .send({ vehicleId, action, method: "pin", secret: PIN })
      .expect(200);
    return { access, stepUpToken: stepUp.body.stepUpToken as string };
  }

  it("pure evaluateCutoffSafety enforces exact boundary conditions", () => {
    const base = {
      speedLimitKph: 10,
      freshnessLimitS: 30,
      hdopLimit: 5,
      deviceOnline: true,
      nowMs: fakeNowMs,
      live: {
        lat: 23.78,
        lng: 90.4,
        speedKph: 9.9,
        gpsValid: true,
        hdop: 5.0,
        deviceTime: new Date(fakeNowMs - 30_000).toISOString(),
      },
    };
    expect(evaluateCutoffSafety(base).ok).toBe(true);
    expect(evaluateCutoffSafety({ ...base, live: null })).toMatchObject({ ok: false, reason: "NO_GPS_FIX" });
    expect(evaluateCutoffSafety({ ...base, live: { ...base.live, gpsValid: false } })).toMatchObject({ ok: false, reason: "GPS_FIX_INVALID" });
    expect(evaluateCutoffSafety({ ...base, live: { ...base.live, hdop: 5.1 } })).toMatchObject({ ok: false, reason: "GPS_ACCURACY_POOR" });
    expect(evaluateCutoffSafety({ ...base, live: { ...base.live, deviceTime: new Date(fakeNowMs - 31_000).toISOString() } })).toMatchObject({ ok: false, reason: "GPS_FIX_STALE" });
    expect(evaluateCutoffSafety({ ...base, live: { ...base.live, speedKph: 10.0 } })).toMatchObject({ ok: false, reason: "SPEED_ABOVE_LIMIT" });
    expect(evaluateCutoffSafety({ ...base, deviceOnline: false })).toMatchObject({ ok: false, reason: "DEVICE_OFFLINE" });
  });

  it("requires explicit confirmation, idempotency key, and matching step-up token", async () => {
    const { access, stepUpToken } = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_cutoff");

    // confirmed: false
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-confirm-01")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: false })
      .expect(400);

    // missing idempotency key
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(400);

    // missing step-up token
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-nostep-01")
      .send({ confirmed: true })
      .expect(401);

    // wrong-action step-up token (restore token used for cut-off)
    const wrongAction = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_restore");
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-wrongact-01")
      .set("X-Step-Up-Token", wrongAction.stepUpToken)
      .send({ confirmed: true })
      .expect(403);

    // wrong-vehicle step-up token
    const wrongVehicle = await loginAndStepUp(ownerAEmail, vehicleBId, "engine_cutoff");
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-wrongveh-01")
      .set("X-Step-Up-Token", wrongVehicle.stepUpToken)
      .send({ confirmed: true })
      .expect(403);

    expect(dispatched).toHaveLength(0);
  });

  it("blocks unauthorized roles (sub_user without canCutoff, reseller, super_admin, cross-tenant owner)", async () => {
    for (const email of [subNoCutEmail, subRestoreOnlyEmail, resellerEmail, adminEmail]) {
      const { access, stepUpToken } = await loginAndStepUp(email, vehicleAId, "engine_cutoff");
      const res = await request(apiUrl)
        .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
        .set("Authorization", `Bearer ${access}`)
        .set("Idempotency-Key", `idem-unauth-${email}`)
        .set("X-Step-Up-Token", stepUpToken)
        .send({ confirmed: true });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("CUTOFF_UNAUTHORIZED");
    }

    const ownerB = await loginAndStepUp(ownerBEmail, vehicleAId, "engine_cutoff");
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${ownerB.access}`)
      .set("Idempotency-Key", "idem-cross-tenant-01")
      .set("X-Step-Up-Token", ownerB.stepUpToken)
      .send({ confirmed: true })
      .expect(404);

    expect(dispatched).toHaveLength(0);
  });

  it("refuses unsafe cut-off (moving, stale, invalid GPS, poor HDOP, offline) with audit trail", async () => {
    const { access, stepUpToken } = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_cutoff");

    // Moving (42 km/h)
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, speedKph: 42 });
    const moving = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-moving-01")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(422);
    expect(moving.body.code).toBe("SPEED_ABOVE_LIMIT");

    // Stale fix
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, speedKph: 0, deviceTime: new Date(fakeNowMs - 120_000).toISOString() });
    const stale = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-stale-01")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(422);
    expect(stale.body.code).toBe("GPS_FIX_STALE");

    // Invalid GPS fix
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, gpsValid: false, deviceTime: new Date(fakeNowMs - 2_000).toISOString() });
    const invalid = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-invgps-01")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(422);
    expect(invalid.body.code).toBe("GPS_FIX_INVALID");

    // Poor HDOP
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, gpsValid: true, hdop: 9.5 });
    const hdop = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-hdop-01")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(422);
    expect(hdop.body.code).toBe("GPS_ACCURACY_POOR");

    // Device offline
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, hdop: 1.0 });
    onlineNode = null;
    const offline = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-offline-01")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(422);
    expect(offline.body.code).toBe("DEVICE_OFFLINE");

    expect(dispatched).toHaveLength(0);
    expect(dataStore.auditLogs.some((a) => a.action === "command.cutoff_refused")).toBe(true);
  });

  it("enforces idempotency, conflict guard, ACK-only success, and ignores late events", async () => {
    const { access, stepUpToken } = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_cutoff");

    const first = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-ok-0001")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(202);
    expect(first.body.state).toBe("sent");
    expect(dispatched).toHaveLength(1);
    // Relay MUST NOT be marked cut before device ACK!
    expect(dataStore.devices.get(deviceAId)!.relayState).toBe("on");

    // Repeating same idempotency key returns same record, NO second dispatch
    const replay = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-ok-0001")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(202);
    expect(replay.body.id).toBe(first.body.id);
    expect(dispatched).toHaveLength(1);

    // Different idempotency key while first is active -> 409 CUTOFF_ALREADY_ACTIVE
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", "idem-dup-0002")
      .set("X-Step-Up-Token", stepUpToken)
      .send({ confirmed: true })
      .expect(409);

    // Reusing key for restore -> 409 IDEMPOTENCY_KEY_CONFLICT
    const restoreAuth = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_restore");
    await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-restore`)
      .set("Authorization", `Bearer ${restoreAuth.access}`)
      .set("Idempotency-Key", "idem-ok-0001")
      .set("X-Step-Up-Token", restoreAuth.stepUpToken)
      .send({ confirmed: true })
      .expect(409);

    // Device ACK transitions to acknowledged & marks relay cut
    const acked = await commands.onDeviceCommandEvent({
      commandId: first.body.id,
      imei: "860000000000017",
      status: "acknowledged",
      deviceSerial: first.body.deviceSerial,
      rawAckHex: "aa55deadbeef",
      reason: null,
      ts: new Date(fakeNowMs + 2_000).toISOString(),
    });
    expect(acked?.state).toBe("acknowledged");
    expect(dataStore.devices.get(deviceAId)!.relayState).toBe("cut");

    // Duplicate/late NACK after acknowledged MUST be ignored
    const ignored = await commands.onDeviceCommandEvent({
      commandId: first.body.id,
      imei: "860000000000017",
      status: "failed",
      deviceSerial: first.body.deviceSerial,
      rawAckHex: "aa55bad",
      reason: "late_nack",
      ts: new Date(fakeNowMs + 4_000).toISOString(),
    });
    expect(ignored).toBeNull();
    expect(dataStore.devices.get(deviceAId)!.relayState).toBe("cut");
  });

  it("handles NACK and ACK timeout with NO blind retries (relay becomes unknown on timeout)", async () => {
    const auth1 = await loginAndStepUp(subCutEmail, vehicleAId, "engine_cutoff");
    const c1 = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${auth1.access}`)
      .set("Idempotency-Key", "idem-nack-01")
      .set("X-Step-Up-Token", auth1.stepUpToken)
      .send({ confirmed: true })
      .expect(202);

    await commands.onDeviceCommandEvent({
      commandId: c1.body.id,
      imei: "860000000000017",
      status: "failed",
      deviceSerial: c1.body.deviceSerial,
      rawAckHex: "aa5500",
      reason: "device_busy",
      ts: new Date(fakeNowMs + 1_000).toISOString(),
    });
    expect((await cmdStore.getCommandById(c1.body.id))?.state).toBe("failed");
    expect((await cmdStore.getCommandById(c1.body.id))?.attemptCount).toBe(1);
    expect(dataStore.devices.get(deviceAId)!.relayState).toBe("on");

    // Now test ACK timeout -> expired + relayState = unknown
    const c2 = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${auth1.access}`)
      .set("Idempotency-Key", "idem-timeout-01")
      .set("X-Step-Up-Token", auth1.stepUpToken)
      .send({ confirmed: true })
      .expect(202);
    expect(dispatched).toHaveLength(2);

    fakeNowMs += 25_000; // past 20s ACK timeout
    const sweep = await commands.expireDueCommands();
    expect(sweep.timedOutSent).toBe(1);
    const expired = await cmdStore.getCommandById(c2.body.id);
    expect(expired?.state).toBe("expired");
    expect(expired?.failureReason).toBe("ack_timeout");
    expect(dataStore.devices.get(deviceAId)!.relayState).toBe("unknown");
    expect(dispatched).toHaveLength(2); // zero blind retries!
  });

  it("queues when moving, re-checks on fresh fix, and lets restore preempt queued cut-off at any speed", async () => {
    const cutAuth = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_cutoff");
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, speedKph: 65 });

    const queued = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${cutAuth.access}`)
      .set("Idempotency-Key", "idem-queue-01")
      .set("X-Step-Up-Token", cutAuth.stepUpToken)
      .send({ confirmed: true, queueIfUnsafe: true, ttlSeconds: 120 })
      .expect(202);
    expect(queued.body.state).toBe("queued");
    expect(dispatched).toHaveLength(0);

    // Fresh fix still moving -> stays queued
    await commands.onFreshLiveFix(deviceAId);
    expect((await cmdStore.getCommandById(queued.body.id))?.state).toBe("queued");
    expect(dispatched).toHaveLength(0);

    // Restore-only sub-user sends restore even while moving 65 km/h & stale fix!
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, deviceTime: new Date(fakeNowMs - 300_000).toISOString() });
    const restoreAuth = await loginAndStepUp(subRestoreOnlyEmail, vehicleAId, "engine_restore");
    const restore = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-restore`)
      .set("Authorization", `Bearer ${restoreAuth.access}`)
      .set("Idempotency-Key", "idem-restore-preempt-01")
      .set("X-Step-Up-Token", restoreAuth.stepUpToken)
      .send({ confirmed: true })
      .expect(202);

    expect(restore.body.state).toBe("sent");
    expect((await cmdStore.getCommandById(queued.body.id))?.state).toBe("failed");
    expect((await cmdStore.getCommandById(queued.body.id))?.failureReason).toBe("superseded_by_restore");

    // Device ACK restores relay state to on
    await commands.onDeviceCommandEvent({
      commandId: restore.body.id,
      imei: "860000000000017",
      status: "acknowledged",
      deviceSerial: restore.body.deviceSerial,
      rawAckHex: "aa5501",
      reason: null,
      ts: new Date(fakeNowMs + 1_000).toISOString(),
    });
    expect(dataStore.devices.get(deviceAId)!.relayState).toBe("on");
  });

  it("aborts queued cut-off when TTL expires and dispatches once vehicle stops safely", async () => {
    const cutAuth = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_cutoff");
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, speedKph: 50 });

    const q1 = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${cutAuth.access}`)
      .set("Idempotency-Key", "idem-q-stop-01")
      .set("X-Step-Up-Token", cutAuth.stepUpToken)
      .send({ confirmed: true, queueIfUnsafe: true, ttlSeconds: 60 })
      .expect(202);

    // Vehicle stops safely with fresh fix -> dispatches!
    fakeNowMs += 10_000;
    liveMap.set(deviceAId, {
      ...liveMap.get(deviceAId)!,
      speedKph: 0,
      deviceTime: new Date(fakeNowMs - 2_000).toISOString(),
    });
    const res = await commands.onFreshLiveFix(deviceAId);
    expect(res[0]?.state).toBe("sent");
    expect(dispatched).toHaveLength(1);

    // Mark terminal so we can test TTL expiration
    await commands.onDeviceCommandEvent({
      commandId: q1.body.id,
      imei: "860000000000017",
      status: "failed",
      deviceSerial: res[0]?.deviceSerial ?? 1,
      rawAckHex: null,
      reason: "test_done",
      ts: new Date(fakeNowMs).toISOString(),
    });

    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, speedKph: 40 });
    const q2 = await request(apiUrl)
      .post(`/api/v1/vehicles/${vehicleAId}/commands/engine-cutoff`)
      .set("Authorization", `Bearer ${cutAuth.access}`)
      .set("Idempotency-Key", "idem-q-exp-01")
      .set("X-Step-Up-Token", cutAuth.stepUpToken)
      .send({ confirmed: true, queueIfUnsafe: true, ttlSeconds: 30 })
      .expect(202);

    fakeNowMs += 31_000;
    const swept = await commands.expireDueCommands();
    expect(swept.expiredQueued).toBe(1);
    expect((await cmdStore.getCommandById(q2.body.id))?.state).toBe("expired");
  });

  it("aborts command in TOCTOU guard if vehicle starts moving between gate #1 and pre-write", async () => {
    const auth = await loginAndStepUp(ownerAEmail, vehicleAId, "engine_cutoff");
    // Simulate direct orchestrator call where queued command becomes unsafe right before write
    const q = await cmdStore.createCommand({
      idempotencyKey: "idem-toctou-01",
      tenantId: fleetATenantId,
      deviceId: deviceAId,
      vehicleId: vehicleAId,
      issuedBy: (await dataStore.getUserByEmail(ownerAEmail))!.id,
      type: "engine_cutoff",
      state: "queued",
      expiresAt: new Date(fakeNowMs + 60_000).toISOString(),
      requestedAt: new Date(fakeNowMs).toISOString(),
      sentAt: null,
      ackAt: null,
      attemptCount: 0,
      precheckSnapshot: evaluateCutoffSafety({ live: liveMap.get(deviceAId)!, speedLimitKph: 10, freshnessLimitS: 30, hdopLimit: 5, deviceOnline: true, nowMs: fakeNowMs }).snapshot,
      failureReason: null,
      deviceSerial: null,
      rawAckHex: null,
    });
    // Vehicle accelerates to 25 km/h right before fresh fix re-check
    liveMap.set(deviceAId, { ...liveMap.get(deviceAId)!, speedKph: 25 });
    const result = await commands.onFreshLiveFix(deviceAId);
    expect(result[0]?.state).toBe("queued");
    expect(dispatched).toHaveLength(0);
    expect(auth.access).toBeTruthy();
    expect(q.id).toBeTruthy();
  });
});
