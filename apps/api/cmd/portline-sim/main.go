// portline-sim runs disposable, deterministic whole-network scenarios.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"container-tracking/api/internal/consensus"
)

type result struct {
	Scenario      string                 `json:"scenario"`
	Mode          consensus.Mode         `json:"mode"`
	Faulty        int                    `json:"faultyValidators,omitempty"`
	Validators    int                    `json:"validators"`
	Finalized     bool                   `json:"finalized"`
	ElapsedMicros int64                  `json:"simulationMicros"`
	Certificate   *consensus.Certificate `json:"certificate,omitempty"`
	Reputation    []consensus.Reputation `json:"reputation,omitempty"`
}

var genesis = consensus.Block{Hash: "simulation-genesis"}

func main() {
	evaluate := flag.Bool("evaluate", false, "measure repeated fault, fairness, transition and reputation scenarios")
	flag.Parse()
	run := showcase
	if *evaluate {
		run = evaluation
	}
	if err := run(json.NewEncoder(os.Stdout)); err != nil {
		log.Fatal(err)
	}
}

func showcase(out *json.Encoder) error {
	ports := make([]string, 30)
	for i := range ports {
		ports[i] = fmt.Sprintf("port-%02d", i+1)
	}
	for _, mode := range []consensus.Mode{consensus.Routine, consensus.Transfer, consensus.Critical} {
		if err := runScenario(out, ports, mode, "healthy", 0, true); err != nil {
			return err
		}
		for _, faults := range []int{3, 6, 10} {
			expected := mode != consensus.Critical || faults <= 6
			for _, kind := range []string{"crash", "conflicting-vote"} {
				if err := runScenario(out, ports, mode, kind, faults, expected); err != nil {
					return err
				}
			}
		}
	}
	if err := splitRound(out, ports[:4]); err != nil {
		return err
	}
	return membershipAndReputation(out, ports[:4])
}

func splitRound(out *json.Encoder, ports []string) error {
	sim, err := consensus.New(ports, genesis)
	if err != nil {
		return err
	}
	start := time.Now()
	for i, group := range [][]string{ports[:2], ports[2:]} {
		block := consensus.Block{Height: 1, Hash: fmt.Sprintf("partition-%d", i), Parent: genesis.Hash}
		proposal := consensus.Proposal{Block: block, Mode: consensus.Routine, Proposer: group[0]}
		if err := sim.Propose(group[0], proposal); err != nil {
			return err
		}
		for _, voter := range group {
			if err := sim.DeliverProposal(voter, proposal); err != nil {
				return err
			}
			if err := sim.CastVote(voter, proposal); err != nil {
				return err
			}
			for _, peer := range group {
				if err := sim.DeliverProposal(peer, proposal); err != nil {
					return err
				}
				if finalized, err := sim.DeliverVote(voter, peer, proposal); err != nil || finalized {
					return fmt.Errorf("partition should not finalize: %v", err)
				}
			}
		}
	}
	if advanced, err := sim.AdvanceRound(1, 0, ports); err != nil || !advanced {
		return fmt.Errorf("round did not advance after the partition healed: %v", err)
	}
	proposal := consensus.Proposal{
		Block: consensus.Block{Height: 1, Hash: "recovered", Parent: genesis.Hash},
		Round: sim.CurrentRound(), Mode: consensus.Critical, Proposer: ports[0],
	}
	finalized, err := sim.RunProposal(proposal.Proposer, proposal)
	if err != nil || !finalized {
		return fmt.Errorf("healed network did not finalize: %v", err)
	}
	return out.Encode(result{Scenario: "split-round-recovery", Mode: proposal.Mode, Validators: len(ports),
		Finalized: true, ElapsedMicros: time.Since(start).Microseconds(), Certificate: sim.Certificate()})
}

func runScenario(out *json.Encoder, ports []string, mode consensus.Mode, kind string, faults int, expected bool) error {
	sim, err := consensus.New(ports, genesis)
	if err != nil {
		return err
	}
	block := consensus.Block{Height: 1, Hash: "candidate", Parent: genesis.Hash}
	proposal := consensus.Proposal{Block: block, Mode: mode, Proposer: ports[0]}
	faulty := ports[len(ports)-faults:]
	start := time.Now()
	if kind == "crash" {
		for _, port := range faulty {
			if err := sim.SetOnline(port, false); err != nil {
				return err
			}
		}
	}
	if kind == "conflicting-vote" {
		if err := castConflictingVotes(sim, proposal, faulty); err != nil {
			return err
		}
	}
	finalized, err := sim.RunProposal(proposal.Proposer, proposal)
	if err != nil {
		return err
	}
	if finalized != expected {
		return fmt.Errorf("%s %s with %d faults: finalized=%v, want %v", mode, kind, faults, finalized, expected)
	}
	report := result{Scenario: kind, Mode: mode, Faulty: faults, Validators: len(ports),
		Finalized: finalized, Certificate: sim.Certificate(), ElapsedMicros: time.Since(start).Microseconds()}
	if finalized {
		replay, err := consensus.New(ports, genesis)
		if err != nil {
			return err
		}
		if err := replay.Replay(*report.Certificate); err != nil || replay.Finalized() != block {
			return fmt.Errorf("certificate did not replay: %v", err)
		}
	}
	return out.Encode(report)
}

func castConflictingVotes(sim *consensus.Simulator, proposal consensus.Proposal, faulty []string) error {
	conflict := proposal
	conflict.Block.Hash = "conflicting-candidate"
	for _, candidate := range []consensus.Proposal{proposal, conflict} {
		if err := sim.Propose(candidate.Proposer, candidate); err != nil {
			return err
		}
		for _, port := range faulty {
			if err := sim.DeliverProposal(port, candidate); err != nil {
				return err
			}
		}
	}
	for _, port := range faulty {
		if err := sim.CastVote(port, conflict); err != nil {
			return err
		}
		if sim.CastVote(port, proposal) == nil {
			return fmt.Errorf("validator %q was allowed to cast a conflicting second vote", port)
		}
	}
	return nil
}

func membershipAndReputation(out *json.Encoder, ports []string) error {
	sim, err := consensus.New(ports, genesis)
	if err != nil {
		return err
	}
	assessed := ports[len(ports)-1]
	for _, observation := range []consensus.Observation{
		{Port: assessed, Criterion: consensus.Reliability, Finding: consensus.Poor},
		{Port: assessed, Criterion: consensus.Punctuality, Finding: consensus.Poor},
		{Port: assessed, Criterion: consensus.Compliance, Finding: consensus.Poor},
		{Port: assessed, Criterion: consensus.Behavior, Finding: consensus.Severe},
	} {
		if err := sim.Observe(observation); err != nil {
			return err
		}
	}
	for i, mode := range []consensus.Mode{consensus.Routine, consensus.Critical, consensus.Transfer, consensus.Critical} {
		height := uint64(i + 1)
		proposal := consensus.Proposal{
			Block: consensus.Block{Height: height, Hash: fmt.Sprintf("transition-%d", height), Parent: sim.Finalized().Hash},
			Mode:  mode, Proposer: ports[0],
		}
		if height == 2 {
			proposal.Change = consensus.Change{Port: "port-new"}
			probe := proposal
			probe.Proposer = assessed
			if sim.Propose(assessed, probe) == nil {
				return fmt.Errorf("quarantined validator was allowed to propose")
			}
		}
		if height == 4 {
			proposal.Proposer = assessed
		}
		start := time.Now()
		finalized, err := sim.RunProposal(proposal.Proposer, proposal)
		if err != nil || !finalized {
			return fmt.Errorf("adaptive transition at height %d did not finalize: %v", height, err)
		}
		scores := sim.Reputation()
		if err := out.Encode(result{Scenario: "membership-and-reputation", Mode: mode, Validators: len(scores),
			Finalized: true, ElapsedMicros: time.Since(start).Microseconds(), Certificate: sim.Certificate(), Reputation: scores}); err != nil {
			return err
		}
	}
	return nil
}
