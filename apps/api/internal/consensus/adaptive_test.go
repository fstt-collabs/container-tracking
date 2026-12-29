package consensus

import (
	"reflect"
	"testing"
)

func TestAdaptiveModesUseDifferentQuorums(t *testing.T) {
	for _, tc := range []struct {
		mode   Mode
		voters int
	}{
		{Routine, 3},
		{Transfer, 4},
		{Critical, 5},
	} {
		t.Run(string(tc.mode), func(t *testing.T) {
			s, err := New([]string{"a", "b", "c", "d", "e", "f"}, Block{Hash: "genesis"})
			if err != nil {
				t.Fatal(err)
			}
			proposal := Proposal{Block: Block{Height: 1, Hash: "candidate", Parent: "genesis"}, Mode: tc.mode, Proposer: "a"}
			if tc.mode == Routine {
				// Favor three high-scoring voters; without weighting six ports need four votes.
				for _, port := range []string{"d", "e", "f"} {
					s.ports[port].reputation.Score = 40
				}
			}
			if err := s.Propose("a", proposal); err != nil {
				t.Fatal(err)
			}
			for i, port := range s.Ports()[:tc.voters] {
				finalized, err := s.Vote(port, proposal)
				if err != nil || finalized != (i+1 == tc.voters) {
					t.Fatalf("vote %d (finalized = %v): %v", i+1, finalized, err)
				}
			}
			if certificate := s.Certificate(); certificate.Policy.Mode != tc.mode || len(certificate.Voters) != tc.voters {
				t.Fatalf("unexpected certificate: %+v", certificate)
			}
		})
	}
}

func TestAdaptiveReputationReplaysAndQuarantineExpires(t *testing.T) {
	ports := []string{"a", "b", "c", "d"}
	genesis := Block{Hash: "genesis"}
	live, err := New(ports, genesis)
	if err != nil {
		t.Fatal(err)
	}
	replayed, err := New(ports, genesis)
	if err != nil {
		t.Fatal(err)
	}
	for _, observation := range []Observation{
		{"d", Reliability, Poor}, {"d", Punctuality, Poor}, {"d", Compliance, Poor},
		{"d", Compliance, Good}, // A later good observation cannot erase this height's penalty.
	} {
		if err := live.Observe(observation); err != nil {
			t.Fatal(err)
		}
	}
	first := Proposal{Block: Block{Height: 1, Hash: "first", Parent: genesis.Hash}, Mode: Transfer, Proposer: "a"}
	conflicting := first
	conflicting.Block.Hash = "conflicting"
	for _, proposal := range []Proposal{first, conflicting} {
		if err := live.Propose("a", proposal); err != nil {
			t.Fatal(err)
		}
		if err := live.DeliverProposal("d", proposal); err != nil {
			t.Fatal(err)
		}
	}
	if err := live.CastVote("d", first); err != nil {
		t.Fatal(err)
	}
	if err := live.CastVote("d", conflicting); err == nil {
		t.Fatal("conflicting vote accepted")
	}
	if err := live.SetOnline("d", false); err != nil {
		t.Fatal(err)
	}
	if finalized, err := live.RunProposal("a", first); err != nil || !finalized {
		t.Fatalf("first height did not finalize: %v", err)
	}
	if err := live.SetOnline("d", true); err != nil {
		t.Fatal(err)
	}
	cert := live.Certificate()
	altered := *cert
	policy := *cert.Policy
	policy.RequiredVotes--
	altered.Policy = &policy
	if err := replayed.Replay(altered); err == nil {
		t.Fatal("certificate replay accepted an altered policy")
	}
	if err := replayed.Replay(*cert); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(live.Reputation(), replayed.Reputation()) {
		t.Fatal("replay did not restore the reputation and quarantine")
	}
	d := live.Reputation()[3]
	if d.Reliability != 65 || d.Punctuality != 65 || d.Compliance != 65 || d.Behavior != 30 || d.Availability != 65 ||
		d.Score != 56 || d.QuarantinedThrough != 3 {
		t.Fatalf("unexpected assessed reputation: %+v", d)
	}
	for _, next := range []Block{
		{Height: 2, Hash: "second", Parent: "first"},
		{Height: 3, Hash: "third", Parent: "second"},
		{Height: 4, Hash: "fourth", Parent: "third"},
	} {
		proposal := Proposal{Block: next, Mode: Critical, Proposer: "d"}
		if next.Height < 4 {
			if err := live.Propose("d", proposal); err == nil {
				t.Fatal("quarantined validator proposed")
			}
			proposal.Proposer = "a"
		}
		if finalized, err := live.RunProposal(proposal.Proposer, proposal); err != nil || !finalized {
			t.Fatalf("height %d did not finalize: %v", next.Height, err)
		}
		if err := replayed.Replay(*live.Certificate()); err != nil {
			t.Fatal(err)
		}
	}
	if !reflect.DeepEqual(live.Reputation(), replayed.Reputation()) {
		t.Fatal("replay diverged after quarantine expired")
	}
}
