-- ============================================================================
-- Migration 0002: Telemetry, Water Readings, Supply Schedule & Suppliers
-- Project: AquaLoop AI (PostgreSQL 15+ / Supabase PostgreSQL 17.12)
-- Authoritative Contract: docs/DATABASE_SCHEMA.md (v1.0)
-- Location: db/migrations/0002_telemetry_and_supply.sql
-- Depends on: 0001_roles_and_core.sql
--
-- Transaction boundary:
--   Managed by the outer migration transaction so 0001..0005 execute atomically.
--
-- Tables created (4 of 16; cumulative 10 of 16):
--   7. public.device_events (append-only telemetry packet ledger)
--   8. public.readings      (append-only tank level ledger)
--   9. public.supply_events
--  10. public.suppliers
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 7. public.device_events
-- ----------------------------------------------------------------------------
CREATE TABLE public.device_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    device_id UUID NOT NULL,
    event_id TEXT NOT NULL,
    boot_id BIGINT NOT NULL,
    boot_session_id TEXT NOT NULL,
    sequence BIGINT NOT NULL,
    payload JSONB NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_device_events_device
        FOREIGN KEY (site_id, device_id) REFERENCES public.devices(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT uq_device_events_device_event
        UNIQUE (device_id, event_id),
    CONSTRAINT chk_device_events_event_id
        CHECK (char_length(trim(event_id)) BETWEEN 1 AND 128),
    CONSTRAINT chk_device_events_boot_id
        CHECK (boot_id >= 0),
    CONSTRAINT chk_device_events_boot_session_id
        CHECK (char_length(trim(boot_session_id)) BETWEEN 1 AND 64),
    CONSTRAINT chk_device_events_sequence
        CHECK (sequence >= 0),
    CONSTRAINT chk_device_events_payload_object
        CHECK (jsonb_typeof(payload) = 'object')
);

-- ----------------------------------------------------------------------------
-- 8. public.readings
-- ----------------------------------------------------------------------------
CREATE TABLE public.readings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    tank_id UUID NOT NULL,
    device_id UUID NULL,
    event_id TEXT NULL,
    entered_by UUID NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    liters NUMERIC(12,2) NOT NULL,
    source TEXT NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_readings_tank
        FOREIGN KEY (site_id, tank_id) REFERENCES public.tanks(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_readings_device
        FOREIGN KEY (site_id, device_id) REFERENCES public.devices(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_readings_liters
        CHECK (liters >= 0 AND liters < 'Infinity'::numeric),
    CONSTRAINT chk_readings_source
        CHECK (source IN ('sensor', 'manual', 'simulated')),
    -- SQL 3VL-safe provenance matrix for sensor, manual, and simulated readings.
    CONSTRAINT chk_readings_source_provenance
        CHECK (
            (
                source = 'sensor'
                AND device_id IS NOT NULL
                AND event_id IS NOT NULL
                AND char_length(trim(event_id)) BETWEEN 1 AND 128
                AND entered_by IS NULL
            )
            OR (
                source = 'manual'
                AND device_id IS NULL
                AND event_id IS NULL
                AND entered_by IS NOT NULL
            )
            OR (
                source = 'simulated'
                AND event_id IS NULL
            )
        )
);

-- Conditional uniqueness constraint preventing duplicate per-tank readings for one telemetry packet.
CREATE UNIQUE INDEX uq_readings_device_event_tank
    ON public.readings (device_id, event_id, tank_id)
    WHERE device_id IS NOT NULL AND event_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 9. public.supply_events
-- ----------------------------------------------------------------------------
CREATE TABLE public.supply_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    expected_at TIMESTAMPTZ NOT NULL,
    expected_liters NUMERIC(12,2) NOT NULL,
    status TEXT NOT NULL,
    note TEXT NULL,
    created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_supply_events_expected_liters
        CHECK (expected_liters > 0 AND expected_liters < 'Infinity'::numeric),
    CONSTRAINT chk_supply_events_status
        CHECK (status IN ('scheduled', 'confirmed', 'delayed', 'arrived', 'cancelled')),
    CONSTRAINT chk_supply_events_note_length
        CHECK (note IS NULL OR char_length(note) <= 500)
);

-- ----------------------------------------------------------------------------
-- 10. public.suppliers
-- ----------------------------------------------------------------------------
CREATE TABLE public.suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    price_pkr_per_liter NUMERIC(10,4) NOT NULL,
    min_liters NUMERIC(12,2) NOT NULL,
    max_liters NUMERIC(12,2) NOT NULL,
    lead_hours NUMERIC(6,2) NOT NULL,
    delivery_fee_pkr NUMERIC(12,2) NOT NULL DEFAULT 0,
    is_fictional BOOLEAN NOT NULL DEFAULT true,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_suppliers_site_id
        UNIQUE (site_id, id),
    CONSTRAINT chk_suppliers_name
        CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
    CONSTRAINT chk_suppliers_price_pkr_per_liter
        CHECK (price_pkr_per_liter > 0 AND price_pkr_per_liter < 'Infinity'::numeric),
    CONSTRAINT chk_suppliers_min_liters
        CHECK (min_liters > 0 AND min_liters < 'Infinity'::numeric),
    CONSTRAINT chk_suppliers_max_liters
        CHECK (max_liters >= min_liters AND max_liters < 'Infinity'::numeric),
    CONSTRAINT chk_suppliers_lead_hours
        CHECK (lead_hours >= 0 AND lead_hours < 'Infinity'::numeric),
    CONSTRAINT chk_suppliers_delivery_fee_pkr
        CHECK (delivery_fee_pkr >= 0 AND delivery_fee_pkr < 'Infinity'::numeric)
);
