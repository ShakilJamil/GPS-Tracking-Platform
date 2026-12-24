import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { type AuthedRequest, JwtAuthGuard } from "../auth.guard.js";
import { AuthService } from "../auth.service.js";
import { ApiError } from "../errors.js";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const RefreshSchema = z.object({
  refreshToken: z.string().min(10),
});

const StepUpSchema = z.object({
  vehicleId: z.string().uuid(),
  action: z.enum(["engine_cutoff", "engine_restore"]),
  method: z.enum(["password", "pin"]),
  secret: z.string().min(1),
});

const ResetConsumeSchema = z.object({
  resetToken: z.string().min(16),
  newPassword: z.string().min(10),
});

const DeleteAccountSchema = z.object({
  password: z.string().min(1),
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
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post("auth/login")
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(LoginSchema, body);
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    return this.auth.login(data.email, data.password, ip);
  }

  @Post("auth/refresh")
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() body: unknown) {
    const data = parseBody(RefreshSchema, body);
    return this.auth.refresh(data.refreshToken);
  }

  @Post("auth/logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Body() body: unknown) {
    const parsed = RefreshSchema.safeParse(body);
    await this.auth.logout(parsed.success ? parsed.data.refreshToken : undefined);
  }

  @Post("auth/step-up")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async stepUp(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(StepUpSchema, body);
    return this.auth.issueStepUpToken(req.user, data);
  }

  @Post("auth/password-reset/consume")
  @HttpCode(HttpStatus.NO_CONTENT)
  async consumeReset(@Body() body: unknown) {
    const data = parseBody(ResetConsumeSchema, body);
    await this.auth.consumePasswordReset(data.resetToken, data.newPassword);
  }

  @Delete("account")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAccount(@Body() body: unknown, @Req() req: AuthedRequest) {
    const data = parseBody(DeleteAccountSchema, body);
    await this.auth.deleteAccount(req.user, data.password);
  }
}
