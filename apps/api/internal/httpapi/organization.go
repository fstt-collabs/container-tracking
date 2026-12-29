package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"container-tracking/api/internal/movement"
	"container-tracking/api/internal/organization"
)

type orgAction func(*http.Request) (any, error)

func (p *Pilot) orgRoutes(router *http.ServeMux) {
	handle := func(pattern string, admin bool, action orgAction) {
		router.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
			defer cancel()
			var err error
			if admin {
				var account organization.Account
				account, err = p.Org.Account(ctx, bearerToken(r))
				if err == nil && account.Role != "admin" {
					err = movement.ErrForbidden
				}
			}
			var data any
			if err == nil {
				data, err = action(r.WithContext(ctx))
			}
			switch {
			case err == nil:
				json.NewEncoder(w).Encode(data)
			case errors.Is(err, organization.ErrCredentials):
				pilotError(w, 401, "unauthorized", "Check your credentials or sign in again.")
			case errors.Is(err, movement.ErrForbidden):
				pilotError(w, 403, "forbidden", "Organization admin access required.")
			case errors.Is(err, movement.ErrMissing):
				pilotError(w, 404, "missing", "Employee not found.")
			case errors.Is(err, organization.ErrAccountExists):
				pilotError(w, 409, "conflict", err.Error())
			case errors.Is(err, errBodyLimit):
				pilotError(w, 413, "payload_too_large", err.Error())
			case errors.Is(err, movement.ErrInvalid):
				pilotError(w, 400, "invalid", "Check the username, role and facility.")
			default:
				pilotError(w, 503, "unavailable", "Organization service unavailable.")
			}
		})
	}
	handle("GET /api/organization", false, func(_ *http.Request) (any, error) {
		info := map[string]string{"id": p.Org.ID, "name": p.Org.Members[p.Org.ID].Name}
		if p.Authority != nil {
			info["authorityWallet"] = p.Authority.Address()
		}
		return info, nil
	})
	handle("GET /api/organization/directory", true, func(_ *http.Request) (any, error) {
		names := make(map[string]string)
		for id, member := range p.Org.Members {
			names[id] = member.Name
		}
		return names, nil
	})
	handle("POST /api/organization/login", false, func(r *http.Request) (any, error) {
		var input struct {
			Username string `json:"username"`
			Password string `json:"password"`
		}
		if err := decodePilot(r, &input); err != nil {
			return nil, err
		}
		account, token, err := p.Org.Login(r.Context(), input.Username, input.Password)
		return map[string]any{"account": account, "token": token}, err
	})
	handle("POST /api/organization/logout", false, func(r *http.Request) (any, error) {
		return struct{}{}, p.Org.Logout(r.Context(), bearerToken(r))
	})
	handle("GET /api/organization/members", true, func(r *http.Request) (any, error) {
		accounts, err := p.Org.Accounts(r.Context())
		return map[string]any{"members": accounts, "facilities": p.Org.OwnedFacilities()}, err
	})
	handle("POST /api/organization/members", true, func(r *http.Request) (any, error) {
		var input struct {
			Username string `json:"username"`
			organization.Assignment
		}
		if err := decodePilot(r, &input); err != nil {
			return nil, err
		}
		password, err := p.Org.Invite(r.Context(), input.Username, input.Assignment)
		return map[string]string{"password": password}, err
	})
	handle("POST /api/organization/members/{username}", true, func(r *http.Request) (any, error) {
		var assignment organization.Assignment
		if err := decodePilot(r, &assignment); err != nil {
			return nil, err
		}
		return struct{}{}, p.Org.Assign(r.Context(), r.PathValue("username"), assignment)
	})
}

func (p *Pilot) sharedGates(r *http.Request, req pilotRequest) (any, error) {
	equipment := strings.ToLower(r.PathValue("equipmentId"))
	registration := req.active[equipment]
	if registration == "" {
		return nil, movement.ErrMissing
	}
	reports, err := p.Org.GateReports(r.Context(), p.Store.Registry(), equipment, registration)
	return map[string]any{"reports": reports}, err
}

func (p *Pilot) exportGate(r *http.Request, req pilotRequest) (any, error) {
	kind := r.PathValue("kind")
	if kind != "gate_out" && kind != "gate_in" {
		return nil, movement.ErrInvalid
	}
	equipment := strings.ToLower(r.PathValue("equipmentId"))
	registration := req.active[equipment]
	if registration == "" {
		return nil, movement.ErrMissing
	}
	legs, err := p.Store.List(r.Context(), equipment, registration)
	if err != nil {
		return nil, err
	}
	for _, leg := range legs {
		if leg.ID != r.PathValue("id") {
			continue
		}
		if req.actor.Role != "dispatch" && req.actor.Role != "admin" &&
			(req.actor.Role != "reporter" || (kind == "gate_out" && req.actor.Facility != leg.Origin.ID) ||
				(kind == "gate_in" && req.actor.Facility != leg.Destination.ID)) {
			return nil, movement.ErrForbidden
		}
		return p.Org.SignGate(p.Store.Registry(), registration, kind, leg)
	}
	return nil, movement.ErrMissing
}

func (p *Pilot) importGate(r *http.Request, req pilotRequest) (any, error) {
	if req.actor.Role != "dispatch" && req.actor.Role != "admin" {
		return nil, movement.ErrForbidden
	}
	var envelope organization.Envelope
	if err := decodePilot(r, &envelope); err != nil {
		return nil, err
	}
	equipment := strings.ToLower(r.PathValue("equipmentId"))
	registration := req.active[equipment]
	if registration == "" {
		return nil, movement.ErrMissing
	}
	report := envelope.Report
	if report.Registry != p.Store.Registry() || report.Registration != registration || report.Equipment != equipment {
		return nil, movement.ErrInvalid
	}
	legs, err := p.Store.List(r.Context(), equipment, registration)
	if err != nil {
		return nil, err
	}
	for _, leg := range legs {
		if leg.SharedLegID == report.ID {
			return struct{}{}, p.Org.ImportGate(r.Context(), envelope, &leg)
		}
	}
	return struct{}{}, p.Org.ImportGate(r.Context(), envelope, nil)
}
