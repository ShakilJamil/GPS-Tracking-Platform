import { z } from "zod";

export const NormalizedAlarmTypeSchema = z.enum([
  "ignition_on",
  "ignition_off",
  "overspeed",
  "power_cut",
  "low_battery",
  "sos",
  "vibration",
  "tow",
  "geofence_enter",
  "geofence_exit",
  "offline",
  "unknown",
]);
export type NormalizedAlarmType = z.infer<typeof NormalizedAlarmTypeSchema>;

export const RelayStateSchema = z.enum(["unknown", "on", "cut"]);
export type RelayState = z.infer<typeof RelayStateSchema>;

export const TelemetryPositionSchema = z.object({
  kind: z.literal("position"),
  protocol: z.string().min(1),
  imei: z.string().regex(/^\d{15}$/),
  deviceTime: z.string().datetime({ offset: true }),
  receivedAt: z.string().datetime({ offset: true }),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speedKph: z.number().min(0).max(500),
  heading: z.number().int().min(0).max(359),
  altitudeM: z.number().min(-500).max(10000).nullable(),
  satellites: z.number().int().min(0).max(64).nullable(),
  hdop: z.number().min(0).max(99).nullable(),
  gpsValid: z.boolean(),
  ignition: z.boolean().nullable(),
  externalPowerMv: z.number().int().min(0).max(100000).nullable(),
  batteryPct: z.number().int().min(0).max(100).nullable(),
  isBuffered: z.boolean(),
  relayState: RelayStateSchema.nullable().default(null),
  rawAlarmCode: z.number().int().nullable().default(null),
  seq: z.number().int().min(0).nullable().default(null),
  ext: z.record(z.unknown()).default({}),
});
export type TelemetryPosition = z.infer<typeof TelemetryPositionSchema>;

export const TelemetryHeartbeatSchema = z.object({
  kind: z.literal("heartbeat"),
  protocol: z.string().min(1),
  imei: z.string().regex(/^\d{15}$/),
  receivedAt: z.string().datetime({ offset: true }),
  ignition: z.boolean().nullable(),
  externalPowerMv: z.number().int().min(0).max(100000).nullable(),
  batteryPct: z.number().int().min(0).max(100).nullable(),
  gsmSignal: z.number().int().min(0).max(100).nullable(),
  relayState: RelayStateSchema.nullable(),
  seq: z.number().int().min(0).nullable().default(null),
});
export type TelemetryHeartbeat = z.infer<typeof TelemetryHeartbeatSchema>;

export const TelemetryAlarmSchema = z.object({
  kind: z.literal("alarm"),
  protocol: z.string().min(1),
  imei: z.string().regex(/^\d{15}$/),
  deviceTime: z.string().datetime({ offset: true }),
  receivedAt: z.string().datetime({ offset: true }),
  alarmType: NormalizedAlarmTypeSchema,
  rawAlarmCode: z.number().int(),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  speedKph: z.number().min(0).max(500).nullable(),
  seq: z.number().int().min(0).nullable().default(null),
});
export type TelemetryAlarm = z.infer<typeof TelemetryAlarmSchema>;

export const TelemetryEnvelopeSchema = z.discriminatedUnion("kind", [
  TelemetryPositionSchema,
  TelemetryHeartbeatSchema,
  TelemetryAlarmSchema,
]);
export type TelemetryEnvelope = z.infer<typeof TelemetryEnvelopeSchema>;
