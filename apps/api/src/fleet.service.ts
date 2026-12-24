import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { isValidImei } from "@gps/shared-types";
import { API_CONFIG, DATA_STORE } from "./auth.service.js";
import type { ApiConfig } from "./config.js";
import { ApiError } from "./errors.js";
import { buildMapLinks } from "./map-links.js";
import type {
  ApiDataStore,
  DeviceRecord,
  LiveVehicleState,
  PositionPoint,
  SimRecord,
  TenantRecord,
  TripRecord,
  VehicleRecord,
} from "./ports.js";
import type { AccessTokenClaims } from "./tokens.js";

export interface TenantScope {
  /** null means platform-wide (`super_admin`) */
  tenantIds: string[] | null;
  /** non-null only for `sub_user` */
  allowedVehicleIds: string[] | null;
}

@Injectable()
export class FleetService {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DATA_STORE) private readonly store: ApiDataStore,
  ) {}

  async resolveScope(claims: AccessTokenClaims): Promise<TenantScope> {
    if (claims.role === "super_admin") {
      return { tenantIds: null, allowedVehicleIds: null };
    }
    if (claims.role === "reseller") {
      const children = await this.store.listChildTenantIds(claims.tenantId);
      return { tenantIds: [claims.tenantId, ...children], allowedVehicleIds: null };
    }
    if (claims.role === "fleet_owner") {
      return { tenantIds: [claims.tenantId], allowedVehicleIds: null };
    }
    // sub_user: strictly scoped to own tenant AND explicitly granted vehicles
    const allowedVehicleIds = await this.store.listUserVehicleIds(claims.sub);
    return { tenantIds: [claims.tenantId], allowedVehicleIds };
  }

  private assertTenantAccessible(scope: TenantScope, targetTenantId: string): void {
    if (scope.tenantIds !== null && !scope.tenantIds.includes(targetTenantId)) {
      // Return 404 (not 403) on cross-tenant resource lookup to avoid leaking existence
      throw new ApiError("NOT_FOUND", "Resource not found", HttpStatus.NOT_FOUND);
    }
  }

  async claimDevice(
    claims: AccessTokenClaims,
    input: { imei: string; vehicleName?: string; plateNo?: string },
  ): Promise<{ device: DeviceRecord; vehicle: VehicleRecord | null }> {
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot claim devices", HttpStatus.FORBIDDEN);
    }
    if (!isValidImei(input.imei)) {
      throw new ApiError("INVALID_IMEI", "IMEI failed 15-digit Luhn validation", HttpStatus.BAD_REQUEST);
    }
    const device = await this.store.getDeviceByImei(input.imei);
    if (!device || !device.allowlisted || device.status === "retired") {
      throw new ApiError("DEVICE_NOT_ALLOWLISTED", "Device IMEI is not in allowlist", HttpStatus.NOT_FOUND);
    }
    if (device.tenantId !== null && device.tenantId !== claims.tenantId) {
      throw new ApiError("DEVICE_ALREADY_CLAIMED", "Device is already claimed by another tenant", HttpStatus.CONFLICT);
    }

    const updated = await this.store.updateDevice(device.id, {
      tenantId: claims.tenantId,
      status: "active",
    });

    let vehicle: VehicleRecord | null = null;
    if (input.vehicleName) {
      vehicle = await this.store.createVehicle({
        tenantId: claims.tenantId,
        name: input.vehicleName,
        plateNo: input.plateNo ?? null,
        vehicleType: "car",
        odometerOffsetM: 0,
        overspeedLimitKph: null,
        activeDeviceId: updated.id,
      });
      await this.store.recordDeviceAssignment({
        tenantId: claims.tenantId,
        deviceId: updated.id,
        vehicleId: vehicle.id,
        simId: updated.simId,
        assignedBy: claims.sub,
      });
    }

    await this.store.appendAuditLog({
      tenantId: claims.tenantId,
      actorId: claims.sub,
      action: "device.claimed",
      targetType: "device",
      targetId: updated.id,
      metadata: { imei: updated.imei, vehicleId: vehicle?.id ?? null },
    });

    return { device: updated, vehicle };
  }

  async createVehicle(
    claims: AccessTokenClaims,
    input: { name: string; plateNo?: string | null; vehicleType?: string; overspeedLimitKph?: number | null },
  ): Promise<VehicleRecord> {
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot create vehicles", HttpStatus.FORBIDDEN);
    }
    const vehicle = await this.store.createVehicle({
      tenantId: claims.tenantId,
      name: input.name,
      plateNo: input.plateNo ?? null,
      vehicleType: input.vehicleType ?? "car",
      odometerOffsetM: 0,
      overspeedLimitKph: input.overspeedLimitKph ?? null,
      activeDeviceId: null,
    });
    await this.store.appendAuditLog({
      tenantId: claims.tenantId,
      actorId: claims.sub,
      action: "vehicle.created",
      targetType: "vehicle",
      targetId: vehicle.id,
      metadata: { name: vehicle.name },
    });
    return vehicle;
  }

  async listVehicles(claims: AccessTokenClaims): Promise<VehicleRecord[]> {
    const scope = await this.resolveScope(claims);
    return this.store.listVehicles(scope.tenantIds, scope.allowedVehicleIds);
  }

  async getVehicleForCaller(claims: AccessTokenClaims, vehicleId: string): Promise<VehicleRecord> {
    const scope = await this.resolveScope(claims);
    const vehicle = await this.store.getVehicleById(vehicleId);
    if (!vehicle) {
      throw new ApiError("NOT_FOUND", "Vehicle not found", HttpStatus.NOT_FOUND);
    }
    this.assertTenantAccessible(scope, vehicle.tenantId);
    if (scope.allowedVehicleIds !== null && !scope.allowedVehicleIds.includes(vehicle.id)) {
      throw new ApiError("NOT_FOUND", "Vehicle not found", HttpStatus.NOT_FOUND);
    }
    return vehicle;
  }

  async assignDeviceToVehicle(
    claims: AccessTokenClaims,
    vehicleId: string,
    deviceId: string,
  ): Promise<VehicleRecord> {
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot assign devices", HttpStatus.FORBIDDEN);
    }
    const scope = await this.resolveScope(claims);
    const vehicle = await this.getVehicleForCaller(claims, vehicleId);
    const device = await this.store.getDeviceById(deviceId);
    if (!device || !device.tenantId) {
      throw new ApiError("NOT_FOUND", "Device not found", HttpStatus.NOT_FOUND);
    }
    this.assertTenantAccessible(scope, device.tenantId);
    if (device.tenantId !== vehicle.tenantId) {
      throw new ApiError("TENANT_MISMATCH", "Device and vehicle must belong to the same tenant", HttpStatus.BAD_REQUEST);
    }

    const updated = await this.store.updateVehicle(vehicle.id, { activeDeviceId: device.id });
    await this.store.recordDeviceAssignment({
      tenantId: vehicle.tenantId,
      deviceId: device.id,
      vehicleId: vehicle.id,
      simId: device.simId,
      assignedBy: claims.sub,
    });
    await this.store.appendAuditLog({
      tenantId: vehicle.tenantId,
      actorId: claims.sub,
      action: "vehicle.device_assigned",
      targetType: "vehicle",
      targetId: vehicle.id,
      metadata: { deviceId: device.id, imei: device.imei },
    });
    return updated;
  }

  async listLiveVehicles(claims: AccessTokenClaims): Promise<Array<LiveVehicleState & { mapLinks: ReturnType<typeof buildMapLinks> }>> {
    const scope = await this.resolveScope(claims);
    const rows = await this.store.listLiveVehicles(scope.tenantIds, scope.allowedVehicleIds);
    const nowMs = Date.now();
    const offlineMs = this.config.OFFLINE_THRESHOLD_S * 1000;

    return rows.map((row) => {
      const lastSeenMs = Math.max(
        Date.parse(row.receivedAt),
        row.lastHeartbeatAt ? Date.parse(row.lastHeartbeatAt) : 0,
      );
      const isOffline = Number.isNaN(lastSeenMs) || nowMs - lastSeenMs > offlineMs;
      return {
        ...row,
        status: isOffline ? "offline" : row.status,
        mapLinks: buildMapLinks(row.lat, row.lng),
      };
    });
  }

  async getVehiclePositions(
    claims: AccessTokenClaims,
    vehicleId: string,
    query: { from: string; to: string; cursor?: string | null; limit?: number },
  ): Promise<{
    points: Array<PositionPoint & { mapLinks: ReturnType<typeof buildMapLinks> }>;
    nextCursor: string | null;
  }> {
    const vehicle = await this.getVehicleForCaller(claims, vehicleId);
    if (!vehicle.activeDeviceId) {
      return { points: [], nextCursor: null };
    }
    const fromMs = Date.parse(query.from);
    const toMs = Date.parse(query.to);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs >= toMs) {
      throw new ApiError("INVALID_RANGE", "Invalid UTC from/to range", HttpStatus.BAD_REQUEST);
    }
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 1000);
    const res = await this.store.queryPositions({
      deviceId: vehicle.activeDeviceId,
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      cursor: query.cursor ?? null,
      limit,
    });
    return {
      points: res.points.map((p) => ({ ...p, mapLinks: buildMapLinks(p.lat, p.lng) })),
      nextCursor: res.nextCursor,
    };
  }

  async getVehicleTrips(
    claims: AccessTokenClaims,
    vehicleId: string,
    from: string,
    to: string,
  ): Promise<
    Array<
      TripRecord & {
        startMapLinks: ReturnType<typeof buildMapLinks>;
        endMapLinks: ReturnType<typeof buildMapLinks>;
      }
    >
  > {
    const vehicle = await this.getVehicleForCaller(claims, vehicleId);
    const trips = await this.store.listTrips(vehicle.id, from, to);
    return trips.map((t) => ({
      ...t,
      startMapLinks: buildMapLinks(t.startLat, t.startLng),
      endMapLinks: buildMapLinks(t.endLat, t.endLng),
    }));
  }

  async listDevices(claims: AccessTokenClaims): Promise<DeviceRecord[]> {
    const scope = await this.resolveScope(claims);
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot list hardware inventory", HttpStatus.FORBIDDEN);
    }
    return this.store.listDevices(scope.tenantIds);
  }

  async listSims(claims: AccessTokenClaims): Promise<SimRecord[]> {
    const scope = await this.resolveScope(claims);
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot list SIM inventory", HttpStatus.FORBIDDEN);
    }
    return this.store.listSims(scope.tenantIds);
  }

  async listTenants(claims: AccessTokenClaims): Promise<TenantRecord[]> {
    const scope = await this.resolveScope(claims);
    return this.store.listTenants(scope.tenantIds);
  }

  async createTenant(
    claims: AccessTokenClaims,
    input: { name: string; type: "reseller" | "fleet"; maxDevices?: number; locale?: "en" | "bn"; parentId?: string | null },
  ): Promise<TenantRecord> {
    if (claims.role === "reseller" && input.type !== "fleet") {
      throw new ApiError("FORBIDDEN", "Resellers can only create fleet tenants", HttpStatus.FORBIDDEN);
    }
    const parentId =
      claims.role === "reseller" ? claims.tenantId : (input.parentId ?? claims.tenantId);
    const tenant = await this.store.createTenant({
      parentId,
      type: input.type,
      name: input.name,
      status: "active",
      maxDevices: input.maxDevices ?? 100,
      locale: input.locale ?? "en",
    });
    await this.store.appendAuditLog({
      tenantId: tenant.id,
      actorId: claims.sub,
      action: "tenant.created",
      targetType: "tenant",
      targetId: tenant.id,
      metadata: { type: tenant.type, name: tenant.name },
    });
    return tenant;
  }

  async importDevice(
    claims: AccessTokenClaims,
    input: { imei: string; protocol: string; model?: string; firmware?: string; tenantId?: string | null },
  ): Promise<DeviceRecord> {
    if (!isValidImei(input.imei)) {
      throw new ApiError("INVALID_IMEI", "IMEI failed 15-digit Luhn validation", HttpStatus.BAD_REQUEST);
    }
    const existing = await this.store.getDeviceByImei(input.imei);
    if (existing) {
      throw new ApiError("DUPLICATE_IMEI", "Device IMEI already exists", HttpStatus.CONFLICT);
    }
    const tenantId = input.tenantId ?? null;
    if (tenantId !== null && claims.role !== "super_admin") {
      const scope = await this.resolveScope(claims);
      this.assertTenantAccessible(scope, tenantId);
    }
    const device = await this.store.createDevice({
      tenantId,
      simId: null,
      imei: input.imei,
      protocol: input.protocol,
      model: input.model ?? null,
      firmware: input.firmware ?? null,
      status: tenantId ? "active" : "stock",
      allowlisted: true,
      cutoffSpeedLimitKph: 10,
      cutoffFreshnessS: 30,
      relayState: "unknown",
    });
    await this.store.appendAuditLog({
      tenantId,
      actorId: claims.sub,
      action: "device.imported",
      targetType: "device",
      targetId: device.id,
      metadata: { imei: device.imei, protocol: device.protocol },
    });
    return device;
  }

  async listAuditLogs(claims: AccessTokenClaims, limit = 100) {
    const scope = await this.resolveScope(claims);
    return this.store.listAuditLogs(scope.tenantIds, Math.min(Math.max(limit, 1), 500));
  }
}
