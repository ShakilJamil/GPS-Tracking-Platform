import { afterEach, describe, expect, it } from "vitest";
import type {
  CommandEvent,
  DownlinkCommand,
  TelemetryEnvelope,
} from "@gps/shared-types";
import { makeTestImei, SimDeviceProtocol, SimulatedDevice } from "@gps/protocol-sim";
import { loadGatewayConfig } from "./config.js";
import type {
  AllowlistPort,
  CommandEventPublisherPort,
  CommandSubscriberPort,
  DownlinkCommandHandler,
  PresenceRecord,
  PresenceStorePort,
  TelemetryPublisherPort,
} from "./ports.js";
import { TcpGatewayServer } from "./server.js";

class MemoryGatewayDeps {
  allowed = new Set<string>();
  published: TelemetryEnvelope[] = [];
  presence = new Map<string, PresenceRecord>();
  cmdEvents: CommandEvent[] = [];
  private cmdHandler: DownlinkCommandHandler | null = null;

  allowlist: AllowlistPort = {
    isAllowed: async (imei) => this.allowed.has(imei),
  };
  publisher: TelemetryPublisherPort = {
    publish: async (event) => {
      this.published.push(event);
    },
  };
  presenceStore: PresenceStorePort = {
    setOnline: async (imei, rec) => {
      this.presence.set(imei, rec);
    },
    touch: async (imei, ts) => {
      const prev = this.presence.get(imei);
      if (prev) this.presence.set(imei, { ...prev, lastSeenAt: ts });
    },
    setOffline: async (imei, nodeId) => {
      if (this.presence.get(imei)?.nodeId === nodeId) {
        this.presence.delete(imei);
      }
    },
  };
  commandSubscriber: CommandSubscriberPort = {
    subscribe: async (_nodeId, handler) => {
      this.cmdHandler = handler;
    },
    unsubscribe: async () => {
      this.cmdHandler = null;
    },
  };
  commandEvents: CommandEventPublisherPort = {
    publish: async (event) => {
      this.cmdEvents.push(event);
    },
  };

  async sendDownlink(cmd: DownlinkCommand): Promise<void> {
    if (!this.cmdHandler) throw new Error("not subscribed");
    await this.cmdHandler(cmd);
  }
}

async function waitFor(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for condition");
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe("TcpGatewayServer", () => {
  const activeServers: TcpGatewayServer[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      await activeServers.pop()?.stop();
    }
  });

  async function startTestGateway(deps: MemoryGatewayDeps, maxPacketsPerSec = 50) {
    const server = new TcpGatewayServer({
      nodeId: "gw-test",
      host: "127.0.0.1",
      port: 0,
      protocol: new SimDeviceProtocol(),
      maxConnections: 100,
      maxBufferBytes: 16_384,
      maxPacketsPerSec,
      authTimeoutMs: 5_000,
      idleTimeoutMs: 30_000,
      allowlist: deps.allowlist,
      publisher: deps.publisher,
      presence: deps.presenceStore,
      commandSubscriber: deps.commandSubscriber,
      commandEvents: deps.commandEvents,
    });
    const addr = await server.start();
    activeServers.push(server);
    return { server, addr };
  }

  it("authenticates allowlisted device, ingests telemetry, and correlates command ACK", async () => {
    const deps = new MemoryGatewayDeps();
    const imei = makeTestImei("86111111111101");
    deps.allowed.add(imei);
    const { server, addr } = await startTestGateway(deps);

    const device = new SimulatedDevice({ host: addr.host, port: addr.port, imei });
    await device.connect();
    await device.sendLogin();
    await waitFor(() => deps.presence.has(imei));

    await device.sendPosition({ lat: 23.78, lng: 90.4, speedKph: 4, ignition: true });
    await device.sendHeartbeat(true);
    await device.sendAlarm("sos", 23.78, 90.4, 4);
    await waitFor(() => deps.published.length === 3);

    expect(deps.published.map((e) => e.kind)).toEqual(["position", "heartbeat", "alarm"]);

    const commandId = "22222222-2222-4222-8222-222222222222";
    await deps.sendDownlink({
      commandId,
      imei,
      type: "engine_cutoff",
      deviceSerial: 7,
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    });
    await waitFor(() => deps.cmdEvents.length === 2);

    expect(deps.cmdEvents[0]?.status).toBe("sent");
    expect(deps.cmdEvents[1]).toMatchObject({
      commandId,
      imei,
      status: "acknowledged",
      deviceSerial: 7,
    });
    expect(device.relayState).toBe("cut");

    await device.disconnect();
    await waitFor(() => !deps.presence.has(imei) && server.getActiveSessionCount() === 0);
  });

  it("rejects IMEI not on allowlist", async () => {
    const deps = new MemoryGatewayDeps();
    const imei = makeTestImei("86222222222202");
    const { server, addr } = await startTestGateway(deps);

    const device = new SimulatedDevice({ host: addr.host, port: addr.port, imei });
    await device.connect();
    await device.sendLogin();

    await waitFor(() => server.metrics.rejectedAllowlist === 1 && server.getActiveSessionCount() === 0);
    expect(deps.presence.has(imei)).toBe(false);
    expect(deps.published).toHaveLength(0);
  });

  it("refuses expired command before writing to device socket", async () => {
    const deps = new MemoryGatewayDeps();
    const imei = makeTestImei("86333333333303");
    deps.allowed.add(imei);
    const { addr } = await startTestGateway(deps);

    const device = new SimulatedDevice({ host: addr.host, port: addr.port, imei });
    await device.connect();
    await device.sendLogin();
    await waitFor(() => deps.presence.has(imei));

    await deps.sendDownlink({
      commandId: "33333333-3333-4333-8333-333333333333",
      imei,
      type: "engine_cutoff",
      deviceSerial: 9,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    await waitFor(() => deps.cmdEvents.length === 1);
    expect(deps.cmdEvents[0]).toMatchObject({
      status: "failed",
      reason: "command_expired_before_write",
    });
    expect(device.receivedCommands).toHaveLength(0);
    await device.disconnect();
  });

  it("disconnects client exceeding packet rate limit", async () => {
    const deps = new MemoryGatewayDeps();
    const imei = makeTestImei("86444444444404");
    deps.allowed.add(imei);
    const { server, addr } = await startTestGateway(deps, 5);

    const device = new SimulatedDevice({ host: addr.host, port: addr.port, imei });
    await device.connect();
    await device.sendLogin();
    await waitFor(() => deps.presence.has(imei));

    for (let i = 0; i < 12; i++) {
      try {
        await device.sendHeartbeat(false);
      } catch {
        break;
      }
    }
    await waitFor(() => server.metrics.rejectedRateLimit >= 1);
  });

  it("blocks unsafe dev flags in production config", () => {
    expect(() =>
      loadGatewayConfig({
        NODE_ENV: "production",
        GATEWAY_ALLOWLIST_MODE: "open-dev-only",
      }),
    ).toThrow(/open-dev-only/);

    expect(() =>
      loadGatewayConfig({
        NODE_ENV: "production",
        GATEWAY_ALLOW_SIMULATOR: "true",
      }),
    ).toThrow(/GATEWAY_ALLOW_SIMULATOR/);
  });
});
