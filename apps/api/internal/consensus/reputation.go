package consensus

import (
	"cmp"
	"errors"
	"slices"
)

type Criterion string

const (
	Reliability  Criterion = "reliability"
	Punctuality  Criterion = "punctuality"
	Compliance   Criterion = "document_compliance"
	Behavior     Criterion = "incident_behavior"
	Availability Criterion = "availability"
)

type Finding string

const (
	Good   Finding = "good"
	Poor   Finding = "poor"
	Severe Finding = "severe"
)

type Observation struct {
	Port      string    `json:"port"`
	Criterion Criterion `json:"criterion"`
	Finding   Finding   `json:"finding"`
}

type Reputation struct {
	Port               string `json:"port"`
	Online             bool   `json:"online"`
	Reliability        int    `json:"reliability"`
	Punctuality        int    `json:"punctuality"`
	Compliance         int    `json:"documentCompliance"`
	Behavior           int    `json:"incidentBehavior"`
	Availability       int    `json:"availability"`
	Score              int    `json:"score"`
	QuarantinedThrough uint64 `json:"quarantinedThrough,omitempty"`
}

func newReputation() Reputation {
	return Reputation{Reliability: 80, Punctuality: 80, Compliance: 80, Behavior: 80, Availability: 80, Score: 80}
}

func (r Reputation) weight() int { return 1 + r.Score/20 }

func (r *Reputation) criterion(criterion Criterion) *int {
	switch criterion {
	case Reliability:
		return &r.Reliability
	case Punctuality:
		return &r.Punctuality
	case Compliance:
		return &r.Compliance
	case Behavior:
		return &r.Behavior
	case Availability:
		return &r.Availability
	default:
		return nil
	}
}

var findingRank = map[Finding]int{Good: 1, Poor: 2, Severe: 3}

func (s *Simulator) validateObservation(o Observation) error {
	node := s.ports[o.Port]
	if node == nil || node.reputation.criterion(o.Criterion) == nil || findingRank[o.Finding] == 0 ||
		(o.Finding == Severe && o.Criterion != Behavior) {
		return errors.New("invalid validator observation")
	}
	return nil
}

type observationKey struct {
	port      string
	criterion Criterion
}

// Observe records a local simulator finding for the next finalized height.
// Retries and round changes keep the worst finding for each port and criterion.
func (s *Simulator) Observe(o Observation) error {
	if err := s.validateObservation(o); err != nil {
		return err
	}
	key := observationKey{o.Port, o.Criterion}
	if findingRank[o.Finding] > findingRank[s.observations[key]] {
		s.observations[key] = o.Finding
	}
	return nil
}

func (s *Simulator) pendingObservations() []Observation {
	observations := make([]Observation, 0, len(s.observations))
	for key, finding := range s.observations {
		observations = append(observations, Observation{key.port, key.criterion, finding})
	}
	slices.SortFunc(observations, func(a, b Observation) int {
		if a.Port != b.Port {
			return cmp.Compare(a.Port, b.Port)
		}
		return cmp.Compare(a.Criterion, b.Criterion)
	})
	return observations
}

func (s *Simulator) applyObservations(observations []Observation, height uint64) {
	for _, o := range observations {
		r := &s.ports[o.Port].reputation
		score := r.criterion(o.Criterion)
		switch o.Finding {
		case Good:
			*score = min(100, *score+2)
		case Poor:
			*score = max(0, *score-15)
		case Severe:
			*score = max(0, *score-50)
			r.QuarantinedThrough = max(r.QuarantinedThrough, height+2)
		}
		r.Score = (25*r.Reliability + 20*r.Punctuality + 20*r.Compliance + 25*r.Behavior + 10*r.Availability) / 100
	}
}

func (s *Simulator) Reputation() []Reputation {
	reputations := make([]Reputation, 0, len(s.ports))
	for _, port := range s.Ports() {
		node := s.ports[port]
		reputation := node.reputation
		reputation.Port = port
		reputation.Online = node.online
		reputations = append(reputations, reputation)
	}
	return reputations
}
