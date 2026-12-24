import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DATABASE_URL: z
    .string()
    .default("postgres://gps_app:gps_dev_password@localhost:5432/gps_platform"),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(15),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  JWT_ACCESS_SECRET: z.string().min(16).default("dev-only-access-secret-change-me-32b"),
  JWT_STEP_UP_SECRET: z.string().min(16).default("dev-only-stepup-secret-change-me-32b"),
  JWT_ACCESS_TTL_S: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  STEP_UP_TTL_S: z.coerce.number().int().min(15).max(300).default(60),
  OFFLINE_THRESHOLD_S: z.coerce.number().int().min(30).max(3600).default(300),
  MAX_FAILED_LOGINS: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCKOUT_MS: z.coerce.number().int().min(60_000).default(15 * 60_000),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  MAP_STYLE_URL: z.string().url().default("https://tiles.openfreemap.org/styles/liberty"),
  WS_THROTTLE_MS: z.coerce.number().int().min(0).max(10_000).default(2000),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

export type ApiConfig = z.infer<typeof EnvSchema> & {
  corsOrigins: string[];
};

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = EnvSchema.parse(env);
  if (parsed.NODE_ENV === "production") {
    if (
      parsed.JWT_ACCESS_SECRET.includes("dev-only") ||
      parsed.JWT_STEP_UP_SECRET.includes("dev-only") ||
      parsed.JWT_ACCESS_SECRET.length < 32 ||
      parsed.JWT_STEP_UP_SECRET.length < 32
    ) {
      throw new Error("Production requires strong >=32-char JWT_ACCESS_SECRET and JWT_STEP_UP_SECRET");
    }
    if (parsed.JWT_ACCESS_SECRET === parsed.JWT_STEP_UP_SECRET) {
      throw new Error("JWT_ACCESS_SECRET and JWT_STEP_UP_SECRET must be distinct");
    }
  }
  const corsOrigins = parsed.CORS_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { ...parsed, corsOrigins };
}
