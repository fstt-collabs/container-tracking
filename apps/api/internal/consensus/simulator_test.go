package consensus

import "testing"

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
