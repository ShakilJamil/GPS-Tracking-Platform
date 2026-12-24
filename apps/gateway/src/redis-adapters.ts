import { Redis } from "ioredis";
import {
  DownlinkCommandSchema,
  REDIS_KEYS,
  STREAM_NAMES,
  type CommandEvent,
  type TelemetryEnvelope,
} from "@gps/shared-types";
import type {
  AllowlistPort,
  CommandEventPublisherPort,
  CommandSubscriberPort,
  DownlinkCommandHandler,
  PresenceRecord,
  PresenceStorePort,
  TelemetryPublisherPort,
} from "./ports.js";

const PRESENCE_TTL_SECONDS = 600;

export class RedisAllowlist implements AllowlistPort {
  constructor(private readonly redis: Redis) {}
  async isAllowed(imei: string): Promise<boolean> {
    const member = await this.redis.sismember(REDIS_KEYS.imeiAllowlistSet, imei);
    return member === 1;
  }
}

export class OpenDevAllowlist implements AllowlistPort {
  async isAllowed(_imei: string): Promise<boolean> {
    return true;
  }
}

export class RedisStreamTelemetryPublisher implements TelemetryPublisherPort {
  constructor(
    private readonly redis: Redis,
    private readonly maxStreamLen = 500_000,
  ) {}

  async publish(event: TelemetryEnvelope): Promise<void> {
    await this.redis.xadd(
      STREAM_NAMES.TELEMETRY_RAW,
      "MAXLEN",
      "~",
      String(this.maxStreamLen),
      "*",
      "payload",
      JSON.stringify(event),
    );
  }
}

export class RedisPresenceStore implements PresenceStorePort {
  constructor(private readonly redis: Redis) {}

  async setOnline(imei: string, record: PresenceRecord): Promise<void> {
    const key = REDIS_KEYS.presenceHash(imei);
    await this.redis
      .multi()
      .hset(key, {
        nodeId: record.nodeId,
        protocol: record.protocol,
        remoteAddress: record.remoteAddress,
        connectedAt: record.connectedAt,
        lastSeenAt: record.lastSeenAt,
      })
      .expire(key, PRESENCE_TTL_SECONDS)
      .exec();
  }

  async touch(imei: string, lastSeenAt: string): Promise<void> {
    const key = REDIS_KEYS.presenceHash(imei);
    await this.redis
      .multi()
      .hset(key, "lastSeenAt", lastSeenAt)
      .expire(key, PRESENCE_TTL_SECONDS)
      .exec();
  }

  async setOffline(imei: string, nodeId: string): Promise<void> {
    const key = REDIS_KEYS.presenceHash(imei);
    // Avoid clobbering presence if the device already reconnected to another node.
    const lua = `
      if redis.call('HGET', KEYS[1], 'nodeId') == ARGV[1] then
        return redis.call('DEL', KEYS[1])
      end
      return 0
    `;
    await this.redis.eval(lua, 1, key, nodeId);
  }
}

export class RedisCommandEventPublisher implements CommandEventPublisherPort {
  constructor(private readonly redis: Redis) {}

  async publish(event: CommandEvent): Promise<void> {
    await this.redis.xadd(
      STREAM_NAMES.COMMAND_EVENTS,
      "MAXLEN",
      "~",
      "100000",
      "*",
      "payload",
      JSON.stringify(event),
    );
  }
}

export class RedisCommandSubscriber implements CommandSubscriberPort {
  private sub: Redis | null = null;
  private channel: string | null = null;

  constructor(private readonly redisUrl: string) {}

  async subscribe(nodeId: string, handler: DownlinkCommandHandler): Promise<void> {
    const sub = new Redis(this.redisUrl);
    const channel = REDIS_KEYS.gatewayCommandChannel(nodeId);
    this.sub = sub;
    this.channel = channel;

    sub.on("message", (_chan: string, message: string) => {
      try {
        const parsed = DownlinkCommandSchema.safeParse(JSON.parse(message));
        if (!parsed.success) return;
        void handler(parsed.data);
      } catch {
        // Drop invalid command payload
      }
    });
    await sub.subscribe(channel);
  }

  async unsubscribe(): Promise<void> {
    if (this.sub && this.channel) {
      await this.sub.unsubscribe(this.channel);
      await this.sub.quit();
    }
    this.sub = null;
    this.channel = null;
  }
}
