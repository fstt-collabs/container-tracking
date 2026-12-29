package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"container-tracking/api/internal/consensus"
	"container-tracking/api/internal/registration"
	"container-tracking/api/internal/validator"
)

type finalityAPI struct {
	mu            sync.Mutex
	client        *http.Client
	rpcURL        string
	registry      string
	seeds         []string
	sim           *consensus.Simulator
	journal       *consensus.Journal
	genesis       consensus.Block
	hashes        map[uint64]string
	projected     consensus.Block
	containers    []registration.Container
	validatorFeed *validator.Feed
	validatorTip  consensus.Block
	validatorCert *validator.Certificate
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
	if err != nil || fmt.Sprintf("0x%x", number) != height || reply.Result.Hash == "" ||
		((a.journal != nil || a.validatorFeed != nil) && (!isHexWord(reply.Result.Hash, 32) || !isHexWord(reply.Result.ParentHash, 32))) {
		return nil, errors.New("invalid block returned by Anvil")
	}
	return &consensus.Block{Height: number, Hash: strings.ToLower(reply.Result.Hash), Parent: strings.ToLower(reply.Result.ParentHash)}, nil
}

func (a *finalityAPI) sync(ctx context.Context) error {
	if a.validatorFeed != nil {
		return a.syncValidator(ctx)
	}
	if a.sim != nil {
		last := a.sim.Finalized()
		block, err := a.block(ctx, fmt.Sprintf("0x%x", last.Height))
		if err != nil {
			return err
		}
		if block != nil && *block == last {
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
	a.sim = nil
	if a.journal != nil {
		return a.restore(ctx, *genesis)
	}
	a.sim, err = consensus.New(a.seeds, *genesis)
	return err
}

func (a *finalityAPI) handle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.validatorFeed != nil {
		a.validatorStatus(w, r)
		return
	}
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
		if input.Proposer == "" {
			finalityError(w, http.StatusBadRequest, errors.New("proposer is required"))
			return
		}
		result, err := a.runRound(r.Context(), input.Proposer, input.Change)
		if err != nil {
			status := http.StatusServiceUnavailable
			var invalid invalidRound
			if errors.As(err, &invalid) {
				status = http.StatusBadRequest
			}
			finalityError(w, status, err)
			return
		}
		outcome = result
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
		Reputation  []consensus.Reputation `json:"reputation"`
	}{a.sim.Finalized(), a.sim.Ports(), a.sim.Quorum(), a.sim.CurrentRound(), outcome, a.sim.Certificate(), a.sim.Reputation()})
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
	if err := decoder.Decode(new(any)); err != io.EOF {
		finalityError(w, http.StatusBadRequest, errors.New("expected one JSON value"))
		return false
	}
	return true
}

func finalityError(w http.ResponseWriter, status int, err error) {
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}
