package main

import (
	"bytes"
	"encoding/json"
	"testing"

	"container-tracking/api/internal/consensus"
)

func TestMetricsIncludeIdleValidatorsAndUnfinalizedTrials(t *testing.T) {
	if jain(map[string]int{"a": 3, "b": 3}, 4) != .5 ||
		percentile([]int64{3000, 1000, 2000}, .5) != 2.0 || percentile(nil, .95) != nil {
		t.Fatal("incorrect fairness or latency")
	}
	var buffer bytes.Buffer
	if err := measureFaults(json.NewEncoder(&buffer), []string{"a", "b", "c"}, consensus.Critical, "conflicting-vote", 1); err != nil {
		t.Fatal(err)
	}
	var row map[string]any
	if err := json.Unmarshal(buffer.Bytes(), &row); err != nil {
		t.Fatal(err)
	}
	if row["successRate"] != 0.0 || row["finalityP50Us"] != nil || row["quarantineP50Us"] != nil || row["conflictDetectionP50Us"] == nil {
		t.Fatalf("unexpected stalled-trial result: %s", buffer.String())
	}
}
