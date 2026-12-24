import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { ApiConfig } from "./config.js";
import { generateOpaqueToken, hashSecret, sha256Hex, verifySecret } from "./crypto.js";
import { ApiError } from "./errors.js";
import type { ApiDataStore, UserRecord } from "./ports.js";
import { SlidingWindowLimiter } from "./rate-limit.js";
import type { AccessTokenClaims, TokenService } from "./tokens.js";

export const API_CONFIG = Symbol("API_CONFIG");
export const DATA_STORE = Symbol("DATA_STORE");
export const TOKEN_SERVICE = Symbol("TOKEN_SERVICE");

// Valid Argon2id hash generated lazily for constant-time dummy verification on unknown email.
let cachedDummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!cachedDummyHash) cachedDummyHash = hashSecret("dummy-password-never-matches");
  return cachedDummyHash;
}

export interface AuthTokensResponse {
  accessToken: string;
  accessTokenExpiresAt: string;
  expiresInS: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: {
    id: string;
    tenantId: string;
    role: UserRecord["role"];
    name: string;
    email: string;
    locale: "en" | "bn";
  };
}

@Injectable()
export class AuthService {
  private readonly loginLimiter = new SlidingWindowLimiter(15, 60_000);
  private readonly stepUpLimiter = new SlidingWindowLimiter(10, 60_000);

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DATA_STORE) private readonly store: ApiDataStore,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) {}

  async login(
    emailInput: string,
    password: string,
    ip: string,
  ): Promise<AuthTokensResponse> {
    const email = emailInput.trim().toLowerCase();
    if (!this.loginLimiter.allow(`${ip}:${email}`)) {
      throw new ApiError("RATE_LIMITED", "Too many login attempts", HttpStatus.TOO_MANY_REQUESTS);
    }

    const user = await this.store.getUserByEmail(email);
    if (!user || user.isDeleted) {
      await verifySecret(await getDummyHash(), password);
      throw new ApiError("INVALID_CREDENTIALS", "Invalid email or password", HttpStatus.UNAUTHORIZED);
    }

    if (user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
      throw new ApiError("ACCOUNT_LOCKED", "Account temporarily locked due to failed logins", 423 as HttpStatus, {
        lockedUntil: user.lockedUntil,
      });
    }

    const valid = await verifySecret(user.passwordHash, password);
    if (!valid) {
      const nextFails = user.failedLoginAttempts + 1;
      const lockedUntil =
        nextFails >= this.config.MAX_FAILED_LOGINS
          ? new Date(Date.now() + this.config.LOGIN_LOCKOUT_MS).toISOString()
          : null;
      await this.store.updateUserLoginFailure(user.id, nextFails, lockedUntil);
      await this.store.appendAuditLog({
        tenantId: user.tenantId,
        actorId: user.id,
        action: "auth.login_failed",
        targetType: "user",
        targetId: user.id,
        metadata: { ip, failedAttempts: nextFails, locked: lockedUntil !== null },
      });
      throw new ApiError("INVALID_CREDENTIALS", "Invalid email or password", HttpStatus.UNAUTHORIZED);
    }

    await this.store.resetUserLoginFailures(user.id);
    const issued = await this.issueSessionTokens(user);
    await this.store.appendAuditLog({
      tenantId: user.tenantId,
      actorId: user.id,
      action: "auth.login",
      targetType: "user",
      targetId: user.id,
      metadata: { ip },
    });
    return issued;
  }

  async refresh(rawRefreshToken: string): Promise<AuthTokensResponse> {
    const tokenHash = sha256Hex(rawRefreshToken);
    const record = await this.store.getRefreshTokenByHash(tokenHash);
    if (!record) {
      throw new ApiError("REFRESH_INVALID", "Invalid refresh token", HttpStatus.UNAUTHORIZED);
    }

    const nowIso = new Date().toISOString();
    // Reuse detection: revoked token presented again -> revoke entire family!
    if (record.revokedAt !== null) {
      await this.store.revokeRefreshFamily(record.familyId, nowIso);
      await this.store.appendAuditLog({
        tenantId: null,
        actorId: record.userId,
        action: "auth.refresh_reuse_detected",
        targetType: "refresh_family",
        targetId: record.familyId,
        metadata: {},
      });
      throw new ApiError("REFRESH_REUSED", "Refresh token reuse detected; session revoked", HttpStatus.UNAUTHORIZED);
    }

    if (Date.parse(record.expiresAt) <= Date.now()) {
      await this.store.revokeRefreshToken(record.id, nowIso);
      throw new ApiError("REFRESH_EXPIRED", "Refresh token expired", HttpStatus.UNAUTHORIZED);
    }

    const user = await this.store.getUserById(record.userId);
    if (!user || user.isDeleted) {
      await this.store.revokeRefreshFamily(record.familyId, nowIso);
      throw new ApiError("AUTH_INVALID", "Account no longer active", HttpStatus.UNAUTHORIZED);
    }

    await this.store.revokeRefreshToken(record.id, nowIso);
    return this.issueSessionTokens(user, record.familyId);
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const record = await this.store.getRefreshTokenByHash(sha256Hex(rawRefreshToken));
    if (record) {
      await this.store.revokeRefreshFamily(record.familyId, new Date().toISOString());
    }
  }

  async issueStepUpToken(
    claims: AccessTokenClaims,
    input: {
      vehicleId: string;
      action: "engine_cutoff" | "engine_restore";
      method: "password" | "pin";
      secret: string;
    },
  ): Promise<{ stepUpToken: string; expiresAt: string }> {
    if (!this.stepUpLimiter.allow(`${claims.sub}:stepup`)) {
      throw new ApiError("RATE_LIMITED", "Too many step-up attempts", HttpStatus.TOO_MANY_REQUESTS);
    }

    const user = await this.store.getUserById(claims.sub);
    if (!user || user.isDeleted) {
      throw new ApiError("AUTH_INVALID", "Account inactive", HttpStatus.UNAUTHORIZED);
    }

    const hashToCheck = input.method === "pin" ? user.pinHash : user.passwordHash;
    if (!hashToCheck) {
      throw new ApiError("PIN_NOT_CONFIGURED", "PIN is not configured for this user", HttpStatus.BAD_REQUEST);
    }

    const ok = await verifySecret(hashToCheck, input.secret);
    if (!ok) {
      await this.store.appendAuditLog({
        tenantId: user.tenantId,
        actorId: user.id,
        action: "auth.step_up_failed",
        targetType: "vehicle",
        targetId: input.vehicleId,
        metadata: { action: input.action, method: input.method },
      });
      throw new ApiError("STEP_UP_INVALID", "Re-authentication failed", HttpStatus.UNAUTHORIZED);
    }

    const signed = await this.tokens.signStepUpToken({
      userId: user.id,
      tenantId: user.tenantId,
      vehicleId: input.vehicleId,
      action: input.action,
    });
    await this.store.appendAuditLog({
      tenantId: user.tenantId,
      actorId: user.id,
      action: "auth.step_up_issued",
      targetType: "vehicle",
      targetId: input.vehicleId,
      metadata: { action: input.action, method: input.method },
    });
    return signed;
  }

  /**
   * Admin-issued one-time password reset token (zero external email/SMS service).
   */
  async createAdminPasswordResetToken(
    actor: AccessTokenClaims,
    targetUserId: string,
    ttlMinutes = 60,
  ): Promise<{ resetToken: string; expiresAt: string }> {
    const target = await this.store.getUserById(targetUserId);
    if (!target || target.isDeleted) {
      throw new ApiError("NOT_FOUND", "User not found", HttpStatus.NOT_FOUND);
    }
    if (actor.role !== "super_admin") {
      if (actor.role === "reseller") {
        const children = await this.store.listChildTenantIds(actor.tenantId);
        if (target.tenantId !== actor.tenantId && !children.includes(target.tenantId)) {
          throw new ApiError("FORBIDDEN", "Cannot reset user outside reseller scope", HttpStatus.FORBIDDEN);
        }
      } else {
        throw new ApiError("FORBIDDEN", "Only super_admin or reseller can issue reset tokens", HttpStatus.FORBIDDEN);
      }
    }

    const resetToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
    await this.store.createPasswordResetToken({
      userId: target.id,
      tokenHash: sha256Hex(resetToken),
      issuedBy: actor.sub,
      expiresAt,
    });
    await this.store.appendAuditLog({
      tenantId: target.tenantId,
      actorId: actor.sub,
      action: "auth.password_reset_issued",
      targetType: "user",
      targetId: target.id,
      metadata: { expiresAt },
    });
    return { resetToken, expiresAt };
  }

  async consumePasswordReset(resetToken: string, newPassword: string): Promise<void> {
    if (newPassword.length < 10) {
      throw new ApiError("WEAK_PASSWORD", "Password must be at least 10 characters", HttpStatus.BAD_REQUEST);
    }
    const record = await this.store.getPasswordResetTokenByHash(sha256Hex(resetToken));
    if (!record || record.consumedAt !== null || Date.parse(record.expiresAt) <= Date.now()) {
      throw new ApiError("RESET_TOKEN_INVALID", "Reset token invalid or expired", HttpStatus.BAD_REQUEST);
    }
    const nowIso = new Date().toISOString();
    await this.store.consumePasswordResetToken(record.id, nowIso);
    await this.store.updateUserPassword(record.userId, await hashSecret(newPassword));
    await this.store.revokeAllUserRefreshTokens(record.userId, nowIso);
    await this.store.resetUserLoginFailures(record.userId);
    await this.store.appendAuditLog({
      tenantId: null,
      actorId: record.userId,
      action: "auth.password_reset_consumed",
      targetType: "user",
      targetId: record.userId,
      metadata: {},
    });
  }

  async deleteAccount(claims: AccessTokenClaims, password: string): Promise<void> {
    const user = await this.store.getUserById(claims.sub);
    if (!user || user.isDeleted) {
      throw new ApiError("NOT_FOUND", "User not found", HttpStatus.NOT_FOUND);
    }
    const ok = await verifySecret(user.passwordHash, password);
    if (!ok) {
      throw new ApiError("INVALID_CREDENTIALS", "Password confirmation failed", HttpStatus.UNAUTHORIZED);
    }
    const nowIso = new Date().toISOString();
    await this.store.revokeAllUserRefreshTokens(user.id, nowIso);
    await this.store.anonymizeAndDeleteUser(user.id, nowIso);
    await this.store.appendAuditLog({
      tenantId: user.tenantId,
      actorId: null,
      action: "account.deleted",
      targetType: "user",
      targetId: user.id,
      metadata: { anonymized: true },
    });
  }

  private async issueSessionTokens(
    user: UserRecord,
    existingFamilyId?: string,
  ): Promise<AuthTokensResponse> {
    const access = await this.tokens.signAccessToken({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
    });
    const refreshToken = generateOpaqueToken(32);
    const refreshTokenExpiresAt = new Date(
      Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
    ).toISOString();
    const familyId = existingFamilyId ?? crypto.randomUUID();
    await this.store.createRefreshToken({
      userId: user.id,
      familyId,
      tokenHash: sha256Hex(refreshToken),
      expiresAt: refreshTokenExpiresAt,
    });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      expiresInS: access.expiresInS,
      refreshToken,
      refreshTokenExpiresAt,
      user: {
        id: user.id,
        tenantId: user.tenantId,
        role: user.role,
        name: user.name,
        email: user.email,
        locale: user.locale,
      },
    };
  }
}
