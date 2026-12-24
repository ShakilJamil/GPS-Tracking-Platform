/**
 * Phase 5 demo: geofence geometry, alert evaluation, real XLSX + Bangla HTML export.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createApiServer,
  evaluateGeofenceTransition,
  evaluateTelemetryAlerts,
  hashSecret,
  InMemoryApiDataStore,
  InMemoryOpsStore,
  isPointInCircle,
  loadApiConfig,
} from "../apps/api/dist/index.js";

const exportsDir = fs.mkdtempSync(path.join(os.tmpdir(), "gps-demo5-"));
const dataStore = new InMemoryApiDataStore();
const opsStore = new InMemoryOpsStore();
const fleet = await dataStore.createTenant({ parentId: null, type: "fleet", name: "Dhaka Fleet", status: "active", maxDevices: 10, locale: "bn" });
const owner = await dataStore.createUser({ tenantId: fleet.id, role: "fleet_owner", name: "Owner", email: "owner@demo5.local", passwordHash: await hashSecret("Demo5StrongPass!"), phone: null, pinHash: null, locale: "bn" });
const dev = await dataStore.createDevice({ tenantId: fleet.id, simId: null, imei: "860000000000017", protocol: "sim-v1", model: "SIM", firmware: "1.0", status: "active", allowlisted: true, cutoffSpeedLimitKph: 10, cutoffFreshnessS: 30, relayState: "on" });
const veh = await dataStore.createVehicle({ tenantId: fleet.id, name: "Gulshan Truck", plateNo: "DHA-55-001", vehicleType: "truck", odometerOffsetM: 0, overspeedLimitKph: 60, activeDeviceId: dev.id });
dataStore.trips.push({
  id: "trip-demo5", tenantId: fleet.id, vehicleId: veh.id, deviceId: dev.id,
  startTime: "2026-12-24T04:00:00.000Z", endTime: "2026-12-24T05:30:00.000Z",
  startLat: 23.78, startLng: 90.40, endLat: 23.81, endLng: 90.42,
  distanceM: 18400, maxSpeedKph: 74, avgSpeedKph: 36, idleSec: 420, durationSec: 5400,
});

const inside1 = isPointInCircle(23.81, 90.41, 23.81, 90.41, 300);
const inside2 = isPointInCircle(23.82, 90.41, 23.81, 90.41, 300);
console.log("[DEMO5] Geofence transition:", evaluateGeofenceTransition(inside1, inside2, true, true));
console.log("[DEMO5] Live alerts:", evaluateTelemetryAlerts({
  isBuffered: false, gpsValid: true, speedKph: 74, overspeedLimitKph: 60,
  prevIgnition: true, ignition: true, externalPowerMv: 12000, prevExternalPowerMv: 12400, batteryPct: 15,
}).map((a) => a.type));

const config = loadApiConfig({ NODE_ENV: "development", API_PORT: "0", API_HOST: "127.0.0.1" });
const { app, wsServer, httpServer } = await createApiServer({ config, store: dataStore, opsStore, exportsDir });
await app.listen(0, "127.0.0.1");
const base = `http://127.0.0.1:${httpServer.address().port}/api/v1`;
const login = await (await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: owner.email, password: "Demo5StrongPass!" }) })).json();

const xlsx = await (await fetch(`${base}/reports/exports`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${login.accessToken}` },
  body: JSON.stringify({ reportType: "trips", format: "xlsx", locale: "en", from: "2026-12-24T00:00:00Z", to: "2026-12-24T23:59:59Z" }),
})).json();
const bnHtml = await (await fetch(`${base}/reports/exports`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${login.accessToken}` },
  body: JSON.stringify({ reportType: "trips", format: "pdf", locale: "bn", from: "2026-12-24T00:00:00Z", to: "2026-12-24T23:59:59Z" }),
})).json();

console.log("[DEMO5] Exported XLSX:", xlsx.fileName, fs.statSync(path.join(exportsDir, xlsx.fileName)).size, "bytes");
console.log("[DEMO5] Exported Bangla HTML/PDF:", bnHtml.fileName, fs.statSync(path.join(exportsDir, bnHtml.fileName)).size, "bytes");

await wsServer.close();
await app.close();
fs.rmSync(exportsDir, { recursive: true, force: true });
