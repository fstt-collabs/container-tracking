package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"container-tracking/api/internal/httpapi"
	"container-tracking/api/internal/movement"
	"container-tracking/api/internal/registration"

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
	seeds := os.Getenv("CONSENSUS_SEED_PORTS")
	if seeds == "" {
		seeds = "north-port,south-port,west-port"
	}
	ports := strings.Split(seeds, ",")
	for i, port := range ports {
		ports[i] = strings.TrimSpace(port)
	}
	registry := strings.ToLower(strings.TrimSpace(os.Getenv("CONTAINER_REGISTRY_ADDRESS")))
	var pilot *httpapi.Pilot
	if os.Getenv("MOVEMENT_DEMO") == "true" {
		identities, err := httpapi.DemoIdentities(os.Getenv)
		if err != nil {
			log.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		store, err := movement.Open(ctx, db, registry)
		cancel()
		if err != nil {
			log.Fatalf("initialize movements: %v", err)
		}
		pilot = &httpapi.Pilot{Store: store, Identities: identities}
	}
	server := &http.Server{
		Addr:              ":8080",
		Handler:           httpapi.NewRouter(client, rpcURL, ports, db.Ping, registry, registration.NewIndex(db), pilot),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("API listening on %s", server.Addr)
	err = server.ListenAndServe()
	db.Close()
	log.Fatal(err)
}
