export type GeofenceShape = "circle" | "polygon";

export interface GeofenceRecord {
  id: string;
  tenantId: string;
  name: string;
  shapeType: GeofenceShape;
  centerLat: number | null;
  centerLng: number | null;
  radiusM: number | null;
  /** Ring of `[lng, lat]` WGS84 coordinates for polygon geofences. */
  polygon: Array<[number, number]> | null;
  vehicleIds: string[];
  alertOnEnter: boolean;
  alertOnExit: boolean;
  createdAt: string;
}

export type AlertType =
  | "ignition_on"
  | "ignition_off"
  | "overspeed"
  | "geofence_enter"
  | "geofence_exit"
  | "power_cut"
  | "low_battery"
  | "sos"
  | "offline";

export interface AlertRuleRecord {
  id: string;
  tenantId: string;
  vehicleId: string | null;
  type: AlertType;
  enabled: boolean;
  threshold: Record<string, number | boolean>;
  createdAt: string;
}

export interface AlertRecord {
  id: string;
  tenantId: string;
  vehicleId: string | null;
  deviceId: string;
  type: AlertType;
  severity: "info" | "warning" | "critical";
  deviceTime: string;
  lat: number | null;
  lng: number | null;
  speedKph: number | null;
  payload: Record<string, unknown>;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface SubscriptionRecord {
  id: string;
  tenantId: string;
  vehicleId: string | null;
  planCode: string;
  startsAt: string;
  expiresAt: string;
  status: "active" | "expired" | "suspended";
}

export type ReportType = "trips" | "mileage" | "idle" | "alerts";
export type ExportFormat = "xlsx" | "pdf";

export interface ExportJobRecord {
  id: string;
  tenantId: string;
  requestedBy: string;
  reportType: ReportType;
  format: ExportFormat;
  locale: "en" | "bn";
  status: "pending" | "running" | "ready" | "failed";
  /** Filename inside `EXPORTS_DIR` (never an arbitrary filesystem path). */
  fileName: string | null;
  contentType: string | null;
  error: string | null;
  fromIso: string;
  toIso: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface OpsStorePort {
  createGeofence(input: Omit<GeofenceRecord, "id" | "createdAt">): Promise<GeofenceRecord>;
  getGeofenceById(id: string): Promise<GeofenceRecord | null>;
  listGeofences(tenantIds: string[] | null): Promise<GeofenceRecord[]>;
  updateGeofence(id: string, patch: Partial<Pick<GeofenceRecord, "name" | "vehicleIds" | "alertOnEnter" | "alertOnExit" | "radiusM" | "centerLat" | "centerLng" | "polygon">>): Promise<GeofenceRecord>;
  deleteGeofence(id: string): Promise<void>;

  listAlertRules(tenantIds: string[] | null): Promise<AlertRuleRecord[]>;
  upsertAlertRule(input: Omit<AlertRuleRecord, "id" | "createdAt">): Promise<AlertRuleRecord>;

  createAlert(input: Omit<AlertRecord, "id" | "createdAt" | "acknowledgedBy" | "acknowledgedAt">): Promise<AlertRecord>;
  getAlertById(id: string): Promise<AlertRecord | null>;
  listAlerts(tenantIds: string[] | null, opts?: { type?: AlertType; unackedOnly?: boolean; limit?: number }): Promise<AlertRecord[]>;
  acknowledgeAlert(id: string, userId: string, ackedAt: string): Promise<AlertRecord>;

  createSubscription(input: Omit<SubscriptionRecord, "id">): Promise<SubscriptionRecord>;
  getSubscriptionById(id: string): Promise<SubscriptionRecord | null>;
  listSubscriptions(tenantIds: string[] | null): Promise<SubscriptionRecord[]>;
  updateSubscription(id: string, patch: Partial<Pick<SubscriptionRecord, "planCode" | "expiresAt" | "status">>): Promise<SubscriptionRecord>;

  createExportJob(input: Omit<ExportJobRecord, "id" | "createdAt">): Promise<ExportJobRecord>;
  getExportJobById(id: string): Promise<ExportJobRecord | null>;
  listExportJobs(tenantIds: string[] | null): Promise<ExportJobRecord[]>;
  updateExportJob(id: string, patch: Partial<Pick<ExportJobRecord, "status" | "fileName" | "contentType" | "error" | "expiresAt">>): Promise<ExportJobRecord>;
}
