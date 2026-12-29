package httpapi

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"container-tracking/api/internal/movement"
	"container-tracking/api/internal/organization"
	"container-tracking/api/internal/registration"
)

type Pilot struct {
	Store      *movement.Store
	Identities Identities
	Org        *organization.Store
	Authority  *organization.Authority
}

type pilotRequest struct {
	actor   movement.Actor
	active  map[string]string // equipment ID to finalized registration transaction
	retired map[string]bool
}

type pilotAction func(*http.Request, pilotRequest) (any, error)

func pilotError(w http.ResponseWriter, status int, code, message string) {
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"code": code, "message": message})
}

func (p *Pilot) routes(router *http.ServeMux, a *finalityAPI, registry string, index *registration.Index) {
	handle := func(pattern string, action pilotAction) {
		router.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
			defer cancel()
			actor, ok := p.Identities.authenticate(r)
			if p.Org != nil {
				account, err := p.Org.Account(ctx, bearerToken(r))
				if err != nil && !errors.Is(err, organization.ErrCredentials) {
					pilotError(w, 503, "unavailable", "Cannot verify the session.")
					return
				}
				ok = err == nil
				actor = movement.Actor{ID: account.Username, Organization: p.Org.ID, Facility: account.Facility, Role: account.Role}
			}
			if !ok {
				w.Header().Set("WWW-Authenticate", "Bearer")
				pilotError(w, 401, "unauthorized", "Provide a valid credential.")
				return
			}
			if !isHexWord(registry, 20) {
				pilotError(w, 503, "unavailable", "Registry unavailable.")
				return
			}
			a.mu.Lock()
			_, containers, err := a.refreshRegistrations(ctx, registry, index)
			a.mu.Unlock()
			if err != nil {
				pilotError(w, 503, "unavailable", "Cannot verify registrations.")
				return
			}
			req := pilotRequest{actor: actor, active: make(map[string]string, len(containers)), retired: make(map[string]bool)}
			for _, c := range containers {
				req.active[c.EquipmentID] = c.Transaction
				req.retired[c.EquipmentID] = c.Lifecycle.Retired
			}
			data, err := action(r.WithContext(ctx), req)
			switch err {
			case nil:
				if r.Method == http.MethodPost {
					w.WriteHeader(http.StatusCreated)
				}
				json.NewEncoder(w).Encode(data)
			case movement.ErrInvalid:
				pilotError(w, 400, "invalid", err.Error())
			case errBodyLimit:
				pilotError(w, http.StatusRequestEntityTooLarge, "payload_too_large", err.Error())
			case movement.ErrForbidden:
				pilotError(w, 403, "forbidden", err.Error())
			case movement.ErrMissing:
				pilotError(w, 404, "missing", err.Error())
			case movement.ErrDuplicateGate:
				pilotError(w, 409, "duplicate_gate", err.Error())
			case movement.ErrStaleReport:
				pilotError(w, 409, "stale_report", err.Error())
			case movement.ErrSharedLeg:
				pilotError(w, 409, "shared_leg_conflict", err.Error())
			case errAmbiguous:
				pilotError(w, 409, "ambiguous", err.Error())
			case errRetired:
				pilotError(w, 409, "retired", err.Error())
			case organization.ErrAuthorityPending, organization.ErrAuthorityReverted, organization.ErrAuthorityConflict:
				pilotError(w, 409, "authority_conflict", err.Error())
			default:
				log.Printf("movement request: %v", err)
				pilotError(w, 503, "unavailable", "Movement storage unavailable.")
			}
		})
	}
	handle("GET /api/containers/search", searchNumber)
	handle("GET /api/containers/{equipmentId}/movements", p.list)
	handle("POST /api/movements", p.create)
	handle("POST /api/movements/{id}/reports", p.report)
	handle("POST /api/reports/{id}/corrections", p.correct)
	handle("GET /api/facilities", func(_ *http.Request, _ pilotRequest) (any, error) {
		return map[string][]movement.Facility{"facilities": p.Store.Facilities()}, nil
	})
	handle("GET /api/containers/{equipmentId}/operations", p.listOperations)
	handle("POST /api/containers/{equipmentId}/operations", p.recordOperation)
	if p.Org != nil {
		p.orgRoutes(router)
		handle("GET /api/containers/{equipmentId}/shared-gates", p.sharedGates)
		handle("POST /api/containers/{equipmentId}/shared-gates", p.importGate)
		handle("GET /api/containers/{equipmentId}/shared-gates/{id}/{kind}", p.exportGate)
		if p.Authority != nil {
			handle("POST /api/containers/{equipmentId}/authority-actions", p.authorityAction)
		}
	}
}

var errAmbiguous = errors.New("multiple registrations match this number")
var errRetired = errors.New("cannot plan a movement for a retired container")

func searchNumber(r *http.Request, req pilotRequest) (any, error) {
	numbers := r.URL.Query()["number"]
	if len(numbers) != 1 {
		return nil, movement.ErrInvalid
	}
	number := strings.TrimSpace(numbers[0])
	if number == "" {
		return nil, movement.ErrInvalid
	}
	var match map[string]string
	for id := range req.active {
		raw, err := hex.DecodeString(strings.TrimPrefix(id, "0x"))
		if err != nil || len(raw) != 32 {
			continue
		}
		raw = bytes.TrimRight(raw, "\x00")
		if bytes.IndexFunc(raw, func(c rune) bool { return c < 32 || c > 126 }) >= 0 {
			continue
		}
		decoded := strings.TrimSpace(string(raw))
		if !strings.EqualFold(decoded, number) {
			continue
		}
		if match != nil {
			return nil, errAmbiguous
		}
		match = map[string]string{"containerNumber": decoded, "equipmentId": id}
	}
	if match == nil {
		return nil, movement.ErrMissing
	}
	return match, nil
}

const pilotBodyLimit = 16 << 10

var errBodyLimit = errors.New("movement request exceeds 16 KiB")

func decodePilot(r *http.Request, dst any) error {
	raw, err := io.ReadAll(http.MaxBytesReader(nil, r.Body, pilotBodyLimit))
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		return errBodyLimit
	}
	if err != nil {
		return movement.ErrInvalid
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if dec.Decode(dst) != nil || dec.Decode(new(any)) != io.EOF {
		return movement.ErrInvalid
	}
	return nil
}

func (p *Pilot) create(r *http.Request, req pilotRequest) (any, error) {
	if req.actor.Role != "dispatch" {
		return nil, movement.ErrForbidden
	}
	var plan movement.Plan
	if err := decodePilot(r, &plan); err != nil {
		return nil, err
	}
	plan.EquipmentID = strings.ToLower(plan.EquipmentID)
	if !isHexWord(plan.EquipmentID, 32) {
		return nil, movement.ErrInvalid
	}
	tx, ok := req.active[plan.EquipmentID]
	if !ok {
		return nil, movement.ErrMissing
	}
	if req.retired[plan.EquipmentID] {
		return nil, errRetired
	}
	return p.Store.Create(r.Context(), req.actor, plan, tx)
}

func (p *Pilot) listOperations(r *http.Request, req pilotRequest) (any, error) {
	id := strings.ToLower(r.PathValue("equipmentId"))
	tx, ok := req.active[id]
	if !ok {
		return nil, movement.ErrMissing
	}
	records, err := p.Store.ListOperations(r.Context(), id, tx)
	return map[string][]movement.Operation{"operations": records}, err
}

func (p *Pilot) recordOperation(r *http.Request, req pilotRequest) (any, error) {
	id := strings.ToLower(r.PathValue("equipmentId"))
	tx, ok := req.active[id]
	if !ok {
		return nil, movement.ErrMissing
	}
	var input movement.OperationInput
	if err := decodePilot(r, &input); err != nil {
		return nil, err
	}
	return p.Store.RecordOperation(r.Context(), req.actor, id, tx, input)
}

func (p *Pilot) list(r *http.Request, req pilotRequest) (any, error) {
	id := strings.ToLower(r.PathValue("equipmentId"))
	tx, ok := req.active[id]
	if !ok {
		return nil, movement.ErrMissing
	}
	moves, err := p.Store.List(r.Context(), id, tx)
	if err != nil {
		return nil, err
	}
	return map[string][]movement.Movement{"movements": moves}, nil
}
