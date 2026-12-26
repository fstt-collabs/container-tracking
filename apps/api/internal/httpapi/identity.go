package httpapi

import (
	"errors"
	"net/http"
	"strings"

	"container-tracking/api/internal/movement"
)

type Identities map[string]movement.Actor

// DemoIdentities is only for the local pilot. The request supplies a
// credential, never an organization, facility or actor name.
func DemoIdentities(getenv func(string) string) (Identities, error) {
	actors := map[string]movement.Actor{
		"DISPATCH":   {ID: "dispatcher", Organization: "pilot-dispatch", Role: "dispatch"},
		"DEPOT":      {ID: "depot-1", Organization: "depot-org", Facility: "north-depot", Role: "reporter"},
		"TERMINAL":   {ID: "terminal-1", Organization: "terminal-org", Facility: "rail-terminal", Role: "reporter"},
		"SUPERVISOR": {ID: "terminal-2", Organization: "terminal-org", Facility: "rail-terminal", Role: "reporter"},
		"OPS":        {ID: "operations", Organization: "pilot-ops", Role: "reviewer"},
	}
	ids := Identities{}
	for key, actor := range actors {
		token := getenv("DEMO_" + key + "_TOKEN")
		if token == "" || strings.ContainsAny(token, " \t\n\r") || ids[token].ID != "" {
			return nil, errors.New("each demo identity requires a distinct nonempty token without whitespace")
		}
		ids[token] = actor
	}
	return ids, nil
}

func (ids Identities) authenticate(r *http.Request) (movement.Actor, bool) {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || len(r.Header.Values("Authorization")) != 1 {
		return movement.Actor{}, false
	}
	actor, found := ids[token]
	return actor, found
}
