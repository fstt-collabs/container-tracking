package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strconv"

	"container-tracking/api/internal/chainrpc"
)

func (a *finalityAPI) portFees(registry string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		equipment := r.PathValue("equipmentId")
		cycle, err := strconv.ParseUint(r.PathValue("cycle"), 10, 64)
		if !isHexWord(equipment, 32) || err != nil || cycle == 0 {
			finalityError(w, http.StatusBadRequest, errors.New("invalid equipment or port cycle"))
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if !isHexWord(registry, 20) {
			finalityError(w, http.StatusServiceUnavailable, errors.New("container registry is not configured"))
			return
		}
		if err := a.sync(r.Context()); err != nil {
			finalityError(w, http.StatusServiceUnavailable, err)
			return
		}
		rpc := chainrpc.Client{HTTP: a.client, URL: a.rpcURL}
		tip := a.finalized()
		result, err := rpc.CallAt(r.Context(), registry, "0xae0b4089"+equipment[2:]+fmt.Sprintf("%064x", cycle), tip.Hash)
		if err != nil || !isHexWord(result, 64) {
			finalityError(w, http.StatusServiceUnavailable, errors.New("port fees unavailable at the finalized block"))
			return
		}
		demurrage, _ := new(big.Int).SetString(result[2:66], 16)
		detention, _ := new(big.Int).SetString(result[66:], 16)
		data := map[string]string{"demurrage": demurrage.String(), "detention": detention.String()}
		if r.URL.Query().Get("cycle") == "true" {
			// portCycle(bytes32,uint64) returns the static Cycle tuple including its snapshotted Tariff.
			raw, err := rpc.CallAt(r.Context(), registry, "0x79ebc321"+equipment[2:]+fmt.Sprintf("%064x", cycle), tip.Hash)
			if err != nil || !isHexWord(raw, 13*32) {
				finalityError(w, http.StatusServiceUnavailable, errors.New("cycle unavailable at the finalized block"))
				return
			}
			field := func(i int) string { return raw[2+i*64 : 2+(i+1)*64] }
			for i, name := range []string{"terminal", "recipient", "carrier"} {
				data[name] = "0x" + field(i + 1)[24:]
			}
			for i, name := range []string{"demurrageDeadline", "detentionDeadline"} {
				start, _ := new(big.Int).SetString(field(5+i), 16)
				free, _ := new(big.Int).SetString(field(9+i), 16)
				if start.Sign() > 0 {
					data[[]string{"receivedAt", "exitedAt"}[i]] = start.String()
					data[name] = start.Add(start, free).String()
				}
			}
		}
		json.NewEncoder(w).Encode(data)
	}
}
