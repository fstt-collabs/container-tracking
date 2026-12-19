package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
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
