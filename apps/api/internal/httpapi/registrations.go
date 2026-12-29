package httpapi

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/registration"
)

const (
	registeredTopic = "0x1373f766daa8c6be8a921fed59479374b2bb43ef2bf348d18eccf8b2350afc8a"

	proposedTopic = chainrpc.CustodyProposed

	acceptedTopic  = chainrpc.CustodyAccepted
	lifecycleTopic = chainrpc.Lifecycle
)

type registrationLog struct {
	Address         string   `json:"address"`
	Topics          []string `json:"topics"`
	Data            string   `json:"data"`
	BlockNumber     string   `json:"blockNumber"`
	BlockHash       string   `json:"blockHash"`
	LogIndex        string   `json:"logIndex"`
	TransactionHash string   `json:"transactionHash"`
	Removed         bool     `json:"removed"`

	parsedBlock    int64
	parsedLogIndex int64
}

func isHexWord(value string, size int) bool {
	if !strings.HasPrefix(value, "0x") || len(value) != 2+size*2 {
		return false
	}
	_, err := hex.DecodeString(value[2:])
	return err == nil
}

func indexedAddress(value string) (string, error) {
	if !isHexWord(value, 32) ||
		!strings.EqualFold(value[2:26], strings.Repeat("0", 24)) {
		return "", errors.New("invalid indexed address")
	}

	return strings.ToLower("0x" + value[26:]), nil
}

func parseLogPosition(value string) (int64, error) {
	if !strings.HasPrefix(value, "0x") {
		return 0, errors.New("invalid hexadecimal log position")
	}

	position, err := strconv.ParseUint(value[2:], 16, 63)
	if err != nil || position > math.MaxInt64 {
		return 0, errors.New("invalid log position")
	}

	return int64(position), nil
}

// fetchLogs retrieves logs for one event signature, up to the finalized height.
func (a *finalityAPI) fetchLogs(
	ctx context.Context,
	address string,
	height uint64,
	topic string,
) ([]registrationLog, error) {
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "eth_getLogs",
		"params": []any{map[string]any{
			"address": address, "fromBlock": "0x0", "toBlock": fmt.Sprintf("0x%x", height),
			"topics": []string{topic},
		}},
	})
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		a.rpcURL,
		bytes.NewReader(body),
	)
	if err != nil {
		return nil, err
	}

	req.Header.Set("Content-Type", "application/json")

	res, err := a.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()

	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("RPC returned HTTP %d", res.StatusCode)
	}

	var reply struct {
		Result []registrationLog `json:"result"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}

	if err := json.NewDecoder(res.Body).Decode(&reply); err != nil {
		return nil, err
	}

	if reply.Error != nil {
		return nil, errors.New(reply.Error.Message)
	}

	if reply.Result == nil {
		return nil, errors.New("RPC did not return event logs")
	}

	return reply.Result, nil
}

// registrationLogs fetches and replays all finalized registry events.
func (a *finalityAPI) registrationLogs(
	ctx context.Context,
	address string,
	height uint64,
) ([]registration.Container, []registration.Event, error) {
	topics := []string{
		registeredTopic,
		proposedTopic,
		acceptedTopic,
		lifecycleTopic,
		chainrpc.PortOperation,
	}

	var allLogs []registrationLog

	for _, topic := range topics {
		logs, err := a.fetchLogs(ctx, address, height, topic)
		if err != nil {
			return nil, nil, err
		}

		allLogs = append(allLogs, logs...)
	}

	for i := range allLogs {
		block, err := parseLogPosition(allLogs[i].BlockNumber)
		if err != nil {
			return nil, nil, errors.New("invalid event block number")
		}

		logIndex, err := parseLogPosition(allLogs[i].LogIndex)
		if err != nil {
			return nil, nil, errors.New("invalid event log index")
		}

		allLogs[i].parsedBlock = block
		allLogs[i].parsedLogIndex = logIndex
	}

	// Restore the original blockchain order.
	sort.Slice(allLogs, func(i, j int) bool {
		if allLogs[i].parsedBlock != allLogs[j].parsedBlock {
			return allLogs[i].parsedBlock < allLogs[j].parsedBlock
		}

		return allLogs[i].parsedLogIndex < allLogs[j].parsedLogIndex
	})

	// A log position must be unique within a block.
	for i := 1; i < len(allLogs); i++ {
		previous := allLogs[i-1]
		current := allLogs[i]

		if previous.parsedBlock == current.parsedBlock &&
			previous.parsedLogIndex == current.parsedLogIndex {
			return nil, nil, errors.New("duplicate event log position")
		}
	}

	containers := make(map[string]*registration.Container)
	events := make([]registration.Event, 0, len(allLogs))

	for _, entry := range allLogs {
		if !strings.EqualFold(entry.Address, address) ||
			entry.Removed ||
			!isHexWord(entry.TransactionHash, 32) {
			return nil, nil, errors.New("invalid registry event log")
		}

		block, err := parseLogPosition(entry.BlockNumber)
		if err != nil || uint64(block) > height {
			return nil, nil, errors.New("event is outside the finalized range")
		}
		if a.hashes != nil && !strings.EqualFold(a.hashes[uint64(block)], entry.BlockHash) {
			return nil, nil, errors.New("event block hash does not match certified chain")
		}

		logIndex, err := parseLogPosition(entry.LogIndex)
		if err != nil {
			return nil, nil, errors.New("invalid event log index")
		}

		if len(entry.Topics) != 4 {
			return nil, nil, errors.New("invalid event topics")
		}

		eventTopic := strings.ToLower(entry.Topics[0])
		equipmentID := strings.ToLower(entry.Topics[1])
		if eventTopic != chainrpc.PortOperation && entry.Data != "0x" {
			return nil, nil, errors.New("invalid registry event data")
		}

		if !isHexWord(equipmentID, 32) {
			return nil, nil, errors.New("invalid equipment ID")
		}

		txHash := strings.ToLower(entry.TransactionHash)

		event := registration.Event{
			EquipmentID: equipmentID,
			Block:       block,
			LogIndex:    logIndex,
			Transaction: txHash,
		}

		switch eventTopic {
		case registeredTopic:
			owner, err := indexedAddress(entry.Topics[2])
			if err != nil {
				return nil, nil, errors.New("invalid ContainerRegistered owner")
			}

			custodian, err := indexedAddress(entry.Topics[3])
			if err != nil {
				return nil, nil, errors.New("invalid ContainerRegistered custodian")
			}

			if owner == "0x"+strings.Repeat("0", 40) ||
				custodian == "0x"+strings.Repeat("0", 40) {
				return nil, nil, errors.New("zero address in registration event")
			}

			if _, exists := containers[equipmentID]; exists {
				return nil, nil, errors.New("duplicate container registration")
			}

			event.Type = "ContainerRegistered"
			event.Owner = &owner
			event.Custodian = &custodian

			containers[equipmentID] = &registration.Container{
				EquipmentID: equipmentID,
				Owner:       owner,
				Custodian:   custodian,
				Transaction: txHash,
				Block:       block,
			}

		case proposedTopic:
			outgoing, err := indexedAddress(entry.Topics[2])
			if err != nil {
				return nil, nil, errors.New("invalid proposal outgoing custodian")
			}

			incoming, err := indexedAddress(entry.Topics[3])
			if err != nil {
				return nil, nil, errors.New("invalid proposal incoming custodian")
			}

			container, exists := containers[equipmentID]
			if !exists || container.Lifecycle.Retired || !strings.EqualFold(container.Custodian, outgoing) ||
				incoming == "0x"+strings.Repeat("0", 40) ||
				strings.EqualFold(incoming, outgoing) {
				return nil, nil, errors.New("inconsistent custody proposal")
			}

			event.Type = "CustodyTransferProposed"
			event.OutgoingCustodian = &outgoing
			event.IncomingCustodian = &incoming

			container.PendingCustodian = &incoming

		case acceptedTopic:
			outgoing, err := indexedAddress(entry.Topics[2])
			if err != nil {
				return nil, nil, errors.New("invalid acceptance outgoing custodian")
			}

			incoming, err := indexedAddress(entry.Topics[3])
			if err != nil {
				return nil, nil, errors.New("invalid acceptance incoming custodian")
			}

			container, exists := containers[equipmentID]
			if !exists || container.Lifecycle.Retired || container.Lifecycle.Held ||
				(container.Lifecycle.PickupParty != nil && *container.Lifecycle.PickupParty != incoming) ||
				!strings.EqualFold(container.Custodian, outgoing) ||
				container.PendingCustodian == nil ||
				!strings.EqualFold(*container.PendingCustodian, incoming) {
				return nil, nil, errors.New("inconsistent custody acceptance")
			}

			event.Type = "CustodyTransferAccepted"
			event.OutgoingCustodian = &outgoing
			event.IncomingCustodian = &incoming

			container.Custodian = incoming
			container.PendingCustodian = nil
			container.Lifecycle.PickupParty = nil

		case lifecycleTopic:
			container := containers[equipmentID]
			if container == nil || container.Lifecycle.Retired {
				return nil, nil, errors.New("lifecycle event for inactive container")
			}
			if err := applyLifecycle(container, &event, entry.Topics[2], entry.Topics[3]); err != nil {
				return nil, nil, err
			}

		case chainrpc.PortOperation:
			if c := containers[equipmentID]; c == nil || c.Lifecycle.Retired {
				return nil, nil, errors.New("port event for inactive container")
			}
			kind, _, port, err := chainrpc.DecodePortEvent(entry.Topics, entry.Data)
			if err != nil {
				return nil, nil, err
			}
			actor, err := indexedAddress(entry.Topics[3])
			if err != nil {
				return nil, nil, err
			}
			event.Type, event.Party, event.Port = kind, &actor, port

		default:
			return nil, nil, errors.New("unknown registry event")
		}

		events = append(events, event)
	}

	result := make([]registration.Container, 0, len(containers))
	for _, container := range containers {
		result = append(result, *container)
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].Block != result[j].Block {
			return result[i].Block < result[j].Block
		}
		return result[i].EquipmentID < result[j].EquipmentID
	})

	return result, events, nil
}

func (a *finalityAPI) registrations(
	address string,
	index *registration.Index,
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")

		if address == "" {
			finalityError(
				w,
				http.StatusServiceUnavailable,
				errors.New("container registry is not configured"),
			)
			return
		}

		if !isHexWord(address, 20) {
			finalityError(
				w,
				http.StatusServiceUnavailable,
				errors.New("container registry address is invalid"),
			)
			return
		}

		a.mu.Lock()
		defer a.mu.Unlock()

		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		height, indexed, err := a.refreshRegistrations(ctx, address, index)
		if err != nil {
			finalityError(w, http.StatusServiceUnavailable, err)
			return
		}

		json.NewEncoder(w).Encode(struct {
			FinalizedHeight uint64                   `json:"finalizedHeight"`
			Containers      []registration.Container `json:"containers"`
		}{
			FinalizedHeight: height,
			Containers:      indexed,
		})
	}
}

// refreshRegistrations rebuilds the shared finalized custody projection used by both API routes.
func (a *finalityAPI) refreshRegistrations(ctx context.Context, address string, index *registration.Index) (uint64, []registration.Container, error) {
	if err := a.sync(ctx); err != nil {
		return 0, nil, err
	}
	finalized := a.finalized()
	if a.hashes != nil && a.projected == finalized {
		return finalized.Height, a.containers, nil
	}
	containers, events, err := a.registrationLogs(ctx, address, finalized.Height)
	if err != nil {
		return 0, nil, err
	}
	block, err := a.block(ctx, fmt.Sprintf("0x%x", finalized.Height))
	if err != nil || block == nil || *block != finalized {
		return 0, nil, errors.New("could not confirm finalized block; retry")
	}
	indexed, err := index.ReplaceProjection(ctx, address, containers, events)
	if err != nil {
		log.Printf("index custody projection: %v", err)
		return 0, nil, errors.New("custody projection unavailable")
	}
	if a.hashes != nil {
		a.projected, a.containers = finalized, indexed
	}
	return finalized.Height, indexed, nil
}
