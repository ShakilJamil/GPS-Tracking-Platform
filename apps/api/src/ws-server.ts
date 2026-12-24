import type http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import type { ApiDataStore } from "./ports.js";
import type { AccessTokenClaims, TokenService } from "./tokens.js";

const AuthFrameSchema = z.object({
  type: z.literal("auth"),
  token: z.string().min(1),
});

const SubscribeFrameSchema = z.object({
  type: z.literal("subscribe"),
  scope: z.enum(["fleet", "vehicle", "bbox"]),
  vehicleId: z.string().optional(),
  bbox: z
    .object({
      minLat: z.number(),
      maxLat: z.number(),
      minLng: z.number(),
      maxLng: z.number(),
    })
    .optional(),
});

export interface PositionDeltaEvent {
  vehicleId: string;
  tenantId: string;
  lat: number;
  lng: number;
  speedKph: number;
  heading: number;
  ignition: boolean | null;
  status: "moving" | "idle" | "stopped" | "offline";
  deviceTime: string;
}

interface ClientState {
  socket: WebSocket;
  claims: AccessTokenClaims | null;
  allowedTenants: Set<string> | null; // null = super_admin
  allowedVehicles: Set<string> | null; // null = all in tenant
  scope: "fleet" | "vehicle" | "bbox";
  targetVehicleId: string | null;
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null;
  lastSentByVehicle: Map<string, number>;
  authTimer: NodeJS.Timeout;
  expiryTimer: NodeJS.Timeout | null;
}

/**
 * `/ws/v1` WebSocket server:
 * - Rejects query-string tokens (prevents token leakage in proxy logs).
 * - Authenticates via first `{ type: "auth", token }` frame.
 * - Enforces tenant & sub-user vehicle isolation on every broadcast.
 * - Coalesces per-vehicle deltas via `throttleMs`.
 * - Auto-closes socket on JWT expiry unless refreshed via a new `auth` frame.
 */
export class LiveWebSocketServer {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<ClientState>();

  constructor(
    httpServer: http.Server,
    private readonly tokens: TokenService,
    private readonly store: ApiDataStore,
    private readonly throttleMs = 2000,
  ) {
    this.wss = new WebSocketServer({ server: httpServer, path: "/ws/v1" });
    this.wss.on("connection", (socket, req) => this.handleConnection(socket, req));
  }

  private handleConnection(socket: WebSocket, req: http.IncomingMessage): void {
    // Reject tokens passed via query string
    if (req.url && req.url.includes("token=")) {
      socket.close(4001, "Query-string tokens are forbidden");
      return;
    }

    const state: ClientState = {
      socket,
      claims: null,
      allowedTenants: null,
      allowedVehicles: null,
      scope: "fleet",
      targetVehicleId: null,
      bbox: null,
      lastSentByVehicle: new Map(),
      authTimer: setTimeout(() => {
        if (!state.claims) {
          socket.close(4002, "Auth timeout");
        }
      }, 5_000),
      expiryTimer: null,
    };
    this.clients.add(state);

    socket.on("message", (raw) => {
      void this.handleMessage(state, raw.toString("utf8"));
    });
    socket.on("close", () => this.cleanup(state));
    socket.on("error", () => this.cleanup(state));
  }

  private async handleMessage(state: ClientState, rawText: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      state.socket.close(4003, "Invalid JSON");
      return;
    }

    const authFrame = AuthFrameSchema.safeParse(parsed);
    if (authFrame.success) {
      const claims = await this.tokens.verifyAccessToken(authFrame.data.token);
      if (!claims) {
        state.socket.close(4001, "Invalid or expired token");
        return;
      }
      clearTimeout(state.authTimer);
      if (state.expiryTimer) clearTimeout(state.expiryTimer);

      state.claims = claims;
      if (claims.role === "super_admin") {
        state.allowedTenants = null;
        state.allowedVehicles = null;
      } else if (claims.role === "reseller") {
        const children = await this.store.listChildTenantIds(claims.tenantId);
        state.allowedTenants = new Set([claims.tenantId, ...children]);
        state.allowedVehicles = null;
      } else if (claims.role === "fleet_owner") {
        state.allowedTenants = new Set([claims.tenantId]);
        state.allowedVehicles = null;
      } else {
        state.allowedTenants = new Set([claims.tenantId]);
        state.allowedVehicles = new Set(await this.store.listUserVehicleIds(claims.sub));
      }

      const msUntilExpiry = Math.max(0, claims.exp * 1000 - Date.now());
      state.expiryTimer = setTimeout(() => {
        state.socket.close(4004, "Access token expired");
      }, msUntilExpiry);

      this.sendJson(state.socket, {
        type: "auth.ok",
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      });
      return;
    }

    if (!state.claims) {
      state.socket.close(4001, "Authentication required");
      return;
    }

    const subFrame = SubscribeFrameSchema.safeParse(parsed);
    if (subFrame.success) {
      state.scope = subFrame.data.scope;
      state.targetVehicleId = subFrame.data.vehicleId ?? null;
      state.bbox = subFrame.data.bbox ?? null;
      this.sendJson(state.socket, { type: "subscribe.ok", scope: state.scope });
    }
  }

  broadcastPositionDelta(event: PositionDeltaEvent): number {
    const now = Date.now();
    let delivered = 0;

    for (const client of this.clients) {
      if (!client.claims || client.socket.readyState !== WebSocket.OPEN) continue;
      if (client.allowedTenants !== null && !client.allowedTenants.has(event.tenantId)) continue;
      if (client.allowedVehicles !== null && !client.allowedVehicles.has(event.vehicleId)) continue;
      if (client.scope === "vehicle" && client.targetVehicleId !== event.vehicleId) continue;
      if (client.scope === "bbox" && client.bbox) {
        const { minLat, maxLat, minLng, maxLng } = client.bbox;
        if (event.lat < minLat || event.lat > maxLat || event.lng < minLng || event.lng > maxLng) {
          continue;
        }
      }

      const lastSent = client.lastSentByVehicle.get(event.vehicleId) ?? 0;
      if (this.throttleMs > 0 && now - lastSent < this.throttleMs) continue;
      client.lastSentByVehicle.set(event.vehicleId, now);

      this.sendJson(client.socket, { type: "position.delta", data: event });
      delivered++;
    }
    return delivered;
  }

  broadcastTenantEvent(tenantId: string, type: "alert.created" | "command.updated", data: unknown): void {
    for (const client of this.clients) {
      if (!client.claims || client.socket.readyState !== WebSocket.OPEN) continue;
      if (client.allowedTenants !== null && !client.allowedTenants.has(tenantId)) continue;
      this.sendJson(client.socket, { type, data });
    }
  }

  close(): Promise<void> {
    for (const client of this.clients) {
      this.cleanup(client);
      client.socket.terminate();
    }
    this.clients.clear();
    return new Promise((resolve) => this.wss.close(() => resolve()));
  }

  private cleanup(state: ClientState): void {
    clearTimeout(state.authTimer);
    if (state.expiryTimer) clearTimeout(state.expiryTimer);
    this.clients.delete(state);
  }

  private sendJson(socket: WebSocket, payload: unknown): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }
}
