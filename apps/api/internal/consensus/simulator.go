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
	Port   string `json:"port"`
	Remove bool   `json:"remove,omitempty"`
}

// Proposal binds a block to a membership decision. A vote for the same block
// without that decision (or with a different change) is a different vote.
type Proposal struct {
	Block  Block  `json:"block"`
	Round  uint64 `json:"round"`
	Change Change `json:"change"`
}

type Certificate struct {
	Proposal   Proposal `json:"proposal"`
	Validators []string `json:"validators"`
	Voters     []string `json:"voters"`
	Quorum     int      `json:"quorum"`
}

type Simulator struct {
	ports     map[string]bool // membership and current availability
	finalized Block
	round     uint64
	proposals map[Proposal]struct{}
	votes     map[string]Proposal
	last      *Certificate
}

func New(seeds []string, genesis Block) (*Simulator, error) {
	if len(seeds) == 0 || genesis.Height != 0 || genesis.Hash == "" {
		return nil, errors.New("seed ports and a genesis block are required")
	}
	s := &Simulator{
		ports: make(map[string]bool), finalized: genesis,
		proposals: make(map[Proposal]struct{}), votes: make(map[string]Proposal),
	}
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

func (s *Simulator) CurrentRound() uint64 { return s.round }

func (s *Simulator) Quorum() int { return len(s.ports)*2/3 + 1 }

func (s *Simulator) SetOnline(port string, online bool) error {
	if _, exists := s.ports[port]; !exists {
		return fmt.Errorf("unknown validator %q", port)
	}
	s.ports[port] = online
	return nil
}

// Certificate returns the most recent finalized decision and its voting set.
func (s *Simulator) Certificate() *Certificate {
	if s.last == nil {
		return nil
	}
	certificate := *s.last
	certificate.Validators = slices.Clone(certificate.Validators)
	certificate.Voters = slices.Clone(certificate.Voters)
	return &certificate
}

func (s *Simulator) Propose(proposer string, proposal Proposal) error {
	if !s.ports[proposer] {
		return fmt.Errorf("proposer %q is not an online validator", proposer)
	}
	if proposal.Round != s.round {
		return errors.New("proposal is for a different round")
	}
	block := proposal.Block
	if block.Height != s.finalized.Height+1 || block.Parent != s.finalized.Hash || block.Hash == "" || block.Hash == block.Parent {
		return errors.New("candidate must extend the finalized block")
	}
	change := proposal.Change
	if change != (Change{}) {
		_, exists := s.ports[change.Port]
		if change.Port == "" || exists != change.Remove || (change.Remove && len(s.ports) == 1) {
			return fmt.Errorf("invalid membership change for %q", change.Port)
		}
	}
	s.proposals[proposal] = struct{}{}
	return nil
}

// Vote accepts one decision per validator per round. Votes already delivered
// remain valid if a validator subsequently goes offline.
func (s *Simulator) Vote(port string, proposal Proposal) (bool, error) {
	if !s.ports[port] {
		return false, fmt.Errorf("voter %q is not an online validator", port)
	}
	if _, exists := s.proposals[proposal]; !exists {
		return false, errors.New("proposal is not active")
	}
	if previous, exists := s.votes[port]; exists && previous != proposal {
		return false, fmt.Errorf("validator %q already voted for a different proposal at this height", port)
	}
	s.votes[port] = proposal

	validators := s.Ports()
	voters := make([]string, 0, len(validators))
	for _, validator := range validators {
		if vote, exists := s.votes[validator]; exists && vote == proposal {
			voters = append(voters, validator)
		}
	}
	quorum := s.Quorum()
	if len(voters) < quorum {
		return false, nil
	}

	s.last = &Certificate{Proposal: proposal, Validators: validators, Voters: voters, Quorum: quorum}
	s.finalized = proposal.Block
	s.round = 0
	change := proposal.Change
	if change.Port != "" {
		if change.Remove {
			delete(s.ports, change.Port)
		} else {
			s.ports[change.Port] = true
		}
	}
	clear(s.proposals)
	clear(s.votes)
	return true, nil
}

// AdvanceRound models a synchronized timeout: a quorum acknowledges abandoning
// the current, unfinalized round before its votes are discarded.
func (s *Simulator) AdvanceRound(height, round uint64, acknowledgments []string) (bool, error) {
	if height != s.finalized.Height+1 || round != s.round {
		return false, errors.New("round change is stale")
	}
	seen := make(map[string]struct{}, len(acknowledgments))
	for _, port := range acknowledgments {
		if !s.ports[port] {
			return false, fmt.Errorf("round change voter %q is not an online validator", port)
		}
		seen[port] = struct{}{}
	}
	if len(seen) < s.Quorum() {
		return false, nil
	}
	if s.round == ^uint64(0) {
		return false, errors.New("round limit reached")
	}
	s.round++
	clear(s.proposals)
	clear(s.votes)
	return true, nil
}

// Round drives the normal development demo by delivering the proposal to each
// online validator without a custom message schedule.
func (s *Simulator) Round(block Block, proposer string, change *Change) (bool, error) {
	proposal := Proposal{Block: block, Round: s.round}
	if change != nil {
		if change.Port == "" {
			return false, errors.New("membership change requires a port")
		}
		proposal.Change = *change
	}
	if err := s.Propose(proposer, proposal); err != nil {
		return false, err
	}
	for _, port := range s.Ports() {
		if !s.ports[port] {
			continue
		}
		if previous, exists := s.votes[port]; exists && previous != proposal {
			continue
		}
		if finalized, err := s.Vote(port, proposal); finalized || err != nil {
			return finalized, err
		}
	}
	return false, nil
}
