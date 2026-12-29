// Package chainrpc reads canonical headers and registry events from an EVM node.
package chainrpc

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"container-tracking/api/internal/consensus"
)

type Client struct {
	HTTP *http.Client
	URL  string
}

func (c Client) call(ctx context.Context, method string, params []any, result any) error {
	body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: RPC returned HTTP %d", method, res.StatusCode)
	}
	var reply struct {
		Result json.RawMessage
		Error  *struct{ Message string }
	}
	if err := json.NewDecoder(res.Body).Decode(&reply); err != nil {
		return err
	}
	if reply.Error != nil {
		return fmt.Errorf("%s: %s", method, reply.Error.Message)
	}
	return json.Unmarshal(reply.Result, result)
}

func IsHexWord(value string, size int) bool {
	if len(value) != 2+size*2 || value[:2] != "0x" {
		return false
	}
	_, err := hex.DecodeString(value[2:])
	return err == nil
}

func quantity(value string) (uint64, error) {
	if len(value) < 3 || value[:2] != "0x" {
		return 0, errors.New("invalid RPC quantity")
	}
	return strconv.ParseUint(value[2:], 16, 64)
}

func (c Client) Block(ctx context.Context, height uint64) (*consensus.Block, error) {
	block, err := c.header(ctx, fmt.Sprintf("0x%x", height))
	if err == nil && block != nil && block.Height != height {
		return nil, errors.New("execution RPC returned a different block height")
	}
	return block, err
}

func (c Client) Finalized(ctx context.Context) (*consensus.Block, error) {
	return c.header(ctx, "finalized")
}

func (c Client) ChainID(ctx context.Context) (uint64, error) {
	var value string
	if err := c.call(ctx, "eth_chainId", []any{}, &value); err != nil {
		return 0, err
	}
	return quantity(value)
}

func (c Client) CallAt(ctx context.Context, address, data, blockHash string) (string, error) {
	var result string
	err := c.call(ctx, "eth_call", []any{
		map[string]string{"to": address, "data": data},
		map[string]any{"blockHash": blockHash, "requireCanonical": true},
	}, &result)
	return result, err
}

func (c Client) header(ctx context.Context, tag string) (*consensus.Block, error) {
	var header *struct {
		Number, Hash, ParentHash string
	}
	if err := c.call(ctx, "eth_getBlockByNumber", []any{tag, false}, &header); err != nil || header == nil {
		return nil, err
	}
	number, err := quantity(header.Number)
	if err != nil || !IsHexWord(header.Hash, 32) || !IsHexWord(header.ParentHash, 32) {
		return nil, errors.New("invalid EVM block header")
	}
	return &consensus.Block{Height: number, Hash: strings.ToLower(header.Hash), Parent: strings.ToLower(header.ParentHash)}, nil
}
