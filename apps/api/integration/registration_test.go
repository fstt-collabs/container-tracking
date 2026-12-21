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
	owner := strings.Repeat("01", 20)
	custodian := strings.Repeat("02", 20)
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
				result = map[string]string{
					"number": "0x0",
					"hash":   "genesis",
				}

			case `"0x1"`:
				if !reset.Load() {
					result = map[string]string{
						"number":     "0x1",
						"hash":       "registration",
						"parentHash": "genesis",
					}
				}
			}

		case "eth_getLogs":
			var filter struct {
				Address   string
				FromBlock string
				ToBlock   string
				Topics    []string
			}

			if err := json.Unmarshal(request.Params[0], &filter); err != nil {
				http.Error(w, "invalid log filter", http.StatusBadRequest)
				return
			}

			registeredTopic := "0x1373f766daa8c6be8a921fed59479374b2bb43ef2bf348d18eccf8b2350afc8a"
			proposedTopic := "0xe956e5026423c7bbb0d1ee11a719bec3d8f55cf02707258376a5b91de51df1ab"
			acceptedTopic := "0x393edab35d9add7927ed83027d20df9dcd1b42e871f958fe1474f043bda8ae8d"

			if filter.Address != address ||
				filter.FromBlock != "0x0" ||
				len(filter.Topics) != 1 {
				http.Error(w, "invalid log filter", http.StatusBadRequest)
				return
			}

			topic := filter.Topics[0]

			if topic != registeredTopic &&
				topic != proposedTopic &&
				topic != acceptedTopic {
				http.Error(w, "unknown event topic", http.StatusBadRequest)
				return
			}

			logs := []any{}

			if filter.ToBlock == "0x1" && !reset.Load() {
				switch topic {
				case registeredTopic:
					logs = append(logs, map[string]any{
						"address":         address,
						"data":            "0x",
						"blockNumber":     "0x1",
						"logIndex":        "0x0",
						"transactionHash": txHash,
						"topics": []string{
							registeredTopic,
							equipment,
							"0x" + strings.Repeat("00", 12) + owner,
							"0x" + strings.Repeat("00", 12) + custodian,
						},
					})

				case proposedTopic:
					// First proposal: custodian 02 -> custodian 03.
					logs = append(logs, map[string]any{
						"address":         address,
						"data":            "0x",
						"blockNumber":     "0x1",
						"logIndex":        "0x1",
						"transactionHash": txHash,
						"topics": []string{
							proposedTopic,
							equipment,
							"0x" + strings.Repeat("00", 12) + custodian,
							"0x" + strings.Repeat("00", 12) + strings.Repeat("03", 20),
						},
					})

					// Second proposal replaces the first one.
					logs = append(logs, map[string]any{
						"address":         address,
						"data":            "0x",
						"blockNumber":     "0x1",
						"logIndex":        "0x2",
						"transactionHash": txHash,
						"topics": []string{
							proposedTopic,
							equipment,
							"0x" + strings.Repeat("00", 12) + custodian,
							"0x" + strings.Repeat("00", 12) + strings.Repeat("04", 20),
						},
					})

				case acceptedTopic:
					// The fourth custodian accepts the latest proposal.
					logs = append(logs, map[string]any{
						"address":         address,
						"data":            "0x",
						"blockNumber":     "0x1",
						"logIndex":        "0x3",
						"transactionHash": txHash,
						"topics": []string{
							acceptedTopic,
							equipment,
							"0x" + strings.Repeat("00", 12) + custodian,
							"0x" + strings.Repeat("00", 12) + strings.Repeat("04", 20),
						},
					})
				}
			}

			result = logs

		default:
			http.Error(w, "unexpected RPC method", http.StatusBadRequest)
			return
		}

		json.NewEncoder(w).Encode(map[string]any{
			"result": result,
		})
	}))
	defer rpc.Close()

	router := httpapi.NewRouter(
		rpc.Client(),
		rpc.URL,
		[]string{"port"},
		db.Ping,
		address,
		registration.NewIndex(db),
	)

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

		if reply.FinalizedHeight != height ||
			reply.Containers == nil ||
			len(reply.Containers) != len(want) {
			t.Fatalf("unexpected index: %+v", reply)
		}

		for i, container := range want {
			if reply.Containers[i] != container {
				t.Fatalf("got %+v, want %+v", reply.Containers[i], container)
			}
		}

		var registrationCount int

		if err := db.QueryRow(
			ctx,
			"SELECT count(*) FROM container_registrations",
		).Scan(&registrationCount); err != nil || registrationCount != len(want) {
			t.Fatalf(
				"indexed registrations: got %d, want %d (error: %v)",
				registrationCount,
				len(want),
				err,
			)
		}

		var eventCount int

		if err := db.QueryRow(
			ctx,
			"SELECT count(*) FROM container_events",
		).Scan(&eventCount); err != nil || eventCount != len(want)*4 {
			t.Fatalf(
				"indexed events: got %d, want %d (error: %v)",
				eventCount,
				len(want)*4,
				err,
			)
		}
	}

	// Initially, no container is finalized.
	check(0)

	// Finalize the first block.
	call(
		http.MethodPost,
		"/api/finality/round",
		`{"proposer":"port"}`,
	)

	// After registration, two proposals and one acceptance,
	// the fourth custodian becomes the current custodian.
	want := registration.Container{
		EquipmentID: equipment,
		Owner:       "0x" + owner,
		Custodian:   "0x" + strings.Repeat("04", 20),
		Transaction: txHash,
		Block:       1,
	}

	check(1, want)

	// A completed transfer must not overwrite the original custodian in history.
	var originalCustodian string
	err = db.QueryRow(ctx, `
		SELECT custodian_address FROM container_events
		WHERE registry = $1 AND equipment_id = $2 AND event_type = 'ContainerRegistered'
	`, address, equipment).Scan(&originalCustodian)
	if err != nil {
		t.Fatal(err)
	}
	if originalCustodian != "0x"+custodian {
		t.Fatalf("registration custodian: got %s, want 0x%s", originalCustodian, custodian)
	}

	// Repeating the request must not duplicate registrations or events.
	check(1, want)

	// Simulate an Anvil history reset.
	reset.Store(true)

	// The projection must remove stale registrations and events.
	check(0)
}
