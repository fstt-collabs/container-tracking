// Package movement records facility observations independently of finalized custody.
package movement

import (
	"errors"
	"time"
)

var (
	ErrInvalid       = errors.New("invalid movement or report")
	ErrForbidden     = errors.New("action not allowed for this identity")
	ErrMissing       = errors.New("record not found")
	ErrDuplicateGate = errors.New("gate already reported, correct the existing report")
	ErrStaleReport   = errors.New("report already corrected, reload the latest version")
	ErrSharedLeg     = errors.New("shared leg conflicts with an existing record")
)

type Actor struct {
	ID, Organization, Facility, Role string
}

type Facility struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

var depot = Facility{"north-depot", "North Depot"}
var terminal = Facility{"rail-terminal", "Rail Terminal"}
var seaport = Facility{"sea-terminal", "Sea Terminal"}

var facilities = map[string]Facility{
	depot.ID: depot, terminal.ID: terminal, seaport.ID: seaport,
}

type Plan struct {
	EquipmentID       string  `json:"equipmentId"`
	OriginID          string  `json:"originId"`
	DestinationID     string  `json:"destinationId"`
	DispatchReference *string `json:"dispatchReference"`
	Mode              string  `json:"mode"`
	TripReference     *string `json:"tripReference"`
	LoadState         string  `json:"loadState"`
	SharedLegID       string  `json:"sharedLegId"`
}

type Movement struct {
	PlannedBy         string    `json:"plannedBy"`
	PlanningOrg       string    `json:"planningOrganizationId"`
	PlannedAt         time.Time `json:"plannedAt"`
	ID                string    `json:"id"`
	EquipmentID       string    `json:"equipmentId"`
	Mode              string    `json:"mode"`
	Origin            Facility  `json:"origin"`
	Destination       Facility  `json:"destination"`
	DispatchReference *string   `json:"dispatchReference"`
	TripReference     *string   `json:"tripReference,omitempty"`
	LoadState         string    `json:"loadState,omitempty"`
	SharedLegID       string    `json:"sharedLegId,omitempty"`
	Status            string    `json:"status"`
	Latest            *string   `json:"latestReportId"`
	GateOut           *string   `json:"effectiveGateOutId"`
	GateIn            *string   `json:"effectiveGateInId"`
	Reports           []Report  `json:"reports"`
}

type Report struct {
	Details      *string   `json:"details,omitempty"`
	ID           string    `json:"id"`
	MovementID   string    `json:"movementId"`
	Kind         string    `json:"kind"`
	OccurredAt   time.Time `json:"occurredAt"`
	RecordedAt   time.Time `json:"recordedAt"`
	Facility     string    `json:"facilityId"`
	Organization string    `json:"organizationId"`
	Author       string    `json:"authorId"`
	Evidence     *string   `json:"evidenceReference"`
	Corrects     *string   `json:"correctsReportId"`
	Reason       *string   `json:"reason"`
}

func planned(id, equipment string, ref *string) Movement {
	return Movement{ID: id, EquipmentID: equipment, Mode: "road", Origin: depot, Destination: terminal, DispatchReference: ref, Status: "planned", Reports: []Report{}}
}

// Reports arrive in ascending identity order. Each gate has one original
// and at most one successor per version, with strictly increasing IDs.
func (m *Movement) appendReport(r Report) {
	m.Reports = append(m.Reports, r)
	if r.Kind == "gate_in" {
		m.GateIn = &r.ID
	} else {
		m.GateOut = &r.ID
	}
	if m.GateIn != nil {
		m.Status = "gate_in_reported"
		m.Latest = m.GateIn
	} else {
		m.Status = "awaiting_gate_in"
		m.Latest = m.GateOut
	}
}
