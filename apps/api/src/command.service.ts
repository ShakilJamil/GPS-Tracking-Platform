import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import type { CommandEvent } from "@gps/shared-types";
import { DATA_STORE, TOKEN_SERVICE } from "./auth.service.js";
import {
  evaluateCutoffSafety,
  isTerminalCommandState,
  type CommandEventBroadcaster,
  type CommandRecord,
  type CommandStorePort,
  type CommandTransportPort,
} from "./command-ports.js";
import { ApiError } from "./errors.js";
import type { ApiDataStore } from "./ports.js";
import type { AccessTokenClaims, TokenService } from "./tokens.js";

export const COMMAND_STORE = Symbol("COMMAND_STORE");
export const COMMAND_TRANSPORT = Symbol("COMMAND_TRANSPORT");
export const COMMAND_OPTIONS = Symbol("COMMAND_OPTIONS");
export const COMMAND_BROADCASTER = Symbol("COMMAND_BROADCASTER");

export interface CommandOrchestratorOptions {
  maxHdop?: number;
  defaultQueueTtlS?: number;
  maxQueueTtlS?: number;
  ackTimeoutS?: number;
  now?: () => number;
}

export interface RequestCutoffInput {
  idempotencyKey: string;
  stepUpToken: string;
  confirmed: boolean;
  queueIfUnsafe?: boolean;
  ttlSeconds?: number;
}

export interface RequestRestoreInput {
  idempotencyKey: string;
  stepUpToken: string;
  confirmed: boolean;
}

/**
 * Safety-critical Engine Cut-off & Restore Orchestrator.
 *
 * Enforces:
 * - explicit confirmation (`confirmed === true`)
 * - idempotency key (no duplicate send; conflict if reused across target/action)
 * - scoped 60 s step-up token bound to `(userId, tenantId, vehicleId, action)`
 * - strict ownership auth: `fleet_owner` or explicitly authorised `sub_user` only
 * - double safety check (request + pre-write TOCTOU) for cut-off only
 * - no blind retries; ACK timeout -> `expired` + `relay_state = unknown`
 * - restore bypasses speed/freshness gates and preempts queued cut-offs
 * - immutable audit log on every transition
 */
@Injectable()
export class CommandOrchestrator {
  private serialCounter = 1;
  private readonly maxHdop: number;
  private readonly defaultQueueTtlS: number;
  private readonly maxQueueTtlS: number;
  private readonly ackTimeoutS: number;
  private readonly nowFn: () => number;

  constructor(
    @Inject(DATA_STORE) private readonly dataStore: ApiDataStore,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(COMMAND_STORE) private readonly cmdStore: CommandStorePort,
    @Inject(COMMAND_TRANSPORT) private readonly transport: CommandTransportPort,
    @Optional() @Inject(COMMAND_OPTIONS) opts: CommandOrchestratorOptions = {},
    @Optional() @Inject(COMMAND_BROADCASTER) private readonly broadcaster?: CommandEventBroadcaster,
  ) {
    this.maxHdop = opts.maxHdop ?? 5.0;
    this.defaultQueueTtlS = opts.defaultQueueTtlS ?? 120;
    this.maxQueueTtlS = opts.maxQueueTtlS ?? 300;
    this.ackTimeoutS = opts.ackTimeoutS ?? 20;
    this.nowFn = opts.now ?? (() => Date.now());
  }

  private nextSerial(): number {
    this.serialCounter = (this.serialCounter % 65535) + 1;
    return this.serialCounter;
  }

  async requestEngineCutoff(
    claims: AccessTokenClaims,
    vehicleId: string,
    input: RequestCutoffInput,
  ): Promise<CommandRecord> {
    if (input.confirmed !== true) {
      throw new ApiError("CONFIRMATION_REQUIRED", "Explicit confirmation is required", HttpStatus.BAD_REQUEST);
    }
    const idempotencyKey = input.idempotencyKey?.trim();
    if (!idempotencyKey || idempotencyKey.length < 8) {
      throw new ApiError("IDEMPOTENCY_KEY_REQUIRED", "Valid Idempotency-Key header is required", HttpStatus.BAD_REQUEST);
    }

    // 1. Idempotency check BEFORE creating or dispatching anything.
    const existing = await this.cmdStore.getCommandByIdempotencyKey(idempotencyKey);
    if (existing) {
      if (
        existing.issuedBy !== claims.sub ||
        existing.vehicleId !== vehicleId ||
        existing.type !== "engine_cutoff"
      ) {
        throw new ApiError("IDEMPOTENCY_KEY_CONFLICT", "Idempotency-Key already used for a different command", HttpStatus.CONFLICT);
      }
      return existing;
    }

    // 2. Vehicle + strict owner / authorised sub-user check (reseller & super_admin excluded!).
    const { vehicle, device } = await this.authorizeVehicleCommand(claims, vehicleId, "engine_cutoff");

    // 3. Step-up token verification bound to user + tenant + vehicle + action.
    await this.verifyStepUp(input.stepUpToken, claims, vehicle.id, "engine_cutoff");

    // 4. Reject concurrent active cut-off on same device.
    const activeCutoff = await this.cmdStore.getActiveCutoffForDevice(device.id);
    if (activeCutoff) {
      throw new ApiError("CUTOFF_ALREADY_ACTIVE", "An engine cut-off command is already in flight for this device", HttpStatus.CONFLICT, {
        commandId: activeCutoff.id,
        state: activeCutoff.state,
      });
    }

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const ttlS = Math.min(Math.max(input.ttlSeconds ?? this.defaultQueueTtlS, 10), this.maxQueueTtlS);
    const expiresAt = new Date(nowMs + ttlS * 1000).toISOString();

    // 5. Safety gate #1 (at request time).
    const nodeId = await this.transport.getPresenceNode(device.imei);
    const live = await this.cmdStore.getLiveStateByDeviceId(device.id);
    const gate = evaluateCutoffSafety({
      live,
      speedLimitKph: device.cutoffSpeedLimitKph,
      freshnessLimitS: device.cutoffFreshnessS,
      hdopLimit: this.maxHdop,
      deviceOnline: nodeId !== null,
      nowMs,
    });

    if (!gate.ok) {
      if (!input.queueIfUnsafe) {
        const failed = await this.cmdStore.createCommand({
          idempotencyKey,
          tenantId: vehicle.tenantId,
          deviceId: device.id,
          vehicleId: vehicle.id,
          issuedBy: claims.sub,
          type: "engine_cutoff",
          state: "failed",
          expiresAt,
          requestedAt: nowIso,
          sentAt: null,
          ackAt: null,
          attemptCount: 0,
          precheckSnapshot: gate.snapshot,
          failureReason: gate.reason,
          deviceSerial: null,
          rawAckHex: null,
        });
        await this.audit(failed, claims.sub, "command.cutoff_refused", { reason: gate.reason, snapshot: gate.snapshot });
        this.broadcaster?.broadcast(failed.tenantId, failed);
        throw new ApiError(gate.reason, `Engine cut-off refused: ${gate.reason}`, HttpStatus.UNPROCESSABLE_ENTITY, {
          commandId: failed.id,
          snapshot: gate.snapshot,
        });
      }

      const queued = await this.cmdStore.createCommand({
        idempotencyKey,
        tenantId: vehicle.tenantId,
        deviceId: device.id,
        vehicleId: vehicle.id,
        issuedBy: claims.sub,
        type: "engine_cutoff",
        state: "queued",
        expiresAt,
        requestedAt: nowIso,
        sentAt: null,
        ackAt: null,
        attemptCount: 0,
        precheckSnapshot: gate.snapshot,
        failureReason: null,
        deviceSerial: null,
        rawAckHex: null,
      });
      await this.audit(queued, claims.sub, "command.cutoff_queued", { reason: gate.reason, snapshot: gate.snapshot, expiresAt });
      this.broadcaster?.broadcast(queued.tenantId, queued);
      return queued;
    }

    // 6. Create `requested`, then run TOCTOU safety gate #2 right before socket write.
    const requested = await this.cmdStore.createCommand({
      idempotencyKey,
      tenantId: vehicle.tenantId,
      deviceId: device.id,
      vehicleId: vehicle.id,
      issuedBy: claims.sub,
      type: "engine_cutoff",
      state: "requested",
      expiresAt,
      requestedAt: nowIso,
      sentAt: null,
      ackAt: null,
      attemptCount: 0,
      precheckSnapshot: gate.snapshot,
      failureReason: null,
      deviceSerial: null,
      rawAckHex: null,
    });
    await this.audit(requested, claims.sub, "command.cutoff_requested", { snapshot: gate.snapshot });

    return this.dispatchCutoffIfStillSafe(requested, device.imei, device.cutoffSpeedLimitKph, device.cutoffFreshnessS, claims.sub);
  }

  /**
   * Restore bypasses speed/freshness/HDOP gates and preempts any queued cut-off.
   */
  async requestEngineRestore(
    claims: AccessTokenClaims,
    vehicleId: string,
    input: RequestRestoreInput,
  ): Promise<CommandRecord> {
    if (input.confirmed !== true) {
      throw new ApiError("CONFIRMATION_REQUIRED", "Explicit confirmation is required", HttpStatus.BAD_REQUEST);
    }
    const idempotencyKey = input.idempotencyKey?.trim();
    if (!idempotencyKey || idempotencyKey.length < 8) {
      throw new ApiError("IDEMPOTENCY_KEY_REQUIRED", "Valid Idempotency-Key header is required", HttpStatus.BAD_REQUEST);
    }

    const existing = await this.cmdStore.getCommandByIdempotencyKey(idempotencyKey);
    if (existing) {
      if (
        existing.issuedBy !== claims.sub ||
        existing.vehicleId !== vehicleId ||
        existing.type !== "engine_restore"
      ) {
        throw new ApiError("IDEMPOTENCY_KEY_CONFLICT", "Idempotency-Key already used for a different command", HttpStatus.CONFLICT);
      }
      return existing;
    }

    const { vehicle, device } = await this.authorizeVehicleCommand(claims, vehicleId, "engine_restore");
    await this.verifyStepUp(input.stepUpToken, claims, vehicle.id, "engine_restore");

    // Preempt any queued cut-off immediately.
    const queuedCutoffs = await this.cmdStore.listQueuedCutoffsForDevice(device.id);
    for (const q of queuedCutoffs) {
      const cancelled = await this.cmdStore.transitionCommand(q.id, ["queued"], {
        state: "failed",
        failureReason: "superseded_by_restore",
      });
      if (cancelled) {
        await this.audit(cancelled, claims.sub, "command.cutoff_preempted_by_restore", {});
        this.broadcaster?.broadcast(cancelled.tenantId, cancelled);
      }
    }

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const live = await this.cmdStore.getLiveStateByDeviceId(device.id);
    const nodeId = await this.transport.getPresenceNode(device.imei);
    const snapshot = {
      lat: live?.lat ?? null,
      lng: live?.lng ?? null,
      speedKph: live?.speedKph ?? null,
      gpsValid: live?.gpsValid ?? null,
      hdop: live?.hdop ?? null,
      deviceTime: live?.deviceTime ?? null,
      gpsAgeS: live ? Math.max(0, Number(((nowMs - Date.parse(live.deviceTime)) / 1000).toFixed(1))) : null,
      speedLimitKph: device.cutoffSpeedLimitKph,
      freshnessLimitS: device.cutoffFreshnessS,
      hdopLimit: this.maxHdop,
      deviceOnline: nodeId !== null,
      checkedAt: nowIso,
    };

    const expiresAt = new Date(nowMs + this.ackTimeoutS * 1000).toISOString();
    if (!nodeId) {
      const failed = await this.cmdStore.createCommand({
        idempotencyKey,
        tenantId: vehicle.tenantId,
        deviceId: device.id,
        vehicleId: vehicle.id,
        issuedBy: claims.sub,
        type: "engine_restore",
        state: "failed",
        expiresAt,
        requestedAt: nowIso,
        sentAt: null,
        ackAt: null,
        attemptCount: 0,
        precheckSnapshot: snapshot,
        failureReason: "DEVICE_OFFLINE",
        deviceSerial: null,
        rawAckHex: null,
      });
      await this.audit(failed, claims.sub, "command.restore_failed_offline", { snapshot });
      this.broadcaster?.broadcast(failed.tenantId, failed);
      throw new ApiError("DEVICE_OFFLINE", "Device is offline; restore could not be sent over TCP", HttpStatus.UNPROCESSABLE_ENTITY, {
        commandId: failed.id,
      });
    }

    const serial = this.nextSerial();
    const cmd = await this.cmdStore.createCommand({
      idempotencyKey,
      tenantId: vehicle.tenantId,
      deviceId: device.id,
      vehicleId: vehicle.id,
      issuedBy: claims.sub,
      type: "engine_restore",
      state: "sent",
      expiresAt,
      requestedAt: nowIso,
      sentAt: nowIso,
      ackAt: null,
      attemptCount: 1,
      precheckSnapshot: snapshot,
      failureReason: null,
      deviceSerial: serial,
      rawAckHex: null,
    });
    await this.transport.dispatch(nodeId, {
      commandId: cmd.id,
      imei: device.imei,
      type: "engine_restore",
      deviceSerial: serial,
      expiresAt,
    });
    await this.audit(cmd, claims.sub, "command.restore_sent", { serial, snapshot });
    this.broadcaster?.broadcast(cmd.tenantId, cmd);
    return cmd;
  }

  /**
   * Re-evaluate queued cut-off commands when a fresh (non-buffered) live fix arrives.
   */
  async onFreshLiveFix(deviceId: string): Promise<CommandRecord[]> {
    const queued = await this.cmdStore.listQueuedCutoffsForDevice(deviceId);
    if (queued.length === 0) return [];
    const device = await this.dataStore.getDeviceById(deviceId);
    if (!device) return [];

    const results: CommandRecord[] = [];
    for (const cmd of queued) {
      if (Date.parse(cmd.expiresAt) <= this.nowFn()) {
        const expired = await this.cmdStore.transitionCommand(cmd.id, ["queued"], {
          state: "expired",
          failureReason: "queue_expired",
        });
        if (expired) {
          await this.audit(expired, null, "command.expired", { reason: "queue_expired" });
          this.broadcaster?.broadcast(expired.tenantId, expired);
          results.push(expired);
        }
        continue;
      }
      results.push(
        await this.dispatchCutoffIfStillSafe(
          cmd,
          device.imei,
          device.cutoffSpeedLimitKph,
          device.cutoffFreshnessS,
          cmd.issuedBy,
          true,
        ),
      );
    }
    return results;
  }

  /**
   * Handle gateway `cmd.event` ACK/NACK callbacks idempotently.
   * Device ACK is the ONLY path that marks a command `acknowledged` and updates relay_state.
   */
  async onDeviceCommandEvent(event: CommandEvent): Promise<CommandRecord | null> {
    const cmd = await this.cmdStore.getCommandById(event.commandId);
    if (!cmd || isTerminalCommandState(cmd.state)) return null;

    if (event.status === "sent") {
      return this.cmdStore.transitionCommand(cmd.id, ["requested", "queued"], {
        state: "sent",
        sentAt: event.ts,
        deviceSerial: event.deviceSerial,
      });
    }

    if (event.status === "acknowledged") {
      const updated = await this.cmdStore.transitionCommand(cmd.id, ["sent"], {
        state: "acknowledged",
        ackAt: event.ts,
        rawAckHex: event.rawAckHex,
        failureReason: null,
      });
      if (!updated) return null;
      const nextRelay = cmd.type === "engine_cutoff" ? "cut" : "on";
      await this.cmdStore.setDeviceRelayState(cmd.deviceId, nextRelay);
      await this.audit(updated, null, `command.${cmd.type}_acknowledged`, {
        rawAckHex: event.rawAckHex,
        relayState: nextRelay,
      });
      this.broadcaster?.broadcast(updated.tenantId, updated);
      return updated;
    }

    // status === "failed" (NACK or socket write error — NO blind retry!)
    const failed = await this.cmdStore.transitionCommand(cmd.id, ["requested", "sent"], {
      state: "failed",
      failureReason: event.reason ?? "device_nack",
      rawAckHex: event.rawAckHex,
    });
    if (!failed) return null;
    await this.audit(failed, null, `command.${cmd.type}_failed`, {
      reason: failed.failureReason,
      rawAckHex: event.rawAckHex,
    });
    this.broadcaster?.broadcast(failed.tenantId, failed);
    return failed;
  }

  /**
   * Sweep expired queued commands and timed-out sent commands (no blind retries).
   * On ACK timeout, `relay_state` becomes `unknown` so operators are warned explicitly.
   */
  async expireDueCommands(): Promise<{ expiredQueued: number; timedOutSent: number }> {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const sentBeforeIso = new Date(nowMs - this.ackTimeoutS * 1000).toISOString();

    let expiredQueued = 0;
    for (const q of await this.cmdStore.listDueQueuedCommands(nowIso)) {
      const updated = await this.cmdStore.transitionCommand(q.id, ["queued"], {
        state: "expired",
        failureReason: "queue_expired",
      });
      if (updated) {
        expiredQueued++;
        await this.audit(updated, null, "command.expired", { reason: "queue_expired" });
        this.broadcaster?.broadcast(updated.tenantId, updated);
      }
    }

    let timedOutSent = 0;
    for (const s of await this.cmdStore.listDueSentCommands(sentBeforeIso)) {
      const updated = await this.cmdStore.transitionCommand(s.id, ["sent"], {
        state: "expired",
        failureReason: "ack_timeout",
      });
      if (updated) {
        timedOutSent++;
        await this.cmdStore.setDeviceRelayState(updated.deviceId, "unknown");
        await this.audit(updated, null, "command.ack_timeout", {
          reason: "ack_timeout",
          relayStateSetTo: "unknown",
        });
        this.broadcaster?.broadcast(updated.tenantId, updated);
      }
    }

    return { expiredQueued, timedOutSent };
  }

  async getCommand(claims: AccessTokenClaims, commandId: string): Promise<CommandRecord> {
    const cmd = await this.cmdStore.getCommandById(commandId);
    if (!cmd) throw new ApiError("NOT_FOUND", "Command not found", HttpStatus.NOT_FOUND);
    await this.assertCanViewTenantVehicle(claims, cmd.tenantId, cmd.vehicleId);
    return cmd;
  }

  async listVehicleCommands(claims: AccessTokenClaims, vehicleId: string, limit = 50): Promise<CommandRecord[]> {
    const vehicle = await this.dataStore.getVehicleById(vehicleId);
    if (!vehicle) throw new ApiError("NOT_FOUND", "Vehicle not found", HttpStatus.NOT_FOUND);
    await this.assertCanViewTenantVehicle(claims, vehicle.tenantId, vehicle.id);
    return this.cmdStore.listCommandsForVehicle(vehicle.id, Math.min(Math.max(limit, 1), 200));
  }

  private async dispatchCutoffIfStillSafe(
    cmd: CommandRecord,
    imei: string,
    speedLimitKph: number,
    freshnessLimitS: number,
    actorId: string,
    keepQueuedIfUnsafe = false,
  ): Promise<CommandRecord> {
    const nowMs = this.nowFn();
    const nodeId = await this.transport.getPresenceNode(imei);
    const live = await this.cmdStore.getLiveStateByDeviceId(cmd.deviceId);
    const gate = evaluateCutoffSafety({
      live,
      speedLimitKph,
      freshnessLimitS,
      hdopLimit: this.maxHdop,
      deviceOnline: nodeId !== null,
      nowMs,
    });

    if (!gate.ok || !nodeId) {
      if (keepQueuedIfUnsafe) {
        return cmd;
      }
      const failed = await this.cmdStore.transitionCommand(cmd.id, ["requested", "queued"], {
        state: "failed",
        precheckSnapshot: gate.snapshot,
        failureReason: gate.ok ? "DEVICE_OFFLINE" : gate.reason,
      });
      if (failed) {
        await this.audit(failed, actorId, "command.cutoff_aborted_toctou", {
          reason: failed.failureReason,
          snapshot: gate.snapshot,
        });
        this.broadcaster?.broadcast(failed.tenantId, failed);
        return failed;
      }
      return cmd;
    }

    const serial = this.nextSerial();
    const sentAt = new Date(nowMs).toISOString();
    const sent = await this.cmdStore.transitionCommand(cmd.id, ["requested", "queued"], {
      state: "sent",
      sentAt,
      attemptCount: 1,
      deviceSerial: serial,
      precheckSnapshot: gate.snapshot,
    });
    if (!sent) return cmd;

    await this.transport.dispatch(nodeId, {
      commandId: sent.id,
      imei,
      type: "engine_cutoff",
      deviceSerial: serial,
      expiresAt: sent.expiresAt,
    });
    await this.audit(sent, actorId, "command.cutoff_sent", { serial, snapshot: gate.snapshot });
    this.broadcaster?.broadcast(sent.tenantId, sent);
    return sent;
  }

  private async authorizeVehicleCommand(
    claims: AccessTokenClaims,
    vehicleId: string,
    action: "engine_cutoff" | "engine_restore",
  ) {
    const vehicle = await this.dataStore.getVehicleById(vehicleId);
    if (!vehicle) {
      throw new ApiError("NOT_FOUND", "Vehicle not found", HttpStatus.NOT_FOUND);
    }
    if (vehicle.tenantId !== claims.tenantId) {
      // Strictly owner & authorised sub-users within owning tenant; hide cross-tenant existence.
      if (claims.role === "super_admin" || claims.role === "reseller") {
        throw new ApiError("CUTOFF_UNAUTHORIZED", "Only the fleet owner or authorised users can send relay commands", HttpStatus.FORBIDDEN);
      }
      throw new ApiError("NOT_FOUND", "Vehicle not found", HttpStatus.NOT_FOUND);
    }
    if (claims.role === "reseller" || claims.role === "super_admin") {
      throw new ApiError("CUTOFF_UNAUTHORIZED", "Only the fleet owner or authorised users can send relay commands", HttpStatus.FORBIDDEN);
    }
    if (claims.role === "sub_user") {
      const perm = await this.dataStore.getVehiclePermission(claims.sub, vehicle.id);
      const allowed = action === "engine_cutoff" ? perm?.canCutoff === true : perm?.canRestore === true;
      if (!allowed) {
        await this.dataStore.appendAuditLog({
          tenantId: vehicle.tenantId,
          actorId: claims.sub,
          action: `command.${action}_denied`,
          targetType: "vehicle",
          targetId: vehicle.id,
          metadata: { role: claims.role },
        });
        throw new ApiError("CUTOFF_UNAUTHORIZED", `Not authorised for ${action} on this vehicle`, HttpStatus.FORBIDDEN);
      }
    }

    if (!vehicle.activeDeviceId) {
      throw new ApiError("NO_ACTIVE_DEVICE", "Vehicle has no active GPS tracker assigned", HttpStatus.BAD_REQUEST);
    }
    const device = await this.dataStore.getDeviceById(vehicle.activeDeviceId);
    if (!device || device.status === "retired") {
      throw new ApiError("NO_ACTIVE_DEVICE", "Assigned tracker is inactive or retired", HttpStatus.BAD_REQUEST);
    }
    return { vehicle, device };
  }

  private async assertCanViewTenantVehicle(
    claims: AccessTokenClaims,
    tenantId: string,
    vehicleId: string | null,
  ): Promise<void> {
    if (claims.role === "super_admin") return;
    if (claims.role === "reseller") {
      const children = await this.dataStore.listChildTenantIds(claims.tenantId);
      if (tenantId === claims.tenantId || children.includes(tenantId)) return;
      throw new ApiError("NOT_FOUND", "Command not found", HttpStatus.NOT_FOUND);
    }
    if (tenantId !== claims.tenantId) {
      throw new ApiError("NOT_FOUND", "Command not found", HttpStatus.NOT_FOUND);
    }
    if (claims.role === "sub_user" && vehicleId) {
      const perm = await this.dataStore.getVehiclePermission(claims.sub, vehicleId);
      if (!perm?.canView) throw new ApiError("NOT_FOUND", "Command not found", HttpStatus.NOT_FOUND);
    }
  }

  private async verifyStepUp(
    token: string,
    claims: AccessTokenClaims,
    vehicleId: string,
    action: "engine_cutoff" | "engine_restore",
  ): Promise<void> {
    if (!token) {
      throw new ApiError("STEP_UP_REQUIRED", "Re-authentication token (X-Step-Up-Token) is required", HttpStatus.UNAUTHORIZED);
    }
    const verified = await this.tokens.verifyStepUpToken(token);
    if (!verified) {
      throw new ApiError("STEP_UP_INVALID", "Step-up token is invalid or expired", HttpStatus.UNAUTHORIZED);
    }
    if (
      verified.sub !== claims.sub ||
      verified.tenantId !== claims.tenantId ||
      verified.vehicleId !== vehicleId ||
      verified.action !== action
    ) {
      throw new ApiError("STEP_UP_MISMATCH", "Step-up token does not match this user, vehicle, or action", HttpStatus.FORBIDDEN);
    }
  }

  private async audit(
    cmd: CommandRecord,
    actorId: string | null,
    action: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await this.dataStore.appendAuditLog({
      tenantId: cmd.tenantId,
      actorId,
      action,
      targetType: "command",
      targetId: cmd.id,
      metadata: {
        vehicleId: cmd.vehicleId,
        deviceId: cmd.deviceId,
        type: cmd.type,
        state: cmd.state,
        lat: cmd.precheckSnapshot.lat,
        lng: cmd.precheckSnapshot.lng,
        speedKph: cmd.precheckSnapshot.speedKph,
        gpsAgeS: cmd.precheckSnapshot.gpsAgeS,
        ...extra,
      },
    });
  }
}
