import { newUuid } from "./crypto.js";
import type {
  ApiDataStore,
  AuditLogRecord,
  DeviceAssignmentRecord,
  DeviceRecord,
  LiveVehicleState,
  PasswordResetTokenRecord,
  PositionPoint,
  RefreshTokenRecord,
  SimRecord,
  TenantRecord,
  TripRecord,
  UserRecord,
  VehiclePermissionRecord,
  VehicleRecord,
} from "./ports.js";

/**
 * TEST & DEMO ONLY in-memory implementation of `ApiDataStore`.
 * Never used in production.
 */
export class InMemoryApiDataStore implements ApiDataStore {
  public readonly tenants = new Map<string, TenantRecord>();
  public readonly users = new Map<string, UserRecord>();
  public readonly refreshTokens = new Map<string, RefreshTokenRecord>();
  public readonly resetTokens = new Map<string, PasswordResetTokenRecord>();
  public readonly sims = new Map<string, SimRecord>();
  public readonly devices = new Map<string, DeviceRecord>();
  public readonly vehicles = new Map<string, VehicleRecord>();
  public readonly assignments: DeviceAssignmentRecord[] = [];
  public readonly permissions = new Map<string, VehiclePermissionRecord>();
  public readonly liveStates = new Map<string, LiveVehicleState>();
  public readonly positions: PositionPoint[] = [];
  public readonly trips: TripRecord[] = [];
  public readonly auditLogs: AuditLogRecord[] = [];

  async createTenant(input: Omit<TenantRecord, "id" | "createdAt">): Promise<TenantRecord> {
    const rec: TenantRecord = { ...input, id: newUuid(), createdAt: new Date().toISOString() };
    this.tenants.set(rec.id, rec);
    return rec;
  }
  async getTenantById(id: string) { return this.tenants.get(id) ?? null; }
  async listTenants(ids: string[] | null) {
    const all = Array.from(this.tenants.values());
    return ids === null ? all : all.filter((t) => ids.includes(t.id));
  }
  async listChildTenantIds(parentId: string) {
    return Array.from(this.tenants.values()).filter((t) => t.parentId === parentId).map((t) => t.id);
  }

  async createUser(input: Omit<UserRecord, "id" | "createdAt" | "failedLoginAttempts" | "lockedUntil" | "isDeleted" | "deletedAt">): Promise<UserRecord> {
    const rec: UserRecord = {
      ...input,
      email: input.email.toLowerCase(),
      id: newUuid(),
      failedLoginAttempts: 0,
      lockedUntil: null,
      isDeleted: false,
      deletedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.users.set(rec.id, rec);
    return rec;
  }
  async getUserById(id: string) { return this.users.get(id) ?? null; }
  async getUserByEmail(email: string) {
    const lower = email.toLowerCase();
    return Array.from(this.users.values()).find((u) => u.email.toLowerCase() === lower) ?? null;
  }
  async updateUserLoginFailure(id: string, fails: number, lockedUntil: string | null) {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, failedLoginAttempts: fails, lockedUntil });
  }
  async resetUserLoginFailures(id: string) {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, failedLoginAttempts: 0, lockedUntil: null });
  }
  async updateUserPassword(id: string, passwordHash: string) {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, passwordHash });
  }
  async anonymizeAndDeleteUser(id: string, deletedAt: string) {
    const u = this.users.get(id);
    if (u) {
      this.users.set(id, {
        ...u,
        name: "Deleted User",
        email: `deleted-${id}@deleted.local`,
        phone: null,
        pinHash: null,
        passwordHash: "REVOKED",
        isDeleted: true,
        deletedAt,
      });
    }
  }

  async createRefreshToken(input: Omit<RefreshTokenRecord, "id" | "createdAt" | "revokedAt">): Promise<RefreshTokenRecord> {
    const rec: RefreshTokenRecord = { ...input, id: newUuid(), revokedAt: null, createdAt: new Date().toISOString() };
    this.refreshTokens.set(rec.id, rec);
    return rec;
  }
  async getRefreshTokenByHash(hash: string) {
    return Array.from(this.refreshTokens.values()).find((t) => t.tokenHash === hash) ?? null;
  }
  async revokeRefreshToken(id: string, revokedAt: string) {
    const t = this.refreshTokens.get(id);
    if (t && !t.revokedAt) this.refreshTokens.set(id, { ...t, revokedAt });
  }
  async revokeRefreshFamily(familyId: string, revokedAt: string) {
    for (const [id, t] of this.refreshTokens) {
      if (t.familyId === familyId && !t.revokedAt) this.refreshTokens.set(id, { ...t, revokedAt });
    }
  }
  async revokeAllUserRefreshTokens(userId: string, revokedAt: string) {
    for (const [id, t] of this.refreshTokens) {
      if (t.userId === userId && !t.revokedAt) this.refreshTokens.set(id, { ...t, revokedAt });
    }
  }

  async createPasswordResetToken(input: Omit<PasswordResetTokenRecord, "id" | "createdAt" | "consumedAt">): Promise<PasswordResetTokenRecord> {
    const rec: PasswordResetTokenRecord = { ...input, id: newUuid(), consumedAt: null, createdAt: new Date().toISOString() };
    this.resetTokens.set(rec.id, rec);
    return rec;
  }
  async getPasswordResetTokenByHash(hash: string) {
    return Array.from(this.resetTokens.values()).find((t) => t.tokenHash === hash) ?? null;
  }
  async consumePasswordResetToken(id: string, consumedAt: string) {
    const t = this.resetTokens.get(id);
    if (t) this.resetTokens.set(id, { ...t, consumedAt });
  }

  async createSim(input: Omit<SimRecord, "id">): Promise<SimRecord> {
    const rec: SimRecord = { ...input, id: newUuid() };
    this.sims.set(rec.id, rec);
    return rec;
  }
  async getSimById(id: string) { return this.sims.get(id) ?? null; }
  async listSims(tenantIds: string[] | null) {
    const all = Array.from(this.sims.values());
    return tenantIds === null ? all : all.filter((s) => tenantIds.includes(s.tenantId));
  }

  async createDevice(input: Omit<DeviceRecord, "id">): Promise<DeviceRecord> {
    const rec: DeviceRecord = { ...input, id: newUuid() };
    this.devices.set(rec.id, rec);
    return rec;
  }
  async getDeviceByImei(imei: string) {
    return Array.from(this.devices.values()).find((d) => d.imei === imei) ?? null;
  }
  async getDeviceById(id: string) { return this.devices.get(id) ?? null; }
  async listDevices(tenantIds: string[] | null) {
    const all = Array.from(this.devices.values());
    return tenantIds === null ? all : all.filter((d) => d.tenantId !== null && tenantIds.includes(d.tenantId));
  }
  async updateDevice(id: string, patch: Partial<Pick<DeviceRecord, "tenantId" | "simId" | "status" | "allowlisted" | "cutoffSpeedLimitKph" | "cutoffFreshnessS">>) {
    const prev = this.devices.get(id);
    if (!prev) throw new Error("device not found");
    const next: DeviceRecord = { ...prev, ...patch };
    this.devices.set(id, next);
    return next;
  }

  async createVehicle(input: Omit<VehicleRecord, "id" | "createdAt">): Promise<VehicleRecord> {
    const rec: VehicleRecord = { ...input, id: newUuid(), createdAt: new Date().toISOString() };
    this.vehicles.set(rec.id, rec);
    return rec;
  }
  async getVehicleById(id: string) { return this.vehicles.get(id) ?? null; }
  async listVehicles(tenantIds: string[] | null, allowedVehicleIds: string[] | null) {
    return Array.from(this.vehicles.values()).filter((v) => {
      if (tenantIds !== null && !tenantIds.includes(v.tenantId)) return false;
      if (allowedVehicleIds !== null && !allowedVehicleIds.includes(v.id)) return false;
      return true;
    });
  }
  async updateVehicle(id: string, patch: Partial<Pick<VehicleRecord, "name" | "plateNo" | "vehicleType" | "overspeedLimitKph" | "activeDeviceId">>) {
    const prev = this.vehicles.get(id);
    if (!prev) throw new Error("vehicle not found");
    const next: VehicleRecord = { ...prev, ...patch };
    this.vehicles.set(id, next);
    return next;
  }
  async recordDeviceAssignment(input: { tenantId: string; deviceId: string; vehicleId: string; simId: string | null; assignedBy: string | null }) {
    const now = new Date().toISOString();
    for (const a of this.assignments) {
      if ((a.vehicleId === input.vehicleId || a.deviceId === input.deviceId) && a.unassignedAt === null) {
        a.unassignedAt = now;
      }
    }
    const rec: DeviceAssignmentRecord = {
      id: newUuid(),
      ...input,
      assignedAt: now,
      unassignedAt: null,
    };
    this.assignments.push(rec);
    return rec;
  }
  async listDeviceAssignments(vehicleId: string) {
    return this.assignments.filter((a) => a.vehicleId === vehicleId);
  }

  async upsertVehiclePermission(perm: VehiclePermissionRecord) {
    this.permissions.set(`${perm.userId}:${perm.vehicleId}`, perm);
  }
  async getVehiclePermission(userId: string, vehicleId: string) {
    return this.permissions.get(`${userId}:${vehicleId}`) ?? null;
  }
  async listUserVehicleIds(userId: string) {
    return Array.from(this.permissions.values())
      .filter((p) => p.userId === userId && p.canView)
      .map((p) => p.vehicleId);
  }

  async listLiveVehicles(tenantIds: string[] | null, allowedVehicleIds: string[] | null) {
    return Array.from(this.liveStates.values()).filter((s) => {
      if (tenantIds !== null && !tenantIds.includes(s.tenantId)) return false;
      if (allowedVehicleIds !== null && !allowedVehicleIds.includes(s.vehicleId)) return false;
      return true;
    });
  }
  async queryPositions(input: { deviceId: string; from: string; to: string; cursor: string | null; limit: number }) {
    const fromMs = Date.parse(input.from);
    const toMs = Date.parse(input.to);
    const cursorMs = input.cursor ? Date.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) : null;
    const filtered = this.positions
      .filter((p) => {
        if (p.deviceId !== input.deviceId) return false;
        const ms = Date.parse(p.deviceTime);
        if (ms < fromMs || ms > toMs) return false;
        if (cursorMs !== null && ms <= cursorMs) return false;
        return true;
      })
      .sort((a, b) => Date.parse(a.deviceTime) - Date.parse(b.deviceTime));
    const hasMore = filtered.length > input.limit;
    const points = hasMore ? filtered.slice(0, input.limit) : filtered;
    const last = points[points.length - 1];
    return {
      points,
      nextCursor: hasMore && last ? Buffer.from(last.deviceTime, "utf8").toString("base64url") : null,
    };
  }
  async listTrips(vehicleId: string, from: string, to: string) {
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    return this.trips.filter(
      (t) => t.vehicleId === vehicleId && Date.parse(t.startTime) >= fromMs && Date.parse(t.startTime) <= toMs,
    );
  }

  async appendAuditLog(entry: Omit<AuditLogRecord, "id" | "createdAt">): Promise<AuditLogRecord> {
    const rec: AuditLogRecord = { ...entry, id: String(this.auditLogs.length + 1), createdAt: new Date().toISOString() };
    this.auditLogs.push(rec);
    return rec;
  }
  async listAuditLogs(tenantIds: string[] | null, limit: number) {
    const list =
      tenantIds === null
        ? this.auditLogs
        : this.auditLogs.filter((a) => a.tenantId !== null && tenantIds.includes(a.tenantId));
    return list.slice(-limit).reverse();
  }
}
