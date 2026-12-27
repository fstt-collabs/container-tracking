package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"container-tracking/api/internal/consensus"
	"container-tracking/api/internal/httpapi"
	"container-tracking/api/internal/movement"
	"container-tracking/api/internal/registration"

	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	lifetime, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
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
	ctx, cancel := context.WithTimeout(lifetime, 10*time.Second)
	journal, err := consensus.OpenJournal(ctx, db)
	cancel()
	if err != nil {
		log.Fatalf("initialize finality journal: %v", err)
	}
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
		Addr: ":8080",
		Handler: httpapi.NewRouter(client, rpcURL, ports, db.Ping, registry, registration.NewIndex(db), pilot,
			&httpapi.ChainWorker{Context: lifetime, Journal: journal, Automatic: os.Getenv("CONSENSUS_MODE") != "manual"}),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		<-lifetime.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()
	log.Printf("API listening on %s", server.Addr)
	err = server.ListenAndServe()
	db.Close()
	if err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
