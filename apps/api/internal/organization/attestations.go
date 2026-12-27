package organization

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"slices"
	"strconv"
	"time"

	"container-tracking/api/internal/movement"
	"github.com/jackc/pgx/v5"
)

const gateFormat = "portline-gate-v1"

type GateLeg struct {
	Network      string `json:"network"`
	Registry     string `json:"registry"`
	Equipment    string `json:"equipmentId"`
	Registration string `json:"registrationTx"`
	ID           string `json:"sharedLegId"`
	Origin       string `json:"originId"`
	Destination  string `json:"destinationId"`
	Mode         string `json:"mode"`
}

type GateVersion struct {
	ID         string `json:"id"`
	Corrects   string `json:"corrects,omitempty"`
	OccurredAt string `json:"occurredAt"`
	RecordedAt string `json:"recordedAt"`
}

type GateReport struct {
	GateLeg
	Format       string        `json:"format"`
	Organization string        `json:"organizationId"`
	KeyID        string        `json:"keyId"`
	Facility     string        `json:"facilityId"`
	Kind         string        `json:"kind"`
	Versions     []GateVersion `json:"versions"`
}

type Envelope struct {
	Report    GateReport `json:"report"`
	Signature string     `json:"signature"`
}

func (s *Store) SignGate(registry, registration, kind string, leg movement.Movement) (Envelope, error) {
	report := GateReport{
		GateLeg: GateLeg{s.Network, registry, leg.EquipmentID, registration, leg.SharedLegID, leg.Origin.ID, leg.Destination.ID, leg.Mode},
		Format:  gateFormat, Organization: s.ID, KeyID: s.KeyID, Kind: kind, Facility: leg.Origin.ID,
	}
	if kind == "gate_in" {
		report.Facility = leg.Destination.ID
	}
	for _, version := range leg.Reports {
		if version.Kind != kind {
			continue
		}
		if version.Organization != s.ID || version.Facility != report.Facility {
			return Envelope{}, movement.ErrForbidden
		}
		v := GateVersion{
			ID: version.ID, OccurredAt: version.OccurredAt.UTC().Format(time.RFC3339Nano),
			RecordedAt: version.RecordedAt.UTC().Format(time.RFC3339Nano),
		}
		if version.Corrects != nil {
			v.Corrects = *version.Corrects
		}
		report.Versions = append(report.Versions, v)
	}
	if len(report.Versions) == 0 {
		return Envelope{}, movement.ErrMissing
	}
	if err := s.validateReport(report); err != nil {
		return Envelope{}, err
	}
	raw, err := json.Marshal(report)
	if err != nil {
		return Envelope{}, err
	}
	return Envelope{Report: report, Signature: base64.StdEncoding.EncodeToString(ed25519.Sign(s.private, raw))}, nil
}

func (s *Store) validateReport(r GateReport) error {
	if r.Format != gateFormat || r.Network != s.Network || !movement.ValidSharedLeg(r.ID) ||
		r.Origin == r.Destination || s.Owners[r.Origin] == "" || s.Owners[r.Destination] == "" ||
		(r.Mode != "road" && r.Mode != "rail" && r.Mode != "sea") || len(r.Versions) == 0 || len(r.Versions) > 64 {
		return movement.ErrInvalid
	}
	switch r.Kind {
	case "gate_out":
		if r.Facility != r.Origin {
			return movement.ErrInvalid
		}
	case "gate_in":
		if r.Facility != r.Destination {
			return movement.ErrInvalid
		}
	default:
		return movement.ErrInvalid
	}
	if s.Owners[r.Facility] != r.Organization {
		return movement.ErrForbidden
	}
	var previous int64
	for i, v := range r.Versions {
		id, err := strconv.ParseInt(v.ID, 10, 64)
		if err != nil || id <= previous || strconv.FormatInt(id, 10) != v.ID ||
			(i == 0 && v.Corrects != "") || (i > 0 && v.Corrects != r.Versions[i-1].ID) {
			return movement.ErrInvalid
		}
		for _, value := range []string{v.OccurredAt, v.RecordedAt} {
			t, err := time.Parse(time.RFC3339Nano, value)
			if err != nil || t.IsZero() || t.UTC().Format(time.RFC3339Nano) != value {
				return movement.ErrInvalid
			}
		}
		previous = id
	}
	return nil
}

func (s *Store) ImportGate(ctx context.Context, envelope Envelope, leg *movement.Movement) error {
	r := envelope.Report
	if err := s.validateReport(r); err != nil {
		return err
	}
	public, _ := base64.StdEncoding.DecodeString(s.Members[r.Organization].Keys[r.KeyID])
	signature, err := base64.StdEncoding.DecodeString(envelope.Signature)
	if r.Organization == s.ID || len(public) != ed25519.PublicKeySize || err != nil {
		return movement.ErrForbidden
	}
	raw, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if !ed25519.Verify(public, raw, signature) {
		return movement.ErrForbidden
	}
	if leg != nil && (leg.Origin.ID != r.Origin || leg.Destination.ID != r.Destination || leg.Mode != r.Mode) {
		return movement.ErrSharedLeg
	}
	body, err := json.Marshal(envelope)
	if err != nil {
		return err
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	key := []any{r.Network, r.Registry, r.Equipment, r.Registration, r.ID, r.Kind}
	tag, err := tx.Exec(ctx, `INSERT INTO org_gate_attestations
(network,registry,equipment,registration_tx,leg_id,kind,envelope) VALUES ($1,$2,$3,$4,$5::text::uuid,$6,$7)
ON CONFLICT DO NOTHING`, append(key, body)...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var existing Envelope
		err = tx.QueryRow(ctx, `SELECT envelope FROM org_gate_attestations
WHERE network=$1 AND registry=$2 AND equipment=$3 AND registration_tx=$4 AND leg_id=$5::text::uuid AND kind=$6
FOR UPDATE`, key...).Scan(&existing)
		if err != nil {
			return err
		}
		old := existing.Report
		common := min(len(old.Versions), len(r.Versions))
		if old.GateLeg != r.GateLeg || old.Organization != r.Organization ||
			!slices.Equal(old.Versions[:common], r.Versions[:common]) {
			return movement.ErrSharedLeg
		}
		if len(r.Versions) > len(old.Versions) {
			_, err = tx.Exec(ctx, `UPDATE org_gate_attestations SET envelope=$7
WHERE network=$1 AND registry=$2 AND equipment=$3 AND registration_tx=$4 AND leg_id=$5::text::uuid AND kind=$6`,
				append(key, body)...)
			if err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}

func (s *Store) GateReports(ctx context.Context, registry, equipment, registration string) ([]Envelope, error) {
	rows, err := s.db.Query(ctx, `SELECT envelope FROM org_gate_attestations
WHERE network=$1 AND registry=$2 AND equipment=$3 AND registration_tx=$4 ORDER BY leg_id,kind`,
		s.Network, registry, equipment, registration)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[Envelope])
}
