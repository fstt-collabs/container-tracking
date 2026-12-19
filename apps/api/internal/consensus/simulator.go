// Package consensus models block voting by a permissioned set of ports.
package consensus

import (
	"errors"
	"fmt"
	"slices"
)

type Block struct {
	Height uint64 `json:"height"`
	Hash   string `json:"hash"`
	Parent string `json:"parentHash"`
}

type Change struct {
	Port   string
	Remove bool
}

type Simulator struct {
	ports     map[string]bool // membership and current availability
	finalized Block
}

func New(seeds []string, genesis Block) (*Simulator, error) {
	if len(seeds) == 0 || genesis.Height != 0 || genesis.Hash == "" {
		return nil, errors.New("seed ports and a genesis block are required")
	}
	s := &Simulator{ports: make(map[string]bool), finalized: genesis}
	for _, port := range seeds {
		if _, exists := s.ports[port]; port == "" || exists {
			return nil, fmt.Errorf("invalid or duplicate seed port %q", port)
		}
		s.ports[port] = true
	}
	return s, nil
}

func (s *Simulator) Ports() []string {
	ports := make([]string, 0, len(s.ports))
	for port := range s.ports {
		ports = append(ports, port)
	}
	slices.Sort(ports)
	return ports
}

func (s *Simulator) Finalized() Block { return s.finalized }

func (s *Simulator) Quorum() int { return len(s.ports)*2/3 + 1 }

func (s *Simulator) SetOnline(port string, online bool) error {
	if _, exists := s.ports[port]; !exists {
		return fmt.Errorf("unknown validator %q", port)
	}
	s.ports[port] = online
	return nil
}

// Round collects one simulated vote from each available member for a single
// candidate. It does not model message races, Byzantine votes, or competing
// proposals. A membership change is attached to the decision, not the EVM block.
func (s *Simulator) Round(block Block, proposer string, change *Change) (bool, error) {
	if !s.ports[proposer] {
		return false, fmt.Errorf("proposer %q is not an online validator", proposer)
	}
	if block.Height != s.finalized.Height+1 || block.Parent != s.finalized.Hash || block.Hash == "" || block.Hash == block.Parent {
		return false, errors.New("candidate must extend the finalized block")
	}
	if change != nil {
		_, exists := s.ports[change.Port]
		if change.Port == "" || exists != change.Remove || (change.Remove && len(s.ports) == 1) {
			return false, fmt.Errorf("invalid membership change for %q", change.Port)
		}
	}

	votes := 0
	for _, online := range s.ports {
		if online {
			votes++
		}
	}
	if votes < s.Quorum() {
		return false, nil
	}

	s.finalized = block
	if change != nil {
		if change.Remove {
			delete(s.ports, change.Port)
		} else {
			s.ports[change.Port] = true
		}
	}
	return true, nil
}
