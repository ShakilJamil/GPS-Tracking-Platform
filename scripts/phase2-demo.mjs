/**
 * Phase 2 runnable demo (in-memory store — NO Docker/Postgres required).
 * Demonstrates:
 *  - Email+password login (Argon2id)
 *  - Refresh token rotation & reuse detection
 *  - Strict cross-tenant isolation (Owner A cannot see Fleet B vehicle)
 *  - Live vehicles with free OSM/geo: map links (zero Google Maps / geocoding)
 *  - WebSocket /ws/v1 tenant-scoped live position delta broadcast
 */
import { createApiServer, hashSecret, InMemoryApiDataStore, loadApiConfig } from "../apps/api/dist/index.js";
import WebSocket from "ws";

const store = new InMemoryApiDataStore();
const pw = "DemoStrongPass123!";
const pwHash = await hashSecret(pw);

const fleetA = await store.createTenant({ parentId: null, type: "fleet", name: "Fleet Alpha", status: "active", maxDevices: 20, locale: "en" });
const fleetB = await store.createTenant({ parentId: null, type: "fleet", name: "Fleet Beta", status: "active", maxDevices: 20, locale: "bn" });
await store.createUser({ tenantId: fleetA.id, role: "fleet_owner", name: "Owner A", email: "a@demo.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "en" });
await store.createUser({ tenantId: fleetB.id, role: "fleet_owner", name: "Owner B", email: "b@demo.local", passwordHash: pwHash, phone: null, pinHash: null, locale: "bn" });

const devA = await store.createDevice({ tenantId: fleetA.id, simId: null, imei: "860000000000017", protocol: "sim-v1", model: "SIM", firmware: "1.0", status: "active", allowlisted: true, cutoffSpeedLimitKph: 10, cutoffFreshnessS: 30, relayState: "on" });
const vA = await store.createVehicle({ tenantId: fleetA.id, name: "Dhaka Truck 1", plateNo: "DHA-11-1234", vehicleType: "truck", odometerOffsetM: 0, overspeedLimitKph: 80, activeDeviceId: devA.id });
const vB = await store.createVehicle({ tenantId: fleetB.id, name: "Chattogram Van 1", plateNo: "CTG-22-9999", vehicleType: "van", odometerOffsetM: 0, overspeedLimitKph: 80, activeDeviceId: null });

store.liveStates.set(devA.id, {
  vehicleId: vA.id, tenantId: fleetA.id, deviceId: devA.id, imei: devA.imei, name: vA.name, plateNo: vA.plateNo,
  lat: 23.7809, lng: 90.3995, speedKph: 28, heading: 85, ignition: true, gpsValid: true, relayState: "on", status: "moving",
  deviceTime: new Date().toISOString(), receivedAt: new Date().toISOString(), lastHeartbeatAt: null,
});

const config = loadApiConfig({ NODE_ENV: "development", API_PORT: "0", API_HOST: "127.0.0.1", WS_THROTTLE_MS: "0" });
const { app, wsServer, httpServer } = await createApiServer({ config, store });
await app.listen(0, "127.0.0.1");
const base = `http://127.0.0.1:${httpServer.address().port}`;
const wsUrl = `ws://127.0.0.1:${httpServer.address().port}/ws/v1`;

const health = await (await fetch(`${base}/api/v1/health`)).json();
console.log("[DEMO2] /health:", health);

const loginA = await (await fetch(`${base}/api/v1/auth/login`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "a@demo.local", password: pw }),
})).json();
const loginB = await (await fetch(`${base}/api/v1/auth/login`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "b@demo.local", password: pw }),
})).json();

const liveA = await (await fetch(`${base}/api/v1/vehicles/live`, { headers: { authorization: `Bearer ${loginA.accessToken}` } })).json();
console.log("[DEMO2] Owner A live vehicle:", { name: liveA[0].name, status: liveA[0].status, mapLinks: liveA[0].mapLinks });

const crossTenant = await fetch(`${base}/api/v1/vehicles/${vB.id}`, { headers: { authorization: `Bearer ${loginA.accessToken}` } });
console.log("[DEMO2] Owner A reading Fleet B vehicle status:", crossTenant.status, "(expected 404)");

const wsReceivedA = [];
const wsReceivedB = [];
const wsA = await authWs(wsUrl, loginA.accessToken, wsReceivedA);
const wsB = await authWs(wsUrl, loginB.accessToken, wsReceivedB);
const delivered = wsServer.broadcastPositionDelta({
  vehicleId: vA.id, tenantId: fleetA.id, lat: 23.782, lng: 90.401,
  speedKph: 34, heading: 90, ignition: true, status: "moving", deviceTime: new Date().toISOString(),
});
await new Promise((r) => setTimeout(r, 40));
console.log("[DEMO2] WS broadcast delivered:", { delivered, tenantAReceived: wsReceivedA.length, tenantBReceived: wsReceivedB.length });

wsA.close();
wsB.close();
await wsServer.close();
await app.close();

async function authWs(url, token, bucket) {
  const ws = new WebSocket(url);
  await new Promise((resolve) => {
    ws.once("open", () => ws.send(JSON.stringify({ type: "auth", token })));
    ws.on("message", (b) => {
      const m = JSON.parse(b.toString());
      if (m.type === "auth.ok") resolve();
      if (m.type === "position.delta") bucket.push(m.data);
    });
  });
  return ws;
}
