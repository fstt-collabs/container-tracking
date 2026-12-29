package organization

import (
	"context"
	"crypto/ecdsa"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5"
)

var (
	ErrAuthorityPending  = errors.New("the organization wallet has a pending transaction; check finality before retrying")
	ErrAuthorityReverted = errors.New("the chain rejected this action; refresh the container before retrying")
	ErrAuthorityConflict = errors.New("this request ID is already in use")
)

type Authority struct {
	store    *Store
	client   *ethclient.Client
	key      *ecdsa.PrivateKey
	address  common.Address
	registry common.Address
	chainID  *big.Int
}

func (s *Store) OpenAuthority(ctx context.Context, rpcURL, registry, key, chain string) (*Authority, error) {
	chainID, ok := new(big.Int).SetString(chain, 10)
	if !ok || chainID.Sign() <= 0 || !common.IsHexAddress(registry) || common.HexToAddress(registry) == (common.Address{}) {
		return nil, errors.New("configure a positive authority chain ID and a registry address")
	}
	signingKey, err := crypto.HexToECDSA(strings.TrimPrefix(strings.TrimSpace(key), "0x"))
	if err != nil {
		return nil, errors.New("invalid authority signing key")
	}
	client, err := ethclient.DialContext(ctx, rpcURL)
	if err != nil {
		return nil, err
	}
	if actual, err := client.ChainID(ctx); err != nil || actual.Cmp(chainID) != 0 {
		client.Close()
		return nil, errors.New("authority wallet RPC chain does not match its configured chain ID")
	}
	_, err = s.db.Exec(ctx, `CREATE TABLE IF NOT EXISTS org_authority_transactions (
		org text NOT NULL, chain_id text NOT NULL, registry text NOT NULL, wallet text NOT NULL,
		request_id uuid NOT NULL, employee text NOT NULL, equipment text NOT NULL, action text NOT NULL,
		call_data text NOT NULL, tx_hash text NOT NULL, signed_tx bytea NOT NULL,
		requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
		PRIMARY KEY (org,chain_id,registry,request_id)
	);
	CREATE INDEX IF NOT EXISTS org_authority_wallet_recent
		ON org_authority_transactions (org,chain_id,wallet,requested_at DESC);`)
	if err != nil {
		client.Close()
		return nil, err
	}
	return &Authority{s, client, signingKey, crypto.PubkeyToAddress(signingKey.PublicKey), common.HexToAddress(registry), chainID}, nil
}

func (a *Authority) Address() string { return a.address.Hex() }

// Submit stores the employee, requested call and signed transaction before
// broadcast. Reusing a request ID resends the same transaction, even after a
// timeout or restart. The wallet is reserved for this service.
func (a *Authority) Submit(ctx context.Context, requestID, employee, equipment, action, data string) (string, error) {
	signed, err := a.reserve(ctx, requestID, employee, equipment, action, data)
	if err != nil {
		return "", err
	}
	_, err = a.broadcast(ctx, signed)
	return signed.Hash().Hex(), err
}

func (a *Authority) reserve(ctx context.Context, requestID, employee, equipment, action, data string) (*types.Transaction, error) {
	org, chain, registry, wallet := a.store.ID, a.chainID.String(), a.registry.Hex(), a.Address()
	tx, err := a.store.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	// Serialize reservations across replicas sharing this organization's wallet database.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, chain+":"+wallet); err != nil {
		return nil, err
	}
	var raw []byte
	var actor, call string
	err = tx.QueryRow(ctx, `SELECT employee,call_data,signed_tx FROM org_authority_transactions
		WHERE org=$1 AND chain_id=$2 AND registry=$3 AND request_id=$4`, org, chain, registry, requestID).
		Scan(&actor, &call, &raw)
	if err == nil {
		if actor != employee || call != data {
			return nil, ErrAuthorityConflict
		}
		signed := new(types.Transaction)
		return signed, signed.UnmarshalBinary(raw)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	err = tx.QueryRow(ctx, `SELECT signed_tx FROM org_authority_transactions
		WHERE org=$1 AND chain_id=$2 AND wallet=$3 ORDER BY requested_at DESC LIMIT 1`, org, chain, wallet).Scan(&raw)
	if err == nil {
		last := new(types.Transaction)
		if err := last.UnmarshalBinary(raw); err != nil {
			return nil, err
		}
		mined, err := a.broadcast(ctx, last)
		if err != nil && !errors.Is(err, ErrAuthorityReverted) {
			return nil, err
		}
		if !mined {
			return nil, ErrAuthorityPending
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	payload := common.FromHex(data)
	price, err := a.client.SuggestGasPrice(ctx)
	if err != nil {
		return nil, err
	}
	gas, err := a.client.EstimateGas(ctx, ethereum.CallMsg{From: a.address, To: &a.registry, Data: payload, GasPrice: price})
	if err != nil {
		var revert interface{ ErrorCode() int }
		if errors.As(err, &revert) && revert.ErrorCode() == 3 {
			return nil, ErrAuthorityReverted
		}
		return nil, err
	}
	nonce, err := a.client.PendingNonceAt(ctx, a.address)
	if err != nil {
		return nil, err
	}
	signed, err := types.SignNewTx(a.key, types.NewEIP155Signer(a.chainID), &types.LegacyTx{
		Nonce: nonce, To: &a.registry, Gas: gas + gas/5, GasPrice: price, Data: payload,
	})
	if err != nil {
		return nil, err
	}
	raw, err = signed.MarshalBinary()
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO org_authority_transactions
		(org,chain_id,registry,wallet,request_id,employee,equipment,action,call_data,tx_hash,signed_tx)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, org, chain, registry, wallet,
		requestID, employee, equipment, action, data, signed.Hash().Hex(), raw)
	if err != nil {
		return nil, err
	}
	return signed, tx.Commit(ctx)
}

func (a *Authority) broadcast(ctx context.Context, signed *types.Transaction) (bool, error) {
	receipt, err := a.client.TransactionReceipt(ctx, signed.Hash())
	switch {
	case err == nil && receipt.Status == types.ReceiptStatusFailed:
		return true, ErrAuthorityReverted
	case err == nil:
		return true, nil
	case !errors.Is(err, ethereum.NotFound):
		return false, err
	}
	if err := a.client.SendTransaction(ctx, signed); err != nil {
		// Another request may have broadcast the same signed transaction.
		if _, _, lookup := a.client.TransactionByHash(ctx, signed.Hash()); lookup != nil {
			return false, fmt.Errorf("broadcast authority transaction %s: %w", signed.Hash(), err)
		}
	}
	return false, nil
}
