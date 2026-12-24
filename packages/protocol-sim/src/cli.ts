import { makeTestImei } from "./codec.js";
import { SimulatedDevice } from "./simulator.js";

const host = process.env.SIM_HOST ?? "127.0.0.1";
const port = Number(process.env.SIM_PORT ?? "5023");
const devicesCount = Number(process.env.SIM_DEVICES ?? "3");
const intervalMs = Number(process.env.SIM_INTERVAL_MS ?? "2000");

// Dhaka central baseline (Motijheel / Gulshan area)
const DHAKA_LAT = 23.7808875;
const DHAKA_LNG = 90.399452;

async function main(): Promise<void> {
  console.log(`[sim-v1] Connecting ${devicesCount} simulated devices to ${host}:${port} every ${intervalMs}ms`);
  const devices = Array.from({ length: devicesCount }, (_, i) => {
    const imei = makeTestImei(`860000000000${String(i).padStart(2, "0")}`);
    return {
      imei,
      lat: DHAKA_LAT + i * 0.005,
      lng: DHAKA_LNG + i * 0.005,
      client: new SimulatedDevice({ host, port, imei }),
    };
  });

  for (const d of devices) {
    await d.client.connect();
    await d.client.sendLogin();
    console.log(`[sim-v1] Logged in IMEI=${d.imei}`);
  }

  let tick = 0;
  const timer = setInterval(() => {
    tick++;
    for (const d of devices) {
      d.lat += 0.0004;
      d.lng += 0.0002;
      void d.client.sendPosition({
        lat: d.lat,
        lng: d.lng,
        speedKph: tick % 5 === 0 ? 0 : 28 + Math.random() * 15,
        heading: 60,
        ignition: true,
      });
    }
  }, intervalMs);

  const shutdown = async () => {
    clearInterval(timer);
    await Promise.all(devices.map((d) => d.client.disconnect()));
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
