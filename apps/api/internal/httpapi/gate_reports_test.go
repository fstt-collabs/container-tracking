package httpapi

import (
	"container-tracking/api/internal/movement"

	"net/http/httptest"
	"testing"
)

func TestReportTargetID(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	for _, raw := range []string{"", "0", "-1", "+1", "01", "1.0", "9223372036854775808"} {
		r.SetPathValue("id", raw)
		if _, err := targetID(r); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
	r.SetPathValue("id", "9223372036854775807")
	if id, err := targetID(r); err != nil || id != 9223372036854775807 {
		t.Fatal(id, err)
	}
}

func TestNonReportersCannotProbeGateTargets(t *testing.T) {
	p := &Pilot{}
	for _, role := range []string{"dispatch", "reviewer"} {
		req := pilotRequest{actor: movement.Actor{Role: role}}
		for _, action := range []pilotAction{p.report, p.correct} {
			r := httptest.NewRequest("POST", "/", nil)
			if _, err := action(r, req); err != movement.ErrForbidden {
				t.Fatalf("%s: %v", role, err)
			}
		}
	}
}
