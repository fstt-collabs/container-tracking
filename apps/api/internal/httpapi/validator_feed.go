package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/consensus"
)

func (a *finalityAPI) finalized() consensus.Block {
	if a.validatorFeed != nil {
		return a.validatorTip
	}
	return a.sim.Finalized()
}

func (a *finalityAPI) syncValidator(ctx context.Context) error {
	rpc := chainrpc.Client{HTTP: a.client, URL: a.rpcURL}
	if a.validatorTip.Hash == "" {
		genesis, tip, err := a.validatorFeed.Start(ctx, rpc)
		if err != nil {
			return err
		}
		a.genesis, a.validatorTip = genesis, tip
		a.hashes = map[uint64]string{tip.Height: tip.Hash}
	} else {
		block, err := rpc.Block(ctx, a.validatorTip.Height)
		if err != nil {
			return err
		}
		if block == nil || *block != a.validatorTip {
			return errors.New("execution chain no longer contains the certified tip")
		}
	}

	for range 16 {
		cert, err := a.validatorFeed.Next(ctx, rpc, a.validatorTip)
		if err != nil || cert == nil {
			return err
		}
		a.validatorTip = cert.Candidate.Block
		a.hashes[a.validatorTip.Height] = a.validatorTip.Hash
		a.validatorCert = cert
	}
	return nil
}

func (a *finalityAPI) validatorStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		finalityError(w, http.StatusConflict, errors.New("local simulation controls are disabled with an external validator"))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	if err := a.syncValidator(ctx); err != nil {
		finalityError(w, http.StatusServiceUnavailable, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]any{
		"source": "validator", "verified": true, "genesis": a.genesis,
		"thresholds": a.validatorFeed.Thresholds(),
		"finalized":  a.validatorTip, "certificate": a.validatorCert,
	})
}
