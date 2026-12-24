import { type DynamicModule, Module } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtAuthGuard, RolesGuard } from "./auth.guard.js";
import { API_CONFIG, AuthService, DATA_STORE, TOKEN_SERVICE } from "./auth.service.js";
import type { ApiConfig } from "./config.js";
import { AdminController } from "./controllers/admin.controller.js";
import { AuthController } from "./controllers/auth.controller.js";
import { FleetController } from "./controllers/fleet.controller.js";
import { FleetService } from "./fleet.service.js";
import type { ApiDataStore } from "./ports.js";
import { TokenService } from "./tokens.js";

@Module({})
export class AppModule {
  static register(deps: {
    config: ApiConfig;
    store: ApiDataStore;
    tokens?: TokenService;
  }): DynamicModule {
    const tokens =
      deps.tokens ??
      new TokenService(
        deps.config.JWT_ACCESS_SECRET,
        deps.config.JWT_STEP_UP_SECRET,
        deps.config.JWT_ACCESS_TTL_S,
        deps.config.STEP_UP_TTL_S,
      );

    return {
      module: AppModule,
      controllers: [AuthController, FleetController, AdminController],
      providers: [
        Reflector,
        { provide: API_CONFIG, useValue: deps.config },
        { provide: DATA_STORE, useValue: deps.store },
        { provide: TOKEN_SERVICE, useValue: tokens },
        { provide: TokenService, useValue: tokens },
        JwtAuthGuard,
        RolesGuard,
        AuthService,
        FleetService,
      ],
      exports: [AuthService, FleetService, TokenService],
    };
  }
}
