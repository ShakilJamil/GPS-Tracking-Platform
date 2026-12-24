import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { type AuthedRequest, JwtAuthGuard, Roles, RolesGuard } from "../auth.guard.js";
import { AuthService, DATA_STORE } from "../auth.service.js";
import { hashSecret } from "../crypto.js";
import { ApiError } from "../errors.js";
import { FleetService } from "../fleet.service.js";
import type { ApiDataStore } from "../ports.js";

const CreateTenantSchema = z.object({
  name: z.string().min(2).max(120),
  type: z.enum(["reseller", "fleet"]),
  maxDevices: z.number().int().min(1).max(100_000).optional(),
  locale: z.enum(["en", "bn"]).optional(),
  parentId: z.string().uuid().nullable().optional(),
});

const CreateCustomerSchema = z.object({
  companyName: z.string().min(2).max(120),
  type: z.enum(["fleet", "reseller"]).default("fleet"),
  maxDevices: z.number().int().min(1).max(100_000).optional(),
  locale: z.enum(["en", "bn"]).optional(),
  ownerName: z.string().min(2).max(120),
  ownerEmail: z.string().email(),
  ownerPassword: z.string().min(10).max(200),
  ownerPhone: z.string().max(30).nullable().optional(),
});

const ImportDeviceSchema = z.object({
  imei: z.string().regex(/^\d{15}$/),
  protocol: z.string().min(1).max(40),
  model: z.string().max(60).optional(),
  firmware: z.string().max(60).optional(),
  tenantId: z.string().uuid().nullable().optional(),
});

const UpdateDeviceSchema = z.object({
  status: z.enum(["stock", "active", "suspended", "retired"]).optional(),
  simId: z.string().uuid().nullable().optional(),
  cutoffSpeedLimitKph: z.number().min(0).max(50).optional(),
});

const CreateSimSchema = z.object({
  tenantId: z.string().uuid().optional(),
  msisdn: z.string().min(6).max(20),
  iccid: z.string().max(30).nullable().optional(),
  carrier: z.enum(["GP", "Robi", "BL", "Teletalk", "Other"]),
  apn: z.string().max(60).nullable().optional(),
  planExpiry: z.string().datetime({ offset: true }).nullable().optional(),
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
    @Inject(DATA_STORE) private readonly store: ApiDataStore,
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

  @Post("customers")
  async createCustomer(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(CreateCustomerSchema, body);
    const existing = await this.store.getUserByEmail(data.ownerEmail.trim().toLowerCase());
    if (existing) {
      throw new ApiError("EMAIL_EXISTS", "A user with this email already exists", HttpStatus.CONFLICT);
    }
    const tenant = await this.fleet.createTenant(req.user, {
      name: data.companyName.trim(),
      type: data.type ?? "fleet",
      maxDevices: data.maxDevices ?? 50,
      locale: data.locale ?? "en",
    });
    const role = tenant.type === "reseller" ? "reseller" : "fleet_owner";
    const owner = await this.store.createUser({
      tenantId: tenant.id,
      role,
      name: data.ownerName.trim(),
      email: data.ownerEmail.trim().toLowerCase(),
      passwordHash: await hashSecret(data.ownerPassword),
      phone: data.ownerPhone ?? null,
      pinHash: null,
      locale: data.locale ?? "en",
    });
    await this.store.appendAuditLog({
      tenantId: tenant.id,
      actorId: req.user.sub,
      action: "customer.created",
      targetType: "tenant",
      targetId: tenant.id,
      metadata: { ownerId: owner.id, ownerEmail: owner.email, type: tenant.type },
    });
    return {
      tenant,
      owner: {
        id: owner.id,
        name: owner.name,
        email: owner.email,
        role: owner.role,
        phone: owner.phone,
      },
    };
  }

  @Post("devices")
  importDevice(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(ImportDeviceSchema, body);
    return this.fleet.importDevice(req.user, data);
  }

  @Patch("devices/:id")
  async updateDevice(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(UpdateDeviceSchema, body);
    const scope = await this.fleet.resolveScope(req.user);
    const device = await this.store.getDeviceById(id);
    if (!device || (scope.tenantIds !== null && device.tenantId !== null && !scope.tenantIds.includes(device.tenantId))) {
      throw new ApiError("NOT_FOUND", "Device not found", HttpStatus.NOT_FOUND);
    }
    return this.store.updateDevice(id, data);
  }

  @Post("sims")
  async createSim(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(CreateSimSchema, body);
    const tenantId = data.tenantId ?? req.user.tenantId;
    const scope = await this.fleet.resolveScope(req.user);
    if (scope.tenantIds !== null && !scope.tenantIds.includes(tenantId)) {
      throw new ApiError("FORBIDDEN", "Tenant outside scope", HttpStatus.FORBIDDEN);
    }
    return this.store.createSim({
      tenantId,
      msisdn: data.msisdn,
      iccid: data.iccid ?? null,
      carrier: data.carrier,
      apn: data.apn ?? null,
      planExpiry: data.planExpiry ?? null,
      status: "stock",
    });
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
