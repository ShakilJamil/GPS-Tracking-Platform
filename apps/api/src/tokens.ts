import { jwtVerify, SignJWT } from "jose";

export type UserRole = "super_admin" | "reseller" | "fleet_owner" | "sub_user";

export interface AccessTokenClaims {
  sub: string; // userId
  tenantId: string;
  role: UserRole;
  email: string;
  exp: number;
  iat: number;
}

export interface StepUpClaims {
  sub: string; // userId
  tenantId: string;
  vehicleId: string;
  action: "engine_cutoff" | "engine_restore";
  exp: number;
}

export class TokenService {
  private readonly accessKey: Uint8Array;
  private readonly stepUpKey: Uint8Array;

  constructor(
    accessSecret: string,
    stepUpSecret: string,
    private readonly accessTtlS: number,
    private readonly stepUpTtlS: number,
  ) {
    this.accessKey = new TextEncoder().encode(accessSecret);
    this.stepUpKey = new TextEncoder().encode(stepUpSecret);
  }

  async signAccessToken(input: {
    userId: string;
    tenantId: string;
    role: UserRole;
    email: string;
  }): Promise<{ token: string; expiresAt: string; expiresInS: number }> {
    const nowSec = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      tenantId: input.tenantId,
      role: input.role,
      email: input.email,
      typ: "access",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(input.userId)
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + this.accessTtlS)
      .sign(this.accessKey);
    return {
      token,
      expiresAt: new Date((nowSec + this.accessTtlS) * 1000).toISOString(),
      expiresInS: this.accessTtlS,
    };
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.accessKey, {
        algorithms: ["HS256"],
      });
      if (
        payload.typ !== "access" ||
        typeof payload.sub !== "string" ||
        typeof payload.tenantId !== "string" ||
        typeof payload.role !== "string" ||
        typeof payload.email !== "string" ||
        typeof payload.exp !== "number" ||
        typeof payload.iat !== "number"
      ) {
        return null;
      }
      return {
        sub: payload.sub,
        tenantId: payload.tenantId,
        role: payload.role as UserRole,
        email: payload.email,
        exp: payload.exp,
        iat: payload.iat,
      };
    } catch {
      return null;
    }
  }

  async signStepUpToken(input: {
    userId: string;
    tenantId: string;
    vehicleId: string;
    action: "engine_cutoff" | "engine_restore";
  }): Promise<{ stepUpToken: string; expiresAt: string }> {
    const nowSec = Math.floor(Date.now() / 1000);
    const stepUpToken = await new SignJWT({
      tenantId: input.tenantId,
      vehicleId: input.vehicleId,
      action: input.action,
      typ: "step_up",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(input.userId)
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + this.stepUpTtlS)
      .sign(this.stepUpKey);
    return {
      stepUpToken,
      expiresAt: new Date((nowSec + this.stepUpTtlS) * 1000).toISOString(),
    };
  }

  async verifyStepUpToken(token: string): Promise<StepUpClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.stepUpKey, {
        algorithms: ["HS256"],
      });
      if (
        payload.typ !== "step_up" ||
        typeof payload.sub !== "string" ||
        typeof payload.tenantId !== "string" ||
        typeof payload.vehicleId !== "string" ||
        (payload.action !== "engine_cutoff" && payload.action !== "engine_restore") ||
        typeof payload.exp !== "number"
      ) {
        return null;
      }
      return {
        sub: payload.sub,
        tenantId: payload.tenantId,
        vehicleId: payload.vehicleId,
        action: payload.action,
        exp: payload.exp,
      };
    } catch {
      return null;
    }
  }
}
