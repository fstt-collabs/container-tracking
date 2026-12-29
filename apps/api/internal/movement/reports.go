package movement

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type Passage struct {
	Details    *string   `json:"details"`
	OccurredAt time.Time `json:"occurredAt"`
	Evidence   *string   `json:"evidenceReference"`
}

type Gate struct {
	Passage
	Kind string `json:"kind"`
}

type Correction struct {
	Passage
	Reason string `json:"reason"`
}

func (s *Store) Record(ctx context.Context, actor Actor, active map[string]string, id int64, g Gate) (Report, error) {
	if g.Kind != "gate_in" && g.Kind != "gate_out" {
		return Report{}, ErrInvalid
	}
	return s.appendVersion(ctx, actor, active, id, g.Kind, g.Passage, nil)
}

func (s *Store) Correct(ctx context.Context, actor Actor, active map[string]string, id int64, c Correction) (Report, error) {
	reason := strings.TrimSpace(c.Reason)
	if reason == "" || strings.ContainsRune(reason, 0) {
		return Report{}, ErrInvalid
	}
	return s.appendVersion(ctx, actor, active, id, "", c.Passage, &reason)
}

func (a Actor) canReport(kind, origin, destination string, owners map[string]string) bool {
	if a.Role != "reporter" || owners[a.Facility] == "" || owners[a.Facility] != a.Organization {
		return false
	}
	switch kind {
	case "gate_out":
		return a.Facility == origin
	case "gate_in":
		return a.Facility == destination
	}
	return false
}

func (s *Store) appendVersion(ctx context.Context, actor Actor, active map[string]string, target int64, kind string, p Passage, reason *string) (Report, error) {
	if p.OccurredAt.IsZero() {
		return Report{}, ErrInvalid
	}
	if err := normalizeReference(&p.Evidence); err != nil {
		return Report{}, err
	}
	if p.Details != nil {
		details := strings.TrimSpace(*p.Details)
		if details == "" || strings.ContainsRune(details, 0) {
			return Report{}, ErrInvalid
		}
		p.Details = &details
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Report{}, err
	}
	defer tx.Rollback(ctx)
	var equipment, registrationTx, origin, destination string
	r := Report{Kind: kind, OccurredAt: p.OccurredAt, Evidence: p.Evidence, Details: p.Details, Reason: reason, Author: actor.ID, Organization: actor.Organization, Facility: actor.Facility}
	if reason == nil {
		err = tx.QueryRow(ctx, `SELECT id::text,equipment_id,registration_tx,origin_id,destination_id
FROM movements WHERE registry=$1 AND id=$2`, s.registry, target).Scan(&r.MovementID, &equipment, &registrationTx, &origin, &destination)
	} else {
		var facility, org string
		err = tx.QueryRow(ctx, `SELECT m.id::text,m.equipment_id,m.registration_tx,m.origin_id,m.destination_id,
r.id::text,r.kind,r.facility_id,r.organization_id
FROM gate_reports r JOIN movements m ON r.movement_id=m.id
WHERE m.registry=$1 AND r.id=$2 FOR UPDATE OF r`, s.registry, target).Scan(&r.MovementID, &equipment, &registrationTx, &origin, &destination, &r.Corrects, &r.Kind, &facility, &org)
		if err == nil && (facility != actor.Facility || org != actor.Organization) {
			return Report{}, ErrForbidden
		}
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return Report{}, ErrMissing
	}
	if err != nil {
		return Report{}, err
	}
	if current, ok := active[equipment]; !ok || current != registrationTx {
		return Report{}, ErrMissing
	}
	if !actor.canReport(r.Kind, origin, destination, s.owners) {
		return Report{}, ErrForbidden
	}

	// The unique indexes arbitrate even when concurrent requests target
	// the same original or revision. A stale predecessor cannot branch.
	err = tx.QueryRow(ctx, `INSERT INTO gate_reports
(movement_id,kind,occurred_at,facility_id,organization_id,author_id,evidence_reference,corrects_report_id,reason,details)
VALUES ($1::text::bigint,$2,$3,$4,$5,$6,$7,$8::text::bigint,$9,$10)
RETURNING id::text,recorded_at,occurred_at`, r.MovementID, r.Kind, r.OccurredAt, r.Facility, r.Organization, r.Author, r.Evidence, r.Corrects, r.Reason, r.Details).Scan(&r.ID, &r.RecordedAt, &r.OccurredAt)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		switch pgErr.ConstraintName {
		case "one_gate_original":
			return Report{}, ErrDuplicateGate
		case "one_gate_successor":
			return Report{}, ErrStaleReport
		}
	}
	if err != nil {
		return Report{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return Report{}, err
	}
	return r, nil
}
