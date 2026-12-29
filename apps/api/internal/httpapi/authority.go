package httpapi

import (
	"net/http"
	"regexp"
	"strings"

	"container-tracking/api/internal/movement"
)

var authorityRequestID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func (p *Pilot) authorityAction(r *http.Request, req pilotRequest) (any, error) {
	if req.actor.Role != "adjudicator" {
		return nil, movement.ErrForbidden
	}
	equipment := strings.ToLower(r.PathValue("equipmentId"))
	if req.active[equipment] == "" {
		return nil, movement.ErrMissing
	}
	if req.retired[equipment] {
		return nil, errRetired
	}
	var input struct {
		transactionInput
		RequestID string `json:"requestId"`
	}
	if err := decodePilot(r, &input); err != nil {
		return nil, err
	}
	switch input.Action {
	case "qualifyPortCase", "upholdPortCase", "dismissPortCase", "inspectionPassed":
	default:
		return nil, movement.ErrForbidden
	}
	data, err := transactionData(equipment, input.transactionInput)
	if err != nil || !authorityRequestID.MatchString(input.RequestID) {
		return nil, movement.ErrInvalid
	}
	hash, err := p.Authority.Submit(r.Context(), input.RequestID, req.actor.ID, equipment, input.Action, data)
	return map[string]string{"transactionHash": hash}, err
}
