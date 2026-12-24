import "reflect-metadata";
import type http from "node:http";
import { NestFactory } from "@nestjs/core";
import helmet from "helmet";
import { Redis } from "ioredis";
import pino from "pino";
import { AppModule } from "./app.module.js";
import type { CommandStorePort, CommandTransportPort } from "./command-ports.js";
import { CommandOrchestrator, type CommandOrchestratorOptions } from "./command.service.js";
import { PostgresCommandStore, RedisCommandTransport } from "./command-stores.js";
import { loadApiConfig, type ApiConfig } from "./config.js";
import { createApiPool } from "./db.js";
import { ApiExceptionFilter } from "./errors.js";
import { PostgresApiDataStore } from "./pg-store.js";
import type { OpsStorePort } from "./ops-ports.js";
import { PostgresOpsStore } from "./ops-stores.js";
import type { Phase2StorePort } from "./phase2.service.js";
import type { ApiDataStore } from "./ports.js";
import { CommandEventStreamConsumer, RedisWsFanoutBridge } from "./redis-plumbing.js";
import { TokenService } from "./tokens.js";
import { LiveWebSocketServer } from "./ws-server.js";

export * from "./app.module.js";
export * from "./auth.guard.js";
export * from "./auth.service.js";
export * from "./command-ports.js";
export * from "./command-stores.js";
export * from "./command.service.js";
export * from "./config.js";
export * from "./crypto.js";
export * from "./db.js";
export * from "./errors.js";
export * from "./fleet.service.js";
export * from "./geo-eval.js";
export * from "./map-links.js";
export * from "./memory-store.js";
export * from "./ops-ports.js";
export * from "./ops-stores.js";
export * from "./ops.service.js";
export * from "./pg-store.js";
export * from "./phase2-ports.js";
export * from "./phase2.service.js";
export * from "./ports.js";
export * from "./redis-plumbing.js";
export * from "./tokens.js";
export * from "./ws-server.js";

export async function createApiServer(deps: {
  config: ApiConfig;
  store: ApiDataStore;
  commandStore?: CommandStorePort;
  commandTransport?: CommandTransportPort;
  commandOptions?: CommandOrchestratorOptions;
  opsStore?: OpsStorePort;
  exportsDir?: string;
  phase2Store?: Phase2StorePort;
}) {
  const tokens = new TokenService(
    deps.config.JWT_ACCESS_SECRET,
    deps.config.JWT_STEP_UP_SECRET,
    deps.config.JWT_ACCESS_TTL_S,
    deps.config.STEP_UP_TTL_S,
  );
  let wsRef: LiveWebSocketServer | null = null;
  const app = await NestFactory.create(
    AppModule.register({
      config: deps.config,
      store: deps.store,
      tokens,
      commandStore: deps.commandStore,
      commandTransport: deps.commandTransport,
      commandOptions: deps.commandOptions,
      opsStore: deps.opsStore,
      exportsDir: deps.exportsDir,
      phase2Store: deps.phase2Store,
      commandBroadcaster: {
        broadcast: (tenantId, cmd) => wsRef?.broadcastTenantEvent(tenantId, "command.updated", cmd),
      },
    }),
    { logger: false },
  );
  app.use(helmet());
  app.enableCors({ origin: deps.config.corsOrigins, credentials: true });
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();

  const httpServer = app.getHttpServer() as http.Server;
  const wsServer = new LiveWebSocketServer(
    httpServer,
    tokens,
    deps.store,
    deps.config.WS_THROTTLE_MS,
  );
  wsRef = wsServer;
  const commands = app.get(CommandOrchestrator);

  return { app, tokens, wsServer, httpServer, commands };
}

async function main(): Promise<void> {
  const config = loadApiConfig();
  const logger = pino({ level: config.LOG_LEVEL, name: "api" });
  const pool = createApiPool(config.DATABASE_URL, config.PG_POOL_MAX);
  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });
  const redisSub = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });
  const store = new PostgresApiDataStore(pool);
  const { app, wsServer, commands } = await createApiServer({
    config,
    store,
    commandStore: new PostgresCommandStore(pool),
    commandTransport: new RedisCommandTransport(redis),
    opsStore: new PostgresOpsStore(pool),
    exportsDir: process.env.EXPORTS_DIR ?? "./data/exports",
  });

  // Multi-replica Redis Pub/Sub bridge for /ws/v1 fan-out
  const wsBridge = new RedisWsFanoutBridge(redis, redisSub, (msg) => {
    if (msg.kind === "position.delta") {
      wsServer.broadcastPositionDelta(msg.data as Parameters<typeof wsServer.broadcastPositionDelta>[0]);
    } else {
      wsServer.broadcastTenantEvent(msg.tenantId, msg.kind, msg.data);
    }
  });
  await wsBridge.start();

  // Redis Streams consumer feeding gateway cmd.event callbacks into CommandOrchestrator
  const cmdConsumer = new CommandEventStreamConsumer(
    new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 }),
    process.env.CMD_EVENT_GROUP ?? "api-cmd-events",
    process.env.HOSTNAME ?? "api-1",
    async (ev) => {
      await commands.onDeviceCommandEvent(ev);
    },
    logger,
  );
  void cmdConsumer.start();

  // Periodic sweep for queued expiry and ACK timeouts (no blind retries).
  const expiryTimer = setInterval(() => {
    void commands.expireDueCommands().catch((err) => {
      logger.error({ err: String(err) }, "Command expiry sweep failed");
    });
  }, 5_000);

  await app.listen(config.API_PORT, config.API_HOST);
  logger.info(
    { host: config.API_HOST, port: config.API_PORT, mapStyleUrl: config.MAP_STYLE_URL },
    "Core API and /ws/v1 listening",
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down API");
    clearInterval(expiryTimer);
    cmdConsumer.stop();
    await wsBridge.stop();
    await wsServer.close();
    await app.close();
    await redisSub.quit();
    await redis.quit();
    await pool.end();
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
