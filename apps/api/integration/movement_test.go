package integration

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"container-tracking/api/internal/movement"
	"github.com/jackc/pgx/v5/pgxpool"
)

type pilotClient struct {
	t      *testing.T
	router http.Handler
}

func planBody(id string) string {
	return `{"equipmentId":"` + id + `","originId":"north-depot","destinationId":"rail-terminal"}`
}

func (c pilotClient) request(role, path, body string) *httptest.ResponseRecorder {
	method := "POST"
	if body == "" {
		method = "GET"
	}
	req := httptest.NewRequest(method, "/api"+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if role != "" {
		req.Header.Set("Authorization", "Bearer DEMO_"+role+"_TOKEN")
	}
	res := httptest.NewRecorder()
	c.router.ServeHTTP(res, req)
	return res
}

func (c pilotClient) post(role, path, body string, want int) string {
	c.t.Helper()
	res := c.request(role, path, body)
	if res.Code != want {
		c.t.Fatalf("%s %s: got %d want %d %s", role, path, res.Code, want, res.Body)
	}
	if want != 201 {
		return ""
	}
	var reply struct{ ID string }
	if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil || reply.ID == "" {
		c.t.Fatal(res.Body.String(), err)
	}
	return reply.ID
}

func (c pilotClient) get(path string, want int) string {
	c.t.Helper()
	res := c.request("OPS", path, "")
	if res.Code != want {
		c.t.Fatalf("%s got %d want %d %s", path, res.Code, want, res.Body)
	}
	return res.Body.String()
}

func (c pilotClient) compete(role, path, body string) string {
	c.t.Helper()
	start := make(chan struct{})
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { <-start; results <- c.request(role, path, body) }()
	}
	close(start)
	first, second := <-results, <-results
	if first.Code == 409 {
		first, second = second, first
	}
	if first.Code != 201 || second.Code != 409 {
		c.t.Fatalf("race: %d %s / %d %s", first.Code, first.Body, second.Code, second.Body)
	}
	want := "duplicate_gate"
	if strings.HasSuffix(path, "/corrections") {
		want = "stale_report"
	}
	var failure struct{ Code string }
	if err := json.Unmarshal(second.Body.Bytes(), &failure); err != nil || failure.Code != want {
		c.t.Fatalf("expected %s, got %s", want, second.Body)
	}
	var reply struct{ ID string }
	if err := json.Unmarshal(first.Body.Bytes(), &reply); err != nil {
		c.t.Fatal(err)
	}
	return reply.ID
}

func checkMovements(t *testing.T, router http.Handler, db *pgxpool.Pool, address, equipment, registrationTx string) {
	c := pilotClient{t, router}
	detail := "/containers/" + equipment
	before := c.get(detail, 200)
	if !strings.Contains(c.get("/containers/search?number=+mscu1234567+", 200), equipment) {
		t.Fatal("number lookup")
	}
	read := func() []movement.Movement {
		t.Helper()
		if c.get(detail, 200) != before {
			t.Fatal("changed custody")
		}
		var list struct{ Movements []movement.Movement }
		if err := json.Unmarshal([]byte(c.get(detail+"/movements", 200)), &list); err != nil {
			t.Fatal(err)
		}
		return list.Movements
	}
	if len(read()) != 0 {
		t.Fatal("unexpected previous plans")
	}
	plan := planBody(equipment)
	for _, body := range []string{
		"{}", strings.Replace(plan, "north-depot", "unknown", 1),
		strings.Replace(plan, "{", `{"plannedBy":"other",`, 1),
		strings.Replace(plan, "{", `{"dispatchReference":"bad\u0000ref",`, 1),
		plan + plan,
	} {
		c.post("DISPATCH", "/movements", body, 400)
	}
	c.post("DISPATCH", "/movements", plan+strings.Repeat(" ", 16<<10), 413)
	c.post("", "/movements", plan, 401)
	c.post("OPS", "/movements", plan, 403)
	c.post("DISPATCH", "/movements", strings.Replace(plan, "rail-terminal", "north-depot", 1), 400)
	c.post("DISPATCH", "/movements", planBody("0x"+strings.Repeat("ff", 32)), 404)
	created := c.request("DISPATCH", "/movements", plan)
	var submitted movement.Movement
	if created.Code != 201 || json.Unmarshal(created.Body.Bytes(), &submitted) != nil || submitted.PlannedBy != "dispatcher" || submitted.PlanningOrg != "pilot-dispatch" || submitted.PlannedAt.IsZero() {
		t.Fatalf("missing planning provenance: %s", created.Body)
	}
	id := submitted.ID
	path := "/movements/" + id + "/reports"
	if plans := read(); len(plans) != 1 || plans[0].Status != "planned" || plans[0].Latest != nil || plans[0].Reports == nil {
		t.Fatal(plans)
	} else if plans[0].PlannedBy != submitted.PlannedBy || plans[0].PlanningOrg != submitted.PlanningOrg || !plans[0].PlannedAt.Equal(submitted.PlannedAt) {
		t.Fatal("planning provenance changed on refresh")
	}
	const out = `{"kind":"gate_out","occurredAt":"2020-12-15T08:18:00+01:00"}`
	const in = `{"kind":"gate_in","occurredAt":"2020-12-15T09:14:00+01:00","evidenceReference":"receipt"}`
	const fix = `{"reason":"verified receipt","occurredAt":"2020-12-15T09:12:00+01:00"}`
	c.post("TERMINAL", path, out, 403)
	for _, body := range []string{
		`{"kind":"gate_out"}`,
		`{"kind":"gate_out","occurredAt":null}`,
		strings.Replace(out, "+01:00", "", 1),
		strings.Replace(out, "gate_out", "pickup", 1),
		strings.Replace(out, "{", `{"evidenceReference":"bad\u0000ref",`, 1),
	} {
		c.post("DEPOT", path, body, 400)
	}
	c.post("DEPOT", path, in, 403)
	c.post("DEPOT", path, strings.Replace(out, "{", `{"facilityId":"rail-terminal",`, 1), 400)
	departure := c.compete("DEPOT", path, out)
	m := read()[0]
	if m.Status != "awaiting_gate_in" || len(m.Reports) != 1 || *m.Latest != departure || m.Reports[0].Facility != "north-depot" {
		t.Fatal(m)
	}
	arrival := c.post("TERMINAL", path, in, 201)
	m = read()[0]
	if m.Status != "gate_in_reported" || *m.Latest != arrival {
		t.Fatal(m)
	}
	revise := "/reports/" + arrival + "/corrections"
	for _, role := range []string{"DISPATCH", "DEPOT", "OPS"} {
		c.post(role, revise, fix, 403)
	}
	c.post("TERMINAL", revise, strings.Replace(fix, "verified receipt", " ", 1), 400)
	c.post("TERMINAL", revise, strings.Replace(fix, "verified receipt", `bad\u0000reason`, 1), 400)
	c.post("TERMINAL", revise, strings.Replace(fix, "{", `{"kind":"gate_out",`, 1), 400)
	revision := c.compete("SUPERVISOR", revise, fix)
	c.post("TERMINAL", revise, fix, 409)
	m = read()[0]
	if len(m.Reports) != 3 || *m.Latest != revision {
		t.Fatal(m)
	}
	original, correction := m.Reports[1], m.Reports[2]
	if original.Author != "terminal-1" || original.Organization != "terminal-org" || original.Facility != "rail-terminal" || *original.Evidence != "receipt" || !original.OccurredAt.Equal(time.Date(2020, 12, 15, 8, 14, 0, 0, time.UTC)) || !original.RecordedAt.After(original.OccurredAt) || original.Corrects != nil {
		t.Fatal(original)
	}
	if correction.Author != "terminal-2" || *correction.Corrects != arrival || *correction.Reason != "verified receipt" || !correction.OccurredAt.Equal(original.OccurredAt.Add(-2*time.Minute)) || correction.RecordedAt.Before(original.RecordedAt) {
		t.Fatal(correction)
	}
	latest := c.post("TERMINAL", "/reports/"+revision+"/corrections", fix, 201)
	c.post("DEPOT", "/reports/"+departure+"/corrections", strings.Replace(fix, "09:12", "08:17", 1), 201)
	second := c.post("DISPATCH", "/movements", plan, 201)
	path = "/movements/" + second + "/reports"
	early := c.post("TERMINAL", path, in, 201)
	c.post("DEPOT", path, out, 201)
	plans := read()
	if len(plans) != 2 || *plans[0].Latest != early || *plans[1].Latest != latest || len(plans[1].Reports) != 5 {
		t.Fatal(plans)
	}

	ctx := t.Context()
	reopened, err := movement.Open(ctx, db, address)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := reopened.List(ctx, equipment, registrationTx)
	if err != nil || len(saved) != 2 || len(saved[1].Reports) != 5 {
		t.Fatal(saved, err)
	}
	other, err := reopened.List(ctx, equipment, "replacement")
	if err != nil || len(other) != 0 {
		t.Fatal(other, err)
	}
	actors := movement.PilotActors()
	tripID, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	reportID, err := strconv.ParseInt(latest, 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	passage := movement.Passage{OccurredAt: original.OccurredAt}
	for _, active := range []map[string]string{{}, {equipment: "replacement"}} {
		if _, err := reopened.Record(ctx, actors["DEPOT"], active, tripID, movement.Gate{Kind: "gate_out", Passage: passage}); err != movement.ErrMissing {
			t.Fatalf("obsolete trip: %v", err)
		}
		if _, err := reopened.Correct(ctx, actors["TERMINAL"], active, reportID, movement.Correction{Passage: passage, Reason: "checked receipt"}); err != movement.ErrMissing {
			t.Fatalf("obsolete report: %v", err)
		}
	}
	foreign, err := movement.Open(ctx, db, "other")
	if err != nil {
		t.Fatal(err)
	}
	other, err = foreign.List(ctx, equipment, registrationTx)
	if err != nil || len(other) != 0 {
		t.Fatal(other, err)
	}
}
