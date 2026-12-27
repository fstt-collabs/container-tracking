package httpapi

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"container-tracking/api/internal/movement"
)

func TestDemoCredentials(t *testing.T) {
	for _, token := range []string{"", "duplicate", "two words"} {
		if _, err := DemoIdentities(func(string) string { return token }); err == nil {
			t.Fatal("accepted invalid demo configuration")
		}
	}
	ids, err := DemoIdentities(func(key string) string {
		if key == "DEMO_SEAPORT_TOKEN" {
			return ""
		}
		return key
	})
	if err != nil || len(ids) != 5 {
		t.Fatal("expected five identities", err)
	}
	req := httptest.NewRequest("GET", "/", nil)
	req.Header.Set("Authorization", "Bearer DEMO_DEPOT_TOKEN")
	req.Header.Set("X-Role", "dispatch")
	a, ok := ids.authenticate(req)
	if !ok || a.Facility != "north-depot" || a.Role != "reporter" {
		t.Fatal(a)
	}
	req.Header.Add("Authorization", "Bearer DEMO_DISPATCH_TOKEN")
	if _, ok := ids.authenticate(req); ok {
		t.Fatal("accepted ambiguous credentials")
	}
}

func TestNumberSearch(t *testing.T) {
	id := func(number string) string { return fmt.Sprintf("0x%x", number+strings.Repeat("\x00", 32-len(number))) }
	req := pilotRequest{active: map[string]string{id("MSCU1234567"): "a", id("BAD\x00ID"): "b", id("\xff"): "c"}}
	search := func(number string) (any, error) {
		return searchNumber(httptest.NewRequest("GET", "/api/containers/search?number="+number, nil), req)
	}
	got, err := search("+mscu1234567+")
	if err != nil || got.(map[string]string)["equipmentId"] != id("MSCU1234567") {
		t.Fatal(got, err)
	}
	for number, want := range map[string]error{"": movement.ErrInvalid, "UNKNOWN": movement.ErrMissing, "BAD%00ID": movement.ErrMissing, "MSCU": movement.ErrMissing} {
		if _, err := search(number); err != want {
			t.Errorf("%s: %v", number, err)
		}
	}
	req.active[id("mscu1234567")] = "d"
	if _, err := search("BAD&number=MSCU1234567"); err != movement.ErrInvalid {
		t.Fatalf("repeated number: %v", err)
	}
	if _, err := search("MSCU1234567"); err != errAmbiguous {
		t.Fatal(err)
	}
}

func TestReportPayload(t *testing.T) {
	for _, extra := range []int{0, 1} {
		body := "{}" + strings.Repeat(" ", pilotBodyLimit-2+extra)
		req := httptest.NewRequest("POST", "/", strings.NewReader(body))
		err := decodePilot(req, &movement.Gate{})
		if extra == 0 && err != nil || extra == 1 && err != errBodyLimit {
			t.Fatalf("%d bytes: %v", len(body), err)
		}
	}
	for _, body := range []string{
		`{"occurredAt":"2026-12-15T09:12:00"}`,
		`{"role":"dispatch"}`, `{"organizationId":"terminal-org"}`, `{"authorId":"other"}`,
		`{"facilityId":"rail-terminal"}`, `{"recordedAt":"2026-12-15T09:12:00Z"}`, `{} {}`,
	} {
		req := httptest.NewRequest("POST", "/", strings.NewReader(body))
		if decodePilot(req, &movement.Gate{}) == nil {
			t.Errorf("accepted %s", body)
		}
	}
}

func TestGateTimesPreserveInstants(t *testing.T) {
	want := time.Date(2020, 12, 15, 8, 14, 0, 123000000, time.UTC)
	for _, value := range []string{"2020-12-15T08:14:00.123Z", "2020-12-15T09:14:00.123+01:00", "2020-12-15T02:44:00.123-05:30"} {
		req := httptest.NewRequest("POST", "/", strings.NewReader(fmt.Sprintf(`{"occurredAt":%q}`, value)))
		var gate movement.Gate
		if err := decodePilot(req, &gate); err != nil || !gate.OccurredAt.Equal(want) {
			t.Errorf("%s: %v %v", value, gate, err)
		}
	}
}
