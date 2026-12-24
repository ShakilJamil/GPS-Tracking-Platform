import pino from "pino";
import { Redis } from "ioredis";
import { loadIngestConfig } from "./config.js";
import { createPool } from "./db.js";
import { TelemetryProcessor } from "./processor.js";
import { PostgresPositionRepository } from "./repository.js";
import { TelemetryIngestWorker } from "./worker.js";

export * from "./config.js";
export * from "./db.js";
export * from "./migrate.js";
export * from "./ports.js";
export * from "./processor.js";
export * from "./repository.js";
export * from "./worker.js";

async function main(): Promise<void> {
  const config = loadIngestConfig();
  const logger = pino({ level: config.LOG_LEVEL, name: "ingest" });
  const pool = createPool(config.DATABASE_URL, config.PG_POOL_MAX);
  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });

  const worker = new TelemetryIngestWorker({
    redis,
    consumerGroup: config.INGEST_CONSUMER_GROUP,
    consumerName: config.INGEST_CONSUMER_NAME,
    batchSize: config.INGEST_BATCH_SIZE,
    flushIntervalMs: config.INGEST_FLUSH_INTERVAL_MS,
    processor: new TelemetryProcessor({
      driftRadiusM: config.INGEST_DRIFT_RADIUS_M,
      maxJumpSpeedKph: config.INGEST_MAX_JUMP_SPEED_KPH,
    }),
    repository: new PostgresPositionRepository(pool),
    logger,
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down ingest worker");
    worker.stop();
    await redis.quit();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await worker.start();
}

const isMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/dist/index.js") ||
    process.argv[1].endsWith("\\dist\\index.js"));
if (isMain) {
  void main();
}
