import http from "node:http";

export interface GatewayMetricsSnapshot {
  activeConnections: number;
  authenticatedSessions: number;
  totalConnectionsAccepted: number;
  rejectedMaxConnections: number;
  rejectedAllowlist: number;
  rejectedRateLimit: number;
  rejectedAuthTimeout: number;
  rejectedMalformed: number;
  droppedGarbageBytes: number;
  framesDecoded: number;
  telemetryPublished: number;
  commandSent: number;
  commandFailed: number;
  commandAckReceived: number;
}

export class GatewayMetrics {
  public activeConnections = 0;
  public authenticatedSessions = 0;
  public totalConnectionsAccepted = 0;
  public rejectedMaxConnections = 0;
  public rejectedAllowlist = 0;
  public rejectedRateLimit = 0;
  public rejectedAuthTimeout = 0;
  public rejectedMalformed = 0;
  public droppedGarbageBytes = 0;
  public framesDecoded = 0;
  public telemetryPublished = 0;
  public commandSent = 0;
  public commandFailed = 0;
  public commandAckReceived = 0;

  snapshot(): GatewayMetricsSnapshot {
    return {
      activeConnections: this.activeConnections,
      authenticatedSessions: this.authenticatedSessions,
      totalConnectionsAccepted: this.totalConnectionsAccepted,
      rejectedMaxConnections: this.rejectedMaxConnections,
      rejectedAllowlist: this.rejectedAllowlist,
      rejectedRateLimit: this.rejectedRateLimit,
      rejectedAuthTimeout: this.rejectedAuthTimeout,
      rejectedMalformed: this.rejectedMalformed,
      droppedGarbageBytes: this.droppedGarbageBytes,
      framesDecoded: this.framesDecoded,
      telemetryPublished: this.telemetryPublished,
      commandSent: this.commandSent,
      commandFailed: this.commandFailed,
      commandAckReceived: this.commandAckReceived,
    };
  }

  toPrometheusText(): string {
    const s = this.snapshot();
    const lines = [
      "# TYPE gps_gw_active_connections gauge",
      `gps_gw_active_connections ${s.activeConnections}`,
      "# TYPE gps_gw_authenticated_sessions gauge",
      `gps_gw_authenticated_sessions ${s.authenticatedSessions}`,
      "# TYPE gps_gw_connections_accepted_total counter",
      `gps_gw_connections_accepted_total ${s.totalConnectionsAccepted}`,
      "# TYPE gps_gw_rejected_total counter",
      `gps_gw_rejected_total{reason="max_connections"} ${s.rejectedMaxConnections}`,
      `gps_gw_rejected_total{reason="allowlist"} ${s.rejectedAllowlist}`,
      `gps_gw_rejected_total{reason="rate_limit"} ${s.rejectedRateLimit}`,
      `gps_gw_rejected_total{reason="auth_timeout"} ${s.rejectedAuthTimeout}`,
      `gps_gw_rejected_total{reason="malformed"} ${s.rejectedMalformed}`,
      "# TYPE gps_gw_dropped_garbage_bytes_total counter",
      `gps_gw_dropped_garbage_bytes_total ${s.droppedGarbageBytes}`,
      "# TYPE gps_gw_frames_decoded_total counter",
      `gps_gw_frames_decoded_total ${s.framesDecoded}`,
      "# TYPE gps_gw_telemetry_published_total counter",
      `gps_gw_telemetry_published_total ${s.telemetryPublished}`,
      "# TYPE gps_gw_commands_total counter",
      `gps_gw_commands_total{status="sent"} ${s.commandSent}`,
      `gps_gw_commands_total{status="failed"} ${s.commandFailed}`,
      `gps_gw_commands_total{status="ack"} ${s.commandAckReceived}`,
    ];
    return `${lines.join("\n")}\n`;
  }
}

export function startHealthServer(
  port: number,
  metrics: GatewayMetrics,
): http.Server {
  const server = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, ...metrics.snapshot() }));
      return;
    }
    if (req.url === "/metrics") {
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
      res.end(metrics.toPrometheusText());
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  server.listen(port, "0.0.0.0");
  return server;
}
