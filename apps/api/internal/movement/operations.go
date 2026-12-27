package movement

import (
	"context"
	"strings"
	"time"
)

type OperationInput struct {
	Kind          string    `json:"kind"`
	OccurredAt    time.Time `json:"occurredAt"`
	TripReference *string   `json:"tripReference"`
	Details       *string   `json:"details"`
	Evidence      *string   `json:"evidenceReference"`
}

type Operation struct {
	OperationInput
	ID           string    `json:"id"`
	RecordedAt   time.Time `json:"recordedAt"`
	Organization string    `json:"organizationId"`
	Author       string    `json:"authorId"`
	Facility     string    `json:"facilityId,omitempty"`
}

func Facilities() []Facility {
	return []Facility{depot, terminal, seaport}
}

func (s *Store) RecordOperation(ctx context.Context, actor Actor, equipment, registrationTx string, input OperationInput) (Operation, error) {
	if actor.Role != "dispatch" && actor.Role != "reporter" {
		return Operation{}, ErrForbidden
	}
	switch input.Kind {
	case "commissioned", "allocated", "loaded", "sealed", "inspected", "damage_reported",
		"document_recorded", "delivered", "unloaded", "empty_returned", "stored",
		"reassigned", "maintenance_started", "maintenance_completed", "returned_to_service", "trip_closed":
	default:
		return Operation{}, ErrInvalid
	}
	if input.OccurredAt.IsZero() {
		return Operation{}, ErrInvalid
	}
	for _, ref := range []**string{&input.TripReference, &input.Evidence} {
		if err := normalizeReference(ref); err != nil {
			return Operation{}, err
		}
	}
	if input.Details != nil {
		details := strings.TrimSpace(*input.Details)
		if strings.ContainsRune(details, 0) {
			return Operation{}, ErrInvalid
		}
		input.Details = &details
	}
	o := Operation{OperationInput: input, Author: actor.ID, Organization: actor.Organization, Facility: actor.Facility}
	err := s.db.QueryRow(ctx, `INSERT INTO operational_records
		(registry,equipment_id,registration_tx,kind,occurred_at,organization_id,author_id,facility_id,trip_reference,details,evidence_reference)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id::text,occurred_at,recorded_at`,
		s.registry, equipment, registrationTx, o.Kind, o.OccurredAt, o.Organization,
		o.Author, o.Facility, o.TripReference, o.Details, o.Evidence).Scan(&o.ID, &o.OccurredAt, &o.RecordedAt)
	return o, err
}

func (s *Store) ListOperations(ctx context.Context, equipment, registrationTx string) ([]Operation, error) {
	rows, err := s.db.Query(ctx, `SELECT id::text,kind,occurred_at,recorded_at,organization_id,
		author_id,facility_id,trip_reference,details,evidence_reference
		FROM operational_records WHERE registry=$1 AND equipment_id=$2 AND registration_tx=$3
		ORDER BY occurred_at,id`, s.registry, equipment, registrationTx)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := []Operation{}
	for rows.Next() {
		var o Operation
		if err := rows.Scan(&o.ID, &o.Kind, &o.OccurredAt, &o.RecordedAt, &o.Organization,
			&o.Author, &o.Facility, &o.TripReference, &o.Details, &o.Evidence); err != nil {
			return nil, err
		}
		records = append(records, o)
	}
	return records, rows.Err()
}
