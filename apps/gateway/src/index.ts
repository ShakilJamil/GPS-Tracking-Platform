import pino from "pino";
import { Redis } from "ioredis";
import { ProtocolRegistry } from "@gps/shared-types";
import { Gt06nProtocol } from "@gps/protocol-gt06n";
import { SimDeviceProtocol } from "@gps/protocol-sim";
import { loadGatewayConfig } from "./config.js";
import { startHealthServer } from "./metrics.js";
import {
  OpenDevAllowlist,
  RedisAllowlist,
  RedisCommandEventPublisher,
  RedisCommandSubscriber,
  RedisPresenceStore,
  RedisStreamTelemetryPublisher,
} from "./redis-adapters.js";
import { TcpGatewayServer } from "./server.js";

export * from "./config.js";
export * from "./metrics.js";
export * from "./ports.js";
export * from "./redis-adapters.js";
export * from "./server.js";
export * from "./session.js";

async function main(): Promise<void> {
  const config = loadGatewayConfig();
  const logger = pino({ level: config.LOG_LEVEL, name: "gateway" });

  const registry = new ProtocolRegistry();
  registry.register(
    new Gt06nProtocol({
      cutoffCommand: config.GT06N_CUTOFF_CMD,
      restoreCommand: config.GT06N_RESTORE_CMD,
    }),
  );
  const simProtocol = new SimDeviceProtocol();
  if (config.GATEWAY_ALLOW_SIMULATOR) {
    registry.register(simProtocol);
  }

  const primaryName = config.enabledProtocols[0];
  if (!primaryName) {
    throw new Error("GATEWAY_ENABLED_PROTOCOLS is empty");
  }
  const protocol = registry.require(primaryName);
  if (protocol.isSimulator && !config.GATEWAY_ALLOW_SIMULATOR) {
    throw new Error(
      `Refusing to start simulator protocol "${protocol.name}" without GATEWAY_ALLOW_SIMULATOR=true`,
    );
  }

  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });
  const allowlist =
    config.GATEWAY_ALLOWLIST_MODE === "open-dev-only"
      ? new OpenDevAllowlist()
      : new RedisAllowlist(redis);

  const gateway = new TcpGatewayServer({
    nodeId: config.GATEWAY_NODE_ID,
    host: config.GATEWAY_TCP_HOST,
    port: config.GATEWAY_TCP_PORT,
    protocol,
    maxConnections: config.GATEWAY_MAX_CONNECTIONS,
    maxBufferBytes: config.GATEWAY_MAX_BUFFER_BYTES,
    maxPacketsPerSec: config.GATEWAY_MAX_PACKETS_PER_SEC,
    authTimeoutMs: config.GATEWAY_AUTH_TIMEOUT_MS,
    idleTimeoutMs: config.GATEWAY_IDLE_TIMEOUT_MS,
    allowlist,
    publisher: new RedisStreamTelemetryPublisher(redis),
    presence: new RedisPresenceStore(redis),
    commandSubscriber: new RedisCommandSubscriber(config.REDIS_URL),
    commandEvents: new RedisCommandEventPublisher(redis),
    logger,
  });

  await gateway.start();
  const healthServer =
    config.GATEWAY_HEALTH_PORT > 0
      ? startHealthServer(config.GATEWAY_HEALTH_PORT, gateway.metrics)
      : null;

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down gateway");
    healthServer?.close();
    await gateway.stop();
    await redis.quit();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

const isMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/dist/index.js") ||
    process.argv[1].endsWith("\\dist\\index.js"));
if (isMain) {
  void main();
}
