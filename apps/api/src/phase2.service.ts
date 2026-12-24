import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { DATA_STORE } from "./auth.service.js";
import { generateOpaqueToken, newUuid, sha256Hex } from "./crypto.js";
import { ApiError } from "./errors.js";
import { FleetService } from "./fleet.service.js";
import { buildMapLinks } from "./map-links.js";
import {
  computeDriverBehaviourScore,
  evaluateParkingTamper,
  type MaintenanceCategory,
  type MaintenanceReminderRecord,
  type ParkingModeRecord,
  type PaymentProvider,
  type PaymentRecord,
  type ShareLinkRecord,
} from "./phase2-ports.js";
import type { ApiDataStore } from "./ports.js";
import type { AccessTokenClaims } from "./tokens.js";

export const PHASE2_STORE = Symbol("PHASE2_STORE");

export interface Phase2StorePort {
  saveShareLink(rec: ShareLinkRecord): Promise<ShareLinkRecord>;
  getShareLinkByHash(tokenHash: string): Promise<ShareLinkRecord | null>;
  listShareLinks(tenantIds: string[] | null): Promise<ShareLinkRecord[]>;
  revokeShareLink(id: string, revokedAt: string): Promise<void>;

  saveParkingMode(rec: ParkingModeRecord): Promise<ParkingModeRecord>;
  getParkingMode(vehicleId: string): Promise<ParkingModeRecord | null>;

  createReminder(rec: Omit<MaintenanceReminderRecord, "id" | "createdAt">): Promise<MaintenanceReminderRecord>;
  listReminders(tenantIds: string[] | null): Promise<MaintenanceReminderRecord[]>;
  completeReminder(id: string, completedAt: string): Promise<MaintenanceReminderRecord | null>;

  createPayment(rec: Omit<PaymentRecord, "id" | "createdAt">): Promise<PaymentRecord>;
  listPayments(tenantIds: string[] | null): Promise<PaymentRecord[]>;
}

export class InMemoryPhase2Store implements Phase2StorePort {
  public readonly shareLinks = new Map<string, ShareLinkRecord>();
  public readonly parkingModes = new Map<string, ParkingModeRecord>();
  public readonly reminders = new Map<string, MaintenanceReminderRecord>();
  public readonly payments = new Map<string, PaymentRecord>();

  async saveShareLink(rec: ShareLinkRecord) { this.shareLinks.set(rec.id, rec); return rec; }
  async getShareLinkByHash(hash: string) {
    return Array.from(this.shareLinks.values()).find((s) => s.tokenHash === hash) ?? null;
  }
  async listShareLinks(tenantIds: string[] | null) {
    const all = Array.from(this.shareLinks.values());
    return tenantIds === null ? all : all.filter((s) => tenantIds.includes(s.tenantId));
  }
  async revokeShareLink(id: string, revokedAt: string) {
    const prev = this.shareLinks.get(id);
    if (prev) this.shareLinks.set(id, { ...prev, revokedAt });
  }

  async saveParkingMode(rec: ParkingModeRecord) { this.parkingModes.set(rec.vehicleId, rec); return rec; }
  async getParkingMode(vehicleId: string) { return this.parkingModes.get(vehicleId) ?? null; }

  async createReminder(rec: Omit<MaintenanceReminderRecord, "id" | "createdAt">) {
    const created: MaintenanceReminderRecord = { ...rec, id: newUuid(), createdAt: new Date().toISOString() };
    this.reminders.set(created.id, created);
    return created;
  }
  async listReminders(tenantIds: string[] | null) {
    const all = Array.from(this.reminders.values());
    return tenantIds === null ? all : all.filter((r) => tenantIds.includes(r.tenantId));
  }
  async completeReminder(id: string, completedAt: string) {
    const prev = this.reminders.get(id);
    if (!prev) return null;
    const next = { ...prev, completedAt };
    this.reminders.set(id, next);
    return next;
  }

  async createPayment(rec: Omit<PaymentRecord, "id" | "createdAt">) {
    const created: PaymentRecord = { ...rec, id: newUuid(), createdAt: new Date().toISOString() };
    this.payments.set(created.id, created);
    return created;
  }
  async listPayments(tenantIds: string[] | null) {
    const all = Array.from(this.payments.values());
    return tenantIds === null ? all : all.filter((p) => tenantIds.includes(p.tenantId));
  }
}

@Injectable()
export class Phase2Service {
  constructor(
    @Inject(DATA_STORE) private readonly dataStore: ApiDataStore,
    @Inject(PHASE2_STORE) private readonly p2Store: Phase2StorePort,
    @Inject(FleetService) private readonly fleet: FleetService,
  ) {}

  // ---- Expiring Share-Location Link ----
  async createShareLink(claims: AccessTokenClaims, vehicleId: string, ttlMinutes = 60) {
    const vehicle = await this.fleet.getVehicleForCaller(claims, vehicleId);
    const clamped = Math.min(Math.max(ttlMinutes, 15), 72 * 60);
    const token = generateOpaqueToken(24);
    const expiresAt = new Date(Date.now() + clamped * 60_000).toISOString();
    const rec = await this.p2Store.saveShareLink({
      id: newUuid(),
      tenantId: vehicle.tenantId,
      vehicleId: vehicle.id,
      createdBy: claims.sub,
      tokenHash: sha256Hex(token),
      expiresAt,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    });
    return { id: rec.id, vehicleId: vehicle.id, shareToken: token, expiresAt };
  }

  async listShareLinks(claims: AccessTokenClaims) {
    const scope = await this.fleet.resolveScope(claims);
    return (await this.p2Store.listShareLinks(scope.tenantIds)).map(({ tokenHash: _, ...rest }) => rest);
  }

  async revokeShareLink(claims: AccessTokenClaims, id: string) {
    const scope = await this.fleet.resolveScope(claims);
    const list = await this.p2Store.listShareLinks(scope.tenantIds);
    const found = list.find((s) => s.id === id);
    if (!found) throw new ApiError("NOT_FOUND", "Share link not found", HttpStatus.NOT_FOUND);
    await this.p2Store.revokeShareLink(id, new Date().toISOString());
  }

  /** Public read-only endpoint returning ONLY vehicle label + coordinates + open map links (no PII). */
  async resolvePublicShare(rawToken: string) {
    const link = await this.p2Store.getShareLinkByHash(sha256Hex(rawToken));
    if (!link || link.revokedAt !== null || Date.parse(link.expiresAt) <= Date.now()) {
      throw new ApiError("SHARE_EXPIRED", "Share link is invalid, revoked, or expired", HttpStatus.NOT_FOUND);
    }
    const vehicle = await this.dataStore.getVehicleById(link.vehicleId);
    const live = (await this.dataStore.listLiveVehicles([link.tenantId], [link.vehicleId]))[0] ?? null;
    return {
      vehicleName: vehicle?.name ?? "Vehicle",
      plateNo: vehicle?.plateNo ?? null,
      expiresAt: link.expiresAt,
      location: live
        ? {
            lat: live.lat,
            lng: live.lng,
            speedKph: live.speedKph,
            status: live.status,
            deviceTime: live.deviceTime,
            mapLinks: buildMapLinks(live.lat, live.lng),
          }
        : null,
    };
  }

  // ---- Parking Mode ----
  async setParkingMode(
    claims: AccessTokenClaims,
    vehicleId: string,
    input: { armed: boolean; radiusM?: number },
  ) {
    const vehicle = await this.fleet.getVehicleForCaller(claims, vehicleId);
    const live = (await this.dataStore.listLiveVehicles([vehicle.tenantId], [vehicle.id]))[0] ?? null;
    if (input.armed && !live) {
      throw new ApiError("NO_GPS_FIX", "Cannot arm parking mode without a known vehicle location", HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const rec: ParkingModeRecord = {
      vehicleId: vehicle.id,
      tenantId: vehicle.tenantId,
      armed: input.armed,
      anchorLat: input.armed ? live!.lat : null,
      anchorLng: input.armed ? live!.lng : null,
      radiusM: Math.min(Math.max(input.radiusM ?? 50, 10), 1000),
      armedBy: input.armed ? claims.sub : null,
      armedAt: input.armed ? new Date().toISOString() : null,
    };
    return this.p2Store.saveParkingMode(rec);
  }

  async checkParkingTamper(vehicleId: string, fix: { lat: number; lng: number; gpsValid: boolean; isBuffered: boolean }) {
    const mode = await this.p2Store.getParkingMode(vehicleId);
    if (!mode) return { tampered: false, distanceM: 0 };
    return evaluateParkingTamper(mode, fix);
  }

  // ---- Maintenance & Document Reminders ----
  async createReminder(
    claims: AccessTokenClaims,
    input: {
      vehicleId: string;
      category: MaintenanceCategory;
      title: string;
      dueDate?: string | null;
      dueOdometerM?: number | null;
      notes?: string | null;
    },
  ) {
    const vehicle = await this.fleet.getVehicleForCaller(claims, input.vehicleId);
    return this.p2Store.createReminder({
      tenantId: vehicle.tenantId,
      vehicleId: vehicle.id,
      category: input.category,
      title: input.title,
      dueDate: input.dueDate ?? null,
      dueOdometerM: input.dueOdometerM ?? null,
      notes: input.notes ?? null,
      completedAt: null,
    });
  }

  async listReminders(claims: AccessTokenClaims) {
    const scope = await this.fleet.resolveScope(claims);
    const list = await this.p2Store.listReminders(scope.tenantIds);
    const now = Date.now();
    return list.map((r) => ({
      ...r,
      overdue: r.completedAt === null && r.dueDate !== null && Date.parse(r.dueDate) < now,
    }));
  }

  async completeReminder(claims: AccessTokenClaims, id: string) {
    const scope = await this.fleet.resolveScope(claims);
    const found = (await this.p2Store.listReminders(scope.tenantIds)).find((r) => r.id === id);
    if (!found) throw new ApiError("NOT_FOUND", "Reminder not found", HttpStatus.NOT_FOUND);
    return this.p2Store.completeReminder(id, new Date().toISOString());
  }

  // ---- Driver Behaviour Score ----
  async getDriverScore(claims: AccessTokenClaims, vehicleId: string, from: string, to: string) {
    const vehicle = await this.fleet.getVehicleForCaller(claims, vehicleId);
    const trips = await this.dataStore.listTrips(vehicle.id, from, to);
    const totalDistanceKm = trips.reduce((s, t) => s + t.distanceM, 0) / 1000;
    const totalDurationSec = trips.reduce((s, t) => s + t.durationSec, 0);
    const idleDurationSec = trips.reduce((s, t) => s + t.idleSec, 0);
    const overspeedEvents = trips.filter(
      (t) => vehicle.overspeedLimitKph !== null && t.maxSpeedKph > vehicle.overspeedLimitKph,
    ).length;

    return {
      vehicleId: vehicle.id,
      totalTrips: trips.length,
      totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
      ...computeDriverBehaviourScore({
        totalDistanceKm,
        overspeedEvents,
        harshAccelEvents: 0, // Populated once high-rate accelerometer/1s telemetry arrives
        harshBrakeEvents: 0,
        totalDurationSec,
        idleDurationSec,
      }),
    };
  }

  // ---- Manual Payment Reconciliation (bKash/Nagad live callbacks pending credentials) ----
  async recordPayment(
    claims: AccessTokenClaims,
    input: { tenantId: string; subscriptionId?: string | null; provider: PaymentProvider; externalRef?: string | null; amountBdt: number; notes?: string | null },
  ) {
    if (input.provider === "bkash" || input.provider === "nagad") {
      // Allow recording manual verified MFS reference by admin only; live checkout requires credentials.
      if (claims.role !== "super_admin" && claims.role !== "reseller") {
        throw new ApiError("PAYMENT_PROVIDER_UNCONFIGURED", "Live bKash/Nagad checkout is pending merchant credentials", HttpStatus.NOT_IMPLEMENTED);
      }
    }
    const scope = await this.fleet.resolveScope(claims);
    if (scope.tenantIds !== null && !scope.tenantIds.includes(input.tenantId)) {
      throw new ApiError("FORBIDDEN", "Tenant outside scope", HttpStatus.FORBIDDEN);
    }
    return this.p2Store.createPayment({
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId ?? null,
      provider: input.provider,
      externalRef: input.externalRef ?? null,
      amountBdt: input.amountBdt,
      status: "recorded",
      recordedBy: claims.sub,
      notes: input.notes ?? null,
    });
  }

  async listPayments(claims: AccessTokenClaims) {
    const scope = await this.fleet.resolveScope(claims);
    return this.p2Store.listPayments(scope.tenantIds);
  }
}
