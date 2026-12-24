# Security, Hardening & Operations Guide

## 1. Non-TLS GPS Hardware Residual Risk (Client Sign-off Required)
Budget GPS trackers typically transmit over raw TCP without TLS/DTLS.
- **Controls implemented**:
  - Strict 15-digit Luhn IMEI validation and allowlist check before accepting telemetry.
  - Frame header + length cap + checksum validation before decoding any field.
  - Auth timeout (30 s), idle timeout (5 min), buffer cap (64 KB), and per-socket packet rate limit (20 pkt/s).
  - Impossible-jump anomaly flag (`> 250 km/h`) in `TelemetryProcessor`.
- **Residual risk**: Without TLS or carrier-level SIM authentication, an attacker on the network path who knows a valid IMEI could theoretically spoof TCP packets.
- **Recommended carrier mitigation**: Request a **private APN** / carrier IP whitelist from the M2M SIM operator (GP/Robi/Banglalink) and firewall the gateway TCP port strictly to the carrier's subnet.

## 2. Engine Cut-off Safety Checklist (Before Live Vehicles)
- Confirm relay wiring: **Normally Closed (NC)** strongly preferred (engine stays runnable if tracker loses power).
- Confirm behavior on GSM loss, tracker power loss, and reboot.
- Confirm manual bypass location for drivers/mechanics.
- Confirm real device protocol ACK packet hex and timeout behavior on a **bench rig** before deploying to any vehicle.
- Run `npm run demo:phase4` and `apps/api/src/command.test.ts` on every command-path change.

## 3. Linux Host Tuning for 10,000+ Concurrent TCP Sockets
```bash
# /etc/security/limits.conf
* soft nofile 65536
* hard nofile 65536

# /etc/sysctl.d/99-gps-gateway.conf
net.core.somaxconn = 8192
net.ipv4.tcp_max_syn_backlog = 8192
net.ipv4.ip_local_port_range = 10240 65535
net.ipv4.tcp_tw_reuse = 1
fs.file-max = 200000
```

## 4. Bangladesh Regulatory & Data Residency Checklist
- Confirm VTS license holder with client legal counsel.
- Host PostgreSQL/TimescaleDB, Redis, API, and TCP Gateway inside the required local Bangladesh datacenter jurisdiction.
- Maintain updated disclosure of public IP(s), domain(s), and server location if requested by BTRC.

## 5. Free/Open-Source Compliance Audit
- Maps: MapLibre (BSD-3) + OpenFreeMap tiles + `© OpenStreetMap contributors` attribution.
- Geocoding: **Disabled** (coordinates + `geo:` / `openstreetmap.org` links only).
- Login: Email + password (Argon2id) + rotating refresh tokens (no SMS OTP).
- Push: In-app WebSocket alerts (no FCM/APNs).
- Reports: `exceljs` (MIT) + Bangla-safe UTF-8 print-to-PDF HTML (local volume storage).
- Android: Locally signed APK (`keytool` + Gradle).
