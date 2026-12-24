import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { TOKEN_SERVICE } from "./auth.service.js";
import { ApiError } from "./errors.js";
import type { AccessTokenClaims, TokenService, UserRole } from "./tokens.js";

export const ROLES_KEY = "roles";
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export interface AuthedRequest extends Request {
  user: AccessTokenClaims;
  requestId?: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(TOKEN_SERVICE) private readonly tokens: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      throw new ApiError("AUTH_MISSING", "Missing bearer token", HttpStatus.UNAUTHORIZED);
    }
    const token = header.slice("Bearer ".length).trim();
    const claims = await this.tokens.verifyAccessToken(token);
    if (!claims) {
      throw new ApiError("AUTH_INVALID", "Invalid or expired access token", HttpStatus.UNAUTHORIZED);
    }
    req.user = claims;
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required || required.length === 0) return true;
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user || !required.includes(req.user.role)) {
      throw new ApiError("FORBIDDEN", "Insufficient role", HttpStatus.FORBIDDEN);
    }
    return true;
  }
}
