/**
 * Phase 4 end-to-end TCP safety demo (in-memory stores — NO Docker/PG/Redis).
 *
 * Wires REAL `TcpGatewayServer` + REAL `SimulatedDevice` + REAL `CommandOrchestrator`:
 *  1. Moving vehicle (42 km/h) -> refused 422 SPEED_ABOVE_LIMIT
 *  2. Stopped vehicle (0 km/h, fresh fix) -> sent -> device ACK -> acknowledged (relay=cut)
 *  3. Queued cut-off while moving -> preempted by Restore -> acknowledged (relay=on)
 *  4. Unresponsive device (ACK ignored) -> expired (ack_timeout, relay=unknown, NO retry)
 */
import { makeTestImei, SimDeviceProtocol, SimulatedDevice } from "../packages/protocol-sim/dist/index.js";
import { TcpGatewayServer } from "../apps/gateway/dist/index.js";
import {
  createApiServer,
  hashSecret,
  InMemoryApiDataStore,
  InMemoryCommandStore,
  loadApiConfig,
} from "../apps/api/dist/index.js";

const imei = makeTestImei("86000000000088");
const dataStore = new InMemoryApiDataStore();
const pwHash = await hashSecret("DemoOwnerPass1!");
const pinHash = await hashSecret("246810");
const fleet = await dataStore.createTenant({ parentId: null, type: "fleet", name: "Demo Fleet", status: "active", maxDevices: 10, locale: "en" });
const owner = await dataStore.createUser({ tenantId: fleet.id, role: "fleet_owner", name: "Owner", email: "owner@demo.local", passwordHash: pwHash, phone: null, pinHash, locale: "en" });
const dev = await dataStore.createDevice({
  tenantId: fleet.id, simId: null, imei, protocol: "sim-v1", model: "SIM", firmware: "1.0",
  status: "active", allowlisted: true, cutoffSpeedLimitKph: 10, cutoffFreshnessS: 30, relayState: "on",
});
const veh = await dataStore.createVehicle({
  tenantId: fleet.id, name: "Dhaka Delivery Van", plateNo: "DHA-14-8888",
  vehicleType: "van", odometerOffsetM: 0, overspeedLimitKph: 80, activeDeviceId: dev.id,
});

const live = new Map();
const presence = new Map();
let gwCmdHandler = null;
let commandsRef = null;

const gateway = new TcpGatewayServer({
  nodeId: "gw-demo4",
  host: "127.0.0.1",
  port: 0,
  protocol: new SimDeviceProtocol(),
  maxConnections: 50,
  maxBufferBytes: 16384,
  maxPacketsPerSec: 50,
  authTimeoutMs: 5000,
  idleTimeoutMs: 30000,
  allowlist: { isAllowed: async (x) => x === imei },
  publisher: {
    publish: async (e) => {
      if (e.kind === "position") {
        live.set(dev.id, {
          lat: e.lat, lng: e.lng, speedKph: e.speedKph, gpsValid: e.gpsValid,
          hdop: e.hdop, deviceTime: e.deviceTime, relayState: dev.relayState,
        });
      }
    },
  },
  presence: {
    setOnline: async (x, r) => presence.set(x, r.nodeId),
    touch: async () => {},
    setOffline: async (x) => presence.delete(x),
  },
  commandSubscriber: {
    subscribe: async (_n, h) => { gwCmdHandler = h; },
    unsubscribe: async () => { gwCmdHandler = null; },
  },
  commandEvents: {
    publish: async (ev) => { await commandsRef?.onDeviceCommandEvent(ev); },
  },
});

const gwAddr = await gateway.start();
const cmdStore = new InMemoryCommandStore((id) => dataStore.devices.get(id), (id) => live.get(id) ?? null);
const transport = {
  getPresenceNode: async (x) => presence.get(x) ?? null,
  dispatch: async (_nodeId, cmd) => { await gwCmdHandler?.(cmd); },
};

let fakeNowMs = Date.now();
const config = loadApiConfig({ NODE_ENV: "development", API_PORT: "0", API_HOST: "127.0.0.1" });
const { app, wsServer, httpServer, commands, tokens } = await createApiServer({
  config,
  store: dataStore,
  commandStore: cmdStore,
  commandTransport: transport,
  commandOptions: { ackTimeoutS: 1, now: () => fakeNowMs },
});
commandsRef = commands;
await app.listen(0, "127.0.0.1");
const base = `http://127.0.0.1:${httpServer.address().port}/api/v1`;

const sim = new SimulatedDevice({ host: gwAddr.host, port: gwAddr.port, imei, commandBehavior: "ack" });
await sim.connect();
await sim.sendLogin();
await sleep(50);

const claims = await tokens.verifyAccessToken((await tokens.signAccessToken({ userId: owner.id, tenantId: fleet.id, role: "fleet_owner", email: owner.email })).token);
const stepCut = (await tokens.signStepUpToken({ userId: owner.id, tenantId: fleet.id, vehicleId: veh.id, action: "engine_cutoff" })).stepUpToken;
const stepRes = (await tokens.signStepUpToken({ userId: owner.id, tenantId: fleet.id, vehicleId: veh.id, action: "engine_restore" })).stepUpToken;

// 1. Moving -> refused
await sim.sendPosition({ lat: 23.78, lng: 90.40, speedKph: 42, ignition: true, deviceTime: new Date(fakeNowMs) });
await sleep(50);
try {
  await commands.requestEngineCutoff(claims, veh.id, { idempotencyKey: "demo-moving-01", stepUpToken: stepCut, confirmed: true });
} catch (e) {
  console.log("[DEMO4] 1. Moving cut-off refused:", e.code);
}

// 2. Stopped -> sent -> real TCP ACK -> acknowledged
await sim.sendPosition({ lat: 23.78, lng: 90.40, speedKph: 0, ignition: false, deviceTime: new Date(fakeNowMs) });
await sleep(50);
const cutCmd = await commands.requestEngineCutoff(claims, veh.id, { idempotencyKey: "demo-stop-02", stepUpToken: stepCut, confirmed: true });
await sleep(80);
console.log("[DEMO4] 2. Stopped cut-off final state:", (await cmdStore.getCommandById(cutCmd.id)).state, "relayState:", dataStore.devices.get(dev.id).relayState);

// 3. Queue while moving -> preempt by Restore -> acknowledged
await sim.sendPosition({ lat: 23.781, lng: 90.401, speedKph: 55, ignition: true, deviceTime: new Date(fakeNowMs) });
await sleep(50);
const queued = await commands.requestEngineCutoff(claims, veh.id, { idempotencyKey: "demo-queue-03", stepUpToken: stepCut, confirmed: true, queueIfUnsafe: true });
const restored = await commands.requestEngineRestore(claims, veh.id, { idempotencyKey: "demo-restore-04", stepUpToken: stepRes, confirmed: true });
await sleep(80);
console.log("[DEMO4] 3. Queued cut-off after restore:", (await cmdStore.getCommandById(queued.id)).state, (await cmdStore.getCommandById(queued.id)).failureReason);
console.log("[DEMO4]    Restore final state:", (await cmdStore.getCommandById(restored.id)).state, "relayState:", dataStore.devices.get(dev.id).relayState);

// 4. Unresponsive device -> ACK timeout -> expired + relay unknown
await sim.disconnect();
const silentSim = new SimulatedDevice({ host: gwAddr.host, port: gwAddr.port, imei, commandBehavior: "ignore" });
await silentSim.connect();
await silentSim.sendLogin();
await sleep(50);
await silentSim.sendPosition({ lat: 23.782, lng: 90.402, speedKph: 0, ignition: false, deviceTime: new Date(fakeNowMs) });
await sleep(50);
const timeoutCmd = await commands.requestEngineCutoff(claims, veh.id, { idempotencyKey: "demo-timeout-05", stepUpToken: stepCut, confirmed: true });
fakeNowMs += 2_000;
await commands.expireDueCommands();
console.log("[DEMO4] 4. Silent device command state:", (await cmdStore.getCommandById(timeoutCmd.id)).state, (await cmdStore.getCommandById(timeoutCmd.id)).failureReason, "relayState:", dataStore.devices.get(dev.id).relayState);
console.log("[DEMO4]    Audit log entries recorded:", dataStore.auditLogs.length);

await silentSim.disconnect();
await gateway.stop();
await wsServer.close();
await app.close();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
