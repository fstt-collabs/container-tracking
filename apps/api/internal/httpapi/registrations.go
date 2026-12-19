package httpapi

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"container-tracking/api/internal/registration"
)

const registeredTopic = "0x1373f766daa8c6be8a921fed59479374b2bb43ef2bf348d18eccf8b2350afc8a"

type registrationLog struct {
	Address         string
	Topics          []string
	Data            string
	BlockNumber     string
	TransactionHash string
	Removed         bool
}

func isHexWord(value string, size int) bool {
	if !strings.HasPrefix(value, "0x") || len(value) != 2+size*2 {
		return false
	}
	_, err := hex.DecodeString(value[2:])
	return err == nil
}

func (a *finalityAPI) registrationLogs(ctx context.Context, address string, height uint64) ([]registration.Container, error) {
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "eth_getLogs", "params": []any{map[string]any{
			"address": address, "fromBlock": "0x0", "toBlock": fmt.Sprintf("0x%x", height),
			"topics": []string{registeredTopic},
		}},
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.rpcURL, bytes.NewReader(body))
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
		Result []registrationLog
		Error  *struct{ Message string }
	}
	if err := json.NewDecoder(res.Body).Decode(&reply); err != nil {
		return nil, err
	}
	if reply.Error != nil {
		return nil, errors.New(reply.Error.Message)
	}
	if reply.Result == nil {
		return nil, errors.New("RPC did not return registration logs")
	}

	containers := make([]registration.Container, 0, len(reply.Result))
	for _, entry := range reply.Result {
		topics := entry.Topics
		block, err := strconv.ParseInt(strings.TrimPrefix(entry.BlockNumber, "0x"), 16, 64)
		if err != nil || block < 0 || uint64(block) > height || entry.Removed ||
			!strings.EqualFold(entry.Address, address) || entry.Data != "0x" ||
			len(topics) != 4 || topics[0] != registeredTopic ||
			!isHexWord(topics[1], 32) || !isHexWord(topics[2], 32) || !isHexWord(topics[3], 32) ||
			topics[2][2:26] != "000000000000000000000000" || topics[3][2:26] != "000000000000000000000000" ||
			!isHexWord(entry.TransactionHash, 32) {
			return nil, errors.New("invalid ContainerRegistered log")
		}
		containers = append(containers, registration.Container{
			EquipmentID: strings.ToLower(topics[1]), Owner: strings.ToLower("0x" + topics[2][26:]),
			Custodian: strings.ToLower("0x" + topics[3][26:]), Transaction: strings.ToLower(entry.TransactionHash),
			Block: block,
		})
	}
	return containers, nil
}

func (a *finalityAPI) registrations(address string, index *registration.Index) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if address == "" {
			finalityError(w, http.StatusServiceUnavailable, errors.New("container registry is not configured"))
			return
		}
		if !isHexWord(address, 20) {
			finalityError(w, http.StatusServiceUnavailable, errors.New("container registry address is invalid"))
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()

		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		if err := a.sync(ctx); err != nil {
			finalityError(w, http.StatusServiceUnavailable, err)
			return
		}
		finalized := a.sim.Finalized()
		containers, err := a.registrationLogs(ctx, address, finalized.Height)
		if err != nil {
			finalityError(w, http.StatusServiceUnavailable, err)
			return
		}
		block, err := a.block(ctx, fmt.Sprintf("0x%x", finalized.Height))
		if err != nil || block == nil || block.Hash != finalized.Hash {
			finalityError(w, http.StatusServiceUnavailable, errors.New("could not confirm finalized block; retry"))
			return
		}
		indexed, err := index.Replace(ctx, address, containers)
		if err != nil {
			log.Printf("index registrations: %v", err)
			finalityError(w, http.StatusServiceUnavailable, errors.New("registration index unavailable"))
			return
		}
		json.NewEncoder(w).Encode(struct {
			FinalizedHeight uint64                   `json:"finalizedHeight"`
			Containers      []registration.Container `json:"containers"`
		}{finalized.Height, indexed})
	}
}
