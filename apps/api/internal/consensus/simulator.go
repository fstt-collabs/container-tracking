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
	Observer   string   `json:"observer"`
}

type validator struct {
	online    bool
	proposals map[Proposal]struct{}
	vote      *Proposal
	received  map[Proposal]map[string]struct{}
}

func newValidator() *validator {
	return &validator{
		online: true, proposals: make(map[Proposal]struct{}),
		received: make(map[Proposal]map[string]struct{}),
	}
}

type Simulator struct {
	ports     map[string]*validator
	finalized Block
	round     uint64
	proposals map[Proposal]struct{}
	last      *Certificate
}

func New(seeds []string, genesis Block) (*Simulator, error) {
	if len(seeds) == 0 || genesis.Height != 0 || genesis.Hash == "" {
		return nil, errors.New("seed ports and a genesis block are required")
	}
	s := &Simulator{
		ports: make(map[string]*validator), finalized: genesis,
		proposals: make(map[Proposal]struct{}),
	}
	for _, port := range seeds {
		if _, exists := s.ports[port]; port == "" || exists {
			return nil, fmt.Errorf("invalid or duplicate seed port %q", port)
		}
		s.ports[port] = newValidator()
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

func (s *Simulator) OnlinePorts() []string {
	ports := s.Ports()
	return slices.DeleteFunc(ports, func(port string) bool { return !s.ports[port].online })
}

// Replay checks a stored simulated certificate against the preceding decision
// and membership. Availability and undelivered votes are not durable.
func (s *Simulator) Replay(c Certificate) error {
	if c.Quorum != s.Quorum() || len(c.Voters) != c.Quorum ||
		!slices.Equal(c.Validators, s.Ports()) || s.ports[c.Observer] == nil {
		return errors.New("invalid certificate quorum or observer")
	}
	seen := make(map[string]bool)
	for _, port := range c.Voters {
		if seen[port] || s.ports[port] == nil {
			return errors.New("invalid certificate voter")
		}
		seen[port] = true
	}
	s.round = c.Proposal.Round
	if err := s.Propose(c.Observer, c.Proposal); err != nil {
		return err
	}
	for _, port := range c.Voters {
		if err := s.DeliverProposal(port, c.Proposal); err != nil {
			return err
		}
		if err := s.CastVote(port, c.Proposal); err != nil {
			return err
		}
		if _, err := s.DeliverVote(port, c.Observer, c.Proposal); err != nil {
			return err
		}
	}
	return nil
}

func (s *Simulator) SetOnline(port string, online bool) error {
	node := s.ports[port]
	if node == nil {
		return fmt.Errorf("unknown validator %q", port)
	}
	node.online = online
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
	node := s.ports[proposer]
	if node == nil || !node.online {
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
	node.proposals[proposal] = struct{}{}
	return nil
}

// DeliverProposal schedules delivery to one validator. A driver can delay or
// omit deliveries to model network timing and partitions.
func (s *Simulator) DeliverProposal(port string, proposal Proposal) error {
	node := s.ports[port]
	if node == nil || !node.online {
		return fmt.Errorf("recipient %q is not an online validator", port)
	}
	if _, exists := s.proposals[proposal]; !exists {
		return errors.New("proposal is not active")
	}
	node.proposals[proposal] = struct{}{}
	return nil
}

// CastVote records a validator's decision without delivering it to anyone.
func (s *Simulator) CastVote(port string, proposal Proposal) error {
	node := s.ports[port]
	if node == nil || !node.online {
		return fmt.Errorf("voter %q is not an online validator", port)
	}
	if _, exists := node.proposals[proposal]; !exists {
		return errors.New("voter has not received the active proposal")
	}
	if node.vote != nil && *node.vote != proposal {
		return fmt.Errorf("validator %q already voted for a different proposal in this round", port)
	}
	node.vote = &proposal
	return nil
}

// DeliverVote delivers a previously cast vote. An in-flight vote remains valid
// if its sender goes offline. A recipient must know the proposal to count it.
func (s *Simulator) DeliverVote(from, to string, proposal Proposal) (bool, error) {
	sender, recipient := s.ports[from], s.ports[to]
	if sender == nil || sender.vote == nil || *sender.vote != proposal {
		return false, fmt.Errorf("validator %q has not cast that vote in the active round", from)
	}
	if recipient == nil || !recipient.online {
		return false, fmt.Errorf("recipient %q is not an online validator", to)
	}
	if _, exists := recipient.proposals[proposal]; !exists {
		return false, errors.New("recipient has not received the active proposal")
	}
	received := recipient.received[proposal]
	if received == nil {
		received = make(map[string]struct{})
		recipient.received[proposal] = received
	}
	received[from] = struct{}{}
	quorum := s.Quorum()
	if len(received) < quorum {
		return false, nil
	}
	validators := s.Ports()
	voters := make([]string, 0, len(received))
	for _, port := range validators {
		if _, exists := received[port]; exists {
			voters = append(voters, port)
		}
	}
	s.last = &Certificate{Proposal: proposal, Validators: validators, Voters: voters, Quorum: quorum, Observer: to}
	s.finalized = proposal.Block
	s.round = 0
	change := proposal.Change
	if change.Port != "" {
		if change.Remove {
			delete(s.ports, change.Port)
		} else {
			s.ports[change.Port] = newValidator()
		}
	}
	s.clearRound()
	return true, nil
}

// Vote is an immediate-delivery shortcut for the local demo.
func (s *Simulator) Vote(port string, proposal Proposal) (bool, error) {
	if err := s.DeliverProposal(port, proposal); err != nil {
		return false, err
	}
	if err := s.CastVote(port, proposal); err != nil {
		return false, err
	}
	for _, to := range s.Ports() {
		if !s.ports[to].online {
			continue
		}
		if err := s.DeliverProposal(to, proposal); err != nil {
			return false, err
		}
		if finalized, err := s.DeliverVote(port, to, proposal); finalized || err != nil {
			return finalized, err
		}
	}
	return false, nil
}

func (s *Simulator) clearRound() {
	clear(s.proposals)
	for _, node := range s.ports {
		clear(node.proposals)
		clear(node.received)
		node.vote = nil
	}
}

// AdvanceRound models a synchronized timeout: a quorum acknowledges abandoning
// the current, unfinalized round before its votes are discarded.
func (s *Simulator) AdvanceRound(height, round uint64, acknowledgments []string) (bool, error) {
	if height != s.finalized.Height+1 || round != s.round {
		return false, errors.New("round change is stale")
	}
	seen := make(map[string]struct{}, len(acknowledgments))
	for _, port := range acknowledgments {
		if node := s.ports[port]; node == nil || !node.online {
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
	s.clearRound()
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
		node := s.ports[port]
		if !node.online {
			continue
		}
		if node.vote != nil && *node.vote != proposal {
			continue
		}
		if finalized, err := s.Vote(port, proposal); finalized || err != nil {
			return finalized, err
		}
	}
	return false, nil
}
