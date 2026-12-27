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
	ids := Identities{}
	actors := movement.PilotActors()
	if getenv("DEMO_SEAPORT_TOKEN") != "" {
		actors["SEAPORT"] = movement.SeaportActor()
	}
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
	token := bearerToken(r)
	actor, found := ids[token]
	return actor, found
}

func bearerToken(r *http.Request) string {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || len(r.Header.Values("Authorization")) != 1 {
		return ""
	}
	return token
}
