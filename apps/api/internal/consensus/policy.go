package consensus

import (
	"crypto/sha256"
	"encoding/binary"
	"strconv"
)

type Mode string

const (
	Legacy   Mode = ""
	Routine  Mode = "routine"
	Transfer Mode = "transfer"
	Critical Mode = "critical"
)

type Policy struct {
	Mode           Mode `json:"mode"`
	RequiredVotes  int  `json:"requiredVotes"`
	RequiredWeight int  `json:"requiredWeight,omitempty"`
	EligibleWeight int  `json:"eligibleWeight,omitempty"`
}

func (s *Simulator) eligible(port string, mode Mode) bool {
	node := s.ports[port]
	return node != nil && (mode == Legacy || s.finalized.Height >= node.reputation.QuarantinedThrough)
}

func (s *Simulator) policy(mode Mode) Policy {
	policy := Policy{Mode: mode, RequiredVotes: s.Quorum()}
	if mode == Legacy {
		return policy
	}
	count := 0
	for port, node := range s.ports {
		if s.eligible(port, mode) {
			count++
			policy.EligibleWeight += node.reputation.weight()
		}
	}
	switch mode {
	case Routine:
		policy.RequiredVotes = 1
		policy.RequiredWeight = policy.EligibleWeight/2 + 1
	default:
		policy.RequiredVotes = MinimumVotes(mode, count)
	}
	return policy
}

// MinimumVotes returns the mode's minimum vote count before transport-specific safeguards.
func MinimumVotes(mode Mode, count int) int {
	switch mode {
	case Routine:
		return 1
	case Transfer:
		return max(2, count-count/3)
	case Critical:
		return max(2, count*2/3+1, count-count/5)
	default:
		return count*2/3 + 1
	}
}

func (s *Simulator) satisfies(policy Policy, voters []string) bool {
	if len(voters) < policy.RequiredVotes {
		return false
	}
	weight := 0
	for _, port := range voters {
		weight += s.ports[port].reputation.weight()
	}
	return weight >= policy.RequiredWeight
}

// ChooseProposer gives eligible online ports a deterministic weighted chance
// in Routine mode. The tip and round vary the selection without local randomness.
func (s *Simulator) ChooseProposer(mode Mode) string {
	ports := s.OnlinePorts()
	weight := 0
	for _, port := range ports {
		if s.eligible(port, mode) {
			if mode != Routine {
				return port
			}
			weight += s.ports[port].reputation.weight()
		}
	}
	if weight == 0 {
		return ""
	}
	seed := s.finalized.Hash + ":" + strconv.FormatUint(s.round, 10)
	digest := sha256.Sum256([]byte(seed))
	ticket := int(binary.BigEndian.Uint64(digest[:8]) % uint64(weight))
	for _, port := range ports {
		if s.eligible(port, mode) {
			ticket -= s.ports[port].reputation.weight()
			if ticket < 0 {
				return port
			}
		}
	}
	return ""
}
