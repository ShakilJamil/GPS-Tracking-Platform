import { haversineMeters } from "@gps/shared-types";
import type { AlertType, GeofenceRecord } from "./ops-ports.js";

export function isPointInCircle(
  lat: number,
  lng: number,
  centerLat: number,
  centerLng: number,
  radiusM: number,
): boolean {
  if (radiusM <= 0) return false;
  return haversineMeters(lat, lng, centerLat, centerLng) <= radiusM;
}

/**
 * Ray-casting point-in-polygon check for `[lng, lat]` WGS84 rings.
 * Handles both open and closed rings safely.
 */
export function isPointInPolygon(
  lat: number,
  lng: number,
  ring: Array<[number, number]>,
): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isPointInGeofence(
  lat: number,
  lng: number,
  geofence: Pick<GeofenceRecord, "shapeType" | "centerLat" | "centerLng" | "radiusM" | "polygon">,
): boolean {
  if (geofence.shapeType === "circle") {
    if (
      geofence.centerLat === null ||
      geofence.centerLng === null ||
      geofence.radiusM === null
    ) {
      return false;
    }
    return isPointInCircle(lat, lng, geofence.centerLat, geofence.centerLng, geofence.radiusM);
  }
  if (!geofence.polygon) return false;
  return isPointInPolygon(lat, lng, geofence.polygon);
}

export function evaluateGeofenceTransition(
  prevInside: boolean | undefined,
  nowInside: boolean,
  alertOnEnter: boolean,
  alertOnExit: boolean,
): "geofence_enter" | "geofence_exit" | null {
  if (prevInside === undefined) return null;
  if (!prevInside && nowInside && alertOnEnter) return "geofence_enter";
  if (prevInside && !nowInside && alertOnExit) return "geofence_exit";
  return null;
}

export interface LiveAlertEvaluationInput {
  isBuffered: boolean;
  gpsValid: boolean;
  speedKph: number;
  overspeedLimitKph: number | null;
  prevIgnition: boolean | null;
  ignition: boolean | null;
  externalPowerMv: number | null;
  prevExternalPowerMv: number | null;
  batteryPct: number | null;
  lowBatteryThresholdPct?: number;
}

/**
 * Pure alert rule evaluator. Buffered offline uploads NEVER emit live alerts.
 */
export function evaluateTelemetryAlerts(input: LiveAlertEvaluationInput): Array<{
  type: AlertType;
  severity: "info" | "warning" | "critical";
  payload: Record<string, unknown>;
}> {
  if (input.isBuffered) return [];
  const emitted: Array<{
    type: AlertType;
    severity: "info" | "warning" | "critical";
    payload: Record<string, unknown>;
  }> = [];

  if (
    input.gpsValid &&
    input.overspeedLimitKph !== null &&
    input.speedKph > input.overspeedLimitKph
  ) {
    emitted.push({
      type: "overspeed",
      severity: "warning",
      payload: { speedKph: input.speedKph, limitKph: input.overspeedLimitKph },
    });
  }

  if (input.prevIgnition !== null && input.ignition !== null && input.prevIgnition !== input.ignition) {
    emitted.push({
      type: input.ignition ? "ignition_on" : "ignition_off",
      severity: "info",
      payload: {},
    });
  }

  // External vehicle power drop (< 5V from >= 9V) signals potential wire cut/tamper.
  if (
    input.prevExternalPowerMv !== null &&
    input.externalPowerMv !== null &&
    input.prevExternalPowerMv >= 9000 &&
    input.externalPowerMv < 5000
  ) {
    emitted.push({
      type: "power_cut",
      severity: "critical",
      payload: { prevMv: input.prevExternalPowerMv, currentMv: input.externalPowerMv },
    });
  }

  const lowThresh = input.lowBatteryThresholdPct ?? 20;
  if (input.batteryPct !== null && input.batteryPct <= lowThresh) {
    emitted.push({
      type: "low_battery",
      severity: "warning",
      payload: { batteryPct: input.batteryPct, thresholdPct: lowThresh },
    });
  }

  return emitted;
}

/** Formats UTC ISO timestamp to Asia/Dhaka (UTC+06:00) for PDF/HTML/XLSX reports. */
export function formatDhakaBst(utcIso: string): string {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return utcIso;
  const bst = new Date(d.getTime() + 6 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${bst.getUTCFullYear()}-${p(bst.getUTCMonth() + 1)}-${p(bst.getUTCDate())} ${p(bst.getUTCHours())}:${p(bst.getUTCMinutes())}:${p(bst.getUTCSeconds())} BST`;
}
