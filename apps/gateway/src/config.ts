import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  GATEWAY_NODE_ID: z.string().min(1).default("gw-1"),
  GATEWAY_TCP_HOST: z.string().default("0.0.0.0"),
  GATEWAY_TCP_PORT: z.coerce.number().int().min(1).max(65535).default(5023),
  GATEWAY_HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(9101),
  GATEWAY_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(12000),
  GATEWAY_MAX_BUFFER_BYTES: z.coerce.number().int().min(1024).default(65536),
  GATEWAY_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(300000),
  GATEWAY_AUTH_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30000),
  GATEWAY_MAX_PACKETS_PER_SEC: z.coerce.number().int().min(1).default(20),
  GATEWAY_ALLOWLIST_MODE: z.enum(["redis", "open-dev-only"]).default("redis"),
  GATEWAY_ENABLED_PROTOCOLS: z.string().default("gt06n"),
  GT06N_CUTOFF_CMD: z.string().min(1).default("DYD,000000#"),
  GT06N_RESTORE_CMD: z.string().min(1).default("HFYD,000000#"),
  GATEWAY_ALLOW_SIMULATOR: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type GatewayConfig = z.infer<typeof EnvSchema> & {
  enabledProtocols: string[];
};

export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = EnvSchema.parse(env);
  if (parsed.NODE_ENV === "production") {
    if (parsed.GATEWAY_ALLOWLIST_MODE === "open-dev-only") {
      throw new Error("GATEWAY_ALLOWLIST_MODE=open-dev-only is forbidden in production");
    }
    if (parsed.GATEWAY_ALLOW_SIMULATOR) {
      throw new Error("GATEWAY_ALLOW_SIMULATOR=true is forbidden in production");
    }
  }
  const enabledProtocols = parsed.GATEWAY_ENABLED_PROTOCOLS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { ...parsed, enabledProtocols };
}
