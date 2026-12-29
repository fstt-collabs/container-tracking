package validator

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/consensus"
)

func TestLocalNetworkQuorumsAndCertificateFeed(t *testing.T) {
	ctx := t.Context()
	rpc, networkConfig, replaceRoutine, _ := testChain(t)
	ports := []string{"north", "south", "east", "west"}
	networkConfig.Members = make(map[string]Member)
	privateKeys := make(map[string]ed25519.PrivateKey)
	handlers := make(map[string]*atomic.Pointer[Node])
	dirs := make(map[string]string)
	for _, port := range ports {
		handler := new(atomic.Pointer[Node])
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if node := handler.Load(); node != nil {
				node.Handler().ServeHTTP(w, r)
				return
			}
			http.NotFound(w, r)
		}))
		t.Cleanup(server.Close)
		public, private, err := ed25519.GenerateKey(nil)
		if err != nil {
			t.Fatal(err)
		}
		networkConfig.Members[port] = Member{PublicKey: base64.StdEncoding.EncodeToString(public), URL: server.URL}
		privateKeys[port], handlers[port], dirs[port] = private, handler, t.TempDir()
	}
	network, err := NewNetwork(networkConfig)
	if err != nil {
		t.Fatal(err)
	}
	open := func(port string) *Node {
		t.Helper()
		node, err := Open(ctx, network, port, privateKeys[port], rpc, http.DefaultClient, dirs[port])
		if err != nil {
			t.Fatal(err)
		}
		handlers[port].Store(node)
		return node
	}
	step := func(node *Node) bool {
		t.Helper()
		advanced, err := node.Step(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return advanced
	}
	nodes := map[string]*Node{"north": open("north"), "south": open("south"), "east": open("east")}
	for _, node := range nodes {
		step(node)
	}
	for _, node := range nodes {
		if node.tip.Height == 0 && !step(node) {
			t.Fatal("three out of four should finalize Routine")
		}
	}

	north := nodes["north"]
	feed, err := NewFeed(network, networkConfig.Members["north"].URL, http.DefaultClient)
	if err != nil {
		t.Fatal(err)
	}
	genesis, err := rpc.Block(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	first, err := feed.Next(ctx, rpc, *genesis)
	if err != nil || first == nil || first.Candidate.Mode != consensus.Routine {
		t.Fatalf("expected signed Routine certificate: %+v, %v", first, err)
	}
	for _, node := range nodes {
		if step(node) {
			t.Fatal("Critical finalized with only three ports")
		}
	}
	// A modified peer signs the correct header with the wrong (weaker) policy.
	wrong := Candidate{Block: testBlock(2), Mode: consensus.Routine}
	modified, err := network.signVote("west", privateKeys["west"], wrong)
	if err != nil {
		t.Fatal(err)
	}
	modifiedServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(modified)
	}))
	t.Cleanup(modifiedServer.Close)
	originalEndpoint := network.peers["west"]
	network.peers["west"] = modifiedServer.URL
	if step(north) {
		t.Fatal("wrong policy vote counted in Critical quorum")
	}
	network.peers["west"] = originalEndpoint

	west := open("west")
	if !step(west) || !step(west) || !step(north) {
		t.Fatal("Critical quorum did not finalize after the fourth port joined")
	}
	second, err := feed.Next(ctx, rpc, first.Candidate.Block)
	if err != nil || second == nil || second.Candidate.Mode != consensus.Critical || len(second.Votes) != 4 {
		t.Fatalf("expected signed Critical certificate: %+v, %v", second, err)
	}
	badCert := *first
	badCert.Votes = append([]Vote(nil), first.Votes...)
	badCert.Votes[1] = badCert.Votes[0]
	if err := network.Verify(badCert, *genesis); err == nil {
		t.Fatal("duplicate vote satisfied verifier")
	}
	if got := open("north").tip.Height; got != 2 {
		t.Fatalf("restart restored height %d, want 2", got)
	}
	replaceRoutine.Store(true) // Simulate the RPC no longer serving the certified tip.
	if _, err := nodes["south"].Step(ctx); err == nil {
		t.Fatal("validator advanced after its certified tip disappeared")
	}
}

func TestRestartDoesNotSignConflictingCandidate(t *testing.T) {
	rpc, config, replace, _ := testChain(t)
	config.Members = make(map[string]Member)
	var private ed25519.PrivateKey
	for _, name := range []string{"local", "offline"} {
		pub, key, err := ed25519.GenerateKey(nil)
		if err != nil {
			t.Fatal(err)
		}
		config.Members[name] = Member{PublicKey: base64.StdEncoding.EncodeToString(pub), URL: "http://127.0.0.1:1"}
		if name == "local" {
			private = key
		}
	}
	network, err := NewNetwork(config)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	open := func() *Node {
		t.Helper()
		node, err := Open(t.Context(), network, "local", private, rpc, http.DefaultClient, dir)
		if err != nil {
			t.Fatal(err)
		}
		return node
	}
	node := open()
	if advanced, err := node.Step(t.Context()); advanced || err != nil {
		t.Fatalf("one validator must not finalize: %v, %v", advanced, err)
	}
	replace.Store(true)
	node = open()
	if advanced, err := node.Step(t.Context()); advanced || err != nil {
		t.Fatalf("unexpected replacement result: %v, %v", advanced, err)
	}
	vote, err := readRecord[Vote](node.store.path("vote", 1))
	if err != nil || vote == nil || vote.Candidate.Block != testBlock(1) {
		t.Fatalf("original lock was lost: %+v, %v", vote, err)
	}
}

func TestExternalNetworkCheckpointAndFinalizedBoundary(t *testing.T) {
	rpc, config, _, finalized := testChain(t)
	config.ChainID = 84532
	config.Checkpoint = &Checkpoint{Height: 1, Hash: testBlock(1).Hash}
	config.RequireFinalized = true
	config.Members = make(map[string]Member)
	for _, name := range []string{"north", "south"} {
		pub, _, err := ed25519.GenerateKey(nil)
		if err != nil {
			t.Fatal(err)
		}
		config.Members[name] = Member{PublicKey: base64.StdEncoding.EncodeToString(pub), URL: "https://" + name + ".example.com"}
	}
	network, err := NewNetwork(config)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := network.Start(t.Context(), rpc); err == nil {
		t.Fatal("accepted a checkpoint ahead of the finalized head")
	}
	finalized.Store(1)
	_, tip, err := network.Start(t.Context(), rpc)
	if err != nil || tip != testBlock(1) {
		t.Fatalf("expected checkpoint tip, got %v, %v", tip, err)
	}
	if candidate, err := network.CanonicalCandidate(t.Context(), rpc, tip); err != nil || candidate != nil {
		t.Fatalf("validator should wait while block 2 is unfinalized: %+v, %v", candidate, err)
	}
	finalized.Store(2)
	candidate, err := network.CanonicalCandidate(t.Context(), rpc, tip)
	if err != nil || candidate == nil || candidate.Block != testBlock(2) || candidate.Mode != consensus.Critical {
		t.Fatalf("expected to validate finalized block 2: %+v, %v", candidate, err)
	}
	config.ChainID++
	wrongNetwork, err := NewNetwork(config)
	if err != nil {
		t.Fatal(err)
	}
	if network.id == wrongNetwork.id {
		t.Fatal("chain ID did not affect the signed network identity")
	}
	if _, _, err := wrongNetwork.Start(t.Context(), rpc); err == nil {
		t.Fatal("accepted an RPC with the wrong chain ID")
	}
	config.ChainID--
	config.Checkpoint = &Checkpoint{Height: 1, Hash: testBlock(0).Hash}
	wrongNetwork, err = NewNetwork(config)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := wrongNetwork.Start(t.Context(), rpc); err == nil {
		t.Fatal("accepted an RPC with the wrong checkpoint hash")
	}
}

func testBlock(height uint64) consensus.Block {
	return consensus.Block{Height: height, Hash: fmt.Sprintf("0x%064x", height+1), Parent: fmt.Sprintf("0x%064x", height)}
}

func testChain(t *testing.T) (chainrpc.Client, NetworkConfig, *atomic.Bool, *atomic.Uint64) {
	t.Helper()
	var replace atomic.Bool
	var finalized atomic.Uint64
	registry := fmt.Sprintf("0x%040x", 1)
	rpc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Method string
			Params []json.RawMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		if request.Method != "eth_chainId" && len(request.Params) == 0 {
			http.Error(w, "missing RPC parameters", http.StatusBadRequest)
			return
		}
		var result any
		switch request.Method {
		case "eth_chainId":
			result = "0x14a34"
		case "eth_getBlockByNumber":
			var height uint64
			if string(request.Params[0]) == `"finalized"` {
				height = finalized.Load()
			} else if _, err := fmt.Sscanf(string(request.Params[0]), `"0x%x"`, &height); err != nil {
				http.Error(w, "bad height", http.StatusBadRequest)
				return
			}
			if height <= 2 {
				block := testBlock(height)
				if height == 1 && replace.Load() {
					block.Hash = fmt.Sprintf("0x%064x", 10)
				}
				result = map[string]string{"number": fmt.Sprintf("0x%x", height), "hash": block.Hash, "parentHash": block.Parent}
			}
		case "eth_getLogs":
			var filter struct{ BlockHash string }
			if err := json.Unmarshal(request.Params[0], &filter); err != nil {
				http.Error(w, "bad log filter", http.StatusBadRequest)
				return
			}
			logs := []any{}
			if filter.BlockHash == testBlock(2).Hash {
				logs = append(logs, map[string]any{
					"address": registry, "blockHash": filter.BlockHash, "blockNumber": "0x2",
					"topics": []string{chainrpc.Lifecycle, fmt.Sprintf("0x%064x", 7), fmt.Sprintf("0x%064x", 1), fmt.Sprintf("0x%064x", 8)},
				})
			}
			result = logs
		default:
			http.Error(w, "unknown RPC method", http.StatusBadRequest)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"result": result})
	}))
	t.Cleanup(rpc.Close)
	return chainrpc.Client{HTTP: rpc.Client(), URL: rpc.URL}, NetworkConfig{Genesis: testBlock(0).Hash, Registry: registry}, &replace, &finalized
}
