-- Registration rows are replaced on every projection refresh. Keep the
-- registration identity here independently of those transient rows.
CREATE TABLE IF NOT EXISTS movements (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    registry text NOT NULL,
    equipment_id text NOT NULL,
    registration_tx text NOT NULL,
    mode text NOT NULL DEFAULT 'road',
    origin_id text NOT NULL,
    destination_id text NOT NULL CHECK (destination_id <> origin_id),
    dispatch_reference text,
    planned_by text NOT NULL,
    planning_org text NOT NULL,
    planned_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conrelid = 'movements'::regclass AND conname = 'movement_supported_mode') THEN
        ALTER TABLE movements DROP CONSTRAINT IF EXISTS movements_mode_check,
            ADD CONSTRAINT movement_supported_mode CHECK (mode IN ('road', 'rail', 'sea'));
    END IF;
END $$;
ALTER TABLE movements ADD COLUMN IF NOT EXISTS trip_reference text,
    ADD COLUMN IF NOT EXISTS load_state text NOT NULL DEFAULT '' CHECK (load_state IN ('', 'empty', 'loaded')),
    ADD COLUMN IF NOT EXISTS shared_leg_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS movements_shared_leg
    ON movements (registry, equipment_id, registration_tx, shared_leg_id);
CREATE INDEX IF NOT EXISTS movements_registration
    ON movements (registry, equipment_id, registration_tx, id);

CREATE TABLE IF NOT EXISTS gate_reports (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    movement_id bigint NOT NULL REFERENCES movements,
    kind text NOT NULL CHECK (kind IN ('gate_out', 'gate_in')),
    occurred_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    facility_id text NOT NULL,
    organization_id text NOT NULL,
    author_id text NOT NULL,
    evidence_reference text,
    corrects_report_id bigint,
    reason text,
    CHECK ((corrects_report_id IS NULL AND reason IS NULL) OR
           (corrects_report_id < id AND corrects_report_id IS NOT NULL AND
            reason IS NOT NULL AND btrim(reason) <> '')),
    UNIQUE (id, movement_id, kind, facility_id, organization_id),
    FOREIGN KEY (corrects_report_id, movement_id, kind, facility_id, organization_id)
        REFERENCES gate_reports (id, movement_id, kind, facility_id, organization_id)
);
ALTER TABLE gate_reports ADD COLUMN IF NOT EXISTS details text;
CREATE INDEX IF NOT EXISTS reports_by_movement ON gate_reports (movement_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS one_gate_original
    ON gate_reports (movement_id, kind) WHERE corrects_report_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_gate_successor
    ON gate_reports (corrects_report_id) WHERE corrects_report_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS operational_records (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    registry text NOT NULL,
    equipment_id text NOT NULL,
    registration_tx text NOT NULL,
    kind text NOT NULL,
    occurred_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    organization_id text NOT NULL,
    author_id text NOT NULL,
    facility_id text NOT NULL,
    trip_reference text,
    details text,
    evidence_reference text
);
CREATE INDEX IF NOT EXISTS operational_records_registration
    ON operational_records (registry, equipment_id, registration_tx, occurred_at, id);
