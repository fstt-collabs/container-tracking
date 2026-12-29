package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"container-tracking/api/internal/registration"
)

const zeroAddress = "0x0000000000000000000000000000000000000000"

func applyLifecycle(c *registration.Container, e *registration.Event, action, value string) error {
	kind, err := parseLogPosition(action)
	if !isHexWord(action, 32) || err != nil {
		return errors.New("invalid lifecycle action")
	}
	party, err := indexedAddress(value)
	if err != nil {
		return err
	}
	e.Party = &party
	switch kind {
	case 0:
		e.Type = "PickupAuthorized"
		c.Lifecycle.PickupParty = &party
		if party == zeroAddress {
			e.Type = "PickupAuthorizationRevoked"
			c.Lifecycle.PickupParty = nil
		}
	case 1, 2:
		held := kind == 1
		if party != c.Owner || c.Lifecycle.Held == held {
			return errors.New("inconsistent hold event")
		}
		e.Type = "HoldCleared"
		if held {
			e.Type = "HoldPlaced"
		}
		c.Lifecycle.Held = held
	case 3:
		if party == zeroAddress || party == c.Owner {
			return errors.New("inconsistent ownership transfer")
		}
		e.Type = "OwnershipTransferred"
		c.Owner = party
	case 4:
		if party != c.Owner {
			return errors.New("inconsistent retirement")
		}
		e.Type = "ContainerRetired"
		c.Lifecycle.Retired = true
		c.Lifecycle.PickupParty = nil
		c.PendingCustodian = nil
	default:
		return errors.New("unknown lifecycle action")
	}
	return nil
}

type registryAction struct {
	Selector  string
	Addresses int
	ExtraWord string
	Evidence  bool
	CaseID    bool
	Severity  bool
}

const trueWord = "0000000000000000000000000000000000000000000000000000000000000001"
const falseWord = "0000000000000000000000000000000000000000000000000000000000000000"

// Selectors are the Solidity ABI for ContainerRegistry. Every argument is static.
var registryActions = map[string]registryAction{
	"register":          {Selector: "e5fc1f6c", Addresses: 2},
	"proposeCustody":    {Selector: "d3b27a5a", Addresses: 1},
	"acceptCustody":     {Selector: "f545d47a"},
	"authorizePickup":   {Selector: "d777ea1a", Addresses: 1},
	"revokePickup":      {Selector: "d777ea1a", ExtraWord: strings.Repeat("0", 64)},
	"placeHold":         {Selector: "41f07bff", ExtraWord: strings.Repeat("0", 63) + "1"},
	"clearHold":         {Selector: "41f07bff", ExtraWord: strings.Repeat("0", 64)},
	"transferOwnership": {Selector: "ef5d6bbb", Addresses: 1},
	"retire":            {Selector: "1f2b6f23"},
	"vesselArrival":     {Selector: "ab27abc3", Addresses: 2, Evidence: true},
	"terminalReceipt":   {Selector: "e967a9c9", Evidence: true},
	"portStorage":       {Selector: "4df960ad", Evidence: true},
	"inspectionPassed":  {Selector: "44ea24f3", ExtraWord: trueWord, Evidence: true},
	"inspectionFailed":  {Selector: "44ea24f3", ExtraWord: falseWord, Evidence: true},
	"authorizePortExit": {Selector: "0d360838", Addresses: 1, Evidence: true},
	"portExit":          {Selector: "5cbf8dea", Evidence: true},
	"portDelivery":      {Selector: "3d0a7f30", Evidence: true},
	"emptyReturn":       {Selector: "06847822", Evidence: true},
	"portIncident":      {Selector: "9c4e73d6", ExtraWord: falseWord, Evidence: true},
	"portDispute":       {Selector: "9c4e73d6", ExtraWord: trueWord, Evidence: true},
	"qualifyPortCase":   {Selector: "750681b2", CaseID: true, Severity: true, Evidence: true},
	"upholdPortCase":    {Selector: "8a81d3d2", CaseID: true, ExtraWord: trueWord, Evidence: true},
	"dismissPortCase":   {Selector: "8a81d3d2", CaseID: true, ExtraWord: falseWord, Evidence: true},
}

func prepareTransaction(registry string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if !isHexWord(registry, 20) || registry == zeroAddress {
			finalityError(w, http.StatusServiceUnavailable, errors.New("container registry is not configured"))
			return
		}
		equipment := strings.ToLower(r.PathValue("equipmentId"))
		if !isHexWord(equipment, 32) || equipment == "0x"+strings.Repeat("0", 64) {
			finalityError(w, http.StatusBadRequest, errors.New("invalid equipment ID"))
			return
		}
		var input struct {
			Action    string   `json:"action"`
			Addresses []string `json:"addresses"`
			Evidence  string   `json:"evidence"`
			CaseID    string   `json:"caseId"`
			Severity  uint8    `json:"severity"`
		}
		if !decodeFinalityInput(w, r, &input) {
			return
		}
		action, ok := registryActions[input.Action]
		if !ok || len(input.Addresses) != action.Addresses {
			finalityError(w, http.StatusBadRequest, errors.New("unknown action or wrong number of addresses"))
			return
		}
		data := "0x" + action.Selector + equipment[2:]
		for _, address := range input.Addresses {
			address = strings.ToLower(address)
			if !isHexWord(address, 20) || address == zeroAddress {
				finalityError(w, http.StatusBadRequest, errors.New("invalid wallet address"))
				return
			}
			data += strings.Repeat("0", 24) + address[2:]
		}
		if action.CaseID {
			id, err := strconv.ParseUint(input.CaseID, 10, 64)
			if err != nil || id == 0 {
				finalityError(w, http.StatusBadRequest, errors.New("invalid port case ID"))
				return
			}
			data += fmt.Sprintf("%064x", id)
		} else if input.CaseID != "" {
			finalityError(w, http.StatusBadRequest, errors.New("unexpected port case ID"))
			return
		}
		if action.Severity {
			if input.Severity == 0 || input.Severity > 3 {
				finalityError(w, http.StatusBadRequest, errors.New("severity must be 1, 2, or 3"))
				return
			}
			data += fmt.Sprintf("%064x", input.Severity)
		} else if input.Severity != 0 {
			finalityError(w, http.StatusBadRequest, errors.New("unexpected case severity"))
			return
		}
		data += action.ExtraWord
		if action.Evidence {
			if !isHexWord(input.Evidence, 32) || input.Evidence[2:] == falseWord {
				finalityError(w, http.StatusBadRequest, errors.New("a nonzero 32-byte evidence hash is required"))
				return
			}
			data += strings.ToLower(input.Evidence[2:])
		} else if input.Evidence != "" {
			finalityError(w, http.StatusBadRequest, errors.New("unexpected evidence hash"))
			return
		}
		json.NewEncoder(w).Encode(map[string]string{"to": registry, "data": data, "value": "0x0"})
	}
}
