package httpapi

import (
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
