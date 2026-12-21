// Package registration stores the finalized registration and custody projections.
package registration

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Container represents the latest finalized state of a registered container.
type Container struct {
	EquipmentID      string  `json:"equipmentId"`
	Owner            string  `json:"owner"`
	Custodian        string  `json:"custodian"`
	Transaction      string  `json:"transactionHash"`
	Block            int64   `json:"blockNumber"`
	PendingCustodian *string `json:"pendingCustodian"`
}

// Event represents one finalized event emitted by the registry contract.
// Fields that do not apply to an event type are nil.
type Event struct {
	Type              string  `json:"type"`
	EquipmentID       string  `json:"equipmentId"`
	Owner             *string `json:"owner,omitempty"`
	Custodian         *string `json:"custodian,omitempty"`
	OutgoingCustodian *string `json:"outgoingCustodian,omitempty"`
	IncomingCustodian *string `json:"incomingCustodian,omitempty"`
	Block             int64   `json:"blockNumber"`
	LogIndex          int64   `json:"logIndex"`
	Transaction       string  `json:"transactionHash"`
}

// HistoryEvent is the compact, ordered event representation returned by the detail API.
type HistoryEvent struct {
	Type            string `json:"type"`
	BlockNumber     int64  `json:"blockNumber"`
	LogIndex        int64  `json:"logIndex"`
	TransactionHash string `json:"transactionHash"`
}

// ContainerDetail is the current finalized state and complete finalized event history.
type ContainerDetail struct {
	EquipmentID      string         `json:"equipmentId"`
	Owner            string         `json:"owner"`
	Custodian        string         `json:"custodian"`
	PendingRecipient *string        `json:"pendingRecipient,omitempty"`
	History          []HistoryEvent `json:"history"`
}

type Index struct {
	db *pgxpool.Pool
}

func NewIndex(db *pgxpool.Pool) *Index {
	return &Index{db: db}
}

// Replace keeps the existing registration-only interface working.
func (i *Index) Replace(
	ctx context.Context,
	registry string,
	containers []Container,
) ([]Container, error) {
	return i.ReplaceProjection(ctx, registry, containers, nil)
}

// ReplaceProjection atomically replaces the current container state and
// finalized event history for one registry.
//
// Rebuilding the projection makes retries idempotent and removes stale data
// after a chain or simulator reset.
func (i *Index) ReplaceProjection(
	ctx context.Context,
	registry string,
	containers []Container,
	events []Event,
) ([]Container, error) {
	tx, err := i.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS container_registrations (
			registry text NOT NULL,
			equipment_id text NOT NULL,
			owner_address text NOT NULL,
			custodian_address text NOT NULL,
			transaction_hash text NOT NULL,
			block_number bigint NOT NULL,
			pending_custodian_address text,
			PRIMARY KEY (registry, equipment_id)
		)
	`)
	if err != nil {
		return nil, err
	}

	// Upgrade databases created by the previous registration-only version.
	_, err = tx.Exec(ctx, `
		ALTER TABLE container_registrations
		ADD COLUMN IF NOT EXISTS pending_custodian_address text
	`)
	if err != nil {
		return nil, err
	}

	_, err = tx.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS container_events (
			registry text NOT NULL,
			equipment_id text NOT NULL,
			event_type text NOT NULL,
			owner_address text,
			custodian_address text,
			outgoing_custodian_address text,
			incoming_custodian_address text,
			block_number bigint NOT NULL,
			log_index bigint NOT NULL,
			transaction_hash text NOT NULL,
			PRIMARY KEY (registry, equipment_id, block_number, log_index)
		)
	`)
	if err != nil {
		return nil, err
	}

	// Preserve the original custodian when rebuilding an existing history table.
	_, err = tx.Exec(ctx, `
		ALTER TABLE container_events
		ADD COLUMN IF NOT EXISTS custodian_address text
	`)
	if err != nil {
		return nil, err
	}

	// Prevent concurrent rebuilds from interleaving writes.
	_, err = tx.Exec(ctx, `
		LOCK TABLE container_registrations, container_events
		IN SHARE ROW EXCLUSIVE MODE
	`)
	if err != nil {
		return nil, err
	}

	// Remove both projections before rebuilding them.
	_, err = tx.Exec(ctx,
		`DELETE FROM container_registrations WHERE registry = $1`,
		registry,
	)
	if err != nil {
		return nil, err
	}

	_, err = tx.Exec(ctx,
		`DELETE FROM container_events WHERE registry = $1`,
		registry,
	)
	if err != nil {
		return nil, err
	}

	// Store the latest state of each container.
	_, err = tx.CopyFrom(
		ctx,
		pgx.Identifier{"container_registrations"},
		[]string{
			"registry",
			"equipment_id",
			"owner_address",
			"custodian_address",
			"transaction_hash",
			"block_number",
			"pending_custodian_address",
		},
		pgx.CopyFromSlice(len(containers), func(n int) ([]any, error) {
			c := containers[n]
			return []any{
				registry,
				c.EquipmentID,
				c.Owner,
				c.Custodian,
				c.Transaction,
				c.Block,
				c.PendingCustodian,
			}, nil
		}),
	)
	if err != nil {
		return nil, err
	}

	// Store the complete finalized event history.
	_, err = tx.CopyFrom(
		ctx,
		pgx.Identifier{"container_events"},
		[]string{
			"registry",
			"equipment_id",
			"event_type",
			"owner_address",
			"custodian_address",
			"outgoing_custodian_address",
			"incoming_custodian_address",
			"block_number",
			"log_index",
			"transaction_hash",
		},
		pgx.CopyFromSlice(len(events), func(n int) ([]any, error) {
			e := events[n]
			return []any{
				registry,
				e.EquipmentID,
				e.Type,
				e.Owner,
				e.Custodian,
				e.OutgoingCustodian,
				e.IncomingCustodian,
				e.Block,
				e.LogIndex,
				e.Transaction,
			}, nil
		}),
	)
	if err != nil {
		return nil, err
	}

	// Return the current state in the same format as the existing API.
	rows, err := tx.Query(ctx, `
		SELECT
			equipment_id,
			owner_address,
			custodian_address,
			transaction_hash,
			block_number,
			pending_custodian_address
		FROM container_registrations
		WHERE registry = $1
		ORDER BY block_number, equipment_id
	`, registry)
	if err != nil {
		return nil, err
	}

	indexed := make([]Container, 0)

	for rows.Next() {
		var c Container
		if err := rows.Scan(
			&c.EquipmentID,
			&c.Owner,
			&c.Custodian,
			&c.Transaction,
			&c.Block,
			&c.PendingCustodian,
		); err != nil {
			rows.Close()
			return nil, err
		}
		indexed = append(indexed, c)
	}

	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	return indexed, nil
}

// Get reads the same finalized projection used by the list route.
func (i *Index) Get(ctx context.Context, registry, equipmentID string) (ContainerDetail, bool, error) {
	var container Container
	err := i.db.QueryRow(ctx, `
		SELECT equipment_id, owner_address, custodian_address, pending_custodian_address
		FROM container_registrations WHERE registry = $1 AND equipment_id = $2
	`, registry, equipmentID).Scan(&container.EquipmentID, &container.Owner, &container.Custodian, &container.PendingCustodian)
	if errors.Is(err, pgx.ErrNoRows) {
		return ContainerDetail{}, false, nil
	}
	if err != nil {
		return ContainerDetail{}, false, err
	}

	rows, err := i.db.Query(ctx, `
		SELECT event_type, block_number, log_index, transaction_hash
		FROM container_events WHERE registry = $1 AND equipment_id = $2
		ORDER BY block_number, log_index
	`, registry, equipmentID)
	if err != nil {
		return ContainerDetail{}, false, err
	}
	defer rows.Close()

	history := make([]HistoryEvent, 0)
	for rows.Next() {
		var event HistoryEvent
		if err := rows.Scan(&event.Type, &event.BlockNumber, &event.LogIndex, &event.TransactionHash); err != nil {
			return ContainerDetail{}, false, err
		}
		history = append(history, event)
	}
	if err := rows.Err(); err != nil {
		return ContainerDetail{}, false, err
	}
	return ContainerDetail{
		EquipmentID: container.EquipmentID, Owner: container.Owner, Custodian: container.Custodian,
		PendingRecipient: container.PendingCustodian, History: history,
	}, true, nil
}
