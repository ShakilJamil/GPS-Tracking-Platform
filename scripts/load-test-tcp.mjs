/**
 * Configurable TCP load-test harness for `sim-v1` devices.
 *
 * Usage:
 *   # Self-contained loopback benchmark (spins up real TcpGatewayServer + in-memory deps):
 *   node scripts/load-test-tcp.mjs --self-test --devices 1000 --interval-ms 1000 --duration-s 5
 *
 *   # Against an external gateway (e.g., Linux staging host with ulimit -n 65536):
 *   node scripts/load-test-tcp.mjs --host 127.0.0.1 --port 5023 --devices 10000 --interval-ms 10000 --duration-s 60
 */
import net from "node:net";
import { encodeSimFrame, makeTestImei, SimDeviceProtocol, SimPacketType } from "../packages/protocol-sim/dist/index.js";
import { TcpGatewayServer } from "../apps/gateway/dist/index.js";

function parseArg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const selfTest = process.argv.includes("--self-test");
const hostArg = parseArg("host", "127.0.0.1");
const portArg = Number(parseArg("port", "5023"));
const devicesCount = Number(parseArg("devices", "1000"));
const intervalMs = Number(parseArg("interval-ms", "1000"));
const durationS = Number(parseArg("duration-s", "5"));

let gateway = null;
let targetHost = hostArg;
let targetPort = portArg;
let publishedCount = 0;
const latenciesMs = [];

if (selfTest) {
  gateway = new TcpGatewayServer({
    nodeId: "gw-load",
    host: "127.0.0.1",
    port: 0,
    protocol: new SimDeviceProtocol(),
    maxConnections: Math.max(devicesCount + 500, 12000),
    maxBufferBytes: 65536,
    maxPacketsPerSec: 100,
    authTimeoutMs: 30_000,
    idleTimeoutMs: 120_000,
    allowlist: { isAllowed: async () => true },
    publisher: {
      publish: async (ev) => {
        publishedCount++;
        if (ev.kind === "position") {
          const sentMs = Date.parse(ev.deviceTime);
          if (!Number.isNaN(sentMs)) {
            const lag = Date.now() - sentMs;
            if (latenciesMs.length < 50_000) latenciesMs.push(lag);
          }
        }
      },
    },
    presence: {
      setOnline: async () => {},
      touch: async () => {},
      setOffline: async () => {},
    },
    commandSubscriber: { subscribe: async () => {}, unsubscribe: async () => {} },
    commandEvents: { publish: async () => {} },
  });
  const addr = await gateway.start();
  targetHost = addr.host;
  targetPort = addr.port;
}

console.log(
  `[LOAD] Starting: selfTest=${selfTest} target=${targetHost}:${targetPort} devices=${devicesCount} intervalMs=${intervalMs} durationS=${durationS}`,
);

const startMem = process.memoryUsage();
const sockets = [];
let connected = 0;
let connectErrors = 0;
let sentPackets = 0;

// Connect in bounded waves so OS accept queue is never overwhelmed.
const WAVE = 100;
const errorCodes = {};
const connectStart = Date.now();
for (let i = 0; i < devicesCount; i += WAVE) {
  const waveEnd = Math.min(i + WAVE, devicesCount);
  await Promise.all(
    Array.from({ length: waveEnd - i }, (_, k) => {
      const idx = i + k;
      const imei = makeTestImei(`86${String(idx).padStart(12, "0")}`);
      return new Promise((resolve) => {
        const sock = net.createConnection({ host: targetHost, port: targetPort });
        sock.setNoDelay(true);
        sock.once("connect", () => {
          connected++;
          const login = encodeSimFrame(
            SimPacketType.LOGIN,
            1,
            Buffer.from(JSON.stringify({ imei, firmware: "load-1.0" })),
          );
          sock.write(login);
          sockets.push({ sock, seq: 2, lat: 23.78 + (idx % 100) * 0.001, lng: 90.40 + (idx % 100) * 0.001 });
          resolve();
        });
        sock.once("error", (err) => {
          connectErrors++;
          const code = err?.code ?? "UNKNOWN";
          errorCodes[code] = (errorCodes[code] ?? 0) + 1;
          resolve();
        });
        sock.on("data", () => { /* drain server ACKs */ });
      });
    }),
  );
  await new Promise((r) => setTimeout(r, 15));
}
const connectElapsedMs = Date.now() - connectStart;
console.log(`[LOAD] Connected ${connected}/${devicesCount} (errors=${connectErrors}) in ${connectElapsedMs}ms`);

const trafficStart = Date.now();
const endAt = trafficStart + durationS * 1000;
const timers = [];

for (const s of sockets) {
  // Jitter initial send evenly across intervalMs (realistic fleet dispersion)
  const initialDelay = Math.floor(Math.random() * intervalMs);
  const t = setTimeout(() => {
    const sendTick = () => {
      if (Date.now() >= endAt || s.sock.destroyed) return;
      s.lat += 0.0001;
      const frame = encodeSimFrame(
        SimPacketType.POSITION,
        s.seq++,
        Buffer.from(
          JSON.stringify({
            deviceTime: new Date().toISOString(),
            lat: s.lat,
            lng: s.lng,
            speedKph: 30,
            heading: 90,
            gpsValid: true,
            ignition: true,
          }),
        ),
      );
      if (s.sock.write(frame)) sentPackets++;
    };
    sendTick();
    const iv = setInterval(sendTick, intervalMs);
    timers.push(iv);
  }, initialDelay);
  timers.push(t);
}

await new Promise((r) => setTimeout(r, durationS * 1000 + 300));
for (const t of timers) {
  clearTimeout(t);
  clearInterval(t);
}

const trafficElapsedS = (Date.now() - trafficStart) / 1000;
const endMem = process.memoryUsage();
const sorted = [...latenciesMs].sort((a, b) => a - b);
const pct = (p) => (sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);

const report = {
  devicesTarget: devicesCount,
  devicesConnected: connected,
  connectErrors,
  errorCodes,
  connectElapsedMs,
  trafficElapsedS: Number(trafficElapsedS.toFixed(2)),
  sentPositions: sentPackets,
  gatewayPublished: selfTest ? publishedCount : "external",
  throughputPktPerSec: Number(((selfTest ? publishedCount : sentPackets) / trafficElapsedS).toFixed(1)),
  latencyMs: selfTest ? { p50: pct(50), p95: pct(95), p99: pct(99) } : "measure_at_gateway",
  heapUsedMb: { start: Number((startMem.heapUsed / 1048576).toFixed(1)), end: Number((endMem.heapUsed / 1048576).toFixed(1)) },
  rssMb: Number((endMem.rss / 1048576).toFixed(1)),
  gatewayMetrics: gateway ? gateway.metrics.snapshot() : undefined,
};
console.log("[LOAD] Report:", JSON.stringify(report, null, 2));

for (const s of sockets) s.sock.destroy();
if (gateway) await gateway.stop();
