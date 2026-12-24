import type {
  CommandEvent,
  DownlinkCommand,
  TelemetryEnvelope,
} from "@gps/shared-types";

export interface AllowlistPort {
  isAllowed(imei: string): Promise<boolean>;
}

export interface TelemetryPublisherPort {
  publish(event: TelemetryEnvelope): Promise<void>;
}

export interface PresenceRecord {
  nodeId: string;
  protocol: string;
  remoteAddress: string;
  connectedAt: string;
  lastSeenAt: string;
}

export interface PresenceStorePort {
  setOnline(imei: string, record: PresenceRecord): Promise<void>;
  touch(imei: string, lastSeenAt: string): Promise<void>;
  setOffline(imei: string, nodeId: string): Promise<void>;
}

export interface CommandEventPublisherPort {
  publish(event: CommandEvent): Promise<void>;
}

export type DownlinkCommandHandler = (command: DownlinkCommand) => Promise<void>;

export interface CommandSubscriberPort {
  subscribe(nodeId: string, handler: DownlinkCommandHandler): Promise<void>;
  unsubscribe(): Promise<void>;
}
