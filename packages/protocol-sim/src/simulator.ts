import net from "node:net";
import type { NormalizedAlarmType, RelayState } from "@gps/shared-types";
import { encodeSimFrame, parseSimFrame, SimPacketType } from "./codec.js";

export interface SimulatorPositionOptions {
  deviceTime?: Date;
  lat: number;
  lng: number;
  speedKph: number;
  heading?: number;
  hdop?: number;
  satellites?: number;
  gpsValid?: boolean;
  ignition?: boolean;
  externalPowerMv?: number;
  batteryPct?: number;
  isBuffered?: boolean;
}

export interface SimulatedDeviceOptions {
  host: string;
  port: number;
  imei: string;
  firmware?: string;
  /** If true, simulator accepts engine cut-off/restore commands and replies with ACK. */
  ackCommands?: boolean;
  /** Optional override to simulate command NACK or timeout. */
  commandBehavior?: "ack" | "nack" | "ignore";
}

/**
 * TCP client simulating a GPS tracker speaking the simulator-only `sim-v1` protocol.
 */
export class SimulatedDevice {
  private socket: net.Socket | null = null;
  private seq = 1;
  private rxBuffer: Buffer = Buffer.alloc(0);
  public relayState: RelayState = "on";
  public readonly serverAcks: Array<{ seq: number; ackedType: number; ok: boolean }> = [];
  public readonly receivedCommands: Array<{ commandId: string; type: string; deviceSerial: number }> = [];

  constructor(private readonly opts: SimulatedDeviceOptions) {}

  async connect(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection({ host: this.opts.host, port: this.opts.port });
      socket.once("connect", () => {
        this.socket = socket;
        resolve();
      });
      socket.once("error", reject);
      socket.on("data", (chunk) => this.handleData(chunk));
      socket.on("close", () => {
        this.socket = null;
      });
    });
  }

  async sendLogin(): Promise<void> {
    const payload = Buffer.from(
      JSON.stringify({ imei: this.opts.imei, firmware: this.opts.firmware ?? "sim-1.0.0" }),
      "utf8",
    );
    await this.writeFrame(SimPacketType.LOGIN, payload);
  }

  async sendPosition(pos: SimulatorPositionOptions): Promise<number> {
    const payload = Buffer.from(
      JSON.stringify({
        deviceTime: (pos.deviceTime ?? new Date()).toISOString(),
        lat: pos.lat,
        lng: pos.lng,
        speedKph: pos.speedKph,
        heading: pos.heading ?? 0,
        altitudeM: 12,
        satellites: pos.satellites ?? 9,
        hdop: pos.hdop ?? 1.2,
        gpsValid: pos.gpsValid ?? true,
        ignition: pos.ignition ?? pos.speedKph > 0,
        externalPowerMv: pos.externalPowerMv ?? 12400,
        batteryPct: pos.batteryPct ?? 95,
        isBuffered: pos.isBuffered ?? false,
        relayState: this.relayState,
      }),
      "utf8",
    );
    return this.writeFrame(SimPacketType.POSITION, payload);
  }

  async sendHeartbeat(ignition = false): Promise<number> {
    const payload = Buffer.from(
      JSON.stringify({
        ignition,
        externalPowerMv: 12350,
        batteryPct: 92,
        gsmSignal: 80,
        relayState: this.relayState,
      }),
      "utf8",
    );
    return this.writeFrame(SimPacketType.HEARTBEAT, payload);
  }

  async sendAlarm(alarmType: NormalizedAlarmType, lat: number, lng: number, speedKph = 0): Promise<number> {
    const payload = Buffer.from(
      JSON.stringify({
        deviceTime: new Date().toISOString(),
        alarmType,
        rawAlarmCode: 99,
        lat,
        lng,
        speedKph,
      }),
      "utf8",
    );
    return this.writeFrame(SimPacketType.ALARM, payload);
  }

  async sendRaw(bytes: Buffer): Promise<void> {
    const sock = this.requireSocket();
    await new Promise<void>((resolve, reject) => {
      sock.write(bytes, (err) => (err ? reject(err) : resolve()));
    });
  }

  async disconnect(): Promise<void> {
    if (!this.socket) return;
    await new Promise<void>((resolve) => {
      const sock = this.socket;
      if (!sock || sock.destroyed) return resolve();
      sock.once("close", () => resolve());
      sock.end();
    });
  }

  private async writeFrame(type: (typeof SimPacketType)[keyof typeof SimPacketType], payload: Buffer): Promise<number> {
    const seq = this.seq++;
    const frame = encodeSimFrame(type, seq, payload);
    await this.sendRaw(frame);
    return seq;
  }

  private handleData(chunk: Buffer): void {
    this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
    while (this.rxBuffer.length >= 9) {
      if (this.rxBuffer[0] !== 0xaa || this.rxBuffer[1] !== 0x55) {
        this.rxBuffer = this.rxBuffer.subarray(1);
        continue;
      }
      const bodyLen = this.rxBuffer.readUInt16BE(2);
      const totalLen = 2 + 2 + bodyLen + 2;
      if (this.rxBuffer.length < totalLen) break;

      const raw = this.rxBuffer.subarray(0, totalLen);
      this.rxBuffer = this.rxBuffer.subarray(totalLen);
      const parsed = parseSimFrame(raw);
      if (!parsed) continue;

      if (parsed.type === SimPacketType.SERVER_ACK && parsed.payload.length >= 2) {
        this.serverAcks.push({
          seq: parsed.seq,
          ackedType: parsed.payload[0] ?? 0,
          ok: parsed.payload[1] === 1,
        });
      } else if (parsed.type === SimPacketType.COMMAND) {
        try {
          const cmd = JSON.parse(parsed.payload.toString("utf8")) as {
            commandId: string;
            type: string;
            deviceSerial: number;
          };
          this.receivedCommands.push(cmd);
          const behavior = this.opts.commandBehavior ?? (this.opts.ackCommands === false ? "ignore" : "ack");
          if (behavior === "ignore") continue;
          const accepted = behavior === "ack";
          if (accepted && cmd.type === "engine_cutoff") this.relayState = "cut";
          if (accepted && cmd.type === "engine_restore") this.relayState = "on";
          const ackPayload = Buffer.from(
            JSON.stringify({
              deviceSerial: cmd.deviceSerial,
              accepted,
              ...(accepted ? {} : { reason: "simulated_nack" }),
            }),
            "utf8",
          );
          void this.writeFrame(SimPacketType.COMMAND_ACK, ackPayload);
        } catch {
          // Ignore malformed simulated command
        }
      }
    }
  }

  private requireSocket(): net.Socket {
    if (!this.socket || this.socket.destroyed) {
      throw new Error("SimulatedDevice is not connected");
    }
    return this.socket;
  }
}
