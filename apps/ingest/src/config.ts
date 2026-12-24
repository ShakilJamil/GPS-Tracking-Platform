import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z
    .string()
    .default("postgres://gps_app:gps_dev_password@localhost:5432/gps_platform"),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  INGEST_CONSUMER_GROUP: z.string().min(1).default("ingest-workers"),
  INGEST_CONSUMER_NAME: z.string().min(1).default("ingest-1"),
  INGEST_BATCH_SIZE: z.coerce.number().int().min(1).max(5000).default(250),
  INGEST_FLUSH_INTERVAL_MS: z.coerce.number().int().min(10).max(10000).default(250),
  INGEST_DRIFT_RADIUS_M: z.coerce.number().min(0).max(500).default(30),
  INGEST_MAX_JUMP_SPEED_KPH: z.coerce.number().min(50).max(1000).default(250),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

export type IngestConfig = z.infer<typeof EnvSchema>;

export function loadIngestConfig(env: NodeJS.ProcessEnv = process.env): IngestConfig {
  return EnvSchema.parse(env);
}
