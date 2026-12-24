import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { type AuthedRequest, JwtAuthGuard, Roles, RolesGuard } from "../auth.guard.js";
import { ApiError } from "../errors.js";
import { Phase2Service } from "../phase2.service.js";

const ShareSchema = z.object({
  ttlMinutes: z.number().int().min(15).max(4320).optional(),
});

const ParkingSchema = z.object({
  armed: z.boolean(),
  radiusM: z.number().int().min(10).max(1000).optional(),
});

const ReminderSchema = z.object({
  vehicleId: z.string().uuid(),
  category: z.enum(["service", "oil", "tire", "fitness", "tax_token", "insurance", "route_permit", "other"]),
  title: z.string().min(1).max(120),
  dueDate: z.string().datetime({ offset: true }).nullable().optional(),
  dueOdometerM: z.number().int().min(0).nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
});

const PaymentSchema = z.object({
  tenantId: z.string().uuid(),
  subscriptionId: z.string().uuid().nullable().optional(),
  provider: z.enum(["manual_cash", "manual_bank", "bkash", "nagad"]),
  externalRef: z.string().max(120).nullable().optional(),
  amountBdt: z.number().positive(),
  notes: z.string().max(300).nullable().optional(),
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
export class Phase2Controller {
  constructor(@Inject(Phase2Service) private readonly p2: Phase2Service) {}

  // Public expiring share link lookup (NO auth, NO tenant PII)
  @Get("share/:token")
  resolvePublicShare(@Param("token") token: string) {
    return this.p2.resolvePublicShare(token);
  }

  @Post("vehicles/:id/share-links")
  @UseGuards(JwtAuthGuard)
  createShare(@Param("id") vehicleId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(ShareSchema, body ?? {});
    return this.p2.createShareLink(req.user, vehicleId, data.ttlMinutes);
  }

  @Get("share-links")
  @UseGuards(JwtAuthGuard)
  listShares(@Req() req: AuthedRequest) {
    return this.p2.listShareLinks(req.user);
  }

  @Delete("share-links/:id")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeShare(@Param("id") id: string, @Req() req: AuthedRequest) {
    await this.p2.revokeShareLink(req.user, id);
  }

  @Put("vehicles/:id/parking-mode")
  @UseGuards(JwtAuthGuard)
  setParking(@Param("id") vehicleId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.p2.setParkingMode(req.user, vehicleId, parseBody(ParkingSchema, body));
  }

  @Post("maintenance")
  @UseGuards(JwtAuthGuard)
  createReminder(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.p2.createReminder(req.user, parseBody(ReminderSchema, body));
  }

  @Get("maintenance")
  @UseGuards(JwtAuthGuard)
  listReminders(@Req() req: AuthedRequest) {
    return this.p2.listReminders(req.user);
  }

  @Post("maintenance/:id/complete")
  @UseGuards(JwtAuthGuard)
  completeReminder(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.p2.completeReminder(req.user, id);
  }

  @Get("vehicles/:id/driver-score")
  @UseGuards(JwtAuthGuard)
  getDriverScore(
    @Param("id") vehicleId: string,
    @Query("from") from: string,
    @Query("to") to: string,
    @Req() req: AuthedRequest,
  ) {
    if (!from || !to) {
      throw new ApiError("INVALID_RANGE", "from and to (UTC ISO) are required", HttpStatus.BAD_REQUEST);
    }
    return this.p2.getDriverScore(req.user, vehicleId, from, to);
  }

  @Post("admin/payments")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("super_admin", "reseller")
  recordPayment(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.p2.recordPayment(req.user, parseBody(PaymentSchema, body));
  }

  @Get("admin/payments")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("super_admin", "reseller")
  listPayments(@Req() req: AuthedRequest) {
    return this.p2.listPayments(req.user);
  }
}
