export const STREAM_NAMES = {
  TELEMETRY_RAW: "telemetry.raw",
  TELEMETRY_DLQ: "telemetry.dlq",
  COMMAND_EVENTS: "cmd.event",
  ALERT_EVENTS: "alert.event",
} as const;

export const REDIS_KEYS = {
  imeiAllowlistSet: "devices:allowlist",
  presenceHash: (imei: string) => `presence:${imei}`,
  latestStateHash: (imei: string) => `latest:${imei}`,
  gatewayCommandChannel: (nodeId: string) => `cmd:${nodeId}`,
  liveDeltaChannel: (tenantId: string) => `live:tenant:${tenantId}`,
} as const;
