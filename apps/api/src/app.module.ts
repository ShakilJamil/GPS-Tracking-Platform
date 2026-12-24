import { type DynamicModule, Module } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtAuthGuard, RolesGuard } from "./auth.guard.js";
import { API_CONFIG, AuthService, DATA_STORE, TOKEN_SERVICE } from "./auth.service.js";
import type {
  CommandEventBroadcaster,
  CommandStorePort,
  CommandTransportPort,
} from "./command-ports.js";
import {
  COMMAND_BROADCASTER,
  COMMAND_OPTIONS,
  COMMAND_STORE,
  COMMAND_TRANSPORT,
  CommandOrchestrator,
  type CommandOrchestratorOptions,
} from "./command.service.js";
import type { ApiConfig } from "./config.js";
import { AdminController } from "./controllers/admin.controller.js";
import { AuthController } from "./controllers/auth.controller.js";
import { CommandController } from "./controllers/command.controller.js";
import { FleetController } from "./controllers/fleet.controller.js";
import { FleetService } from "./fleet.service.js";
import type { ApiDataStore } from "./ports.js";
import { TokenService } from "./tokens.js";

const NOOP_CMD_STORE: CommandStorePort = {
  createCommand: async () => { throw new Error("CommandStore not configured"); },
  getCommandById: async () => null,
  getCommandByIdempotencyKey: async () => null,
  getActiveCutoffForDevice: async () => null,
  listQueuedCutoffsForDevice: async () => [],
  listCommandsForVehicle: async () => [],
  listDueQueuedCommands: async () => [],
  listDueSentCommands: async () => [],
  transitionCommand: async () => null,
  setDeviceRelayState: async () => {},
  getLiveStateByDeviceId: async () => null,
};

const NOOP_CMD_TRANSPORT: CommandTransportPort = {
  getPresenceNode: async () => null,
  dispatch: async () => { throw new Error("CommandTransport not configured"); },
};

@Module({})
export class AppModule {
  static register(deps: {
    config: ApiConfig;
    store: ApiDataStore;
    tokens?: TokenService;
    commandStore?: CommandStorePort;
    commandTransport?: CommandTransportPort;
    commandOptions?: CommandOrchestratorOptions;
    commandBroadcaster?: CommandEventBroadcaster;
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
      controllers: [AuthController, FleetController, AdminController, CommandController],
      providers: [
        Reflector,
        { provide: API_CONFIG, useValue: deps.config },
        { provide: DATA_STORE, useValue: deps.store },
        { provide: TOKEN_SERVICE, useValue: tokens },
        { provide: TokenService, useValue: tokens },
        { provide: COMMAND_STORE, useValue: deps.commandStore ?? NOOP_CMD_STORE },
        { provide: COMMAND_TRANSPORT, useValue: deps.commandTransport ?? NOOP_CMD_TRANSPORT },
        { provide: COMMAND_OPTIONS, useValue: deps.commandOptions ?? {} },
        { provide: COMMAND_BROADCASTER, useValue: deps.commandBroadcaster },
        JwtAuthGuard,
        RolesGuard,
        AuthService,
        FleetService,
        CommandOrchestrator,
      ],
      exports: [AuthService, FleetService, TokenService, CommandOrchestrator],
    };
  }
}
