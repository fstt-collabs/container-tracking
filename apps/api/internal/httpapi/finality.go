package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"container-tracking/api/internal/consensus"
)

type finalityAPI struct {
	mu     sync.Mutex
	client *http.Client
	rpcURL string
	seeds  []string
	sim    *consensus.Simulator
}

func (a *finalityAPI) block(ctx context.Context, height string) (*consensus.Block, error) {
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "eth_getBlockByNumber", "params": []any{height, false},
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.rpcURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := a.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("RPC returned HTTP %d", res.StatusCode)
	}
	var reply struct {
		Result *struct {
			Number     string
			Hash       string
			ParentHash string
		}
		Error *struct{ Message string }
	}
	if err := json.NewDecoder(res.Body).Decode(&reply); err != nil {
		return nil, err
	}
	if reply.Error != nil {
		return nil, errors.New(reply.Error.Message)
	}
	if reply.Result == nil {
		return nil, nil
	}
	number, err := strconv.ParseUint(strings.TrimPrefix(reply.Result.Number, "0x"), 16, 64)
	if err != nil || reply.Result.Hash == "" {
		return nil, errors.New("invalid block returned by Anvil")
	}
	return &consensus.Block{Height: number, Hash: reply.Result.Hash, Parent: reply.Result.ParentHash}, nil
}

func (a *finalityAPI) sync(ctx context.Context) error {
	if a.sim != nil {
		last := a.sim.Finalized()
		block, err := a.block(ctx, fmt.Sprintf("0x%x", last.Height))
		if err != nil {
			return err
		}
		if block != nil && block.Hash == last.Hash {
			return nil
		}
	}
	genesis, err := a.block(ctx, "0x0")
	if err != nil {
		return err
	}
	if genesis == nil {
		return errors.New("Anvil genesis block unavailable")
	}
	a.sim, err = consensus.New(a.seeds, *genesis)
	return err
}

func (a *finalityAPI) handle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := a.sync(r.Context()); err != nil {
		finalityError(w, http.StatusServiceUnavailable, err)
		return
	}

	outcome := ""
	switch r.URL.Path {
	case "/api/finality/round":
		var input struct {
			Proposer string
			Change   *consensus.Change
		}
		if !decodeFinalityInput(w, r, &input) {
			return
		}
		next, err := a.block(r.Context(), fmt.Sprintf("0x%x", a.sim.Finalized().Height+1))
		if err != nil {
			finalityError(w, http.StatusServiceUnavailable, err)
			return
		}
		outcome = "no_candidate"
		if next != nil {
			finalized, err := a.sim.Round(*next, input.Proposer, input.Change)
			if err != nil {
				finalityError(w, http.StatusBadRequest, err)
				return
			}
			outcome = "no_quorum"
			if finalized {
				outcome = "finalized"
			}
		}
	case "/api/finality/advance-round":
		var input struct {
			Height uint64
			Round  *uint64
			Ports  []string
		}
		if !decodeFinalityInput(w, r, &input) {
			return
		}
		if input.Round == nil {
			finalityError(w, http.StatusBadRequest, errors.New("round is required"))
			return
		}
		advanced, err := a.sim.AdvanceRound(input.Height, *input.Round, input.Ports)
		if err != nil {
			finalityError(w, http.StatusBadRequest, err)
			return
		}
		outcome = "no_quorum"
		if advanced {
			outcome = "round_advanced"
		}
	case "/api/finality/availability":
		var input struct {
			Port   string
			Online *bool
		}
		if !decodeFinalityInput(w, r, &input) {
			return
		}
		if input.Online == nil {
			finalityError(w, http.StatusBadRequest, errors.New("online is required"))
			return
		}
		if err := a.sim.SetOnline(input.Port, *input.Online); err != nil {
			finalityError(w, http.StatusBadRequest, err)
			return
		}
	}

	json.NewEncoder(w).Encode(struct {
		Finalized   consensus.Block        `json:"finalized"`
		Validators  []string               `json:"validators"`
		Quorum      int                    `json:"quorum"`
		Round       uint64                 `json:"round"`
		Outcome     string                 `json:"outcome,omitempty"`
		Certificate *consensus.Certificate `json:"certificate,omitempty"`
	}{a.sim.Finalized(), a.sim.Ports(), a.sim.Quorum(), a.sim.CurrentRound(), outcome, a.sim.Certificate()})
}

func decodeFinalityInput(w http.ResponseWriter, r *http.Request, dest any) bool {
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType != "application/json" {
		finalityError(w, http.StatusUnsupportedMediaType, errors.New("application/json is required"))
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dest); err != nil {
		finalityError(w, http.StatusBadRequest, err)
		return false
	}
	return true
}

func finalityError(w http.ResponseWriter, status int, err error) {
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}
