-- Post-MVP Phase 2 migration: share links, parking mode, maintenance reminders, manual payment records.
-- Live bKash/Nagad integration is intentionally deferred until merchant credentials & API docs arrive.

CREATE TABLE share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_share_links_vehicle ON share_links(vehicle_id, expires_at DESC);

CREATE TABLE parking_modes (
  vehicle_id UUID PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  armed BOOLEAN NOT NULL DEFAULT false,
  anchor_loc GEOGRAPHY(Point, 4326),
  radius_m INT NOT NULL DEFAULT 50 CHECK (radius_m >= 10 AND radius_m <= 1000),
  armed_by UUID NULL REFERENCES users(id),
  armed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE maintenance_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('service', 'oil', 'tire', 'fitness', 'tax_token', 'insurance', 'route_permit', 'other')),
  title TEXT NOT NULL,
  due_date TIMESTAMPTZ,
  due_odometer_m BIGINT,
  notes TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_maintenance_tenant ON maintenance_reminders(tenant_id, completed_at, due_date);

-- Provider-agnostic payment ledger for manual reconciliation today and bKash/Nagad adapters later.
CREATE TABLE payment_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  subscription_id UUID NULL REFERENCES subscriptions(id),
  provider TEXT NOT NULL CHECK (provider IN ('manual_cash', 'manual_bank', 'bkash', 'nagad')),
  external_ref TEXT,
  amount_bdt NUMERIC(12, 2) NOT NULL CHECK (amount_bdt > 0),
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('pending', 'recorded', 'verified', 'refunded')),
  recorded_by UUID NULL REFERENCES users(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE parking_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_records ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['share_links', 'parking_modes', 'maintenance_reminders', 'payment_records']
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
