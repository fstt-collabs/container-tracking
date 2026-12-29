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
	"container-tracking/api/internal/movement"
	"container-tracking/api/internal/registration"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func isolatedDatabase(t *testing.T) *pgxpool.Pool {
	t.Helper()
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
	t.Cleanup(func() { conn.Close(ctx) })

	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+pgx.Identifier{schema}.Sanitize()); err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		if _, err := conn.Exec(ctx, "DROP SCHEMA "+pgx.Identifier{schema}.Sanitize()+" CASCADE"); err != nil {
			t.Error(err)
		}
	})

	config.ConnConfig.RuntimeParams["search_path"] = schema

	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db
}

func TestRegistrationProjection(t *testing.T) {
	ctx := t.Context()
	db := isolatedDatabase(t)
	address := "0x" + strings.Repeat("ab", 20)
	owner := strings.Repeat("01", 20)
	custodian := strings.Repeat("02", 20)
	equipment := "0x4d53435531323334353637" + strings.Repeat("00", 21)
	registrationTx := "0x" + strings.Repeat("04", 32)
	proposalTx := "0x" + strings.Repeat("05", 32)
	replacementTx := "0x" + strings.Repeat("06", 32)
	acceptanceTx := "0x" + strings.Repeat("07", 32)

	var reset atomic.Bool
	var rpcFailure atomic.Bool

	rpc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Method string
			Params []json.RawMessage
		}

		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Params) == 0 {
			http.Error(w, "invalid RPC request", http.StatusBadRequest)
			return
		}
		if rpcFailure.Load() {
			json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"message": "simulated RPC failure"}})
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
			case `"0x2"`:
				if !reset.Load() {
					result = map[string]string{"number": "0x2", "hash": "proposal", "parentHash": "registration"}
				}
			case `"0x3"`:
				if !reset.Load() {
					result = map[string]string{"number": "0x3", "hash": "acceptance", "parentHash": "proposal"}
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
			lifecycleTopic := "0xcd6b1deb1f4a005545566065e6def4371cc5828fb93a9c4f1e51014277efac2a"
			portTopic := "0xc73c292b739ab0b08dcf6e92995df9784999dd192080904f44fabf22d7221e6c"

			if filter.Address != address ||
				filter.FromBlock != "0x0" ||
				len(filter.Topics) != 1 {
				http.Error(w, "invalid log filter", http.StatusBadRequest)
				return
			}

			topic := filter.Topics[0]

			if topic != registeredTopic &&
				topic != proposedTopic &&
				topic != acceptedTopic && topic != lifecycleTopic && topic != portTopic {
				http.Error(w, "unknown event topic", http.StatusBadRequest)
				return
			}

			logs := []any{}

			if !reset.Load() {
				switch topic {
				case registeredTopic:
					if filter.ToBlock >= "0x1" {
						logs = append(logs, map[string]any{
							"address":         address,
							"data":            "0x",
							"blockNumber":     "0x1",
							"logIndex":        "0x0",
							"transactionHash": registrationTx,
							"topics": []string{
								registeredTopic,
								equipment,
								"0x" + strings.Repeat("00", 12) + owner,
								"0x" + strings.Repeat("00", 12) + custodian,
							},
						})
					}

				case proposedTopic:
					if filter.ToBlock >= "0x2" {
						logs = append(logs, map[string]any{
							"address":         address,
							"data":            "0x",
							"blockNumber":     "0x2",
							"logIndex":        "0x0",
							"transactionHash": proposalTx,
							"topics": []string{
								proposedTopic,
								equipment,
								"0x" + strings.Repeat("00", 12) + custodian,
								"0x" + strings.Repeat("00", 12) + strings.Repeat("03", 20),
							},
						})
						logs = append(logs, map[string]any{
							"address": address, "data": "0x", "blockNumber": "0x2", "logIndex": "0x1",
							"transactionHash": replacementTx,
							"topics": []string{proposedTopic, equipment,
								"0x" + strings.Repeat("00", 12) + custodian,
								"0x" + strings.Repeat("00", 12) + strings.Repeat("04", 20)},
						})
					}

				case acceptedTopic:
					if filter.ToBlock >= "0x3" {
						logs = append(logs, map[string]any{
							"address":         address,
							"data":            "0x",
							"blockNumber":     "0x3",
							"logIndex":        "0x0",
							"transactionHash": acceptanceTx,
							"topics": []string{
								acceptedTopic,
								equipment,
								"0x" + strings.Repeat("00", 12) + custodian,
								"0x" + strings.Repeat("00", 12) + strings.Repeat("04", 20),
							},
						})
					}
				}
			}

			result = logs

		default:
			t.Errorf("unexpected RPC method %s", request.Method)
			http.Error(w, "unexpected RPC method", http.StatusBadRequest)
			return
		}

		json.NewEncoder(w).Encode(map[string]any{
			"result": result,
		})
	}))
	defer rpc.Close()

	store, err := movement.Open(ctx, db, address)
	if err != nil {
		t.Fatal(err)
	}
	ids, err := httpapi.DemoIdentities(func(key string) string { return key })
	if err != nil {
		t.Fatal(err)
	}
	router := httpapi.NewRouter(
		rpc.Client(),
		rpc.URL,
		[]string{"port"},
		db.Ping,
		address,
		registration.NewIndex(db),
		&httpapi.Pilot{Store: store, Identities: ids},
		nil,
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

	listedEquipmentID := ""
	check := func(height uint64, events int, want ...registration.Container) {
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
			got := reply.Containers[i]
			pendingMatches := got.PendingCustodian == nil && container.PendingCustodian == nil
			if got.PendingCustodian != nil && container.PendingCustodian != nil {
				pendingMatches = *got.PendingCustodian == *container.PendingCustodian
			}
			if got.EquipmentID != container.EquipmentID || got.Owner != container.Owner || got.Custodian != container.Custodian || got.Transaction != container.Transaction || got.Block != container.Block || !pendingMatches {
				t.Fatalf("got %+v, want %+v", reply.Containers[i], container)
			}
		}
		listedEquipmentID = ""
		if len(reply.Containers) > 0 {
			listedEquipmentID = reply.Containers[0].EquipmentID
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
		).Scan(&eventCount); err != nil || eventCount != events {
			t.Fatalf(
				"indexed events: got %d, want %d (error: %v)",
				eventCount,
				events,
				err,
			)
		}
	}

	// Initially, no container is finalized.
	check(0, 0)

	// Finalize the first block.
	pilot := pilotClient{t, router}
	pilot.post("DISPATCH", "/movements", planBody(equipment), 404)
	call(
		http.MethodPost,
		"/api/finality/round",
		`{"proposer":"port"}`,
	)

	registered := registration.Container{
		EquipmentID: equipment,
		Owner:       "0x" + owner,
		Custodian:   "0x" + custodian,
		Transaction: registrationTx,
		Block:       1,
	}
	check(1, 1, registered)

	detail := func() registration.ContainerDetail {
		t.Helper()
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/containers/"+listedEquipmentID, nil))
		if res.Code != http.StatusOK {
			t.Fatalf("detail status %d: %s", res.Code, res.Body)
		}
		var got registration.ContainerDetail
		if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	unknown := httptest.NewRecorder()
	router.ServeHTTP(unknown, httptest.NewRequest(http.MethodGet, "/api/containers/0x"+strings.Repeat("ff", 32), nil))
	if unknown.Code != http.StatusNotFound {
		t.Fatalf("unknown detail status: got %d, want 404", unknown.Code)
	}
	for _, path := range []string{"/api/containers/not-hex", "/api/containers/0x" + strings.Repeat("ff", 31)} {
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		if res.Code != http.StatusNotFound {
			t.Fatalf("invalid detail path %q status: got %d, want 404", path, res.Code)
		}
	}
	first := detail()
	if first.EquipmentID != equipment || first.Owner != registered.Owner || first.Custodian != registered.Custodian || first.PendingRecipient != nil || len(first.History) != 1 || first.History[0] != (registration.HistoryEvent{Type: "ContainerRegistered", BlockNumber: 1, LogIndex: 0, TransactionHash: registrationTx}) {
		t.Fatalf("registration detail: %+v", first)
	}
	if repeated := detail(); len(repeated.History) != 1 {
		t.Fatalf("repeat detail duplicated history: %+v", repeated.History)
	}

	call(http.MethodPost, "/api/finality/round", `{"proposer":"port"}`)
	pendingContainer := registered
	pendingCustodian := "0x" + strings.Repeat("04", 20)
	pendingContainer.PendingCustodian = &pendingCustodian
	check(2, 3, pendingContainer)
	pending := detail()
	if pending.Owner != registered.Owner || pending.Custodian != registered.Custodian || pending.PendingRecipient == nil || *pending.PendingRecipient != pendingCustodian || len(pending.History) != 3 || pending.History[1] != (registration.HistoryEvent{Type: "CustodyTransferProposed", BlockNumber: 2, LogIndex: 0, TransactionHash: proposalTx}) || pending.History[2] != (registration.HistoryEvent{Type: "CustodyTransferProposed", BlockNumber: 2, LogIndex: 1, TransactionHash: replacementTx}) {
		t.Fatalf("proposal detail ordering or transaction IDs: %+v", pending)
	}

	// The acceptance is in block 3, but remains outside the finalized projection until the next round.
	t.Run("road movement during pending handover", func(t *testing.T) {
		checkMovements(t, router, db, address, equipment, registrationTx)
	})
	if unfinalized := detail(); unfinalized.Owner != registered.Owner || unfinalized.Custodian != registered.Custodian || unfinalized.PendingRecipient == nil || len(unfinalized.History) != 3 || unfinalized.History[2].Type != "CustodyTransferProposed" {
		t.Fatalf("unfinalized acceptance leaked into detail: %+v", unfinalized)
	}
	call(http.MethodPost, "/api/finality/round", `{"proposer":"port"}`)
	acceptedContainer := registered
	acceptedContainer.Custodian = pendingCustodian
	check(3, 4, acceptedContainer)
	accepted := detail()
	if accepted.Owner != registered.Owner || accepted.Custodian != acceptedContainer.Custodian || accepted.PendingRecipient != nil || len(accepted.History) != 4 || accepted.History[0] != (registration.HistoryEvent{Type: "ContainerRegistered", BlockNumber: 1, LogIndex: 0, TransactionHash: registrationTx}) || accepted.History[1] != (registration.HistoryEvent{Type: "CustodyTransferProposed", BlockNumber: 2, LogIndex: 0, TransactionHash: proposalTx}) || accepted.History[2] != (registration.HistoryEvent{Type: "CustodyTransferProposed", BlockNumber: 2, LogIndex: 1, TransactionHash: replacementTx}) || accepted.History[3] != (registration.HistoryEvent{Type: "CustodyTransferAccepted", BlockNumber: 3, LogIndex: 0, TransactionHash: acceptanceTx}) {
		t.Fatalf("accepted detail: %+v", accepted)
	}
	if repeated := detail(); len(repeated.History) != 4 {
		t.Fatalf("repeat accepted detail duplicated history: %+v", repeated.History)
	}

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
	check(3, 4, acceptedContainer)

	// RPC errors must fail closed without replacing the last good projection.
	rpcFailure.Store(true)
	pilot.post("DISPATCH", "/movements", planBody(equipment), 503)
	failed := httptest.NewRecorder()
	router.ServeHTTP(failed, httptest.NewRequest(http.MethodGet, "/api/containers/"+equipment, nil))
	if failed.Code != http.StatusServiceUnavailable {
		t.Fatalf("upstream failure status: got %d, want 503", failed.Code)
	}
	rpcFailure.Store(false)
	if preserved := detail(); len(preserved.History) != 4 || preserved.Custodian != acceptedContainer.Custodian {
		t.Fatalf("failed refresh changed finalized projection: %+v", preserved)
	}

	// Simulate an Anvil history reset.
	reset.Store(true)

	// The projection must remove stale registrations and events.
	check(0, 0)
	pilot.post("DISPATCH", "/movements", planBody(equipment), 404)
	pilot.get("/containers/"+equipment+"/movements", 404)
}
