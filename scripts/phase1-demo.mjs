/**
 * Phase 1 end-to-end runnable demo (no Docker/PG/Redis required).
 *
 * Uses REAL TCP sockets + REAL SimDeviceProtocol + REAL TcpGatewayServer +
 * REAL TelemetryProcessor, backed by IN-MEMORY test doubles for Redis/Postgres.
 * Clearly NOT connected to a live database — run docker-compose + migrate when
 * TimescaleDB/PostGIS and Redis are available.
 */
import { makeTestImei, SimDeviceProtocol, SimulatedDevice } from "../packages/protocol-sim/dist/index.js";
import { TcpGatewayServer } from "../apps/gateway/dist/index.js";
import { TelemetryProcessor } from "../apps/ingest/dist/index.js";

const imei = makeTestImei("86000000000042");
const published = [];
const cmdEvents = [];
const presence = new Map();
let cmdHandler = null;

const gateway = new TcpGatewayServer({
  nodeId: "gw-demo",
  host: "127.0.0.1",
  port: 0,
  protocol: new SimDeviceProtocol(),
  maxConnections: 100,
  maxBufferBytes: 16384,
  maxPacketsPerSec: 50,
  authTimeoutMs: 5000,
  idleTimeoutMs: 30000,
  allowlist: { isAllowed: async (x) => x === imei },
  publisher: { publish: async (e) => { published.push(e); } },
  presence: {
    setOnline: async (x, r) => { presence.set(x, r); },
    touch: async (x, ts) => { const p = presence.get(x); if (p) presence.set(x, { ...p, lastSeenAt: ts }); },
    setOffline: async (x) => { presence.delete(x); },
  },
  commandSubscriber: {
    subscribe: async (_n, h) => { cmdHandler = h; },
    unsubscribe: async () => { cmdHandler = null; },
  },
  commandEvents: { publish: async (e) => { cmdEvents.push(e); } },
});

const addr = await gateway.start();
console.log(`[DEMO] Gateway listening on tcp://${addr.host}:${addr.port} (in-memory Redis/PG doubles)`);

const dev = new SimulatedDevice({ host: addr.host, port: addr.port, imei });
await dev.connect();
await dev.sendLogin();
await sleep(50);

const t0 = Date.parse("2026-12-24T10:00:00.000Z");
await dev.sendPosition({ deviceTime: new Date(t0), lat: 23.7809, lng: 90.3995, speedKph: 32, ignition: true });
await dev.sendPosition({ deviceTime: new Date(t0 + 10_000), lat: 23.7815, lng: 90.4002, speedKph: 0, ignition: false });
// Duplicate timestamp
await dev.sendPosition({ deviceTime: new Date(t0 + 10_000), lat: 23.7815, lng: 90.4002, speedKph: 0, ignition: false });
// Stationary GPS drift (~11m with ignition off)
await dev.sendPosition({ deviceTime: new Date(t0 + 20_000), lat: 23.7816, lng: 90.4002, speedKph: 1.5, ignition: false });
await dev.sendAlarm("sos", 23.7815, 90.4002, 0);
await sleep(80);

const processor = new TelemetryProcessor({ driftRadiusM: 30, maxJumpSpeedKph: 250 });
const liveBatch = published.filter((e) => e.kind === "position");
const liveOutcome = processor.processBatch(liveBatch);

// Late buffered offline point arrives in a subsequent batch
const prevCount = published.length;
await dev.sendPosition({ deviceTime: new Date(t0 - 60_000), lat: 23.7790, lng: 90.3980, speedKph: 20, ignition: true, isBuffered: true });
await sleep(60);
const lateBatch = published.slice(prevCount).filter((e) => e.kind === "position");
const lateOutcome = processor.processBatch(lateBatch);

console.log("[DEMO] Ingest processor outcome:", {
  rawPositions: liveBatch.length + lateBatch.length,
  accepted: liveOutcome.accepted.length + lateOutcome.accepted.length,
  droppedDuplicates: liveOutcome.droppedDuplicates + lateOutcome.droppedDuplicates,
  outOfOrderCount: liveOutcome.outOfOrderCount + lateOutcome.outOfOrderCount,
  driftSuppressedCount: liveOutcome.driftSuppressedCount + lateOutcome.driftSuppressedCount,
  priorLatestTime: new Date(processor.getPrior(imei).deviceTimeMs).toISOString(),
  alarmsReceived: published.filter((e) => e.kind === "alarm").length,
});

// Demonstrate downlink cut-off + ACK correlation
await cmdHandler({
  commandId: "44444444-4444-4444-8444-444444444444",
  imei,
  type: "engine_cutoff",
  deviceSerial: 101,
  expiresAt: new Date(Date.now() + 30_000).toISOString(),
});
await sleep(100);
console.log("[DEMO] Downlink command events:", cmdEvents);
console.log("[DEMO] Simulated device relay state:", dev.relayState);
console.log("[DEMO] Gateway metrics:", gateway.metrics.snapshot());

await dev.disconnect();
await gateway.stop();

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
