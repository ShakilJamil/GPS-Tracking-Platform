import fs from "node:fs";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { type AuthedRequest, JwtAuthGuard, Roles, RolesGuard } from "../auth.guard.js";
import { ApiError } from "../errors.js";
import type { AlertType } from "../ops-ports.js";
import { OpsService } from "../ops.service.js";

const CreateGeofenceSchema = z.object({
  name: z.string().min(1).max(100),
  shapeType: z.enum(["circle", "polygon"]),
  centerLat: z.number().min(-90).max(90).optional(),
  centerLng: z.number().min(-180).max(180).optional(),
  radiusM: z.number().positive().max(100_000).optional(),
  polygon: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(3).optional(),
  vehicleIds: z.array(z.string().uuid()).optional(),
  alertOnEnter: z.boolean().optional(),
  alertOnExit: z.boolean().optional(),
});

const AlertRuleSchema = z.object({
  vehicleId: z.string().uuid().nullable().optional(),
  type: z.enum([
    "ignition_on",
    "ignition_off",
    "overspeed",
    "geofence_enter",
    "geofence_exit",
    "power_cut",
    "low_battery",
    "sos",
    "offline",
  ]),
  enabled: z.boolean(),
  threshold: z.record(z.union([z.number(), z.boolean()])).optional(),
});

const ExportSchema = z.object({
  reportType: z.enum(["trips", "mileage", "idle", "alerts"]),
  format: z.enum(["xlsx", "pdf"]),
  locale: z.enum(["en", "bn"]).default("en"),
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
});

const CreateSubSchema = z.object({
  tenantId: z.string().uuid(),
  vehicleId: z.string().uuid().nullable().optional(),
  planCode: z.string().min(1).max(40),
  startsAt: z.string().datetime({ offset: true }),
  expiresAt: z.string().datetime({ offset: true }),
});

const UpdateSubSchema = z.object({
  planCode: z.string().min(1).max(40).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  status: z.enum(["active", "expired", "suspended"]).optional(),
});

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const res = schema.safeParse(body);
  if (!res.success) {
    throw new ApiError("VALIDATION_ERROR", "Invalid request body", HttpStatus.BAD_REQUEST, {
      issues: res.error.issues,
    });
  }
  return res.data;
}

@Controller("api/v1")
@UseGuards(JwtAuthGuard)
export class OpsController {
  constructor(@Inject(OpsService) private readonly ops: OpsService) {}

  @Get("geofences")
  listGeofences(@Req() req: AuthedRequest) {
    return this.ops.listGeofences(req.user);
  }

  @Post("geofences")
  createGeofence(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.ops.createGeofence(req.user, parseBody(CreateGeofenceSchema, body));
  }

  @Delete("geofences/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteGeofence(@Param("id") id: string, @Req() req: AuthedRequest) {
    await this.ops.deleteGeofence(req.user, id);
  }

  @Get("alert-rules")
  listAlertRules(@Req() req: AuthedRequest) {
    return this.ops.listAlertRules(req.user);
  }

  @Patch("alert-rules")
  upsertAlertRule(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.ops.upsertAlertRule(req.user, parseBody(AlertRuleSchema, body));
  }

  @Get("alerts")
  listAlerts(
    @Query("type") type: AlertType | undefined,
    @Query("unackedOnly") unackedOnly: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    return this.ops.listAlerts(req.user, {
      type,
      unackedOnly: unackedOnly === "true",
      limit: limit ? Number(limit) : 100,
    });
  }

  @Post("alerts/:id/ack")
  ackAlert(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.ops.acknowledgeAlert(req.user, id);
  }

  @Post("reports/exports")
  createExport(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(ExportSchema, body);
    return this.ops.generateReportExport(req.user, {
      ...data,
      locale: data.locale ?? "en",
    });
  }

  @Get("reports/exports")
  listExports(@Req() req: AuthedRequest) {
    return this.ops.listExports(req.user);
  }

  @Get("reports/exports/:id")
  getExport(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.ops.getExportForCaller(req.user, id);
  }

  @Get("reports/exports/:id/download")
  async downloadExport(@Param("id") id: string, @Req() req: AuthedRequest, @Res() res: Response) {
    const job = await this.ops.getExportForCaller(req.user, id);
    if (job.status !== "ready" || !job.fileName) {
      throw new ApiError("EXPORT_NOT_READY", "Export file is not ready", HttpStatus.NOT_FOUND);
    }
    const fullPath = this.ops.resolveSafeExportPath(job.fileName);
    if (!fs.existsSync(fullPath)) {
      throw new ApiError("NOT_FOUND", "Export file missing on disk", HttpStatus.NOT_FOUND);
    }
    res.setHeader("content-type", job.contentType ?? "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="${job.fileName}"`);
    res.sendFile(fullPath);
  }

  @Get("admin/subscriptions")
  @UseGuards(RolesGuard)
  @Roles("super_admin", "reseller")
  listSubscriptions(@Req() req: AuthedRequest) {
    return this.ops.listSubscriptions(req.user);
  }

  @Post("admin/subscriptions")
  @UseGuards(RolesGuard)
  @Roles("super_admin", "reseller")
  createSubscription(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.ops.createSubscription(req.user, parseBody(CreateSubSchema, body));
  }

  @Patch("admin/subscriptions/:id")
  @UseGuards(RolesGuard)
  @Roles("super_admin", "reseller")
  updateSubscription(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.ops.updateSubscription(req.user, id, parseBody(UpdateSubSchema, body));
  }
}
