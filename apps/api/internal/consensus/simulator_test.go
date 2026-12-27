package consensus

import "testing"

func TestCertificateReplayRestoresMembershipAndRejectsDuplicateVotes(t *testing.T) {
	seeds := []string{"north", "south", "west"}
	genesis := Block{Hash: "genesis"}
	live, err := New(seeds, genesis)
	if err != nil {
		t.Fatal(err)
	}
	first := Block{Height: 1, Hash: "first", Parent: genesis.Hash}
	if ok, err := live.Round(first, "north", &Change{Port: "east"}); !ok || err != nil {
		t.Fatalf("finalize membership change: %v, %v", ok, err)
	}
	firstCertificate := live.Certificate()
	second := Block{Height: 2, Hash: "second", Parent: first.Hash}
	if ok, err := live.Round(second, "east", nil); !ok || err != nil {
		t.Fatalf("finalize with new membership: %v, %v", ok, err)
	}
	restored, err := New(seeds, genesis)
	if err != nil {
		t.Fatal(err)
	}
	if err := restored.Replay(*firstCertificate); err != nil {
		t.Fatal(err)
	}
	if err := restored.Replay(*live.Certificate()); err != nil {
		t.Fatal(err)
	}
	if restored.Finalized() != second || len(restored.OnlinePorts()) != 4 {
		t.Fatalf("wrong restored tip or membership: %v, %v", restored.Finalized(), restored.Ports())
	}
	corrupt := *firstCertificate
	corrupt.Voters[1] = corrupt.Voters[0]
	fresh, err := New(seeds, genesis)
	if err != nil {
		t.Fatal(err)
	}
	if err := fresh.Replay(corrupt); err == nil || fresh.Finalized() != genesis {
		t.Fatal("duplicate vote advanced finality")
	}
}

func TestFinalityRequiresQuorumAtOneValidator(t *testing.T) {
	s, err := New([]string{"a", "b", "c"}, Block{Hash: "genesis"})
	if err != nil {
		t.Fatal(err)
	}
	proposal := Proposal{Block: Block{Height: 1, Hash: "first", Parent: "genesis"}}
	if err := s.Propose("a", proposal); err != nil {
		t.Fatal(err)
	}
	if err := s.CastVote("c", proposal); err == nil {
		t.Fatal("validator voted before receiving the proposal")
	}
	for _, port := range s.Ports() {
		if err := s.DeliverProposal(port, proposal); err != nil {
			t.Fatal(err)
		}
		if err := s.CastVote(port, proposal); err != nil {
			t.Fatal(err)
		}
		if finalized, err := s.DeliverVote(port, port, proposal); finalized || err != nil {
			t.Fatalf("isolated validator finalized: %v, %v", finalized, err)
		}
	}
	for range 2 {
		if finalized, err := s.DeliverVote("b", "a", proposal); finalized || err != nil {
			t.Fatalf("duplicate delivery contributed to quorum: %v, %v", finalized, err)
		}
	}
	if err := s.SetOnline("c", false); err != nil {
		t.Fatal(err)
	}
	if finalized, err := s.DeliverVote("c", "a", proposal); !finalized || err != nil {
		t.Fatalf("expected finality when delayed vote reaches a: %v, %v", finalized, err)
	}
	if cert := s.Certificate(); cert.Observer != "a" || len(cert.Voters) != 3 {
		t.Fatalf("unexpected certificate: %+v", cert)
	}
	if _, err := s.DeliverVote("a", "b", proposal); err == nil {
		t.Fatal("late vote accepted after finalization")
	}
}

func TestRoundUsesCurrentMembershipAndResumesAfterQuorumReturns(t *testing.T) {
	s, err := New([]string{"north", "south", "west"}, Block{Hash: "genesis"})
	if err != nil {
		t.Fatal(err)
	}
	first := Block{Height: 1, Hash: "first", Parent: "genesis"}
	add := &Change{Port: "east"}
	if err := s.SetOnline("west", false); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.Round(first, "north", add); ok || err != nil {
		t.Fatalf("expected no quorum, got %v, %v", ok, err)
	}
	if s.Finalized().Height != 0 || len(s.Ports()) != 3 {
		t.Fatal("failed round changed finalized state or membership")
	}
	if err := s.SetOnline("west", true); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.Round(first, "north", add); !ok || err != nil {
		t.Fatalf("expected admission, got %v, %v", ok, err)
	}
	second := Block{Height: 2, Hash: "second", Parent: "first"}
	if ok, err := s.Round(second, "east", &Change{Port: "west", Remove: true}); !ok || err != nil {
		t.Fatalf("expected new member to propose removal, got %v, %v", ok, err)
	}
	third := Block{Height: 3, Hash: "third", Parent: "second"}
	if ok, err := s.Round(third, "west", nil); ok || err == nil {
		t.Fatal("removed member could propose")
	}
	third.Parent = "first"
	if ok, err := s.Round(third, "east", nil); ok || err == nil {
		t.Fatal("non-extending block was accepted")
	}
}

func TestConflictingMembershipVotesCannotCombine(t *testing.T) {
	s, err := New([]string{"a", "b", "c", "d"}, Block{Hash: "genesis"})
	if err != nil {
		t.Fatal(err)
	}
	block := Block{Height: 1, Hash: "first", Parent: "genesis"}
	admit := Proposal{Block: block, Change: Change{Port: "e"}}
	unchanged := Proposal{Block: block}
	if err := s.Propose("a", admit); err != nil {
		t.Fatal(err)
	}
	if err := s.Propose("d", unchanged); err != nil {
		t.Fatal(err)
	}
	for _, vote := range []struct {
		port     string
		proposal Proposal
	}{{"a", admit}, {"a", admit}, {"d", unchanged}, {"b", admit}} {
		if ok, err := s.Vote(vote.port, vote.proposal); ok || err != nil {
			t.Fatalf("finalized without three matching votes: %v, %v", ok, err)
		}
	}
	if _, err := s.Vote("d", admit); err == nil {
		t.Fatal("conflicting repeat vote accepted")
	}
	if _, err := s.Vote("e", admit); err == nil {
		t.Fatal("candidate voted on its own admission")
	}
	if ok, err := s.Vote("c", admit); !ok || err != nil {
		t.Fatalf("expected matching quorum: %v, %v", ok, err)
	}
	cert := s.Certificate()
	if len(cert.Validators) != 4 || len(cert.Voters) != 3 || len(s.Ports()) != 5 {
		t.Fatalf("unexpected membership boundary: certificate=%+v next=%v", cert, s.Ports())
	}
	if _, err := s.Vote("b", unchanged); err == nil {
		t.Fatal("stale proposal accepted after finalization")
	}
}

func TestRoundChangeRecoversFromSplitVote(t *testing.T) {
	s, err := New([]string{"a", "b", "c", "d"}, Block{Hash: "genesis"})
	if err != nil {
		t.Fatal(err)
	}
	first := Proposal{Block: Block{Height: 1, Hash: "first", Parent: "genesis"}}
	second := Proposal{Block: Block{Height: 1, Hash: "second", Parent: "genesis"}}
	if err := s.Propose("a", first); err != nil {
		t.Fatal(err)
	}
	if err := s.Propose("c", second); err != nil {
		t.Fatal(err)
	}
	for _, port := range []string{"a", "b", "c", "d"} {
		proposal := first
		if port == "c" || port == "d" {
			proposal = second
		}
		if ok, err := s.Vote(port, proposal); ok || err != nil {
			t.Fatalf("split vote should stall: %v, %v", ok, err)
		}
	}
	if ok, err := s.AdvanceRound(1, 0, []string{"a", "a", "b"}); ok || err != nil {
		t.Fatalf("duplicate acknowledgments should not form quorum: %v, %v", ok, err)
	}
	if ok, err := s.AdvanceRound(1, 0, []string{"a", "b", "c"}); !ok || err != nil {
		t.Fatalf("quorum should advance the round: %v, %v", ok, err)
	}
	if _, err := s.AdvanceRound(1, 0, []string{"a", "b", "c"}); err == nil {
		t.Fatal("stale timeout accepted")
	}
	if _, err := s.Vote("d", second); err == nil {
		t.Fatal("vote from an abandoned round accepted")
	}
	if ok, err := s.Round(second.Block, "c", nil); !ok || err != nil {
		t.Fatalf("replacement round should finalize: %v, %v", ok, err)
	}
	if s.Certificate().Proposal.Round != 1 || s.CurrentRound() != 0 {
		t.Fatal("certificate must preserve the deciding round and next height starts at round zero")
	}
}
