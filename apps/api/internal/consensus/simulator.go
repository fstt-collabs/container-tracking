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
	Block    Block  `json:"block"`
	Round    uint64 `json:"round"`
	Change   Change `json:"change"`
	Mode     Mode   `json:"mode,omitempty"`
	Registry string `json:"registry,omitempty"`
	Proposer string `json:"proposer,omitempty"`
}

type Certificate struct {
	Proposal     Proposal      `json:"proposal"`
	Validators   []string      `json:"validators"`
	Voters       []string      `json:"voters"`
	Quorum       int           `json:"quorum"`
	Observer     string        `json:"observer"`
	Policy       *Policy       `json:"policy,omitempty"`
	Observations []Observation `json:"observations,omitempty"`
}

type validator struct {
	online     bool
	reputation Reputation
	proposals  map[Proposal]struct{}
	vote       *Proposal
	received   map[Proposal]map[string]struct{}
}

func newValidator() *validator {
	return &validator{
		online: true, reputation: newReputation(), proposals: make(map[Proposal]struct{}),
		received: make(map[Proposal]map[string]struct{}),
	}
}

type Simulator struct {
	ports         map[string]*validator
	finalized     Block
	round         uint64
	proposals     map[Proposal]struct{}
	last          *Certificate
	observations  map[observationKey]Finding
	former        map[string]Reputation
	adaptiveRound bool
}

func New(seeds []string, genesis Block) (*Simulator, error) {
	if len(seeds) == 0 || genesis.Height != 0 || genesis.Hash == "" {
		return nil, errors.New("seed ports and a genesis block are required")
	}
	s := &Simulator{
		ports: make(map[string]*validator), finalized: genesis,
		proposals:    make(map[Proposal]struct{}),
		observations: make(map[observationKey]Finding),
		former:       make(map[string]Reputation),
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
	proposal := c.Proposal
	if err := s.validateProposal(proposal); err != nil {
		return err
	}
	policy := s.policy(proposal.Mode)
	if c.Quorum != policy.RequiredVotes || !slices.Equal(c.Validators, s.Ports()) ||
		!s.eligible(c.Observer, proposal.Mode) {
		return errors.New("invalid certificate quorum or observer")
	}
	if proposal.Mode == Legacy {
		if c.Policy != nil || len(c.Observations) != 0 || len(c.Voters) != c.Quorum {
			return errors.New("invalid legacy certificate")
		}
	} else if c.Policy == nil || *c.Policy != policy {
		return errors.New("certificate does not match the expected consensus policy")
	}
	seen := make(map[string]bool)
	for _, port := range c.Voters {
		if seen[port] || !s.eligible(port, proposal.Mode) {
			return errors.New("invalid certificate voter")
		}
		seen[port] = true
	}
	if !s.satisfies(policy, c.Voters) {
		return errors.New("certificate votes do not satisfy policy")
	}
	findings := make(map[observationKey]bool)
	for _, observation := range c.Observations {
		if err := s.validateObservation(observation); err != nil {
			return err
		}
		key := observationKey{observation.Port, observation.Criterion}
		if findings[key] {
			return errors.New("duplicate certificate observation")
		}
		findings[key] = true
	}
	s.finalize(c)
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
	certificate.Observations = slices.Clone(certificate.Observations)
	if certificate.Policy != nil {
		policy := *certificate.Policy
		certificate.Policy = &policy
	}
	return &certificate
}

func (s *Simulator) Propose(proposer string, proposal Proposal) error {
	node := s.ports[proposer]
	if !s.eligible(proposer, proposal.Mode) || !node.online {
		return fmt.Errorf("proposer %q is not an eligible online validator", proposer)
	}
	if proposal.Round != s.round {
		return errors.New("proposal is for a different round")
	}
	if proposal.Proposer != "" && proposal.Proposer != proposer {
		return errors.New("proposal names a different proposer")
	}
	if err := s.validateProposal(proposal); err != nil {
		return err
	}
	s.adaptiveRound = proposal.Mode != Legacy
	s.proposals[proposal] = struct{}{}
	node.proposals[proposal] = struct{}{}
	return nil
}

func (s *Simulator) validateProposal(proposal Proposal) error {
	switch proposal.Mode {
	case Legacy:
		if proposal.Registry != "" || proposal.Proposer != "" {
			return errors.New("invalid legacy proposal")
		}
	case Routine, Transfer, Critical:
		if !s.eligible(proposal.Proposer, proposal.Mode) {
			return errors.New("proposal has no eligible proposer")
		}
		if proposal.Change != (Change{}) && proposal.Mode != Critical {
			return errors.New("adaptive membership changes require Critical mode")
		}
	default:
		return errors.New("unknown consensus mode")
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
	return nil
}

// DeliverProposal schedules delivery to one validator. A driver can delay or
// omit deliveries to model network timing and partitions.
func (s *Simulator) DeliverProposal(port string, proposal Proposal) error {
	node := s.ports[port]
	if !s.eligible(port, proposal.Mode) || !node.online {
		return fmt.Errorf("recipient %q is not an eligible online validator", port)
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
	if !s.eligible(port, proposal.Mode) || !node.online {
		return fmt.Errorf("voter %q is not an eligible online validator", port)
	}
	if _, exists := node.proposals[proposal]; !exists {
		return errors.New("voter has not received the active proposal")
	}
	if node.vote != nil && *node.vote != proposal {
		if proposal.Mode != Legacy {
			_ = s.Observe(Observation{Port: port, Criterion: Behavior, Finding: Severe})
		}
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
	if !s.eligible(to, proposal.Mode) || !recipient.online {
		return false, fmt.Errorf("recipient %q is not an eligible online validator", to)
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
	policy := s.policy(proposal.Mode)
	validators := s.Ports()
	voters := make([]string, 0, len(received))
	for _, port := range validators {
		if _, exists := received[port]; exists {
			voters = append(voters, port)
		}
	}
	if !s.satisfies(policy, voters) {
		return false, nil
	}
	certificate := Certificate{Proposal: proposal, Validators: validators, Voters: voters, Quorum: policy.RequiredVotes, Observer: to}
	if proposal.Mode != Legacy {
		certificate.Policy = &policy
		certificate.Observations = s.pendingObservations()
	}
	s.finalize(certificate)
	return true, nil
}

func (s *Simulator) finalize(c Certificate) {
	s.last = &c
	s.finalized = c.Proposal.Block
	s.round = 0
	s.applyObservations(c.Observations, s.finalized.Height)
	clear(s.observations)
	change := c.Proposal.Change
	if change.Port != "" {
		if change.Remove {
			s.former[change.Port] = s.ports[change.Port].reputation
			delete(s.ports, change.Port)
		} else {
			node := newValidator()
			if reputation, exists := s.former[change.Port]; exists {
				node.reputation = reputation
				delete(s.former, change.Port)
			}
			s.ports[change.Port] = node
		}
	}
	s.clearRound()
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
		if !s.eligible(to, proposal.Mode) || !s.ports[to].online {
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
	s.adaptiveRound = false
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
	mode := Legacy
	if s.adaptiveRound {
		mode = Critical
	}
	for _, port := range acknowledgments {
		if node := s.ports[port]; node == nil || !node.online {
			return false, fmt.Errorf("round change voter %q is not an online validator", port)
		}
		if s.eligible(port, mode) {
			seen[port] = struct{}{}
		}
	}
	if len(seen) < s.policy(mode).RequiredVotes {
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
	return s.RunProposal(proposer, proposal)
}

// RunProposal delivers an already classified candidate using the normal local driver.
func (s *Simulator) RunProposal(proposer string, proposal Proposal) (bool, error) {
	if err := s.Propose(proposer, proposal); err != nil {
		return false, err
	}
	if proposal.Mode != Legacy {
		for port, node := range s.ports {
			finding := Good
			if !node.online {
				finding = Poor
			}
			_ = s.Observe(Observation{Port: port, Criterion: Availability, Finding: finding})
		}
	}
	for _, port := range s.Ports() {
		node := s.ports[port]
		if !s.eligible(port, proposal.Mode) || !node.online {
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
