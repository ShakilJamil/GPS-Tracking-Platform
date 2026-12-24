import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { type AuthedRequest, JwtAuthGuard } from "../auth.guard.js";
import { CommandOrchestrator } from "../command.service.js";
import { ApiError } from "../errors.js";

const CutoffBodySchema = z.object({
  confirmed: z.boolean(),
  queueIfUnsafe: z.boolean().optional(),
  ttlSeconds: z.number().int().min(10).max(300).optional(),
});

const RestoreBodySchema = z.object({
  confirmed: z.boolean(),
});

@Controller("api/v1")
@UseGuards(JwtAuthGuard)
export class CommandController {
  constructor(
    @Inject(CommandOrchestrator) private readonly commands: CommandOrchestrator,
  ) {}

  @Post("vehicles/:id/commands/engine-cutoff")
  @HttpCode(HttpStatus.ACCEPTED)
  async engineCutoff(
    @Param("id") vehicleId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-step-up-token") stepUpToken: string | undefined,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const parsed = CutoffBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_ERROR", "Invalid cut-off payload", HttpStatus.BAD_REQUEST, {
        issues: parsed.error.issues,
      });
    }
    return this.commands.requestEngineCutoff(req.user, vehicleId, {
      idempotencyKey: idempotencyKey ?? "",
      stepUpToken: stepUpToken ?? "",
      confirmed: parsed.data.confirmed,
      queueIfUnsafe: parsed.data.queueIfUnsafe ?? false,
      ttlSeconds: parsed.data.ttlSeconds,
    });
  }

  @Post("vehicles/:id/commands/engine-restore")
  @HttpCode(HttpStatus.ACCEPTED)
  async engineRestore(
    @Param("id") vehicleId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-step-up-token") stepUpToken: string | undefined,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const parsed = RestoreBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_ERROR", "Invalid restore payload", HttpStatus.BAD_REQUEST, {
        issues: parsed.error.issues,
      });
    }
    return this.commands.requestEngineRestore(req.user, vehicleId, {
      idempotencyKey: idempotencyKey ?? "",
      stepUpToken: stepUpToken ?? "",
      confirmed: parsed.data.confirmed,
    });
  }

  @Get("commands/:id")
  getCommand(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.commands.getCommand(req.user, id);
  }

  @Get("vehicles/:id/commands")
  listVehicleCommands(
    @Param("id") vehicleId: string,
    @Query("limit") limit: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    return this.commands.listVehicleCommands(req.user, vehicleId, limit ? Number(limit) : 50);
  }
}
