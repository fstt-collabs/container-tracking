package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"container-tracking/api/internal/consensus"
)

func TestFinalityAPIResetsWhenAnvilHistoryChanges(t *testing.T) {
	var firstHash atomic.Value
	firstHash.Store("first")
	rpc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Params []json.RawMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Params) != 2 {
			http.Error(w, "bad RPC request", http.StatusBadRequest)
			return
		}
		switch string(request.Params[0]) {
		case `"0x0"`:
			json.NewEncoder(w).Encode(map[string]any{"result": map[string]string{"number": "0x0", "hash": "genesis"}})
		case `"0x1"`:
			json.NewEncoder(w).Encode(map[string]any{"result": map[string]string{"number": "0x1", "hash": firstHash.Load().(string), "parentHash": "genesis"}})
		default:
			json.NewEncoder(w).Encode(map[string]any{"result": nil})
		}
	}))
	defer rpc.Close()

	api := &finalityAPI{client: rpc.Client(), rpcURL: rpc.URL, seeds: []string{"a", "b", "c"}}
	call := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		api.handle(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("%s returned %d: %s", path, res.Code, res.Body)
		}
		return res
	}
	advanced := call("POST", "/api/finality/advance-round", `{"height":1,"round":0,"ports":["a","b","c"]}`)
	if !strings.Contains(advanced.Body.String(), `"outcome":"round_advanced"`) || api.sim.CurrentRound() != 1 {
		t.Fatalf("unexpected round change response: %s", advanced.Body)
	}
	round := call("POST", "/api/finality/round", `{"proposer":"a","change":{"port":"d"}}`)
	if !strings.Contains(round.Body.String(), `"outcome":"finalized"`) || api.sim.Finalized().Hash != "first" || len(api.sim.Ports()) != 4 {
		t.Fatalf("unexpected round response: %s", round.Body)
	}
	if api.sim.Certificate().Proposal.Round != 1 || api.sim.CurrentRound() != 0 {
		t.Fatal("finality should record round one and reset the next height to round zero")
	}
	firstHash.Store("replacement")
	status := call("GET", "/api/finality", "")
	if api.sim.Finalized().Height != 0 || api.sim.Certificate() != nil || len(api.sim.Ports()) != 3 {
		t.Fatalf("stale finality survived Anvil reset: %s", status.Body)
	}
}

func TestConfiguredRegistryDrivesAdaptiveFinality(t *testing.T) {
	registry := "0x" + strings.Repeat("11", 20)
	equipment := "0x" + strings.Repeat("22", 32)
	partyA := "0x" + strings.Repeat("00", 12) + strings.Repeat("33", 20)
	partyB := "0x" + strings.Repeat("00", 12) + strings.Repeat("44", 20)
	hash := func(height int) string { return fmt.Sprintf("0x%064x", height+1) }
	rpc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Method string
			Params []json.RawMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Params) == 0 {
			http.Error(w, "bad RPC request", http.StatusBadRequest)
			return
		}
		var result any
		switch request.Method {
		case "eth_getBlockByNumber":
			var height int
			if _, err := fmt.Sscanf(string(request.Params[0]), `"0x%x"`, &height); err != nil {
				http.Error(w, "invalid block height", http.StatusBadRequest)
				return
			}
			result = map[string]string{"number": fmt.Sprintf("0x%x", height), "hash": hash(height), "parentHash": hash(height - 1)}
		case "eth_getLogs":
			var filter struct{ Address, BlockHash string }
			if err := json.Unmarshal(request.Params[0], &filter); err != nil || filter.Address != registry || filter.BlockHash == "" {
				http.Error(w, "invalid candidate log filter", http.StatusBadRequest)
				return
			}
			logs := []registrationLog{}
			switch filter.BlockHash {
			case hash(2):
				logs = append(logs, registrationLog{Address: registry, BlockHash: hash(2), BlockNumber: "0x2",
					Topics: []string{acceptedTopic, equipment, partyA, partyB}})
			case hash(3):
				logs = append(logs, registrationLog{Address: registry, BlockHash: hash(3), BlockNumber: "0x3",
					Topics: []string{lifecycleTopic, equipment, fmt.Sprintf("0x%064x", 1), partyA}})
			}
			result = logs
		default:
			http.Error(w, "unknown RPC method", http.StatusBadRequest)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"result": result})
	}))
	defer rpc.Close()

	api := &finalityAPI{client: rpc.Client(), rpcURL: rpc.URL, registry: registry, seeds: []string{"a", "b", "c", "d"}}
	call := func(path, body string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		api.handle(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("%s returned %d: %s", path, res.Code, res.Body)
		}
	}
	call("/api/finality/availability", `{"port":"d","online":false}`)
	for _, mode := range []consensus.Mode{consensus.Routine, consensus.Transfer} {
		call("/api/finality/round", `{"proposer":"a"}`)
		if certificate := api.sim.Certificate(); certificate == nil || certificate.Proposal.Mode != mode {
			t.Fatalf("expected %s, got %+v", mode, certificate)
		}
	}
	call("/api/finality/round", `{"proposer":"a"}`)
	if api.sim.Finalized().Height != 2 {
		t.Fatal("critical hold finalized with a transfer-sized quorum")
	}
	call("/api/finality/availability", `{"port":"d","online":true}`)
	call("/api/finality/round", `{"proposer":"a"}`)
	if certificate := api.sim.Certificate(); certificate.Proposal.Mode != consensus.Critical ||
		certificate.Proposal.Block.Height != 3 || len(certificate.Voters) != 4 {
		t.Fatalf("critical quorum did not finalize hold: %+v", certificate)
	}
}
