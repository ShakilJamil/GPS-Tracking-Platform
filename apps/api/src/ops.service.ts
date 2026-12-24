import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { DATA_STORE } from "./auth.service.js";
import { ApiError } from "./errors.js";
import { FleetService } from "./fleet.service.js";
import { formatDhakaBst } from "./geo-eval.js";
import { buildMapLinks } from "./map-links.js";
import type {
  AlertRecord,
  AlertType,
  ExportFormat,
  ExportJobRecord,
  GeofenceRecord,
  OpsStorePort,
  ReportType,
  SubscriptionRecord,
} from "./ops-ports.js";
import type { ApiDataStore } from "./ports.js";
import type { AccessTokenClaims } from "./tokens.js";

export const OPS_STORE = Symbol("OPS_STORE");
export const EXPORTS_DIR = Symbol("EXPORTS_DIR");

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const LABELS = {
  en: {
    trips: "Trips Report",
    mileage: "Mileage Summary",
    idle: "Idle Time Report",
    alerts: "Alerts Report",
    vehicle: "Vehicle",
    start: "Start (BST)",
    end: "End (BST)",
    distanceKm: "Distance (km)",
    maxSpeed: "Max Speed (km/h)",
    idleMin: "Idle (min)",
    coords: "Coordinates / Map Link",
    time: "Time (BST)",
    type: "Type",
    severity: "Severity",
  },
  bn: {
    trips: "ট্রিপ প্রতিবেদন",
    mileage: "মাইলেজ সারসংক্ষেপ",
    idle: "আইডল সময় প্রতিবেদন",
    alerts: "অ্যালার্ট প্রতিবেদন",
    vehicle: "গাড়ি",
    start: "শুরু (BST)",
    end: "শেষ (BST)",
    distanceKm: "দূরত্ব (কিমি)",
    maxSpeed: "সর্বোচ্চ গতি (কিমি/ঘণ্টা)",
    idleMin: "আইডল (মিনিট)",
    coords: "স্থানাঙ্ক / ম্যাপ লিংক",
    time: "সময় (BST)",
    type: "ধরন",
    severity: "গুরুত্ব",
  },
} as const;

@Injectable()
export class OpsService {
  private readonly exportsDir: string;

  constructor(
    @Inject(DATA_STORE) private readonly dataStore: ApiDataStore,
    @Inject(OPS_STORE) private readonly opsStore: OpsStorePort,
    @Inject(FleetService) private readonly fleet: FleetService,
    @Optional() @Inject(EXPORTS_DIR) exportsDir?: string,
  ) {
    this.exportsDir = path.resolve(exportsDir ?? "./data/exports");
  }

  // ---- Geofences ----
  async listGeofences(claims: AccessTokenClaims): Promise<GeofenceRecord[]> {
    const scope = await this.fleet.resolveScope(claims);
    return this.opsStore.listGeofences(scope.tenantIds);
  }

  async createGeofence(
    claims: AccessTokenClaims,
    input: {
      name: string;
      shapeType: "circle" | "polygon";
      centerLat?: number;
      centerLng?: number;
      radiusM?: number;
      polygon?: Array<[number, number]>;
      vehicleIds?: string[];
      alertOnEnter?: boolean;
      alertOnExit?: boolean;
    },
  ): Promise<GeofenceRecord> {
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot create geofences", HttpStatus.FORBIDDEN);
    }
    if (input.shapeType === "circle") {
      if (input.centerLat === undefined || input.centerLng === undefined || !input.radiusM || input.radiusM <= 0) {
        throw new ApiError("INVALID_GEOFENCE", "Circle geofence requires centerLat, centerLng, and radiusM > 0", HttpStatus.BAD_REQUEST);
      }
    } else if (!input.polygon || input.polygon.length < 3) {
      throw new ApiError("INVALID_GEOFENCE", "Polygon geofence requires at least 3 [lng, lat] points", HttpStatus.BAD_REQUEST);
    }

    const fence = await this.opsStore.createGeofence({
      tenantId: claims.tenantId,
      name: input.name,
      shapeType: input.shapeType,
      centerLat: input.shapeType === "circle" ? input.centerLat! : null,
      centerLng: input.shapeType === "circle" ? input.centerLng! : null,
      radiusM: input.shapeType === "circle" ? input.radiusM! : null,
      polygon: input.shapeType === "polygon" ? input.polygon! : null,
      vehicleIds: input.vehicleIds ?? [],
      alertOnEnter: input.alertOnEnter ?? true,
      alertOnExit: input.alertOnExit ?? true,
    });
    await this.dataStore.appendAuditLog({
      tenantId: claims.tenantId,
      actorId: claims.sub,
      action: "geofence.created",
      targetType: "geofence",
      targetId: fence.id,
      metadata: { name: fence.name, shapeType: fence.shapeType },
    });
    return fence;
  }

  async deleteGeofence(claims: AccessTokenClaims, id: string): Promise<void> {
    const scope = await this.fleet.resolveScope(claims);
    const fence = await this.opsStore.getGeofenceById(id);
    if (!fence || (scope.tenantIds !== null && !scope.tenantIds.includes(fence.tenantId))) {
      throw new ApiError("NOT_FOUND", "Geofence not found", HttpStatus.NOT_FOUND);
    }
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot delete geofences", HttpStatus.FORBIDDEN);
    }
    await this.opsStore.deleteGeofence(id);
  }

  // ---- Alerts ----
  async listAlertRules(claims: AccessTokenClaims) {
    const scope = await this.fleet.resolveScope(claims);
    return this.opsStore.listAlertRules(scope.tenantIds);
  }

  async upsertAlertRule(
    claims: AccessTokenClaims,
    input: { vehicleId?: string | null; type: AlertType; enabled: boolean; threshold?: Record<string, number | boolean> },
  ) {
    if (claims.role === "sub_user") {
      throw new ApiError("FORBIDDEN", "Sub-users cannot configure alert rules", HttpStatus.FORBIDDEN);
    }
    return this.opsStore.upsertAlertRule({
      tenantId: claims.tenantId,
      vehicleId: input.vehicleId ?? null,
      type: input.type,
      enabled: input.enabled,
      threshold: input.threshold ?? {},
    });
  }

  async listAlerts(claims: AccessTokenClaims, opts?: { type?: AlertType; unackedOnly?: boolean; limit?: number }): Promise<AlertRecord[]> {
    const scope = await this.fleet.resolveScope(claims);
    return this.opsStore.listAlerts(scope.tenantIds, opts);
  }

  async acknowledgeAlert(claims: AccessTokenClaims, id: string): Promise<AlertRecord> {
    const scope = await this.fleet.resolveScope(claims);
    const alert = await this.opsStore.getAlertById(id);
    if (!alert || (scope.tenantIds !== null && !scope.tenantIds.includes(alert.tenantId))) {
      throw new ApiError("NOT_FOUND", "Alert not found", HttpStatus.NOT_FOUND);
    }
    return this.opsStore.acknowledgeAlert(id, claims.sub, new Date().toISOString());
  }

  // ---- Subscriptions (admin) ----
  async listSubscriptions(claims: AccessTokenClaims): Promise<SubscriptionRecord[]> {
    const scope = await this.fleet.resolveScope(claims);
    return this.opsStore.listSubscriptions(scope.tenantIds);
  }

  async createSubscription(
    claims: AccessTokenClaims,
    input: { tenantId: string; vehicleId?: string | null; planCode: string; startsAt: string; expiresAt: string },
  ): Promise<SubscriptionRecord> {
    const scope = await this.fleet.resolveScope(claims);
    if (scope.tenantIds !== null && !scope.tenantIds.includes(input.tenantId)) {
      throw new ApiError("FORBIDDEN", "Tenant outside scope", HttpStatus.FORBIDDEN);
    }
    return this.opsStore.createSubscription({
      tenantId: input.tenantId,
      vehicleId: input.vehicleId ?? null,
      planCode: input.planCode,
      startsAt: input.startsAt,
      expiresAt: input.expiresAt,
      status: "active",
    });
  }

  async updateSubscription(
    claims: AccessTokenClaims,
    id: string,
    patch: Partial<Pick<SubscriptionRecord, "planCode" | "expiresAt" | "status">>,
  ): Promise<SubscriptionRecord> {
    const scope = await this.fleet.resolveScope(claims);
    const sub = await this.opsStore.getSubscriptionById(id);
    if (!sub || (scope.tenantIds !== null && !scope.tenantIds.includes(sub.tenantId))) {
      throw new ApiError("NOT_FOUND", "Subscription not found", HttpStatus.NOT_FOUND);
    }
    return this.opsStore.updateSubscription(id, patch);
  }

  // ---- Reports (OSS exceljs + Bangla-safe HTML print-to-PDF) ----
  async listExports(claims: AccessTokenClaims): Promise<ExportJobRecord[]> {
    const scope = await this.fleet.resolveScope(claims);
    return this.opsStore.listExportJobs(scope.tenantIds);
  }

  async getExportForCaller(claims: AccessTokenClaims, id: string): Promise<ExportJobRecord> {
    const scope = await this.fleet.resolveScope(claims);
    const job = await this.opsStore.getExportJobById(id);
    if (!job || (scope.tenantIds !== null && !scope.tenantIds.includes(job.tenantId))) {
      throw new ApiError("NOT_FOUND", "Export job not found", HttpStatus.NOT_FOUND);
    }
    return job;
  }

  resolveSafeExportPath(fileName: string): string {
    const base = path.basename(fileName);
    if (base !== fileName || fileName.includes("..")) {
      throw new ApiError("INVALID_PATH", "Invalid export filename", HttpStatus.BAD_REQUEST);
    }
    const full = path.resolve(this.exportsDir, base);
    if (!full.startsWith(this.exportsDir + path.sep)) {
      throw new ApiError("INVALID_PATH", "Export path outside root directory", HttpStatus.BAD_REQUEST);
    }
    return full;
  }

  async generateReportExport(
    claims: AccessTokenClaims,
    input: { reportType: ReportType; format: ExportFormat; locale: "en" | "bn"; from: string; to: string },
  ): Promise<ExportJobRecord> {
    const job = await this.opsStore.createExportJob({
      tenantId: claims.tenantId,
      requestedBy: claims.sub,
      reportType: input.reportType,
      format: input.format,
      locale: input.locale,
      status: "running",
      fileName: null,
      contentType: null,
      error: null,
      fromIso: input.from,
      toIso: input.to,
      expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
    });

    try {
      fs.mkdirSync(this.exportsDir, { recursive: true });
      const labels = LABELS[input.locale];
      const scope = await this.fleet.resolveScope(claims);
      const vehicles = await this.dataStore.listVehicles(scope.tenantIds, scope.allowedVehicleIds);
      const alerts = await this.opsStore.listAlerts(scope.tenantIds, { limit: 500 });

      let fileName = "";
      let contentType = "";

      if (input.format === "xlsx") {
        fileName = `report-${job.id}.xlsx`;
        contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        const wb = new ExcelJS.Workbook();
        wb.creator = "Pathik Track";
        const sheet = wb.addWorksheet(labels[input.reportType].slice(0, 31));

        if (input.reportType === "alerts") {
          sheet.addRow([labels.time, labels.type, labels.severity, labels.coords]);
          for (const a of alerts) {
            const link = a.lat !== null && a.lng !== null ? buildMapLinks(a.lat, a.lng).osmUrl : "";
            sheet.addRow([formatDhakaBst(a.deviceTime), a.type, a.severity, link]);
          }
        } else {
          sheet.addRow([labels.vehicle, labels.start, labels.end, labels.distanceKm, labels.maxSpeed, labels.idleMin, labels.coords]);
          for (const v of vehicles) {
            const trips = await this.dataStore.listTrips(v.id, input.from, input.to);
            for (const t of trips) {
              sheet.addRow([
                v.name,
                formatDhakaBst(t.startTime),
                formatDhakaBst(t.endTime),
                Number((t.distanceM / 1000).toFixed(2)),
                t.maxSpeedKph,
                Math.round(t.idleSec / 60),
                buildMapLinks(t.endLat, t.endLng).osmUrl,
              ]);
            }
          }
        }
        await wb.xlsx.writeFile(this.resolveSafeExportPath(fileName));
      } else {
        // Bangla-safe UTF-8 print-to-PDF HTML report (avoids pdfkit/pdfmake conjunct corruption
        // and avoids downloading a ~150 MB Chromium binary automatically).
        fileName = `report-${job.id}.html`;
        contentType = "text/html; charset=utf-8";
        const rowsHtml: string[] = [];
        if (input.reportType === "alerts") {
          for (const a of alerts) {
            const link = a.lat !== null && a.lng !== null ? buildMapLinks(a.lat, a.lng).osmUrl : "";
            rowsHtml.push(
              `<tr><td>${escapeHtml(formatDhakaBst(a.deviceTime))}</td><td>${escapeHtml(a.type)}</td><td>${escapeHtml(a.severity)}</td><td>${link ? `<a href="${escapeHtml(link)}">${a.lat!.toFixed(5)}, ${a.lng!.toFixed(5)}</a>` : "-"}</td></tr>`,
            );
          }
        } else {
          for (const v of vehicles) {
            const trips = await this.dataStore.listTrips(v.id, input.from, input.to);
            for (const t of trips) {
              const link = buildMapLinks(t.endLat, t.endLng).osmUrl;
              rowsHtml.push(
                `<tr><td>${escapeHtml(v.name)}</td><td>${escapeHtml(formatDhakaBst(t.startTime))}</td><td>${escapeHtml(formatDhakaBst(t.endTime))}</td><td>${(t.distanceM / 1000).toFixed(2)}</td><td>${t.maxSpeedKph}</td><td>${Math.round(t.idleSec / 60)}</td><td><a href="${escapeHtml(link)}">${t.endLat.toFixed(5)}, ${t.endLng.toFixed(5)}</a></td></tr>`,
              );
            }
          }
        }
        const headers =
          input.reportType === "alerts"
            ? `<th>${labels.time}</th><th>${labels.type}</th><th>${labels.severity}</th><th>${labels.coords}</th>`
            : `<th>${labels.vehicle}</th><th>${labels.start}</th><th>${labels.end}</th><th>${labels.distanceKm}</th><th>${labels.maxSpeed}</th><th>${labels.idleMin}</th><th>${labels.coords}</th>`;
        const html = `<!doctype html><html lang="${input.locale}"><head><meta charset="utf-8"><title>${escapeHtml(labels[input.reportType])}</title><style>body{font-family:"Noto Sans Bengali","Segoe UI",sans-serif;padding:24px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;font-size:13px}th{background:#f1f5f9}@media print{.no-print{display:none}}</style></head><body><h1>${escapeHtml(labels[input.reportType])}</h1><p>${escapeHtml(formatDhakaBst(input.from))} — ${escapeHtml(formatDhakaBst(input.to))}</p><button class="no-print" onclick="window.print()">Print / Save PDF</button><table><thead><tr>${headers}</tr></thead><tbody>${rowsHtml.join("")}</tbody></table></body></html>`;
        fs.writeFileSync(this.resolveSafeExportPath(fileName), html, "utf8");
      }

      return this.opsStore.updateExportJob(job.id, {
        status: "ready",
        fileName,
        contentType,
      });
    } catch (err) {
      return this.opsStore.updateExportJob(job.id, {
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
