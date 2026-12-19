package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	rpcURL := os.Getenv("CHAIN_RPC_URL")
	if rpcURL == "" {
		log.Fatal("CHAIN_RPC_URL is required")
	}
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		log.Fatal("DATABASE_URL is required")
	}
	db, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		log.Fatalf("configure database: %v", err)
	}

	client := &http.Client{Timeout: 2 * time.Second}
	router := http.NewServeMux()
	seeds := os.Getenv("CONSENSUS_SEED_PORTS")
	if seeds == "" {
		seeds = "north-port,south-port,west-port"
	}
	ports := strings.Split(seeds, ",")
	for i, port := range ports {
		ports[i] = strings.TrimSpace(port)
	}
	finality := &finalityAPI{client: client, rpcURL: rpcURL, seeds: ports}
	router.HandleFunc("GET /api/finality", finality.handle)
	router.HandleFunc("POST /api/finality/round", finality.handle)
	router.HandleFunc("POST /api/finality/advance-round", finality.handle)
	router.HandleFunc("POST /api/finality/availability", finality.handle)
	router.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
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
		if err := db.Ping(ctx); err != nil {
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
	})

	server := &http.Server{
		Addr:              ":8080",
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("API listening on %s", server.Addr)
	err = server.ListenAndServe()
	db.Close()
	log.Fatal(err)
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
