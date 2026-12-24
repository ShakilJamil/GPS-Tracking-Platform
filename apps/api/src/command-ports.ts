import type {
  CommandEvent,
  CommandState,
  CommandType,
  DownlinkCommand,
  RelayState,
} from "@gps/shared-types";

export interface PrecheckSnapshot {
  lat: number | null;
  lng: number | null;
  speedKph: number | null;
  gpsValid: boolean | null;
  hdop: number | null;
  deviceTime: string | null;
  gpsAgeS: number | null;
  speedLimitKph: number;
  freshnessLimitS: number;
  hdopLimit: number;
  deviceOnline: boolean;
  checkedAt: string;
}

export interface CommandRecord {
  id: string;
  idempotencyKey: string;
  tenantId: string;
  deviceId: string;
  vehicleId: string | null;
  issuedBy: string;
  type: CommandType;
  state: CommandState;
  expiresAt: string;
  requestedAt: string;
  sentAt: string | null;
  ackAt: string | null;
  attemptCount: number;
  precheckSnapshot: PrecheckSnapshot;
  failureReason: string | null;
  deviceSerial: number | null;
  rawAckHex: string | null;
}

export interface CommandTransitionPatch {
  state: CommandState;
  sentAt?: string | null;
  ackAt?: string | null;
  attemptCount?: number;
  precheckSnapshot?: PrecheckSnapshot;
  failureReason?: string | null;
  deviceSerial?: number | null;
  rawAckHex?: string | null;
}

export interface CommandStorePort {
  createCommand(input: Omit<CommandRecord, "id">): Promise<CommandRecord>;
  getCommandById(id: string): Promise<CommandRecord | null>;
  getCommandByIdempotencyKey(key: string): Promise<CommandRecord | null>;
  getActiveCutoffForDevice(deviceId: string): Promise<CommandRecord | null>;
  listQueuedCutoffsForDevice(deviceId: string): Promise<CommandRecord[]>;
  listCommandsForVehicle(vehicleId: string, limit: number): Promise<CommandRecord[]>;
  listDueQueuedCommands(nowIso: string): Promise<CommandRecord[]>;
  listDueSentCommands(sentBeforeIso: string): Promise<CommandRecord[]>;
  transitionCommand(
    id: string,
    allowedFromStates: CommandState[],
    patch: CommandTransitionPatch,
  ): Promise<CommandRecord | null>;
  setDeviceRelayState(deviceId: string, relayState: RelayState): Promise<void>;
  getLiveStateByDeviceId(deviceId: string): Promise<{
    lat: number;
    lng: number;
    speedKph: number;
    gpsValid: boolean;
    hdop: number | null;
    deviceTime: string;
    relayState: RelayState;
  } | null>;
}

export interface CommandTransportPort {
  getPresenceNode(imei: string): Promise<string | null>;
  dispatch(nodeId: string, command: DownlinkCommand): Promise<void>;
}

export interface CommandEventBroadcaster {
  broadcast(tenantId: string, command: CommandRecord): void;
}

export function isTerminalCommandState(state: CommandState): boolean {
  return state === "acknowledged" || state === "failed" || state === "expired";
}

export type CutoffGateCheck =
  | { ok: true; snapshot: PrecheckSnapshot }
  | { ok: false; reason: string; snapshot: PrecheckSnapshot };

/**
 * Pure safety gate evaluated BOTH on API request AND immediately before TCP
 * socket write (prevents TOCTOU race if vehicle starts moving or loses GPS).
 */
export function evaluateCutoffSafety(input: {
  live: {
    lat: number;
    lng: number;
    speedKph: number;
    gpsValid: boolean;
    hdop: number | null;
    deviceTime: string;
  } | null;
  speedLimitKph: number;
  freshnessLimitS: number;
  hdopLimit: number;
  deviceOnline: boolean;
  nowMs?: number;
}): CutoffGateCheck {
  const nowMs = input.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();

  if (!input.live) {
    return {
      ok: false,
      reason: "NO_GPS_FIX",
      snapshot: {
        lat: null,
        lng: null,
        speedKph: null,
        gpsValid: null,
        hdop: null,
        deviceTime: null,
        gpsAgeS: null,
        speedLimitKph: input.speedLimitKph,
        freshnessLimitS: input.freshnessLimitS,
        hdopLimit: input.hdopLimit,
        deviceOnline: input.deviceOnline,
        checkedAt,
      },
    };
  }

  const fixMs = Date.parse(input.live.deviceTime);
  const gpsAgeS = Number.isNaN(fixMs) ? Number.POSITIVE_INFINITY : Math.max(0, (nowMs - fixMs) / 1000);
  const snapshot: PrecheckSnapshot = {
    lat: input.live.lat,
    lng: input.live.lng,
    speedKph: input.live.speedKph,
    gpsValid: input.live.gpsValid,
    hdop: input.live.hdop,
    deviceTime: input.live.deviceTime,
    gpsAgeS: Number.isFinite(gpsAgeS) ? Number(gpsAgeS.toFixed(1)) : null,
    speedLimitKph: input.speedLimitKph,
    freshnessLimitS: input.freshnessLimitS,
    hdopLimit: input.hdopLimit,
    deviceOnline: input.deviceOnline,
    checkedAt,
  };

  if (!input.live.gpsValid) return { ok: false, reason: "GPS_FIX_INVALID", snapshot };
  if (input.live.hdop !== null && input.live.hdop > input.hdopLimit) {
    return { ok: false, reason: "GPS_ACCURACY_POOR", snapshot };
  }
  if (!Number.isFinite(gpsAgeS) || gpsAgeS > input.freshnessLimitS) {
    return { ok: false, reason: "GPS_FIX_STALE", snapshot };
  }
  // Strictly less than limit: at exactly 10.0 km/h cut-off is refused.
  if (input.live.speedKph >= input.speedLimitKph) {
    return { ok: false, reason: "SPEED_ABOVE_LIMIT", snapshot };
  }
  if (!input.deviceOnline) {
    return { ok: false, reason: "DEVICE_OFFLINE", snapshot };
  }
  return { ok: true, snapshot };
}

export type { CommandEvent };
