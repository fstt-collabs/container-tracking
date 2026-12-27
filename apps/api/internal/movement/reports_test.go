package movement

import "testing"

func TestGateAuthority(t *testing.T) {
	for _, tc := range []struct {
		actor   Actor
		kind    string
		allowed bool
	}{
		{Actor{Role: "reporter", Facility: depot.ID, Organization: "depot-org"}, "gate_out", true},
		{Actor{Role: "reporter", Facility: depot.ID, Organization: "other"}, "gate_out", false},
		{Actor{Role: "reviewer", Facility: depot.ID, Organization: "depot-org"}, "gate_out", false},
		{Actor{Role: "reporter", Facility: terminal.ID, Organization: "terminal-org"}, "gate_in", true},
		{Actor{Role: "reporter", Facility: depot.ID, Organization: "terminal-org"}, "gate_in", false},
	} {
		if tc.actor.canReport(tc.kind, depot.ID, terminal.ID, facilityOrganizations) != tc.allowed {
			t.Errorf("unexpected gate authority for %+v", tc)
		}
	}
}
