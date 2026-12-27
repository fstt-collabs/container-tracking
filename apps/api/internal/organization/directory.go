package organization

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"sort"

	"container-tracking/api/internal/movement"
)

var identifier = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

type Organization struct {
	Name string            `json:"name"`
	Keys map[string]string `json:"reportKeys"`
}

func (l Local) OwnedFacilities() []movement.Facility {
	result := []movement.Facility{}
	for _, site := range l.Sites {
		if site.Organization == l.ID {
			result = append(result, site.Facility)
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].ID < result[j].ID })
	return result
}

type Site struct {
	movement.Facility
	Organization string `json:"organizationId"`
}

type Directory struct {
	Network string                  `json:"network"`
	Members map[string]Organization `json:"organizations"`
	Sites   []Site                  `json:"facilities"`
}

type Local struct {
	Directory
	ID, KeyID  string
	private    ed25519.PrivateKey
	Facilities map[string]movement.Facility
	Owners     map[string]string
}

func Load(path, id, keyID, seed string) (Local, error) {
	var local Local
	data, err := os.ReadFile(path)
	if err != nil {
		return local, err
	}
	if err := json.Unmarshal(data, &local.Directory); err != nil {
		return local, err
	}
	if !identifier.MatchString(local.Network) {
		return local, errors.New("invalid directory network ID")
	}
	for orgID, org := range local.Members {
		if !identifier.MatchString(orgID) || org.Name == "" {
			return local, errors.New("invalid directory organization")
		}
		for key, value := range org.Keys {
			public, err := base64.StdEncoding.DecodeString(value)
			if !identifier.MatchString(key) || err != nil || len(public) != ed25519.PublicKeySize {
				return local, errors.New("invalid directory report public key")
			}
		}
	}
	local.Facilities = make(map[string]movement.Facility)
	local.Owners = make(map[string]string)
	for _, site := range local.Sites {
		if !identifier.MatchString(site.ID) || site.Name == "" || local.Members[site.Organization].Name == "" || local.Owners[site.ID] != "" {
			return local, errors.New("invalid or duplicate directory facility")
		}
		local.Facilities[site.ID], local.Owners[site.ID] = site.Facility, site.Organization
	}
	raw, err := base64.StdEncoding.DecodeString(seed)
	if err != nil || len(raw) != ed25519.SeedSize {
		return local, errors.New("ORG_REPORT_SEED must contain a base64 Ed25519 seed")
	}
	local.ID, local.KeyID = id, keyID
	local.private = ed25519.NewKeyFromSeed(raw)
	if base64.StdEncoding.EncodeToString(local.private.Public().(ed25519.PublicKey)) != local.Members[id].Keys[keyID] {
		return local, errors.New("local report key does not match the shared directory")
	}
	return local, nil
}
