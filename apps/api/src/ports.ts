import type { RelayState } from "@gps/shared-types";
import type { UserRole } from "./tokens.js";

export interface TenantRecord {
  id: string;
  parentId: string | null;
  type: "platform" | "reseller" | "fleet";
  name: string;
  status: "active" | "suspended" | "deleted";
  maxDevices: number;
  locale: "en" | "bn";
  createdAt: string;
}

export interface UserRecord {
  id: string;
  tenantId: string;
  role: UserRole;
  name: string;
  email: string;
  passwordHash: string;
  phone: string | null;
  pinHash: string | null;
  locale: "en" | "bn";
  failedLoginAttempts: number;
  lockedUntil: string | null;
  isDeleted: boolean;
  deletedAt: string | null;
  createdAt: string;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface PasswordResetTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  issuedBy: string | null;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface SimRecord {
  id: string;
  tenantId: string;
  msisdn: string;
  iccid: string | null;
  carrier: "GP" | "Robi" | "BL" | "Teletalk" | "Other";
  apn: string | null;
  planExpiry: string | null;
  status: "stock" | "active" | "suspended" | "retired";
}

export interface DeviceRecord {
  id: string;
  tenantId: string | null;
  simId: string | null;
  imei: string;
  protocol: string;
  model: string | null;
  firmware: string | null;
  status: "stock" | "active" | "suspended" | "retired";
  allowlisted: boolean;
  cutoffSpeedLimitKph: number;
  cutoffFreshnessS: number;
  relayState: RelayState;
}

export interface VehicleRecord {
  id: string;
  tenantId: string;
  name: string;
  plateNo: string | null;
  vehicleType: string;
  odometerOffsetM: number;
  overspeedLimitKph: number | null;
  activeDeviceId: string | null;
  createdAt: string;
}

export interface DeviceAssignmentRecord {
  id: string;
  tenantId: string;
  deviceId: string;
  vehicleId: string;
  simId: string | null;
  assignedAt: string;
  unassignedAt: string | null;
  assignedBy: string | null;
}

export interface VehiclePermissionRecord {
  userId: string;
  vehicleId: string;
  tenantId: string;
  canView: boolean;
  canManageGeofence: boolean;
  canCutoff: boolean;
  canRestore: boolean;
}

export interface LiveVehicleState {
  vehicleId: string;
  tenantId: string;
  deviceId: string;
  imei: string;
  name: string;
  plateNo: string | null;
  lat: number;
  lng: number;
  speedKph: number;
  heading: number;
  ignition: boolean | null;
  gpsValid: boolean;
  relayState: RelayState;
  status: "moving" | "idle" | "stopped" | "offline";
  deviceTime: string;
  receivedAt: string;
  lastHeartbeatAt: string | null;
}

export interface PositionPoint {
  deviceId: string;
  deviceTime: string;
  receivedAt: string;
  lat: number;
  lng: number;
  speedKph: number;
  heading: number;
  altitudeM: number | null;
  hdop: number | null;
  satellites: number | null;
  gpsValid: boolean;
  ignition: boolean | null;
  isBuffered: boolean;
  isAnomaly: boolean;
}

export interface TripRecord {
  id: string;
  tenantId: string;
  vehicleId: string;
  deviceId: string;
  startTime: string;
  endTime: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  distanceM: number;
  maxSpeedKph: number;
  avgSpeedKph: number;
  idleSec: number;
  durationSec: number;
}

export interface AuditLogRecord {
  id: string;
  tenantId: string | null;
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ApiDataStore {
  // Tenants
  createTenant(input: Omit<TenantRecord, "id" | "createdAt">): Promise<TenantRecord>;
  getTenantById(id: string): Promise<TenantRecord | null>;
  listTenants(accessibleIds: string[] | null): Promise<TenantRecord[]>;
  listChildTenantIds(parentTenantId: string): Promise<string[]>;

  // Users
  createUser(input: Omit<UserRecord, "id" | "createdAt" | "failedLoginAttempts" | "lockedUntil" | "isDeleted" | "deletedAt">): Promise<UserRecord>;
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  updateUserLoginFailure(id: string, failedAttempts: number, lockedUntil: string | null): Promise<void>;
  resetUserLoginFailures(id: string): Promise<void>;
  updateUserPassword(id: string, passwordHash: string): Promise<void>;
  anonymizeAndDeleteUser(id: string, deletedAt: string): Promise<void>;

  // Refresh tokens
  createRefreshToken(input: Omit<RefreshTokenRecord, "id" | "createdAt" | "revokedAt">): Promise<RefreshTokenRecord>;
  getRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  revokeRefreshToken(id: string, revokedAt: string): Promise<void>;
  revokeRefreshFamily(familyId: string, revokedAt: string): Promise<void>;
  revokeAllUserRefreshTokens(userId: string, revokedAt: string): Promise<void>;

  // Password reset tokens
  createPasswordResetToken(input: Omit<PasswordResetTokenRecord, "id" | "createdAt" | "consumedAt">): Promise<PasswordResetTokenRecord>;
  getPasswordResetTokenByHash(tokenHash: string): Promise<PasswordResetTokenRecord | null>;
  consumePasswordResetToken(id: string, consumedAt: string): Promise<void>;

  // SIMs & Devices
  createSim(input: Omit<SimRecord, "id">): Promise<SimRecord>;
  getSimById(id: string): Promise<SimRecord | null>;
  listSims(tenantIds: string[] | null): Promise<SimRecord[]>;
  createDevice(input: Omit<DeviceRecord, "id">): Promise<DeviceRecord>;
  getDeviceByImei(imei: string): Promise<DeviceRecord | null>;
  getDeviceById(id: string): Promise<DeviceRecord | null>;
  listDevices(tenantIds: string[] | null): Promise<DeviceRecord[]>;
  updateDevice(id: string, patch: Partial<Pick<DeviceRecord, "tenantId" | "simId" | "status" | "allowlisted" | "cutoffSpeedLimitKph" | "cutoffFreshnessS">>): Promise<DeviceRecord>;

  // Vehicles & assignments
  createVehicle(input: Omit<VehicleRecord, "id" | "createdAt">): Promise<VehicleRecord>;
  getVehicleById(id: string): Promise<VehicleRecord | null>;
  listVehicles(tenantIds: string[] | null, allowedVehicleIds: string[] | null): Promise<VehicleRecord[]>;
  updateVehicle(id: string, patch: Partial<Pick<VehicleRecord, "name" | "plateNo" | "vehicleType" | "overspeedLimitKph" | "activeDeviceId">>): Promise<VehicleRecord>;
  recordDeviceAssignment(input: { tenantId: string; deviceId: string; vehicleId: string; simId: string | null; assignedBy: string | null }): Promise<DeviceAssignmentRecord>;
  listDeviceAssignments(vehicleId: string): Promise<DeviceAssignmentRecord[]>;

  // Permissions
  upsertVehiclePermission(perm: VehiclePermissionRecord): Promise<void>;
  getVehiclePermission(userId: string, vehicleId: string): Promise<VehiclePermissionRecord | null>;
  listUserVehicleIds(userId: string): Promise<string[]>;

  // Telemetry & Trips
  listLiveVehicles(tenantIds: string[] | null, allowedVehicleIds: string[] | null): Promise<LiveVehicleState[]>;
  queryPositions(input: {
    deviceId: string;
    from: string;
    to: string;
    cursor: string | null;
    limit: number;
  }): Promise<{ points: PositionPoint[]; nextCursor: string | null }>;
  listTrips(vehicleId: string, from: string, to: string): Promise<TripRecord[]>;

  // Audit
  appendAuditLog(entry: Omit<AuditLogRecord, "id" | "createdAt">): Promise<AuditLogRecord>;
  listAuditLogs(tenantIds: string[] | null, limit: number): Promise<AuditLogRecord[]>;
}
