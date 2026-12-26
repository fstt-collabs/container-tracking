package movement

import (
	"context"
	_ "embed"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed schema.sql
var schema string

type Store struct {
	db       *pgxpool.Pool
	registry string
}

func Open(ctx context.Context, db *pgxpool.Pool, registry string) (*Store, error) {
	// One multi-statement execution runs in a single implicit PostgreSQL transaction.
	if _, err := db.Exec(ctx, schema); err != nil {
		return nil, err
	}
	return &Store{db, registry}, nil
}

func (s *Store) Create(ctx context.Context, actor Actor, p Plan, registrationTx string) (Movement, error) {
	if actor.Role != "dispatch" {
		return Movement{}, ErrForbidden
	}
	if p.OriginID != depot.ID || p.DestinationID != terminal.ID {
		return Movement{}, ErrInvalid
	}
	if err := normalizeReference(&p.DispatchReference); err != nil {
		return Movement{}, err
	}
	m := planned("", p.EquipmentID, p.DispatchReference)
	err := s.db.QueryRow(ctx, `INSERT INTO movements
(registry,equipment_id,registration_tx,origin_id,destination_id,dispatch_reference,planned_by,planning_org)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text,planned_by,planning_org,planned_at`,
		s.registry, p.EquipmentID, registrationTx, p.OriginID, p.DestinationID, p.DispatchReference, actor.ID, actor.Organization).Scan(&m.ID, &m.PlannedBy, &m.PlanningOrg, &m.PlannedAt)
	if err != nil {
		return Movement{}, err
	}
	return m, nil
}

// List reads plans and revisions in one PostgreSQL snapshot.
func (s *Store) List(ctx context.Context, equipment, registrationTx string) ([]Movement, error) {
	rows, err := s.db.Query(ctx, `SELECT m.id::text,m.dispatch_reference,m.planned_by,m.planning_org,m.planned_at,
r.id::text,r.kind,r.occurred_at,r.recorded_at,r.facility_id,r.organization_id,
r.author_id,r.evidence_reference,r.corrects_report_id::text,r.reason
FROM movements m LEFT JOIN gate_reports r ON m.id=r.movement_id
WHERE m.registry=$1 AND m.equipment_id=$2 AND m.registration_tx=$3
ORDER BY m.id DESC,r.id`, s.registry, equipment, registrationTx)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Movement{}
	for rows.Next() {
		var id, planner, organization string
		var plannedAt time.Time
		var ref, reportID, kind, facility, org, author *string
		var occurred, recorded *time.Time
		var r Report
		if err := rows.Scan(&id, &ref, &planner, &organization, &plannedAt, &reportID, &kind, &occurred, &recorded, &facility, &org, &author, &r.Evidence, &r.Corrects, &r.Reason); err != nil {
			return nil, err
		}
		if len(result) == 0 || result[len(result)-1].ID != id {
			m := planned(id, equipment, ref)
			m.PlannedBy, m.PlanningOrg, m.PlannedAt = planner, organization, plannedAt
			result = append(result, m)
		}
		if reportID != nil {
			r.ID, r.MovementID, r.Kind = *reportID, id, *kind
			r.OccurredAt, r.RecordedAt = *occurred, *recorded
			r.Facility, r.Organization, r.Author = *facility, *org, *author
			result[len(result)-1].appendReport(r)
		}
	}
	return result, rows.Err()
}
