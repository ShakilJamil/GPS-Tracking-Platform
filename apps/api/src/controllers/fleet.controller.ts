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
import { type AuthedRequest, JwtAuthGuard } from "../auth.guard.js";
import { API_CONFIG } from "../auth.service.js";
import type { ApiConfig } from "../config.js";
import { ApiError } from "../errors.js";
import { FleetService } from "../fleet.service.js";

const ClaimDeviceSchema = z.object({
  imei: z.string().regex(/^\d{15}$/),
  vehicleName: z.string().min(1).max(100).optional(),
  plateNo: z.string().max(40).optional(),
});

const CreateVehicleSchema = z.object({
  name: z.string().min(1).max(100),
  plateNo: z.string().max(40).nullable().optional(),
  vehicleType: z.string().max(40).optional(),
  overspeedLimitKph: z.number().min(10).max(250).nullable().optional(),
});

const AssignDeviceSchema = z.object({
  deviceId: z.string().uuid(),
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
export class FleetController {
  constructor(
    @Inject(FleetService) private readonly fleet: FleetService,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  @Get("health")
  health() {
    return {
      ok: true,
      mapStyleUrl: this.config.MAP_STYLE_URL,
      geocodingEnabled: false,
      smsOtpEnabled: false,
    };
  }

  @Post("devices/claim")
  @UseGuards(JwtAuthGuard)
  claimDevice(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(ClaimDeviceSchema, body);
    return this.fleet.claimDevice(req.user, data);
  }

  @Get("devices")
  @UseGuards(JwtAuthGuard)
  listDevices(@Req() req: AuthedRequest) {
    return this.fleet.listDevices(req.user);
  }

  @Get("sims")
  @UseGuards(JwtAuthGuard)
  listSims(@Req() req: AuthedRequest) {
    return this.fleet.listSims(req.user);
  }

  @Get("vehicles")
  @UseGuards(JwtAuthGuard)
  listVehicles(@Req() req: AuthedRequest) {
    return this.fleet.listVehicles(req.user);
  }

  @Post("vehicles")
  @UseGuards(JwtAuthGuard)
  createVehicle(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(CreateVehicleSchema, body);
    return this.fleet.createVehicle(req.user, data);
  }

  @Get("vehicles/live")
  @UseGuards(JwtAuthGuard)
  listLive(@Req() req: AuthedRequest) {
    return this.fleet.listLiveVehicles(req.user);
  }

  @Get("vehicles/:id")
  @UseGuards(JwtAuthGuard)
  getVehicle(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.fleet.getVehicleForCaller(req.user, id);
  }

  @Patch("vehicles/:id/device")
  @UseGuards(JwtAuthGuard)
  assignDevice(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(AssignDeviceSchema, body);
    return this.fleet.assignDeviceToVehicle(req.user, id, data.deviceId);
  }

  @Get("vehicles/:id/positions")
  @UseGuards(JwtAuthGuard)
  getPositions(
    @Param("id") id: string,
    @Query("from") from: string,
    @Query("to") to: string,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    if (!from || !to) {
      throw new ApiError("INVALID_RANGE", "Query parameters from and to (UTC ISO) are required", HttpStatus.BAD_REQUEST);
    }
    return this.fleet.getVehiclePositions(req.user, id, {
      from,
      to,
      cursor: cursor ?? null,
      limit: limit ? Number(limit) : 200,
    });
  }

  @Get("vehicles/:id/trips")
  @UseGuards(JwtAuthGuard)
  getTrips(
    @Param("id") id: string,
    @Query("from") from: string,
    @Query("to") to: string,
    @Req() req: AuthedRequest,
  ) {
    if (!from || !to) {
      throw new ApiError("INVALID_RANGE", "Query parameters from and to (UTC ISO) are required", HttpStatus.BAD_REQUEST);
    }
    return this.fleet.getVehicleTrips(req.user, id, from, to);
  }
}
