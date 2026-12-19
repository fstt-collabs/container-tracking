package integration

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"container-tracking/api/internal/httpapi"
	"container-tracking/api/internal/registration"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRegistrationProjection(t *testing.T) {
	dsn := os.Getenv("REGISTRATION_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set REGISTRATION_TEST_DATABASE_URL to run the PostgreSQL integration test")
	}
	ctx := context.Background()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := fmt.Sprintf("registration_test_%d", time.Now().UnixNano())
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+pgx.Identifier{schema}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := conn.Exec(ctx, "DROP SCHEMA "+pgx.Identifier{schema}.Sanitize()+" CASCADE"); err != nil {
			t.Error(err)
		}
	}()
	config.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	address := "0x" + strings.Repeat("ab", 20)
	owner, custodian := strings.Repeat("01", 20), strings.Repeat("02", 20)
	equipment := "0x" + strings.Repeat("03", 32)
	txHash := "0x" + strings.Repeat("04", 32)
	var reset atomic.Bool
	rpc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Method string
			Params []json.RawMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Params) == 0 {
			http.Error(w, "invalid RPC request", http.StatusBadRequest)
			return
		}
		var result any
		switch request.Method {
		case "eth_getBlockByNumber":
			switch string(request.Params[0]) {
			case `"0x0"`:
				result = map[string]string{"number": "0x0", "hash": "genesis"}
			case `"0x1"`:
				if !reset.Load() {
					result = map[string]string{"number": "0x1", "hash": "registration", "parentHash": "genesis"}
				}
			}
		case "eth_getLogs":
			var filter struct {
				Address, FromBlock, ToBlock string
				Topics                      []string
			}
			topic := "0x1373f766daa8c6be8a921fed59479374b2bb43ef2bf348d18eccf8b2350afc8a"
			if err := json.Unmarshal(request.Params[0], &filter); err != nil || filter.Address != address ||
				filter.FromBlock != "0x0" || len(filter.Topics) != 1 || filter.Topics[0] != topic {
				http.Error(w, "invalid log filter", http.StatusBadRequest)
				return
			}
			logs := []any{}
			if filter.ToBlock == "0x1" && !reset.Load() {
				logs = append(logs, map[string]any{
					"address": address, "data": "0x", "blockNumber": "0x1", "transactionHash": txHash,
					"topics": []string{topic, equipment, "0x" + strings.Repeat("00", 12) + owner, "0x" + strings.Repeat("00", 12) + custodian},
				})
			}
			result = logs
		default:
			http.Error(w, "unexpected RPC method", http.StatusBadRequest)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"result": result})
	}))
	defer rpc.Close()

	router := httpapi.NewRouter(rpc.Client(), rpc.URL, []string{"port"}, db.Ping, address, registration.NewIndex(db))
	call := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, res.Code, res.Body)
		}
		return res
	}
	check := func(height uint64, want ...registration.Container) {
		t.Helper()
		res := call(http.MethodGet, "/api/containers", "")
		var reply struct {
			FinalizedHeight uint64
			Containers      []registration.Container
		}
		if err := json.NewDecoder(res.Body).Decode(&reply); err != nil {
			t.Fatal(err)
		}
		if reply.FinalizedHeight != height || reply.Containers == nil || len(reply.Containers) != len(want) {
			t.Fatalf("unexpected index: %+v", reply)
		}
		for i, container := range want {
			if reply.Containers[i] != container {
				t.Fatalf("got %+v, want %+v", reply.Containers[i], container)
			}
		}
		var count int
		if err := db.QueryRow(ctx, "SELECT count(*) FROM container_registrations").Scan(&count); err != nil || count != len(want) {
			t.Fatalf("indexed rows: got %d, want %d (error: %v)", count, len(want), err)
		}
	}
	check(0)
	call(http.MethodPost, "/api/finality/round", `{"proposer":"port"}`)
	want := registration.Container{EquipmentID: equipment, Owner: "0x" + owner, Custodian: "0x" + custodian, Transaction: txHash, Block: 1}
	check(1, want)
	check(1, want)
	reset.Store(true)
	check(0)
}
