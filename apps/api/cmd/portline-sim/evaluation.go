package main

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"time"

	"container-tracking/api/internal/consensus"
)

// All durations below are host processing times. No network delays are injected.
func evaluation(out *json.Encoder) error {
	ports := make([]string, 30)
	for i := range ports {
		ports[i] = fmt.Sprintf("port-%02d", i)
	}
	modes := []consensus.Mode{consensus.Routine, consensus.Transfer, consensus.Critical}
	for _, mode := range modes {
		for _, faults := range []int{0, 3, 6, 10} {
			kinds := []string{"crash", "conflicting-vote"}
			if faults == 0 {
				kinds = []string{"healthy"}
			}
			for _, kind := range kinds {
				if err := measureFaults(out, ports, mode, kind, faults); err != nil {
					return err
				}
			}
		}
	}
	for _, profile := range []string{"transitions", "baseline", "poor-record"} {
		if err := sequence(out, ports, modes, profile); err != nil {
			return err
		}
	}
	return nil
}

func percentile(values []int64, p float64) any {
	if len(values) == 0 {
		return nil
	}
	slices.Sort(values)
	return float64(values[int(math.Ceil(float64(len(values))*p))-1]) / 1000
}

func jain(counts map[string]int, n int) float64 {
	var sum, squares float64
	for _, v := range counts {
		sum += float64(v)
		squares += float64(v * v)
	}
	if squares == 0 {
		return 0
	}
	return sum * sum / (float64(n) * squares)
}

func measureFaults(out *json.Encoder, ports []string, mode consensus.Mode, kind string, faults int) error {
	var latencies, attempts, detections, reactions []int64
	votes := make(map[string]int)
	bytes, deliveries := 0, 0
	for i := range ports {
		tip := consensus.Block{Hash: fmt.Sprintf("genesis-%d", i)}
		sim, err := consensus.New(ports, tip)
		if err != nil {
			return err
		}
		// Rotate the affected subset; the proposer remains honest.
		order := append(slices.Clone(ports[i:]), ports[:i]...)
		bad := order[:faults]
		p := consensus.Proposal{Mode: mode, Proposer: order[faults], Block: consensus.Block{
			Height: 1, Hash: "candidate", Parent: tip.Hash,
		}}
		if kind == "crash" {
			for _, id := range bad {
				if err := sim.SetOnline(id, false); err != nil {
					return err
				}
			}
		}
		start := time.Now()
		if kind == "conflicting-vote" {
			if err := castConflictingVotes(sim, p, bad); err != nil {
				return err
			}
			detections = append(detections, time.Since(start).Nanoseconds())
		}
		ok, err := sim.RunProposal(p.Proposer, p)
		elapsed := time.Since(start).Nanoseconds()
		attempts = append(attempts, elapsed)
		if err != nil {
			return err
		}
		required := consensus.MinimumVotes(mode, len(ports))
		if mode == consensus.Routine {
			required = len(ports)/2 + 1 // Fresh validators all have equal weight.
		}
		if ok != (len(ports)-faults >= required) {
			return fmt.Errorf("unexpected finality for %s %s %d", mode, kind, faults)
		}
		if !ok {
			continue
		}
		latencies = append(latencies, elapsed)
		if kind == "conflicting-vote" {
			quarantined := 0
			for _, r := range sim.Reputation() {
				if slices.Contains(bad, r.Port) && r.QuarantinedThrough > 1 {
					quarantined++
				}
			}
			if quarantined != faults {
				return fmt.Errorf("missing quarantine")
			}
			reactions = append(reactions, elapsed)
		}
		cert := sim.Certificate()
		encoded, err := json.Marshal(cert)
		if err != nil {
			return err
		}
		bytes += len(encoded)
		// Vote broadcasts reach all online nodes until the first quorum.
		deliveries += (len(cert.Voters)-1)*len(sim.OnlinePorts()) + 1
		for _, id := range cert.Voters {
			votes[id]++
		}
	}
	row := map[string]any{
		"scenario": kind, "mode": mode, "validators": len(ports), "faults": faults,
		"trials": len(attempts), "finalized": len(latencies), "successRate": float64(len(latencies)) / float64(len(attempts)),
		"attemptP50Us": percentile(attempts, .5), "finalityP50Us": percentile(latencies, .5),
		"finalityP95Us": percentile(latencies, .95), "conflictDetectionP50Us": percentile(detections, .5),
		"quarantineP50Us": percentile(reactions, .5),
	}
	if n := len(latencies); n > 0 {
		row["meanCertificateBytes"] = float64(bytes) / float64(n)
		row["meanVoteDeliveries"] = float64(deliveries) / float64(n)
		row["voterJain"] = jain(votes, len(ports))
	}
	return out.Encode(row)
}

func sequence(out *json.Encoder, ports []string, modes []consensus.Mode, profile string) error {
	sim, err := consensus.New(ports, genesis)
	if err != nil {
		return err
	}
	const steps = 180
	counts := map[string]int{}
	var latencies []int64
	changes, switches, exposed := 0, 0, 0
	var previous consensus.Mode
	for i := range steps {
		mode := consensus.Routine
		change := consensus.Change{}
		if profile == "transitions" {
			mode = modes[i%len(modes)]
			if i%30 == 2 || i%30 == 17 {
				change = consensus.Change{Port: "guest", Remove: i%30 == 17}
				changes++
			}
		}
		if i > 0 && previous != mode {
			switches++
		}
		previous = mode
		if profile == "poor-record" {
			for _, port := range ports[:6] {
				for _, criterion := range []consensus.Criterion{consensus.Behavior, consensus.Punctuality, consensus.Reliability, consensus.Compliance} {
					if err := sim.Observe(consensus.Observation{Port: port, Criterion: criterion, Finding: consensus.Poor}); err != nil {
						return err
					}
				}
			}
		}
		proposer := sim.ChooseProposer(mode)
		counts[proposer]++
		if slices.Contains(ports[:6], proposer) {
			exposed++
		}
		p := consensus.Proposal{Mode: mode, Proposer: proposer, Change: change, Block: consensus.Block{
			Height: uint64(i + 1), Hash: fmt.Sprintf("block-%d", i), Parent: sim.Finalized().Hash,
		}}
		start := time.Now()
		ok, err := sim.RunProposal(proposer, p)
		latencies = append(latencies, time.Since(start).Nanoseconds())
		if err != nil || !ok || sim.Certificate().Policy.Mode != mode || sim.Finalized() != p.Block {
			return fmt.Errorf("%s step %d failed: %v", profile, i, err)
		}
	}
	row := map[string]any{"scenario": profile, "finalized": sim.Finalized().Height, "modeSwitches": switches,
		"membershipChanges": changes, "finalityP95Us": percentile(latencies, .95)}
	if profile != "transitions" {
		row["proposerJain"] = jain(counts, len(ports))
		row["firstSixProposalShare"] = float64(exposed) / steps
		row["firstPortScore"] = sim.Reputation()[0].Score
	}
	return out.Encode(row)
}
