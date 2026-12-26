package httpapi

import (
	"context"
	"net/http"

	"container-tracking/api/internal/registration"
)

func NewRouter(client *http.Client, rpcURL string, seeds []string, pingDB func(context.Context) error, registry string, index *registration.Index, pilot *Pilot) *http.ServeMux {
	router := http.NewServeMux()
	finality := &finalityAPI{client: client, rpcURL: rpcURL, seeds: seeds}
	router.HandleFunc("GET /api/finality", finality.handle)
	router.HandleFunc("POST /api/finality/round", finality.handle)
	router.HandleFunc("POST /api/finality/advance-round", finality.handle)
	router.HandleFunc("POST /api/finality/availability", finality.handle)
	router.HandleFunc("GET /api/health", healthHandler(client, rpcURL, pingDB))
	router.HandleFunc("GET /api/containers", finality.registrations(registry, index))
	router.HandleFunc("GET /api/containers/{equipmentId}", finality.containerDetail(registry, index))
	if pilot != nil {
		pilot.routes(router, finality, registry, index)
	}
	return router
}
