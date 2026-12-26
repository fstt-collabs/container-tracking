package httpapi

import (
	"net/http"
	"strconv"

	"container-tracking/api/internal/movement"
)

func targetID(r *http.Request) (int64, error) {
	raw := r.PathValue("id")
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id < 1 || strconv.FormatInt(id, 10) != raw {
		return 0, movement.ErrInvalid
	}
	return id, nil
}

func (p *Pilot) report(r *http.Request, req pilotRequest) (any, error) {
	if req.actor.Role != "reporter" {
		return nil, movement.ErrForbidden
	}
	id, err := targetID(r)
	if err != nil {
		return nil, err
	}
	var g movement.Gate
	if err := decodePilot(r, &g); err != nil {
		return nil, err
	}
	return p.Store.Record(r.Context(), req.actor, req.active, id, g)
}

func (p *Pilot) correct(r *http.Request, req pilotRequest) (any, error) {
	if req.actor.Role != "reporter" {
		return nil, movement.ErrForbidden
	}
	id, err := targetID(r)
	if err != nil {
		return nil, err
	}
	var c movement.Correction
	if err := decodePilot(r, &c); err != nil {
		return nil, err
	}
	return p.Store.Correct(r.Context(), req.actor, req.active, id, c)
}
