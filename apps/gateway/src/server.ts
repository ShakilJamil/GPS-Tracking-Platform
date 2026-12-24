import net from "node:net";
import type {
  DecodedDeviceMessage,
  DeviceProtocol,
  DownlinkCommand,
  TelemetryEnvelope,
} from "@gps/shared-types";
import { toUtcIso } from "@gps/shared-types";
import { GatewayMetrics } from "./metrics.js";
import type {
  AllowlistPort,
  CommandEventPublisherPort,
  CommandSubscriberPort,
  PresenceStorePort,
  TelemetryPublisherPort,
} from "./ports.js";
import { DeviceSession } from "./session.js";

export interface GatewayServerOptions {
  nodeId: string;
  host: string;
  port: number;
  protocol: DeviceProtocol;
  maxConnections: number;
  maxBufferBytes: number;
  maxPacketsPerSec: number;
  authTimeoutMs: number;
  idleTimeoutMs: number;
  allowlist: AllowlistPort;
  publisher: TelemetryPublisherPort;
  presence: PresenceStorePort;
  commandSubscriber: CommandSubscriberPort;
  commandEvents: CommandEventPublisherPort;
  metrics?: GatewayMetrics;
  logger?: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

export class TcpGatewayServer {
  public readonly metrics: GatewayMetrics;
  private server: net.Server | null = null;
  private readonly sessionsByImei = new Map<string, DeviceSession>();
  private readonly allSessions = new Set<DeviceSession>();

  constructor(private readonly opts: GatewayServerOptions) {
    this.metrics = opts.metrics ?? new GatewayMetrics();
  }

  async start(): Promise<{ host: string; port: number }> {
    await this.opts.commandSubscriber.subscribe(this.opts.nodeId, (cmd) =>
      this.dispatchCommand(cmd),
    );

    const server = net.createServer((socket) => this.handleConnection(socket));
    this.server = server;

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.opts.port, this.opts.host, 4096, () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Unexpected TCP server address");
    }
    this.opts.logger?.info(
      { host: address.address, port: address.port, protocol: this.opts.protocol.name },
      "TCP gateway listening",
    );
    return { host: address.address, port: address.port };
  }

  async stop(): Promise<void> {
    await this.opts.commandSubscriber.unsubscribe();
    for (const session of this.allSessions) {
      session.destroy("server_shutdown");
    }
    this.allSessions.clear();
    this.sessionsByImei.clear();

    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server?.close(() => resolve());
    });
    this.server = null;
  }

  getActiveSessionCount(): number {
    return this.allSessions.size;
  }

  getAuthenticatedImeiList(): string[] {
    return Array.from(this.sessionsByImei.keys());
  }

  async dispatchCommand(command: DownlinkCommand): Promise<void> {
    const nowIso = toUtcIso();
    if (Date.parse(command.expiresAt) <= Date.now()) {
      this.metrics.commandFailed++;
      await this.opts.commandEvents.publish({
        commandId: command.commandId,
        imei: command.imei,
        status: "failed",
        deviceSerial: command.deviceSerial,
        rawAckHex: null,
        reason: "command_expired_before_write",
        ts: nowIso,
      });
      return;
    }

    const session = this.sessionsByImei.get(command.imei);
    if (!session) {
      this.metrics.commandFailed++;
      await this.opts.commandEvents.publish({
        commandId: command.commandId,
        imei: command.imei,
        status: "failed",
        deviceSerial: command.deviceSerial,
        rawAckHex: null,
        reason: "device_not_connected_to_node",
        ts: nowIso,
      });
      return;
    }

    const sent = session.sendCommand(command);
    if (!sent.ok) {
      this.metrics.commandFailed++;
      await this.opts.commandEvents.publish({
        commandId: command.commandId,
        imei: command.imei,
        status: "failed",
        deviceSerial: command.deviceSerial,
        rawAckHex: null,
        reason: sent.reason ?? "send_failed",
        ts: nowIso,
      });
      return;
    }

    this.metrics.commandSent++;
    await this.opts.commandEvents.publish({
      commandId: command.commandId,
      imei: command.imei,
      status: "sent",
      deviceSerial: command.deviceSerial,
      rawAckHex: null,
      reason: null,
      ts: nowIso,
    });
  }

  private handleConnection(socket: net.Socket): void {
    if (this.allSessions.size >= this.opts.maxConnections) {
      this.metrics.rejectedMaxConnections++;
      socket.destroy();
      return;
    }

    this.metrics.activeConnections++;
    this.metrics.totalConnectionsAccepted++;

    const session = new DeviceSession({
      socket,
      protocol: this.opts.protocol,
      maxBufferBytes: this.opts.maxBufferBytes,
      maxPacketsPerSec: this.opts.maxPacketsPerSec,
      authTimeoutMs: this.opts.authTimeoutMs,
      idleTimeoutMs: this.opts.idleTimeoutMs,
      metrics: this.metrics,
      callbacks: {
        onAuthenticated: async (s, imei) => this.handleAuthenticated(s, imei),
        onMessage: async (s, msg) => this.handleDecodedMessage(s, msg),
        onClosed: async (s) => this.handleClosed(s),
        logError: (msg, err) =>
          this.opts.logger?.error({ err: String(err) }, msg),
      },
    });
    this.allSessions.add(session);
  }

  private async handleAuthenticated(
    session: DeviceSession,
    imei: string,
  ): Promise<boolean> {
    const allowed = await this.opts.allowlist.isAllowed(imei);
    if (!allowed) {
      this.opts.logger?.warn({ imei, remote: session.remoteAddress }, "Rejected IMEI not in allowlist");
      return false;
    }

    // If same IMEI reconnects on a new socket, close stale socket cleanly.
    const existing = this.sessionsByImei.get(imei);
    if (existing && existing !== session) {
      existing.destroy("superseded_by_reconnect");
    }
    this.sessionsByImei.set(imei, session);

    const nowIso = toUtcIso();
    await this.opts.presence.setOnline(imei, {
      nodeId: this.opts.nodeId,
      protocol: session.protocolName,
      remoteAddress: session.remoteAddress,
      connectedAt: session.connectedAt,
      lastSeenAt: nowIso,
    });
    return true;
  }

  private async handleDecodedMessage(
    session: DeviceSession,
    msg: DecodedDeviceMessage,
  ): Promise<void> {
    const receivedAt = toUtcIso();
    if (!session.imei) return;
    await this.opts.presence.touch(session.imei, receivedAt);

    if (msg.kind === "position") {
      await this.publishTelemetry({
        kind: "position",
        ...msg.position,
        receivedAt,
      });
      return;
    }

    if (msg.kind === "positions_batch") {
      for (const p of msg.positions) {
        await this.publishTelemetry({
          kind: "position",
          ...p,
          receivedAt,
        });
      }
      return;
    }

    if (msg.kind === "heartbeat") {
      await this.publishTelemetry({
        kind: "heartbeat",
        ...msg.heartbeat,
        receivedAt,
      });
      return;
    }

    if (msg.kind === "alarm") {
      await this.publishTelemetry({
        kind: "alarm",
        ...msg.alarm,
        receivedAt,
      });
      return;
    }

    if (msg.kind === "command_ack") {
      this.metrics.commandAckReceived++;
      const commandId =
        msg.deviceSerial !== null
          ? session.pendingCommands.get(msg.deviceSerial)
          : undefined;
      if (commandId && msg.deviceSerial !== null) {
        session.pendingCommands.delete(msg.deviceSerial);
        await this.opts.commandEvents.publish({
          commandId,
          imei: session.imei,
          status: msg.accepted ? "acknowledged" : "failed",
          deviceSerial: msg.deviceSerial,
          rawAckHex: msg.rawAckHex,
          reason: msg.accepted ? null : (msg.reason ?? "device_nack"),
          ts: receivedAt,
        });
      }
    }
  }

  private async publishTelemetry(event: TelemetryEnvelope): Promise<void> {
    await this.opts.publisher.publish(event);
    this.metrics.telemetryPublished++;
  }

  private async handleClosed(session: DeviceSession): Promise<void> {
    if (!this.allSessions.delete(session)) return;
    this.metrics.activeConnections = Math.max(0, this.metrics.activeConnections - 1);
    if (session.authenticated && session.imei) {
      this.metrics.authenticatedSessions = Math.max(
        0,
        this.metrics.authenticatedSessions - 1,
      );
      if (this.sessionsByImei.get(session.imei) === session) {
        this.sessionsByImei.delete(session.imei);
        await this.opts.presence.setOffline(session.imei, this.opts.nodeId);
      }
    }
  }
}
