// Package registration stores the finalized registration projection.
package registration

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Container struct {
	EquipmentID string `json:"equipmentId"`
	Owner       string `json:"owner"`
	Custodian   string `json:"custodian"`
	Transaction string `json:"transactionHash"`
	Block       int64  `json:"blockNumber"`
}

type Index struct{ db *pgxpool.Pool }

func NewIndex(db *pgxpool.Pool) *Index { return &Index{db: db} }

// Replace rebuilds one registry's projection in a transaction so retries and
// Anvil resets cannot leave duplicate or orphaned registrations.
func (i *Index) Replace(ctx context.Context, registry string, containers []Container) ([]Container, error) {
	tx, err := i.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS container_registrations (
		registry text NOT NULL,
		equipment_id text NOT NULL,
		owner_address text NOT NULL,
		custodian_address text NOT NULL,
		transaction_hash text NOT NULL,
		block_number bigint NOT NULL,
		PRIMARY KEY (registry, equipment_id)
	)`)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `LOCK TABLE container_registrations IN SHARE ROW EXCLUSIVE MODE`); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM container_registrations WHERE registry = $1`, registry); err != nil {
		return nil, err
	}
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"container_registrations"},
		[]string{"registry", "equipment_id", "owner_address", "custodian_address", "transaction_hash", "block_number"},
		pgx.CopyFromSlice(len(containers), func(n int) ([]any, error) {
			c := containers[n]
			return []any{registry, c.EquipmentID, c.Owner, c.Custodian, c.Transaction, c.Block}, nil
		}))
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT equipment_id, owner_address, custodian_address, transaction_hash, block_number
		FROM container_registrations WHERE registry = $1 ORDER BY block_number, equipment_id`, registry)
	if err != nil {
		return nil, err
	}
	indexed, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Container])
	if err != nil {
		return nil, err
	}
	return indexed, tx.Commit(ctx)
}
