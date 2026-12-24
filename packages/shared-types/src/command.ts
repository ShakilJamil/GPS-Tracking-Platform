import { z } from "zod";

export const CommandTypeSchema = z.enum([
  "engine_cutoff",
  "engine_restore",
  "custom",
]);
export type CommandType = z.infer<typeof CommandTypeSchema>;

export const CommandStateSchema = z.enum([
  "requested",
  "queued",
  "sent",
  "acknowledged",
  "failed",
  "expired",
]);
export type CommandState = z.infer<typeof CommandStateSchema>;

export const DownlinkCommandSchema = z.object({
  commandId: z.string().uuid(),
  imei: z.string().regex(/^\d{15}$/),
  type: CommandTypeSchema,
  deviceSerial: z.number().int().min(0).max(65535),
  expiresAt: z.string().datetime({ offset: true }),
  payload: z.string().optional(),
});
export type DownlinkCommand = z.infer<typeof DownlinkCommandSchema>;

export const CommandEventSchema = z.object({
  commandId: z.string().uuid(),
  imei: z.string().regex(/^\d{15}$/),
  status: z.enum(["sent", "acknowledged", "failed"]),
  deviceSerial: z.number().int().min(0).max(65535).nullable(),
  rawAckHex: z.string().nullable(),
  reason: z.string().nullable(),
  ts: z.string().datetime({ offset: true }),
});
export type CommandEvent = z.infer<typeof CommandEventSchema>;
