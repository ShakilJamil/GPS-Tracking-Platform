-- Phase 1 initial schema: PostgreSQL 16 + PostGIS + TimescaleDB
-- All timestamps are UTC TIMESTAMPTZ. Display conversion to Asia/Dhaka happens at API/UI/export edges.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- ---------------------------------------------------------------------------
-- Multi-tenancy & RBAC
-- ---------------------------------------------------------------------------
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NULL REFERENCES tenants(id),
  type TEXT NOT NULL CHECK (type IN ('platform', 'reseller', 'fleet')),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  max_devices INT NOT NULL DEFAULT 100 CHECK (max_devices >= 0),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'bn')),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'reseller', 'fleet_owner', 'sub_user')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  phone TEXT,
  pin_hash TEXT,
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'bn')),
  failed_login_attempts SMALLINT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_users_tenant_id ON users(tenant_id);

-- ---------------------------------------------------------------------------
-- Hardware Inventory: SIMs, Devices, Vehicles & Assignment History
-- ---------------------------------------------------------------------------
CREATE TABLE sims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  msisdn TEXT NOT NULL UNIQUE,
  iccid TEXT UNIQUE,
  carrier TEXT NOT NULL CHECK (carrier IN ('GP', 'Robi', 'BL', 'Teletalk', 'Other')),
  apn TEXT,
  plan_expiry TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'stock' CHECK (status IN ('stock', 'active', 'suspended', 'retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NULL REFERENCES tenants(id),
  sim_id UUID NULL UNIQUE REFERENCES sims(id),
  imei TEXT NOT NULL UNIQUE CHECK (imei ~ '^\d{15}$'),
  protocol TEXT NOT NULL,
  model TEXT,
  firmware TEXT,
  status TEXT NOT NULL DEFAULT 'stock' CHECK (status IN ('stock', 'active', 'suspended', 'retired')),
  allowlisted BOOLEAN NOT NULL DEFAULT true,
  cutoff_speed_limit_kph REAL NOT NULL DEFAULT 10.0 CHECK (cutoff_speed_limit_kph >= 0 AND cutoff_speed_limit_kph <= 50),
  cutoff_freshness_s INT NOT NULL DEFAULT 30 CHECK (cutoff_freshness_s >= 5 AND cutoff_freshness_s <= 300),
  relay_state TEXT NOT NULL DEFAULT 'unknown' CHECK (relay_state IN ('unknown', 'on', 'cut')),
  relay_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_devices_tenant_id ON devices(tenant_id);
CREATE INDEX idx_devices_allowlisted ON devices(imei) WHERE allowlisted = true AND status <> 'retired';

CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  plate_no TEXT,
  vehicle_type TEXT NOT NULL DEFAULT 'car',
  odometer_offset_m BIGINT NOT NULL DEFAULT 0,
  overspeed_limit_kph REAL,
  active_device_id UUID NULL UNIQUE REFERENCES devices(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_vehicles_tenant_id ON vehicles(tenant_id);

CREATE TABLE device_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  sim_id UUID NULL REFERENCES sims(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unassigned_at TIMESTAMPTZ,
  assigned_by UUID NULL REFERENCES users(id)
);

CREATE INDEX idx_device_assignments_device ON device_assignments(device_id, assigned_at DESC);
CREATE INDEX idx_device_assignments_vehicle ON device_assignments(vehicle_id, assigned_at DESC);

CREATE TABLE user_vehicle_permissions (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  can_view BOOLEAN NOT NULL DEFAULT true,
  can_manage_geofence BOOLEAN NOT NULL DEFAULT false,
  can_cutoff BOOLEAN NOT NULL DEFAULT false,
  can_restore BOOLEAN NOT NULL DEFAULT false,
  granted_by UUID NULL REFERENCES users(id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, vehicle_id)
);

-- ---------------------------------------------------------------------------
-- Telemetry (TimescaleDB Hypertable + Monotonic Latest State)
-- ---------------------------------------------------------------------------
CREATE TABLE positions (
  device_id UUID NOT NULL REFERENCES devices(id),
  device_time TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  tenant_id UUID NULL REFERENCES tenants(id),
  location GEOGRAPHY(Point, 4326) NOT NULL,
  speed_kph REAL NOT NULL DEFAULT 0,
  heading SMALLINT NOT NULL DEFAULT 0 CHECK (heading >= 0 AND heading <= 359),
  altitude_m REAL,
  satellites SMALLINT,
  hdop REAL,
  gps_valid BOOLEAN NOT NULL DEFAULT true,
  ignition BOOLEAN,
  external_power_mv INT,
  battery_pct SMALLINT CHECK (battery_pct IS NULL OR (battery_pct >= 0 AND battery_pct <= 100)),
  is_buffered BOOLEAN NOT NULL DEFAULT false,
  is_anomaly BOOLEAN NOT NULL DEFAULT false,
  relay_state TEXT CHECK (relay_state IS NULL OR relay_state IN ('unknown', 'on', 'cut')),
  raw_alarm_code INT,
  seq INT,
  ext JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (device_id, device_time)
);

SELECT create_hypertable(
  'positions',
  'device_time',
  chunk_time_interval => INTERVAL '1 day',
  if_not_exists => true
);

ALTER TABLE positions SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id',
  timescaledb.compress_orderby = 'device_time DESC'
);

SELECT add_compression_policy('positions', INTERVAL '7 days', if_not_exists => true);
-- Default raw retention policy (365 days); adjust per client contract before prod launch:
SELECT add_retention_policy('positions', INTERVAL '365 days', if_not_exists => true);

CREATE INDEX idx_positions_tenant_time ON positions(tenant_id, device_time DESC);

CREATE TABLE vehicle_latest_state (
  device_id UUID PRIMARY KEY REFERENCES devices(id),
  tenant_id UUID NULL REFERENCES tenants(id),
  vehicle_id UUID NULL REFERENCES vehicles(id),
  device_time TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  last_heartbeat_at TIMESTAMPTZ,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  speed_kph REAL NOT NULL DEFAULT 0,
  heading SMALLINT NOT NULL DEFAULT 0,
  hdop REAL,
  satellites SMALLINT,
  gps_valid BOOLEAN NOT NULL DEFAULT true,
  ignition BOOLEAN,
  external_power_mv INT,
  battery_pct SMALLINT,
  gsm_signal SMALLINT,
  relay_state TEXT NOT NULL DEFAULT 'unknown' CHECK (relay_state IN ('unknown', 'on', 'cut')),
  status TEXT NOT NULL DEFAULT 'stopped' CHECK (status IN ('moving', 'idle', 'stopped', 'offline'))
);

CREATE INDEX idx_vehicle_latest_tenant ON vehicle_latest_state(tenant_id);

-- ---------------------------------------------------------------------------
-- Trips & Stops (derived in Phase 2/3/5; schema laid down now for FK stability)
-- ---------------------------------------------------------------------------
CREATE TABLE trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  start_loc GEOGRAPHY(Point, 4326) NOT NULL,
  end_loc GEOGRAPHY(Point, 4326) NOT NULL,
  distance_m INT NOT NULL DEFAULT 0,
  max_speed_kph REAL NOT NULL DEFAULT 0,
  avg_speed_kph REAL NOT NULL DEFAULT 0,
  idle_sec INT NOT NULL DEFAULT 0,
  duration_sec INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_trips_vehicle_time ON trips(vehicle_id, start_time DESC);

CREATE TABLE stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  duration_sec INT NOT NULL DEFAULT 0,
  ignition_on BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX idx_stops_vehicle_time ON stops(vehicle_id, start_time DESC);

-- ---------------------------------------------------------------------------
-- Geofences & Alerts
-- ---------------------------------------------------------------------------
CREATE TABLE geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  shape_type TEXT NOT NULL CHECK (shape_type IN ('circle', 'polygon')),
  center GEOGRAPHY(Point, 4326),
  radius_m INT CHECK (radius_m IS NULL OR radius_m > 0),
  geom GEOGRAPHY(Polygon, 4326),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_geofences_geom ON geofences USING GIST (geom);
CREATE INDEX idx_geofences_center ON geofences USING GIST (center);

CREATE TABLE geofence_vehicles (
  geofence_id UUID NOT NULL REFERENCES geofences(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  alert_on_enter BOOLEAN NOT NULL DEFAULT true,
  alert_on_exit BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (geofence_id, vehicle_id)
);

CREATE TABLE alert_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NULL REFERENCES vehicles(id),
  type TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  threshold JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NULL REFERENCES vehicles(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  device_time TIMESTAMPTZ NOT NULL,
  location GEOGRAPHY(Point, 4326),
  speed_kph REAL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  acknowledged_by UUID NULL REFERENCES users(id),
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_alerts_tenant_time ON alerts(tenant_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Commands (Engine Cut-off / Restore) & Immutable Audit Log
-- ---------------------------------------------------------------------------
CREATE TABLE commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  vehicle_id UUID NULL REFERENCES vehicles(id),
  issued_by UUID NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('engine_cutoff', 'engine_restore', 'custom')),
  state TEXT NOT NULL CHECK (state IN ('requested', 'queued', 'sent', 'acknowledged', 'failed', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  ack_at TIMESTAMPTZ,
  attempt_count SMALLINT NOT NULL DEFAULT 0,
  precheck_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  failure_reason TEXT,
  device_serial INT,
  raw_ack_hex TEXT
);

-- At most one in-flight engine cut-off per device at any instant.
CREATE UNIQUE INDEX idx_commands_active_cutoff
  ON commands(device_id)
  WHERE type = 'engine_cutoff' AND state IN ('requested', 'queued', 'sent');

CREATE INDEX idx_commands_device_time ON commands(device_id, requested_at DESC);

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NULL REFERENCES tenants(id),
  actor_id UUID NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_tenant_time ON audit_logs(tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- ---------------------------------------------------------------------------
-- Subscriptions, Auth Tokens, Exports
-- ---------------------------------------------------------------------------
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NULL REFERENCES vehicles(id),
  plan_code TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'suspended'))
);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  issued_by UUID NULL REFERENCES users(id),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Generic endpoint store for future self-hosted push (e.g., ntfy / UnifiedPush / Web Push).
-- No proprietary FCM/APNs tokens are assumed or required.
CREATE TABLE notification_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transport TEXT NOT NULL CHECK (transport IN ('web_push', 'ntfy', 'unified_push')),
  endpoint TEXT NOT NULL UNIQUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE export_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  requested_by UUID NOT NULL REFERENCES users(id),
  report_type TEXT NOT NULL CHECK (report_type IN ('trips', 'mileage', 'idle', 'alerts')),
  format TEXT NOT NULL CHECK (format IN ('pdf', 'xlsx')),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'bn')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'ready', 'failed')),
  object_key TEXT,
  error TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Defense-in-depth Row-Level Security (RLS)
-- Backend sets `SET LOCAL app.tenant_id = '<uuid>'` per tenant transaction.
-- System workers set `SET LOCAL app.bypass_rls = 'true'` explicitly.
-- ---------------------------------------------------------------------------
ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE geofences ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE stops ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['vehicles', 'geofences', 'alerts', 'commands', 'trips', 'stops']
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (
        current_setting(''app.bypass_rls'', true) = ''true''
        OR tenant_id::text = current_setting(''app.tenant_id'', true)
      )',
      'tenant_isolation_' || tbl,
      tbl
    );
  END LOOP;
END $$;
