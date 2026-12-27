package consensus

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Journal struct {
	db *pgxpool.Pool
}

func OpenJournal(ctx context.Context, db *pgxpool.Pool) (*Journal, error) {
	_, err := db.Exec(ctx, `CREATE TABLE IF NOT EXISTS finality_certificates (
		genesis_hash text NOT NULL,
		height bigint NOT NULL CHECK (height > 0),
		block_hash text NOT NULL,
		certificate jsonb NOT NULL,
		PRIMARY KEY (genesis_hash, height),
		UNIQUE (genesis_hash, block_hash)
	)`)
	if err != nil {
		return nil, err
	}
	return &Journal{db: db}, nil
}

func (j *Journal) Load(ctx context.Context, genesis string) ([]Certificate, error) {
	rows, err := j.db.Query(ctx, `SELECT height, block_hash, certificate
		FROM finality_certificates WHERE genesis_hash=$1 ORDER BY height`, genesis)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var certificates []Certificate
	for rows.Next() {
		var height uint64
		var hash string
		var c Certificate
		if err := rows.Scan(&height, &hash, &c); err != nil {
			return nil, err
		}
		if c.Proposal.Block.Height != height || c.Proposal.Block.Hash != hash {
			return nil, errors.New("certificate does not match its journal entry")
		}
		certificates = append(certificates, c)
	}
	return certificates, rows.Err()
}

func (j *Journal) Append(ctx context.Context, genesis string, c Certificate) error {
	block := c.Proposal.Block
	return j.change(ctx, genesis, Block{Height: block.Height - 1, Hash: block.Parent}, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO finality_certificates
			(genesis_hash,height,block_hash,certificate) VALUES ($1,$2,$3,$4)`,
			genesis, block.Height, block.Hash, c)
		return err
	})
}

func (j *Journal) Truncate(ctx context.Context, genesis string, tip, ancestor Block) error {
	return j.change(ctx, genesis, tip, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `DELETE FROM finality_certificates WHERE genesis_hash=$1 AND height>$2`, genesis, ancestor.Height)
		return err
	})
}

func (j *Journal) change(ctx context.Context, genesis string, expected Block, apply func(pgx.Tx) error) error {
	tx, err := j.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, genesis); err != nil {
		return err
	}
	var height uint64
	hash := genesis
	err = tx.QueryRow(ctx, `SELECT height, block_hash FROM finality_certificates
		WHERE genesis_hash=$1 ORDER BY height DESC LIMIT 1`, genesis).Scan(&height, &hash)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if height != expected.Height || hash != expected.Hash {
		return errors.New("finality journal changed; retry from stored tip")
	}
	if err := apply(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
