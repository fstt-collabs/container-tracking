package integration

import (
	"errors"
	"testing"

	"container-tracking/api/internal/movement"
	"github.com/jackc/pgx/v5/pgconn"
)

// Bypass HTTP and store validation to verify PostgreSQL itself preserves
// provenance, even if a future writer accidentally changes a link.
func TestGateRevisionConstraints(t *testing.T) {
	ctx := t.Context()
	db := isolatedDatabase(t)
	if _, err := movement.Open(ctx, db, "registry"); err != nil {
		t.Fatal(err)
	}
	_, err := db.Exec(ctx, `
INSERT INTO movements(registry,equipment_id,registration_tx,origin_id,destination_id,planned_by,planning_org)
SELECT 'registry','equipment','tx','north-depot','rail-terminal','dispatch','pilot' FROM generate_series(1,2);
INSERT INTO gate_reports(movement_id,kind,occurred_at,facility_id,organization_id,author_id)
VALUES (1,'gate_in',now(),'rail-terminal','terminal-org','terminal-1');`)
	if err != nil {
		t.Fatal(err)
	}
	const insert = `INSERT INTO gate_reports(movement_id,kind,occurred_at,facility_id,organization_id,author_id,corrects_report_id,reason)
VALUES ($1,$2,now(),$3,$4,'terminal-2',1,$5)`
	for _, tc := range []struct {
		name                               string
		trip                               int
		kind, facility, org, reason, state string
	}{
		{"other trip", 2, "gate_in", "rail-terminal", "terminal-org", "revision", "23503"},
		{"other gate", 1, "gate_out", "rail-terminal", "terminal-org", "revision", "23503"},
		{"other facility", 1, "gate_in", "north-depot", "terminal-org", "revision", "23503"},
		{"other organization", 1, "gate_in", "rail-terminal", "other", "revision", "23503"},
		{"no reason", 1, "gate_in", "rail-terminal", "terminal-org", "   ", "23514"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := db.Exec(ctx, insert, tc.trip, tc.kind, tc.facility, tc.org, tc.reason)
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) || pgErr.Code != tc.state {
				t.Fatalf("expected SQLSTATE %s, got %v", tc.state, err)
			}
		})
	}
	if _, err := db.Exec(ctx, insert, 1, "gate_in", "rail-terminal", "terminal-org", "verified receipt"); err != nil {
		t.Fatal(err)
	}
}
