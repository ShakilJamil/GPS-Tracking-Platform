import { describe, expect, it } from "vitest";
import {
  haversineMeters,
  isValidCoordinates,
  isValidImei,
  TelemetryEnvelopeSchema,
} from "./index.js";

describe("shared-types validation", () => {
  it("validates IMEI with Luhn checksum", () => {
    expect(isValidImei("860000000000009")).toBe(true);
    expect(isValidImei("860000000000008")).toBe(false);
    expect(isValidImei("12345")).toBe(false);
    expect(isValidImei("86000000000000a")).toBe(false);
  });

  it("validates WGS84 coordinates", () => {
    expect(isValidCoordinates(23.8103, 90.4125)).toBe(true);
    expect(isValidCoordinates(91, 90.4125)).toBe(false);
    expect(isValidCoordinates(23.8103, 181)).toBe(false);
    expect(isValidCoordinates(Number.NaN, 90)).toBe(false);
  });

  it("computes haversine distance accurately", () => {
    // ~111.2 km per degree latitude
    const d = haversineMeters(23.0, 90.0, 24.0, 90.0);
    expect(d).toBeGreaterThan(110_000);
    expect(d).toBeLessThan(112_000);
  });

  it("validates telemetry envelope schema", () => {
    const parsed = TelemetryEnvelopeSchema.safeParse({
      kind: "position",
      protocol: "sim-v1",
      imei: "860000000000009",
      deviceTime: "2026-12-24T10:00:00.000Z",
      receivedAt: "2026-12-24T10:00:01.000Z",
      lat: 23.8103,
      lng: 90.4125,
      speedKph: 32,
      heading: 90,
      altitudeM: 12,
      satellites: 9,
      hdop: 1.1,
      gpsValid: true,
      ignition: true,
      externalPowerMv: 12400,
      batteryPct: 90,
      isBuffered: false,
    });
    expect(parsed.success).toBe(true);
  });
});
