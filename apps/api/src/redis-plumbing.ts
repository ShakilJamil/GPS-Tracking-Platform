import {
  CommandEventSchema,
  REDIS_KEYS,
  STREAM_NAMES,
  type CommandEvent,
} from "@gps/shared-types";
import type { Redis } from "ioredis";
import type { PositionDeltaEvent } from "./ws-server.js";

export interface RateLimiterPort {
  allow(key: string): Promise<boolean>;
}

/**
 * Multi-replica Redis sliding-window rate limiter using atomic sorted-set ops.
 */
export class RedisSlidingWindowLimiter implements RateLimiterPort {
  constructor(
    private readonly redis: Redis,
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly prefix = "rl",
  ) {}

  async allow(key: string, nowMs = Date.now()): Promise<boolean> {
    const redisKey = `${this.prefix}:${key}`;
    const minScore = nowMs - this.windowMs;
    const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    const lua = `
      redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
      local count = redis.call('ZCARD', KEYS[1])
      if count >= tonumber(ARGV[2]) then
        return 0
      end
      redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
      redis.call('PEXPIRE', KEYS[1], ARGV[5])
      return 1
    `;
    const res = await this.redis.eval(
      lua,
      1,
      redisKey,
      String(minScore),
      String(this.maxRequests),
      String(nowMs),
      member,
      String(this.windowMs),
    );
    return Number(res) === 1;
  }
}

export interface WsFanoutMessage {
  kind: "position.delta" | "alert.created" | "command.updated";
  tenantId: string;
  data: PositionDeltaEvent | unknown;
}

/**
 * Redis Pub/Sub bridge so multiple `apps/api` replicas fan out live WebSocket
 * deltas, alerts, and command updates consistently across all connected clients.
 */
export class RedisWsFanoutBridge {
  static readonly CHANNEL = "ws:fanout:v1";
  private subscribed = false;

  constructor(
    private readonly pub: Redis,
    private readonly sub: Redis,
    private readonly onMessage: (msg: WsFanoutMessage) => void,
  ) {}

  async start(): Promise<void> {
    if (this.subscribed) return;
    this.subscribed = true;
    this.sub.on("message", (channel: string, raw: string) => {
      if (channel !== RedisWsFanoutBridge.CHANNEL) return;
      try {
        const parsed = JSON.parse(raw) as WsFanoutMessage;
        if (parsed && typeof parsed.tenantId === "string" && typeof parsed.kind === "string") {
          this.onMessage(parsed);
        }
      } catch {
        // Drop malformed pubsub message
      }
    });
    await this.sub.subscribe(RedisWsFanoutBridge.CHANNEL);
  }

  async publish(msg: WsFanoutMessage): Promise<void> {
    await this.pub.publish(RedisWsFanoutBridge.CHANNEL, JSON.stringify(msg));
  }

  async stop(): Promise<void> {
    if (!this.subscribed) return;
    this.subscribed = false;
    await this.sub.unsubscribe(RedisWsFanoutBridge.CHANNEL);
  }
}

/**
 * Redis Streams consumer group loop feeding gateway `cmd.event` callbacks into
 * `CommandOrchestrator.onDeviceCommandEvent()`.
 */
export class CommandEventStreamConsumer {
  private running = false;

  constructor(
    private readonly redis: Redis,
    private readonly consumerGroup: string,
    private readonly consumerName: string,
    private readonly onEvent: (event: CommandEvent) => Promise<void>,
    private readonly logger?: {
      error(obj: Record<string, unknown>, msg: string): void;
    },
  ) {}

  async ensureGroup(): Promise<void> {
    try {
      await this.redis.xgroup(
        "CREATE",
        STREAM_NAMES.COMMAND_EVENTS,
        this.consumerGroup,
        "0",
        "MKSTREAM",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("BUSYGROUP")) throw err;
    }
  }

  async processEntries(entries: Array<[string, string[]]>): Promise<{ acked: number; invalid: number }> {
    const ackIds: string[] = [];
    let invalid = 0;

    for (const [id, fields] of entries) {
      const idx = fields.indexOf("payload");
      const rawJson = idx >= 0 ? fields[idx + 1] : undefined;
      if (!rawJson) {
        invalid++;
        ackIds.push(id);
        continue;
      }
      let rawObj: unknown;
      try {
        rawObj = JSON.parse(rawJson);
      } catch {
        invalid++;
        ackIds.push(id);
        continue;
      }
      const parsed = CommandEventSchema.safeParse(rawObj);
      if (!parsed.success) {
        invalid++;
        ackIds.push(id);
        continue;
      }
      try {
        await this.onEvent(parsed.data);
        ackIds.push(id);
      } catch (err) {
        this.logger?.error({ err: String(err), streamId: id }, "Failed handling cmd.event");
      }
    }

    if (ackIds.length > 0) {
      await this.redis.xack(STREAM_NAMES.COMMAND_EVENTS, this.consumerGroup, ...ackIds);
    }
    return { acked: ackIds.length, invalid };
  }

  async runOnce(blockMs = 1000, count = 100): Promise<{ acked: number; invalid: number }> {
    const raw = (await this.redis.xreadgroup(
      "GROUP",
      this.consumerGroup,
      this.consumerName,
      "COUNT",
      String(count),
      "BLOCK",
      String(blockMs),
      "STREAMS",
      STREAM_NAMES.COMMAND_EVENTS,
      ">",
    )) as Array<[string, Array<[string, string[]]>]> | null;

    const entries = raw?.[0]?.[1] ?? [];
    if (entries.length === 0) return { acked: 0, invalid: 0 };
    return this.processEntries(entries);
  }

  async start(): Promise<void> {
    this.running = true;
    await this.ensureGroup();
    while (this.running) {
      try {
        await this.runOnce();
      } catch (err) {
        this.logger?.error({ err: String(err) }, "cmd.event consumer error");
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  stop(): void {
    this.running = false;
  }
}

export { REDIS_KEYS };
