package httpapi

import (
	"context"
	"net/http"

	"container-tracking/api/internal/consensus"
	"container-tracking/api/internal/registration"
	"container-tracking/api/internal/validator"
)

type ChainWorker struct {
	Context   context.Context
	Journal   *consensus.Journal
	Automatic bool
	Validator *validator.Feed
}

func NewRouter(client *http.Client, rpcURL string, seeds []string, pingDB func(context.Context) error, registry string, index *registration.Index, pilot *Pilot, worker *ChainWorker) *http.ServeMux {
	router := http.NewServeMux()
	finality := &finalityAPI{client: client, rpcURL: rpcURL, seeds: seeds}
	router.HandleFunc("GET /api/finality", finality.handle)
	router.HandleFunc("POST /api/finality/round", finality.handle)
	router.HandleFunc("POST /api/finality/advance-round", finality.handle)
	router.HandleFunc("POST /api/finality/availability", finality.handle)
	router.HandleFunc("GET /api/health", healthHandler(client, rpcURL, pingDB))
	router.HandleFunc("GET /api/containers", finality.registrations(registry, index))
	router.HandleFunc("GET /api/containers/{equipmentId}", finality.containerDetail(registry, index))
	router.HandleFunc("POST /api/containers/{equipmentId}/transaction", prepareTransaction(registry))
	router.HandleFunc("GET /api/containers/{equipmentId}/port/{cycle}/fees", finality.portFees(registry))
	if worker != nil {
		finality.journal = worker.Journal
		finality.registry = registry
		finality.validatorFeed = worker.Validator
		router.HandleFunc("GET /api/chain/verification", finality.verify)
		go finality.run(worker.Context, registry, index, worker.Automatic && worker.Validator == nil)
	}
	if pilot != nil {
		pilot.routes(router, finality, registry, index)
	}
	return router
}
