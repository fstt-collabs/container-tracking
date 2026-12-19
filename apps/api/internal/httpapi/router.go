package httpapi

import (
	"context"
	"net/http"
)

func NewRouter(client *http.Client, rpcURL string, seeds []string, pingDB func(context.Context) error) *http.ServeMux {
	router := http.NewServeMux()
	finality := &finalityAPI{client: client, rpcURL: rpcURL, seeds: seeds}
	router.HandleFunc("GET /api/finality", finality.handle)
	router.HandleFunc("POST /api/finality/round", finality.handle)
	router.HandleFunc("POST /api/finality/advance-round", finality.handle)
	router.HandleFunc("POST /api/finality/availability", finality.handle)
	router.HandleFunc("GET /api/health", healthHandler(client, rpcURL, pingDB))
	return router
}
