import type {
  RelayState,
  TelemetryAlarm,
  TelemetryHeartbeat,
} from "@gps/shared-types";

export type VehicleStatus = "moving" | "idle" | "stopped" | "offline";

export interface ProcessedPosition {
  imei: string;
  deviceTime: string;
  receivedAt: string;
  lat: number;
  lng: number;
  speedKph: number;
  heading: number;
  altitudeM: number | null;
  satellites: number | null;
  hdop: number | null;
  gpsValid: boolean;
  ignition: boolean | null;
  externalPowerMv: number | null;
  batteryPct: number | null;
  isBuffered: boolean;
  isAnomaly: boolean;
  isOutOfOrder: boolean;
  driftSuppressed: boolean;
  relayState: RelayState | null;
  rawAlarmCode: number | null;
  seq: number | null;
  status: VehicleStatus;
  ext: Record<string, unknown>;
}

export interface PriorDeviceSnapshot {
  deviceTimeMs: number;
  lat: number;
  lng: number;
  ignition: boolean | null;
  relayState: RelayState;
}

export interface DeviceIdentity {
  deviceId: string;
  tenantId: string | null;
  vehicleId: string | null;
}

export interface BatchWriteResult {
  insertedPositions: number;
  skippedDuplicates: number;
  unknownImeis: number;
}

export interface PositionRepositoryPort {
  resolveDevicesByImei(imeis: string[]): Promise<Map<string, DeviceIdentity>>;
  writePositions(positions: ProcessedPosition[]): Promise<BatchWriteResult>;
  writeHeartbeats(heartbeats: TelemetryHeartbeat[]): Promise<number>;
  writeAlarms(alarms: TelemetryAlarm[]): Promise<number>;
}
