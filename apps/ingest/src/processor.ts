import {
  haversineMeters,
  type TelemetryPosition,
} from "@gps/shared-types";
import type {
  PriorDeviceSnapshot,
  ProcessedPosition,
  VehicleStatus,
} from "./ports.js";

export interface ProcessorOptions {
  /** Suppress stationary GPS jitter within this radius when ignition is off. */
  driftRadiusM: number;
  /** Flag position as anomaly if implied speed from previous live fix exceeds this. */
  maxJumpSpeedKph: number;
  /** Speed threshold above which vehicle is considered moving. */
  movingSpeedKph?: number;
}

export interface ProcessOutcome {
  accepted: ProcessedPosition[];
  droppedDuplicates: number;
  droppedInvalidGps: number;
  outOfOrderCount: number;
  anomalyCount: number;
  driftSuppressedCount: number;
}

export function deriveVehicleStatus(
  speedKph: number,
  ignition: boolean | null,
  movingSpeedKph = 3,
): VehicleStatus {
  if (speedKph >= movingSpeedKph) return "moving";
  if (ignition === true) return "idle";
  return "stopped";
}

/**
 * Pure telemetry processor handling:
 * - intra-batch duplicate removal `(imei, deviceTime)`
 * - out-of-order detection against prior known live timestamp
 * - ignition-off GPS drift suppression (anchors to prior point within drift radius)
 * - impossible-jump anomaly flagging (anti-spoof / multipath guard)
 */
export class TelemetryProcessor {
  private readonly priorByImei = new Map<string, PriorDeviceSnapshot>();
  private readonly movingSpeedKph: number;

  constructor(private readonly opts: ProcessorOptions) {
    this.movingSpeedKph = opts.movingSpeedKph ?? 3;
  }

  seedPrior(imei: string, snapshot: PriorDeviceSnapshot): void {
    this.priorByImei.set(imei, snapshot);
  }

  getPrior(imei: string): PriorDeviceSnapshot | undefined {
    return this.priorByImei.get(imei);
  }

  processBatch(rawPositions: TelemetryPosition[]): ProcessOutcome {
    const outcome: ProcessOutcome = {
      accepted: [],
      droppedDuplicates: 0,
      droppedInvalidGps: 0,
      outOfOrderCount: 0,
      anomalyCount: 0,
      driftSuppressedCount: 0,
    };

    // Sort by (imei, deviceTime asc) so drift/jump checks run chronologically within a batch.
    const ordered = [...rawPositions].sort((a, b) => {
      if (a.imei !== b.imei) return a.imei.localeCompare(b.imei);
      return Date.parse(a.deviceTime) - Date.parse(b.deviceTime);
    });

    const seenKeys = new Set<string>();

    for (const pos of ordered) {
      const timeMs = Date.parse(pos.deviceTime);
      if (Number.isNaN(timeMs)) {
        outcome.droppedInvalidGps++;
        continue;
      }

      const dedupKey = `${pos.imei}|${new Date(timeMs).toISOString()}`;
      if (seenKeys.has(dedupKey)) {
        outcome.droppedDuplicates++;
        continue;
      }
      seenKeys.add(dedupKey);

      const prior = this.priorByImei.get(pos.imei);
      let isOutOfOrder = false;
      let isAnomaly = false;
      let driftSuppressed = false;
      let lat = pos.lat;
      let lng = pos.lng;
      let speedKph = pos.speedKph;

      if (prior && timeMs === prior.deviceTimeMs) {
        outcome.droppedDuplicates++;
        continue;
      }

      if (prior && timeMs < prior.deviceTimeMs) {
        isOutOfOrder = true;
        outcome.outOfOrderCount++;
      } else if (prior && pos.gpsValid) {
        const dtSec = (timeMs - prior.deviceTimeMs) / 1000;
        const distM = haversineMeters(prior.lat, prior.lng, pos.lat, pos.lng);

        // Drift filter: anchor point when ignition off and displacement within radius.
        if (
          pos.ignition === false &&
          speedKph < this.movingSpeedKph &&
          distM <= this.opts.driftRadiusM
        ) {
          lat = prior.lat;
          lng = prior.lng;
          speedKph = 0;
          driftSuppressed = true;
          outcome.driftSuppressedCount++;
        } else if (dtSec > 0 && dtSec <= 3600) {
          const impliedKph = (distM / dtSec) * 3.6;
          if (impliedKph > this.opts.maxJumpSpeedKph) {
            isAnomaly = true;
            outcome.anomalyCount++;
          }
        }
      }

      const status = deriveVehicleStatus(speedKph, pos.ignition, this.movingSpeedKph);

      const processed: ProcessedPosition = {
        imei: pos.imei,
        deviceTime: new Date(timeMs).toISOString(),
        receivedAt: pos.receivedAt,
        lat,
        lng,
        speedKph,
        heading: pos.heading,
        altitudeM: pos.altitudeM,
        satellites: pos.satellites,
        hdop: pos.hdop,
        gpsValid: pos.gpsValid,
        ignition: pos.ignition,
        externalPowerMv: pos.externalPowerMv,
        batteryPct: pos.batteryPct,
        isBuffered: pos.isBuffered,
        isAnomaly,
        isOutOfOrder,
        driftSuppressed,
        relayState: pos.relayState,
        rawAlarmCode: pos.rawAlarmCode,
        seq: pos.seq,
        status,
        ext: pos.ext,
      };
      outcome.accepted.push(processed);

      // Advance monotonic prior snapshot only for newer, non-anomalous valid fixes.
      if (!isOutOfOrder && pos.gpsValid && !isAnomaly) {
        this.priorByImei.set(pos.imei, {
          deviceTimeMs: timeMs,
          lat,
          lng,
          ignition: pos.ignition,
          relayState: pos.relayState ?? prior?.relayState ?? "unknown",
        });
      }
    }

    return outcome;
  }
}
