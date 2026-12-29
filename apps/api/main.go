package main

import (
	"context"
	"encoding/json"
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
	"container-tracking/api/internal/organization"
	"container-tracking/api/internal/registration"
	"container-tracking/api/internal/validator"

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
	worker := &httpapi.ChainWorker{Context: lifetime, Automatic: os.Getenv("CONSENSUS_MODE") != "manual"}
	validatorURL, networkPath := os.Getenv("FINALITY_VALIDATOR_URL"), os.Getenv("FINALITY_NETWORK_CONFIG")
	switch {
	case validatorURL != "" && networkPath != "":
		data, err := os.ReadFile(networkPath)
		if err != nil {
			log.Fatalf("read finality network config: %v", err)
		}
		var cfg validator.NetworkConfig
		if err := json.Unmarshal(data, &cfg); err != nil {
			log.Fatalf("parse finality network config: %v", err)
		}
		network, err := validator.NewNetwork(cfg)
		if err != nil {
			log.Fatalf("configure finality network: %v", err)
		}
		worker.Validator, err = validator.NewFeed(network, validatorURL, client)
		if err != nil {
			log.Fatal(err)
		}
		if worker.Validator.Registry() != registry {
			log.Fatal("CONTAINER_REGISTRY_ADDRESS must match the finality network registry")
		}
	case validatorURL != "" || networkPath != "":
		log.Fatal("set both FINALITY_VALIDATOR_URL and FINALITY_NETWORK_CONFIG")
	default:
		ctx, cancel := context.WithTimeout(lifetime, 10*time.Second)
		worker.Journal, err = consensus.OpenJournal(ctx, db)
		cancel()
		if err != nil {
			log.Fatalf("initialize finality journal: %v", err)
		}
	}
	var pilot *httpapi.Pilot
	if path := os.Getenv("ORG_DIRECTORY"); path != "" {
		if os.Getenv("MOVEMENT_DEMO") == "true" {
			log.Fatal("choose organization mode or MOVEMENT_DEMO, not both")
		}
		local, err := organization.Load(path, os.Getenv("ORG_ID"), os.Getenv("ORG_REPORT_KEY_ID"), os.Getenv("ORG_REPORT_SEED"))
		if err != nil {
			log.Fatalf("configure organization: %v", err)
		}
		ctx, cancel := context.WithTimeout(lifetime, 10*time.Second)
		org, err := organization.Open(ctx, db, local, os.Getenv("ORG_ADMIN_PASSWORD"))
		if err != nil {
			cancel()
			log.Fatalf("initialize organization: %v", err)
		}
		store, err := movement.Open(ctx, db, registry)
		if err != nil {
			log.Fatalf("initialize movements: %v", err)
		}
		store.SetFacilities(local.Facilities, local.Owners)
		pilot = &httpapi.Pilot{Store: store, Org: org}
		if path := os.Getenv("ORG_AUTHORITY_KEY_FILE"); path != "" {
			key, err := os.ReadFile(path)
			if err != nil {
				log.Fatalf("read authority wallet key: %v", err)
			}
			pilot.Authority, err = org.OpenAuthority(ctx, rpcURL, registry, string(key), os.Getenv("ORG_AUTHORITY_CHAIN_ID"))
			if err != nil {
				log.Fatalf("configure authority wallet: %v", err)
			}
		}
		cancel()
	} else if os.Getenv("MOVEMENT_DEMO") == "true" {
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
		Handler:           httpapi.NewRouter(client, rpcURL, ports, db.Ping, registry, registration.NewIndex(db), pilot, worker),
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
