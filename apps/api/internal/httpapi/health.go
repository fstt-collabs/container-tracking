package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func healthHandler(client *http.Client, rpcURL string, pingDB func(context.Context) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")

		chainID, err := readChainID(ctx, client, rpcURL)
		if err != nil {
			log.Printf("check chain: %v", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			json.NewEncoder(w).Encode(map[string]string{"status": "chain unavailable"})
			return
		}
		if err := pingDB(ctx); err != nil {
			log.Printf("check database: %v", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			json.NewEncoder(w).Encode(map[string]string{"status": "database unavailable"})
			return
		}

		json.NewEncoder(w).Encode(struct {
			Status   string `json:"status"`
			ChainID  uint64 `json:"chainId"`
			Database string `json:"database"`
		}{Status: "ok", ChainID: chainID, Database: "ok"})
	}
}

func readChainID(ctx context.Context, client *http.Client, rpcURL string) (uint64, error) {
	body := strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}`)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, rpcURL, body)
	if err != nil {
		return 0, err
	}
	request.Header.Set("Content-Type", "application/json")

	response, err := client.Do(request)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("RPC returned HTTP %d", response.StatusCode)
	}

	var reply struct {
		Result string `json:"result"`
	}
	if err := json.NewDecoder(response.Body).Decode(&reply); err != nil {
		return 0, err
	}
	if !strings.HasPrefix(reply.Result, "0x") {
		return 0, errors.New("RPC did not return a hexadecimal chain ID")
	}
	return strconv.ParseUint(strings.TrimPrefix(reply.Result, "0x"), 16, 64)
}
