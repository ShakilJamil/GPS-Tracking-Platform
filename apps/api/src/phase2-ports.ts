import { haversineMeters } from "@gps/shared-types";

export interface ShareLinkRecord {
  id: string;
  tenantId: string;
  vehicleId: string;
  createdBy: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface ParkingModeRecord {
  vehicleId: string;
  tenantId: string;
  armed: boolean;
  anchorLat: number | null;
  anchorLng: number | null;
  radiusM: number;
  armedBy: string | null;
  armedAt: string | null;
}

export type MaintenanceCategory =
  | "service"
  | "oil"
  | "tire"
  | "fitness"
  | "tax_token"
  | "insurance"
  | "route_permit"
  | "other";

export interface MaintenanceReminderRecord {
  id: string;
  tenantId: string;
  vehicleId: string;
  category: MaintenanceCategory;
  title: string;
  dueDate: string | null;
  dueOdometerM: number | null;
  notes: string | null;
  completedAt: string | null;
  createdAt: string;
}

export type PaymentProvider = "manual_cash" | "manual_bank" | "bkash" | "nagad";

export interface PaymentRecord {
  id: string;
  tenantId: string;
  subscriptionId: string | null;
  provider: PaymentProvider;
  externalRef: string | null;
  amountBdt: number;
  status: "pending" | "recorded" | "verified" | "refunded";
  recordedBy: string | null;
  notes: string | null;
  createdAt: string;
}

/**
 * Port for future live bKash / Nagad checkout adapters.
 * Do NOT implement live endpoints until merchant credentials & official API specs are provided.
 */
export interface PaymentProviderPort {
  readonly provider: "bkash" | "nagad";
  initiatePayment(input: { tenantId: string; amountBdt: number; invoiceRef: string }): Promise<{ redirectUrl: string; externalRef: string }>;
  verifyCallback(payload: Record<string, unknown>): Promise<{ externalRef: string; paid: boolean; amountBdt: number }>;
}

/**
 * Pure parking-mode tamper check. Buffered offline fixes never trigger tamper alerts.
 */
export function evaluateParkingTamper(
  mode: ParkingModeRecord,
  fix: { lat: number; lng: number; gpsValid: boolean; isBuffered: boolean },
): { tampered: boolean; distanceM: number } {
  if (
    !mode.armed ||
    mode.anchorLat === null ||
    mode.anchorLng === null ||
    !fix.gpsValid ||
    fix.isBuffered
  ) {
    return { tampered: false, distanceM: 0 };
  }
  const distanceM = haversineMeters(mode.anchorLat, mode.anchorLng, fix.lat, fix.lng);
  return {
    tampered: distanceM > mode.radiusM,
    distanceM: Math.round(distanceM),
  };
}

export interface DriverScoreInput {
  totalDistanceKm: number;
  overspeedEvents: number;
  harshAccelEvents: number;
  harshBrakeEvents: number;
  totalDurationSec: number;
  idleDurationSec: number;
}

export interface DriverScoreResult {
  score: number; // 0..100
  grade: "A" | "B" | "C" | "D";
  penalties: {
    overspeed: number;
    harshAccel: number;
    harshBrake: number;
    idle: number;
  };
}

/**
 * Pure deterministic driver behaviour scorer (0..100) normalized per 100 km.
 */
export function computeDriverBehaviourScore(input: DriverScoreInput): DriverScoreResult {
  const distFactor = Math.max(input.totalDistanceKm / 100, 0.25);
  const overspeed = Math.min(40, Math.round((input.overspeedEvents / distFactor) * 4));
  const harshAccel = Math.min(20, Math.round((input.harshAccelEvents / distFactor) * 2.5));
  const harshBrake = Math.min(25, Math.round((input.harshBrakeEvents / distFactor) * 3));
  const idleRatio = input.totalDurationSec > 0 ? input.idleDurationSec / input.totalDurationSec : 0;
  const idle = idleRatio > 0.25 ? Math.min(15, Math.round((idleRatio - 0.25) * 40)) : 0;

  const score = Math.max(0, Math.min(100, 100 - overspeed - harshAccel - harshBrake - idle));
  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 50 ? "C" : "D";
  return { score, grade, penalties: { overspeed, harshAccel, harshBrake, idle } };
}
