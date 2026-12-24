import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { type AuthedRequest, JwtAuthGuard, Roles, RolesGuard } from "../auth.guard.js";
import { AuthService } from "../auth.service.js";
import { ApiError } from "../errors.js";
import { FleetService } from "../fleet.service.js";

const CreateTenantSchema = z.object({
  name: z.string().min(2).max(120),
  type: z.enum(["reseller", "fleet"]),
  maxDevices: z.number().int().min(1).max(100_000).optional(),
  locale: z.enum(["en", "bn"]).optional(),
  parentId: z.string().uuid().nullable().optional(),
});

const ImportDeviceSchema = z.object({
  imei: z.string().regex(/^\d{15}$/),
  protocol: z.string().min(1).max(40),
  model: z.string().max(60).optional(),
  firmware: z.string().max(60).optional(),
  tenantId: z.string().uuid().nullable().optional(),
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

@Controller("api/v1/admin")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "reseller")
export class AdminController {
  constructor(
    @Inject(FleetService) private readonly fleet: FleetService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get("tenants")
  listTenants(@Req() req: AuthedRequest) {
    return this.fleet.listTenants(req.user);
  }

  @Post("tenants")
  createTenant(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(CreateTenantSchema, body);
    return this.fleet.createTenant(req.user, data);
  }

  @Post("devices")
  importDevice(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(ImportDeviceSchema, body);
    return this.fleet.importDevice(req.user, data);
  }

  @Post("users/:id/password-reset")
  issuePasswordReset(@Param("id") userId: string, @Req() req: AuthedRequest) {
    return this.auth.createAdminPasswordResetToken(req.user, userId);
  }

  @Get("audit-logs")
  listAuditLogs(@Query("limit") limit: string | undefined, @Req() req: AuthedRequest) {
    return this.fleet.listAuditLogs(req.user, limit ? Number(limit) : 100);
  }
}
