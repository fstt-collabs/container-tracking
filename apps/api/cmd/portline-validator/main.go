package main

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/validator"
)

type config struct {
	validator.NetworkConfig
	Name     string `json:"name"`
	Listen   string `json:"listen"`
	RPCURL   string `json:"rpcURL"`
	KeyFile  string `json:"keyFile"`
	StateDir string `json:"stateDir"`
}

func main() {
	log.SetFlags(0)
	if len(os.Args) < 2 {
		log.Fatal("usage: portline-validator keygen -out <keyfile> | run -config <config.json>")
	}
	var err error
	switch os.Args[1] {
	case "keygen":
		flags := flag.NewFlagSet("keygen", flag.ExitOnError)
		path := flags.String("out", "", "new private seed file")
		flags.Parse(os.Args[2:])
		if *path == "" || flags.NArg() != 0 {
			log.Fatal("usage: portline-validator keygen -out <keyfile>")
		}
		err = keygen(*path)
	case "run":
		flags := flag.NewFlagSet("run", flag.ExitOnError)
		path := flags.String("config", "", "validator JSON configuration")
		flags.Parse(os.Args[2:])
		if *path == "" || flags.NArg() != 0 {
			log.Fatal("usage: portline-validator run -config <config.json>")
		}
		err = run(*path)
	default:
		err = fmt.Errorf("unknown command %q; use keygen or run", os.Args[1])
	}
	if err != nil {
		log.Fatal(err)
	}
}

func keygen(path string) error {
	public, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer file.Close()
	if _, err := fmt.Fprintln(file, base64.StdEncoding.EncodeToString(key.Seed())); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	fmt.Println(base64.StdEncoding.EncodeToString(public))
	return nil
}

func run(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var cfg config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return err
	}
	if cfg.Name == "" || cfg.Listen == "" || cfg.RPCURL == "" || cfg.KeyFile == "" || cfg.StateDir == "" {
		return errors.New("name, listen, rpcURL, keyFile, and stateDir are required")
	}
	network, err := validator.NewNetwork(cfg.NetworkConfig)
	if err != nil {
		return err
	}
	keyData, err := os.ReadFile(cfg.KeyFile)
	if err != nil {
		return err
	}
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(keyData)))
	if err != nil || len(seed) != ed25519.SeedSize {
		return errors.New("key file must contain a base64 Ed25519 seed")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	node, err := validator.Open(startup, network, cfg.Name, ed25519.NewKeyFromSeed(seed),
		chainrpc.Client{HTTP: &http.Client{Timeout: 5 * time.Second}, URL: cfg.RPCURL},
		&http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		cfg.StateDir)
	cancel()
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", cfg.Listen)
	if err != nil {
		return err
	}
	server := &http.Server{
		Handler: node.Handler(), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 10 * time.Second,
	}
	go poll(ctx, node)
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	log.Printf("validator %s listening on %s", cfg.Name, listener.Addr())
	err = server.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func poll(ctx context.Context, node *validator.Node) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var previous string
	for {
		for range 16 {
			advanced, err := node.Step(ctx)
			if err != nil && ctx.Err() == nil {
				if err.Error() != previous {
					log.Printf("finality: %v", err)
					previous = err.Error()
				}
			} else {
				previous = ""
			}
			if !advanced {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
