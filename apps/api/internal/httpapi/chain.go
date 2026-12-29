package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/consensus"
	"container-tracking/api/internal/registration"
)

func (a *finalityAPI) restore(ctx context.Context, genesis consensus.Block) error {
	certs, err := a.journal.Load(ctx, genesis.Hash)
	if err != nil {
		return err
	}
	sim, hashes, err := a.replay(genesis, certs)
	if err != nil {
		return err
	}
	last := sim.Finalized()
	count := len(certs)
	for count > 0 {
		candidate := certs[count-1].Proposal.Block
		canonical, err := a.block(ctx, fmt.Sprintf("0x%x", candidate.Height))
		if err != nil {
			return err
		}
		if canonical != nil && *canonical == candidate {
			break
		}
		count--
	}
	if count < len(certs) {
		sim, hashes, err = a.replay(genesis, certs[:count])
		if err != nil {
			return err
		}
		if err := a.journal.Truncate(ctx, genesis.Hash, last, sim.Finalized()); err != nil {
			return err
		}
	}
	a.sim, a.genesis, a.hashes = sim, genesis, hashes
	a.projected = consensus.Block{}
	return nil
}

func (a *finalityAPI) replay(genesis consensus.Block, certs []consensus.Certificate) (*consensus.Simulator, map[uint64]string, error) {
	sim, err := consensus.New(a.seeds, genesis)
	if err != nil {
		return nil, nil, err
	}
	hashes := map[uint64]string{0: genesis.Hash}
	for _, cert := range certs {
		if err := sim.Replay(cert); err != nil {
			return nil, nil, fmt.Errorf("invalid certificate at height %d: %w", cert.Proposal.Block.Height, err)
		}
		hashes[sim.Finalized().Height] = sim.Finalized().Hash
	}
	return sim, hashes, nil
}

type invalidRound struct{ error }

func (a *finalityAPI) runRound(ctx context.Context, proposer string, change *consensus.Change) (string, error) {
	next, err := a.block(ctx, fmt.Sprintf("0x%x", a.sim.Finalized().Height+1))
	if err != nil {
		return "", err
	}
	if next == nil {
		return "no_candidate", nil
	}
	if next.Parent != a.sim.Finalized().Hash {
		return "", errors.New("Anvil candidate does not extend the finalized tip")
	}
	proposal := consensus.Proposal{Block: *next, Round: a.sim.CurrentRound()}
	if change != nil {
		if change.Port == "" {
			return "", invalidRound{errors.New("membership change requires a port")}
		}
		proposal.Change = *change
	}
	if isHexWord(a.registry, 20) {
		proposal.Registry = a.registry
		rpc := chainrpc.Client{HTTP: a.client, URL: a.rpcURL}
		proposal.Mode, err = rpc.Classify(ctx, *next, proposal.Registry, proposal.Change)
		if err != nil {
			return "", err
		}
	}
	if proposer == "" {
		proposer = a.sim.ChooseProposer(proposal.Mode)
		if proposer == "" {
			return "no_quorum", nil
		}
	}
	if proposal.Mode != consensus.Legacy {
		proposal.Proposer = proposer
	}
	finalized, err := a.sim.RunProposal(proposer, proposal)
	if err != nil {
		return "", invalidRound{err}
	}
	if !finalized {
		return "no_quorum", nil
	}
	if a.journal != nil {
		if err := a.journal.Append(ctx, a.genesis.Hash, *a.sim.Certificate()); err != nil {
			a.sim = nil // The transaction may have committed even if the client lost the response.
			return "", err
		}
		a.hashes[next.Height] = next.Hash
	}
	return "finalized", nil
}

func (a *finalityAPI) run(ctx context.Context, registry string, index *registration.Index, automatic bool) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	var previousError string
	for {
		err := a.tick(ctx, registry, index, automatic)
		if err != nil && ctx.Err() == nil {
			if err.Error() != previousError {
				log.Printf("chain worker: %v", err)
			}
			previousError = err.Error()
		} else {
			previousError = ""
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (a *finalityAPI) tick(parent context.Context, registry string, index *registration.Index, automatic bool) error {
	for range 16 {
		a.mu.Lock()
		ctx, cancel := context.WithTimeout(parent, 5*time.Second)
		outcome, err := a.autoRound(ctx, automatic)
		cancel()
		a.mu.Unlock()
		if err != nil {
			return err
		}
		if outcome != "finalized" {
			break
		}
	}
	if !isHexWord(registry, 20) {
		return nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	_, _, err := a.refreshRegistrations(ctx, registry, index)
	return err
}

func (a *finalityAPI) autoRound(ctx context.Context, automatic bool) (string, error) {
	if err := a.sync(ctx); err != nil || !automatic {
		return "", err
	}
	outcome, err := a.runRound(ctx, "", nil)
	if err == nil && outcome == "no_quorum" {
		_, err = a.sim.AdvanceRound(a.sim.Finalized().Height+1, a.sim.CurrentRound(), a.sim.OnlinePorts())
	}
	return outcome, err
}

func (a *finalityAPI) verify(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.validatorFeed != nil {
		a.validatorStatus(w, r)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	if err := a.sync(ctx); err != nil {
		finalityError(w, http.StatusServiceUnavailable, err)
		return
	}
	certs, err := a.journal.Load(ctx, a.genesis.Hash)
	if err == nil {
		var replayed *consensus.Simulator
		replayed, _, err = a.replay(a.genesis, certs)
		if err == nil && replayed.Finalized() != a.sim.Finalized() {
			err = errors.New("stored certificates do not match the canonical finalized tip")
		}
	}
	for _, cert := range certs {
		if err != nil {
			break
		}
		expected := cert.Proposal.Block
		var canonical *consensus.Block
		canonical, err = a.block(ctx, fmt.Sprintf("0x%x", expected.Height))
		if err == nil && (canonical == nil || *canonical != expected) {
			err = fmt.Errorf("certificate at height %d does not match Anvil", expected.Height)
		}
		if err == nil && cert.Proposal.Mode != consensus.Legacy {
			if !isHexWord(cert.Proposal.Registry, 20) {
				err = fmt.Errorf("certificate at height %d is missing its registry", expected.Height)
				break
			}
			var mode consensus.Mode
			rpc := chainrpc.Client{HTTP: a.client, URL: a.rpcURL}
			mode, err = rpc.Classify(ctx, expected, cert.Proposal.Registry, cert.Proposal.Change)
			if err == nil && mode != cert.Proposal.Mode {
				err = fmt.Errorf("certificate at height %d does not match registry event policy", expected.Height)
			}
		}
	}
	if err != nil {
		finalityError(w, http.StatusServiceUnavailable, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]any{
		"verified": true, "genesis": a.genesis, "finalized": a.sim.Finalized(), "certificateCount": len(certs),
	})
}
