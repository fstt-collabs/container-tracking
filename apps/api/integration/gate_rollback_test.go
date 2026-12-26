package integration

import (
	"strconv"
	"testing"
	"time"

	"container-tracking/api/internal/movement"
)

func TestFailedCorrectionCanBeRetried(t *testing.T) {
	ctx := t.Context()
	db := isolatedDatabase(t)
	s, err := movement.Open(ctx, db, "registry")
	if err != nil {
		t.Fatal(err)
	}
	roles := movement.PilotActors()
	plan := movement.Plan{EquipmentID: "equipment", OriginID: "north-depot", DestinationID: "rail-terminal"}
	trip, err := s.Create(ctx, roles["DISPATCH"], plan, "tx")
	if err != nil {
		t.Fatal(err)
	}
	id, err := strconv.ParseInt(trip.ID, 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	active := map[string]string{"equipment": "tx"}
	gate := movement.Gate{Kind: "gate_in", Passage: movement.Passage{OccurredAt: time.Now().Add(-time.Hour)}}
	original, err := s.Record(ctx, roles["TERMINAL"], active, id, gate)
	if err != nil {
		t.Fatal(err)
	}
	target, err := strconv.ParseInt(original.ID, 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	// A deferred test-only trigger forces a failure after INSERT succeeds.
	_, err = db.Exec(ctx, `
CREATE FUNCTION reject_commit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'simulated commit failure'; END; $$;
CREATE CONSTRAINT TRIGGER reject_gate AFTER INSERT ON gate_reports
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_commit();`)
	if err != nil {
		t.Fatal(err)
	}
	fix := movement.Correction{Passage: movement.Passage{OccurredAt: gate.OccurredAt.Add(-time.Minute)}, Reason: "verified receipt"}
	if _, err := s.Correct(ctx, roles["SUPERVISOR"], active, target, fix); err == nil {
		t.Fatal("accepted failed commit")
	}
	trips, err := s.List(ctx, "equipment", "tx")
	if err != nil || len(trips) != 1 || len(trips[0].Reports) != 1 || *trips[0].Latest != original.ID {
		t.Fatal("failed revision changed history", trips, err)
	}
	if _, err = db.Exec(ctx, "DROP TRIGGER reject_gate ON gate_reports"); err != nil {
		t.Fatal(err)
	}
	revision, err := s.Correct(ctx, roles["SUPERVISOR"], active, target, fix)
	if err != nil || revision.Corrects == nil || *revision.Corrects != original.ID {
		t.Fatal(revision, err)
	}
}
