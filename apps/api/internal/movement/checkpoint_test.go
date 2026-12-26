package movement

import "testing"

func TestEffectiveCheckpointAcrossInterleavedRevisions(t *testing.T) {
	m := planned("1", "equipment", nil)
	for i, step := range []struct{ id, kind, parent, latest string }{
		{"1", "gate_out", "", "1"},
		{"2", "gate_out", "1", "2"},
		{"3", "gate_in", "", "3"},
		{"4", "gate_out", "2", "3"},
		{"5", "gate_in", "3", "5"},
		{"6", "gate_out", "4", "5"},
	} {
		r := Report{ID: step.id, Kind: step.kind}
		if step.parent != "" {
			r.Corrects = &step.parent
		}
		m.appendReport(r)
		if m.Latest == nil || *m.Latest != step.latest || len(m.Reports) != i+1 {
			t.Fatalf("after %s: %+v", step.id, m)
		}
	}
	if *m.GateIn != "5" || *m.GateOut != "6" || m.Status != "gate_in_reported" {
		t.Fatal(m)
	}
}
