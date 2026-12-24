import type net from "node:net";
import type {
  DecodedDeviceMessage,
  DeviceProtocol,
  DownlinkCommand,
} from "@gps/shared-types";
import type { GatewayMetrics } from "./metrics.js";

export interface SessionCallbacks {
  onAuthenticated(session: DeviceSession, imei: string): Promise<boolean>;
  onMessage(session: DeviceSession, msg: DecodedDeviceMessage): Promise<void>;
  onClosed(session: DeviceSession): Promise<void>;
  logError(msg: string, err: unknown): void;
}

export interface SessionOptions {
  socket: net.Socket;
  protocol: DeviceProtocol;
  maxBufferBytes: number;
  maxPacketsPerSec: number;
  authTimeoutMs: number;
  idleTimeoutMs: number;
  metrics: GatewayMetrics;
  callbacks: SessionCallbacks;
}

/**
 * Manages framing buffer, authentication timeout, rate limiting, and serial
 * correlation for a single tracker TCP connection.
 */
export class DeviceSession {
  public imei: string | null = null;
  public authenticated = false;
  public readonly connectedAt = new Date().toISOString();
  public readonly remoteAddress: string;
  public readonly pendingCommands = new Map<number, string>(); // deviceSerial -> commandId

  private buffer: Buffer = Buffer.alloc(0);
  private authTimer: NodeJS.Timeout;
  private closed = false;
  private processingQueue: Promise<void> = Promise.resolve();
  private windowStartMs = Date.now();
  private packetsInWindow = 0;

  constructor(private readonly opts: SessionOptions) {
    this.remoteAddress = `${opts.socket.remoteAddress ?? "unknown"}:${opts.socket.remotePort ?? 0}`;
    opts.socket.setTimeout(opts.idleTimeoutMs);
    opts.socket.setNoDelay(true);

    this.authTimer = setTimeout(() => {
      if (!this.authenticated) {
        this.opts.metrics.rejectedAuthTimeout++;
        this.destroy("auth_timeout");
      }
    }, opts.authTimeoutMs);

    opts.socket.on("data", (chunk) => this.handleData(chunk));
    opts.socket.on("timeout", () => this.destroy("idle_timeout"));
    opts.socket.on("error", () => this.destroy("socket_error"));
    opts.socket.on("close", () => this.handleClose());
  }

  get protocolName(): string {
    return this.opts.protocol.name;
  }

  sendRaw(frame: Buffer): boolean {
    if (this.closed || this.opts.socket.destroyed) return false;
    return this.opts.socket.write(frame);
  }

  sendCommand(command: DownlinkCommand): { ok: boolean; reason?: string } {
    if (!this.authenticated || this.closed || this.opts.socket.destroyed) {
      return { ok: false, reason: "device_offline" };
    }
    const frame = this.opts.protocol.encodeCommand(command);
    if (!frame) {
      return { ok: false, reason: "command_unsupported_by_protocol" };
    }
    this.pendingCommands.set(command.deviceSerial, command.commandId);
    this.sendRaw(frame);
    return { ok: true };
  }

  destroy(_reason: string): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.authTimer);
    this.opts.socket.destroy();
  }

  private handleData(chunk: Buffer): void {
    if (this.closed) return;
    if (this.buffer.length + chunk.length > this.opts.maxBufferBytes) {
      this.opts.metrics.rejectedMalformed++;
      this.destroy("buffer_overflow");
      return;
    }

    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const extracted = this.opts.protocol.extractFrames(this.buffer);
    this.buffer = Buffer.from(extracted.remainder);
    this.opts.metrics.droppedGarbageBytes += extracted.droppedBytes;
    this.opts.metrics.rejectedMalformed += extracted.malformedCount;

    if (extracted.frames.length === 0) return;

    this.opts.socket.pause();
    this.processingQueue = this.processingQueue
      .then(async () => {
        for (const frame of extracted.frames) {
          if (this.closed) break;
          if (!this.allowPacketRate()) {
            this.opts.metrics.rejectedRateLimit++;
            this.destroy("rate_limit_exceeded");
            return;
          }
          await this.processFrame(frame);
        }
      })
      .catch((err) => {
        this.opts.callbacks.logError("session frame processing error", err);
        this.destroy("processing_error");
      })
      .finally(() => {
        if (!this.closed && !this.opts.socket.destroyed) {
          this.opts.socket.resume();
        }
      });
  }

  private async processFrame(frame: Buffer): Promise<void> {
    let decoded: DecodedDeviceMessage | null = null;
    try {
      decoded = this.opts.protocol.decodeFrame(frame, {
        imei: this.imei,
        protocol: this.opts.protocol.name,
        authenticated: this.authenticated,
      });
    } catch {
      this.opts.metrics.rejectedMalformed++;
      return;
    }

    if (!decoded) {
      this.opts.metrics.rejectedMalformed++;
      return;
    }

    this.opts.metrics.framesDecoded++;

    if (decoded.kind === "login") {
      if (this.authenticated && this.imei !== decoded.imei) {
        this.opts.metrics.rejectedAllowlist++;
        this.destroy("imei_switch_forbidden");
        return;
      }
      const allowed = await this.opts.callbacks.onAuthenticated(this, decoded.imei);
      if (!allowed) {
        this.opts.metrics.rejectedAllowlist++;
        this.destroy("imei_not_allowlisted");
        return;
      }
      if (!this.authenticated) {
        this.authenticated = true;
        this.imei = decoded.imei;
        clearTimeout(this.authTimer);
        this.opts.metrics.authenticatedSessions++;
      }
      if (decoded.ackFrame) this.sendRaw(decoded.ackFrame);
      return;
    }

    if (!this.authenticated || !this.imei) {
      this.opts.metrics.rejectedMalformed++;
      this.destroy("unauthenticated_packet");
      return;
    }

    await this.opts.callbacks.onMessage(this, decoded);
    if ("ackFrame" in decoded && decoded.ackFrame) {
      this.sendRaw(decoded.ackFrame);
    }
  }

  private allowPacketRate(): boolean {
    const now = Date.now();
    if (now - this.windowStartMs >= 1000) {
      this.windowStartMs = now;
      this.packetsInWindow = 0;
    }
    this.packetsInWindow++;
    return this.packetsInWindow <= this.opts.maxPacketsPerSec;
  }

  private handleClose(): void {
    if (this.closed) {
      clearTimeout(this.authTimer);
      void this.opts.callbacks.onClosed(this);
      return;
    }
    this.closed = true;
    clearTimeout(this.authTimer);
    void this.opts.callbacks.onClosed(this);
  }
}
