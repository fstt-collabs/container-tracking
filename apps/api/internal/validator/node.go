package validator

import (
	"bytes"
	"cmp"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"sync"
	"time"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/consensus"
)

type Node struct {
	network *Network
	name    string
	key     ed25519.PrivateKey
	rpc     chainrpc.Client
	http    *http.Client
	store   store
	mu      sync.RWMutex
	tip     consensus.Block
}

func Open(
	ctx context.Context, network *Network, name string, key ed25519.PrivateKey,
	rpc chainrpc.Client, peerHTTP *http.Client, dataDir string,
) (*Node, error) {
	if len(key) != ed25519.PrivateKeySize || !bytes.Equal(key.Public().(ed25519.PublicKey), network.keys[name]) {
		return nil, fmt.Errorf("the signing key does not match configured member %q", name)
	}
	_, tip, err := network.Start(ctx, rpc)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	state := store{dataDir}
	if err := storeOnce(state.path("identity", 0), struct{ Network, Member string }{network.id, name}); err != nil {
		return nil, err
	}
	identity, err := readRecord[struct{ Network, Member string }](state.path("identity", 0))
	if err != nil {
		return nil, err
	}
	if identity == nil || identity.Network != network.id || identity.Member != name {
		return nil, errors.New("state directory is for a different validator or network")
	}
	node := &Node{network: network, name: name, key: key, rpc: rpc, http: peerHTTP, store: state, tip: tip}
	for {
		height := node.tip.Height + 1
		cert, err := readRecord[Certificate](state.path("certificate", height))
		if err != nil {
			return nil, err
		}
		if cert == nil {
			break
		}
		if err := network.Verify(*cert, node.tip); err != nil {
			return nil, fmt.Errorf("stored certificate at height %d: %w", height, err)
		}
		node.tip = cert.Candidate.Block
	}
	if err := node.checkTip(ctx); err != nil {
		return nil, err
	}
	return node, nil
}

func (n *Node) checkTip(ctx context.Context) error {
	block, err := n.rpc.Block(ctx, n.tip.Height)
	if err != nil {
		return err
	}
	if block == nil || *block != n.tip {
		return errors.New("execution chain no longer contains the certified tip")
	}
	return nil
}

// Step processes the next canonical block. A conflicting local vote stays
// locked across retries and restarts; a valid quorum of other peers can advance it.
func (n *Node) Step(ctx context.Context) (bool, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if err := n.checkTip(ctx); err != nil {
		return false, err
	}
	candidate, err := n.network.CanonicalCandidate(ctx, n.rpc, n.tip)
	if err != nil || candidate == nil {
		return false, err
	}
	height := candidate.Block.Height
	path := n.store.path("vote", height)
	local, err := readRecord[Vote](path)
	if err != nil {
		return false, err
	}
	if local == nil {
		vote, err := n.network.signVote(n.name, n.key, *candidate)
		if err != nil {
			return false, err
		}
		if err := storeOnce(path, vote); err != nil {
			return false, err
		}
		// Another process may have published first.
		local, err = readRecord[Vote](path)
		if err != nil {
			return false, err
		}
	}
	if local == nil || local.Validator != n.name || local.Candidate.Block.Height != height || !n.network.validVote(*local) {
		return false, errors.New("invalid stored local vote")
	}
	if err := syncDirectory(n.store.dir); err != nil {
		return false, err
	}
	votes := n.collect(ctx, *candidate)
	if local.Candidate == *candidate {
		votes = append(votes, *local)
	}
	if len(votes) < n.network.quorum(candidate.Mode) {
		return false, nil
	}
	slices.SortFunc(votes, func(a, b Vote) int { return cmp.Compare(a.Validator, b.Validator) })
	cert := Certificate{Candidate: *candidate, Votes: votes}
	if err := n.network.Verify(cert, n.tip); err != nil {
		return false, err
	}
	canonical, err := n.rpc.Block(ctx, height)
	if err != nil || canonical == nil || *canonical != candidate.Block {
		return false, err
	}
	path = n.store.path("certificate", height)
	if err := storeOnce(path, cert); err != nil {
		return false, err
	}
	stored, err := readRecord[Certificate](path)
	if err != nil {
		return false, err
	}
	if stored == nil || stored.Candidate != *candidate {
		return false, errors.New("stored certificate differs from the canonical candidate")
	}
	if err := n.network.Verify(*stored, n.tip); err != nil {
		return false, err
	}
	n.tip = candidate.Block
	return true, nil
}

func (n *Node) collect(ctx context.Context, candidate Candidate) []Vote {
	// Each configured peer contributes at most one response matching its own ID.
	count := len(n.network.peers) - 1
	results := make(chan *Vote, count)
	for name, endpoint := range n.network.peers {
		if name == n.name {
			continue
		}
		go func() {
			vote := n.peerVote(ctx, endpoint, candidate.Block.Height)
			if vote == nil || vote.Validator != name || vote.Candidate != candidate || !n.network.validVote(*vote) {
				results <- nil
				return
			}
			results <- vote
		}()
	}
	votes := make([]Vote, 0, count)
	for range count {
		if vote := <-results; vote != nil {
			votes = append(votes, *vote)
		}
	}
	return votes
}

func (n *Node) peerVote(ctx context.Context, endpoint string, height uint64) *Vote {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"/votes/"+strconv.FormatUint(height, 10), nil)
	if err != nil {
		return nil
	}
	res, err := n.http.Do(req)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil
	}
	var vote Vote
	if err := json.NewDecoder(io.LimitReader(res.Body, 16<<10)).Decode(&vote); err != nil {
		return nil
	}
	return &vote
}

func (n *Node) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		n.mu.RLock()
		defer n.mu.RUnlock()
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"network": n.network.id, "validator": n.name, "finalized": n.tip})
	})
	mux.HandleFunc("GET /votes/{height}", n.serveRecord("vote"))
	mux.HandleFunc("GET /certificates/{height}", n.serveRecord("certificate"))
	return mux
}

func (n *Node) serveRecord(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		height, err := strconv.ParseUint(r.PathValue("height"), 10, 64)
		if err != nil || height == 0 {
			http.NotFound(w, r)
			return
		}
		record, err := os.ReadFile(n.store.path(kind, height))
		if errors.Is(err, os.ErrNotExist) {
			http.NotFound(w, r)
			return
		}
		if err != nil || syncDirectory(n.store.dir) != nil {
			http.Error(w, "record unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(record)
	}
}
