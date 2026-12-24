import type { Redis } from "ioredis";
import {
  STREAM_NAMES,
  TelemetryEnvelopeSchema,
  type TelemetryAlarm,
  type TelemetryHeartbeat,
  type TelemetryPosition,
} from "@gps/shared-types";
import type { PositionRepositoryPort } from "./ports.js";
import type { TelemetryProcessor } from "./processor.js";

export interface IngestWorkerOptions {
  redis: Redis;
  consumerGroup: string;
  consumerName: string;
  batchSize: number;
  flushIntervalMs: number;
  processor: TelemetryProcessor;
  repository: PositionRepositoryPort;
  logger?: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

export interface StreamBatchResult {
  streamIdsAcked: string[];
  dlqCount: number;
  insertedPositions: number;
  droppedDuplicates: number;
  heartbeatsProcessed: number;
  alarmsProcessed: number;
}

/**
 * Redis Streams consumer group worker with batched DB writes and DLQ handling
 * for unparseable payloads.
 */
export class TelemetryIngestWorker {
  private running = false;

  constructor(private readonly opts: IngestWorkerOptions) {}

  async ensureGroup(): Promise<void> {
    try {
      await this.opts.redis.xgroup(
        "CREATE",
        STREAM_NAMES.TELEMETRY_RAW,
        this.opts.consumerGroup,
        "0",
        "MKSTREAM",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("BUSYGROUP")) throw err;
    }
  }

  async runOnce(): Promise<StreamBatchResult> {
    const raw = (await this.opts.redis.xreadgroup(
      "GROUP",
      this.opts.consumerGroup,
      this.opts.consumerName,
      "COUNT",
      String(this.opts.batchSize),
      "BLOCK",
      String(this.opts.flushIntervalMs),
      "STREAMS",
      STREAM_NAMES.TELEMETRY_RAW,
      ">",
    )) as Array<[string, Array<[string, string[]]>]> | null;

    if (!raw || raw.length === 0) {
      return {
        streamIdsAcked: [],
        dlqCount: 0,
        insertedPositions: 0,
        droppedDuplicates: 0,
        heartbeatsProcessed: 0,
        alarmsProcessed: 0,
      };
    }

    const entries = raw[0]?.[1] ?? [];
    return this.processEntries(entries);
  }

  async processEntries(entries: Array<[string, string[]]>): Promise<StreamBatchResult> {
    const positions: TelemetryPosition[] = [];
    const heartbeats: TelemetryHeartbeat[] = [];
    const alarms: TelemetryAlarm[] = [];
    const ackIds: string[] = [];
    let dlqCount = 0;

    for (const [id, fields] of entries) {
      const payloadIdx = fields.indexOf("payload");
      const rawJson = payloadIdx >= 0 ? fields[payloadIdx + 1] : undefined;
      if (!rawJson) {
        await this.sendToDlq(id, "missing_payload", "");
        dlqCount++;
        ackIds.push(id);
        continue;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawJson);
      } catch {
        await this.sendToDlq(id, "invalid_json", rawJson);
        dlqCount++;
        ackIds.push(id);
        continue;
      }

      const validated = TelemetryEnvelopeSchema.safeParse(parsedJson);
      if (!validated.success) {
        await this.sendToDlq(id, "schema_validation_failed", rawJson);
        dlqCount++;
        ackIds.push(id);
        continue;
      }

      const env = validated.data;
      if (env.kind === "position") positions.push(env);
      else if (env.kind === "heartbeat") heartbeats.push(env);
      else if (env.kind === "alarm") alarms.push(env);
      ackIds.push(id);
    }

    const outcome = this.opts.processor.processBatch(positions);
    const writeRes = await this.opts.repository.writePositions(outcome.accepted);
    const heartbeatsProcessed = await this.opts.repository.writeHeartbeats(heartbeats);
    const alarmsProcessed = await this.opts.repository.writeAlarms(alarms);

    if (ackIds.length > 0) {
      await this.opts.redis.xack(
        STREAM_NAMES.TELEMETRY_RAW,
        this.opts.consumerGroup,
        ...ackIds,
      );
    }

    return {
      streamIdsAcked: ackIds,
      dlqCount,
      insertedPositions: writeRes.insertedPositions,
      droppedDuplicates: outcome.droppedDuplicates + writeRes.skippedDuplicates,
      heartbeatsProcessed,
      alarmsProcessed,
    };
  }

  async start(): Promise<void> {
    this.running = true;
    await this.ensureGroup();
    this.opts.logger?.info(
      { group: this.opts.consumerGroup, consumer: this.opts.consumerName },
      "Telemetry ingest worker started",
    );
    while (this.running) {
      try {
        const res = await this.runOnce();
        if (res.streamIdsAcked.length > 0) {
          this.opts.logger?.info({ ...res, streamIdsAcked: res.streamIdsAcked.length }, "Batch ingested");
        }
      } catch (err) {
        this.opts.logger?.error({ err: String(err) }, "Ingest loop error");
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  stop(): void {
    this.running = false;
  }

  private async sendToDlq(streamId: string, reason: string, raw: string): Promise<void> {
    await this.opts.redis.xadd(
      STREAM_NAMES.TELEMETRY_DLQ,
      "MAXLEN",
      "~",
      "50000",
      "*",
      "sourceId",
      streamId,
      "reason",
      reason,
      "payload",
      raw.slice(0, 4096),
    );
  }
}
