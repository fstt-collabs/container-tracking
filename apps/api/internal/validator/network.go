// Package validator implements a signed, fixed-membership finality network.
package validator

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/consensus"
)

const protocol = "portline-validator-v1"

type Member struct {
	PublicKey string `json:"publicKey"`
	URL       string `json:"url"`
}

type NetworkConfig struct {
	Genesis          string            `json:"genesis"`
	Registry         string            `json:"registry"`
	Members          map[string]Member `json:"members"`
	ChainID          uint64            `json:"chainId,omitempty"`
	Checkpoint       *Checkpoint       `json:"checkpoint,omitempty"`
	RequireFinalized bool              `json:"requireFinalized,omitempty"`
}

type Checkpoint struct {
	Height uint64 `json:"height"`
	Hash   string `json:"hash"`
}

type Network struct {
	id               string
	genesis          string
	registry         string
	keys             map[string]ed25519.PublicKey
	peers            map[string]string
	chainID          uint64
	checkpoint       *Checkpoint
	requireFinalized bool
}

func NewNetwork(config NetworkConfig) (*Network, error) {
	if !chainrpc.IsHexWord(config.Genesis, 32) || !chainrpc.IsHexWord(config.Registry, 20) || len(config.Members) < 2 {
		return nil, errors.New("configure a genesis hash, registry address, and at least two validator members")
	}
	n := &Network{
		genesis: strings.ToLower(config.Genesis), registry: strings.ToLower(config.Registry),
		keys: make(map[string]ed25519.PublicKey), peers: make(map[string]string),
		chainID: config.ChainID, requireFinalized: config.RequireFinalized,
	}
	if checkpoint := config.Checkpoint; checkpoint != nil {
		if checkpoint.Height == 0 || checkpoint.Height == ^uint64(0) || !chainrpc.IsHexWord(checkpoint.Hash, 32) {
			return nil, errors.New("checkpoint requires a positive block height and a full block hash")
		}
		n.checkpoint = &Checkpoint{Height: checkpoint.Height, Hash: strings.ToLower(checkpoint.Hash)}
	}
	publicKeys := make(map[string]string)
	for name, member := range config.Members {
		key, err := base64.StdEncoding.DecodeString(member.PublicKey)
		if strings.TrimSpace(name) != name || name == "" || err != nil || len(key) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("invalid validator name or public key: %q", name)
		}
		canonicalKey := base64.StdEncoding.EncodeToString(key)
		if other := publicKeys[canonicalKey]; other != "" {
			return nil, fmt.Errorf("validators %q and %q share a public key", other, name)
		}
		endpoint, err := url.Parse(member.URL)
		if err != nil || (endpoint.Scheme != "http" && endpoint.Scheme != "https") || endpoint.Host == "" ||
			endpoint.User != nil || endpoint.RawQuery != "" || endpoint.Fragment != "" {
			return nil, fmt.Errorf("invalid validator URL for %q", name)
		}
		publicKeys[canonicalKey] = name
		n.keys[name] = ed25519.PublicKey(key)
		n.peers[name] = strings.TrimRight(endpoint.String(), "/")
	}
	// Go JSON sorts map keys. Peer URLs are deliberately excluded so operators
	// can use different routes to the same validator identities.
	identity, err := json.Marshal(struct {
		Protocol, Genesis, Registry string
		Keys                        map[string]ed25519.PublicKey
		ChainID                     uint64      `json:"chainId,omitempty"`
		Checkpoint                  *Checkpoint `json:"checkpoint,omitempty"`
		RequireFinalized            bool        `json:"requireFinalized,omitempty"`
	}{protocol, n.genesis, n.registry, n.keys, n.chainID, n.checkpoint, n.requireFinalized})
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(identity)
	n.id = hex.EncodeToString(digest[:])
	return n, nil
}

// Start verifies the configured execution chain and returns its agreed starting tip.
func (n *Network) Start(ctx context.Context, rpc chainrpc.Client) (genesis, tip consensus.Block, err error) {
	if n.chainID != 0 {
		id, err := rpc.ChainID(ctx)
		if err != nil {
			return consensus.Block{}, consensus.Block{}, err
		}
		if id != n.chainID {
			return consensus.Block{}, consensus.Block{}, fmt.Errorf("execution RPC chain ID %d does not match configured ID %d", id, n.chainID)
		}
	}
	block, err := rpc.Block(ctx, 0)
	if err != nil {
		return consensus.Block{}, consensus.Block{}, err
	}
	if block == nil || block.Hash != n.genesis {
		return consensus.Block{}, consensus.Block{}, errors.New("execution RPC does not match the configured genesis")
	}
	genesis, tip = *block, *block
	if n.checkpoint != nil {
		block, err := rpc.Block(ctx, n.checkpoint.Height)
		if err != nil {
			return genesis, tip, err
		}
		if block == nil || block.Hash != n.checkpoint.Hash {
			return genesis, tip, errors.New("execution RPC does not match the configured checkpoint")
		}
		tip = *block
	}
	if n.requireFinalized {
		finalized, err := rpc.Finalized(ctx)
		if err != nil {
			return genesis, tip, err
		}
		if finalized == nil || finalized.Height < tip.Height || (finalized.Height == tip.Height && finalized.Hash != tip.Hash) {
			return genesis, tip, errors.New("execution finalized head does not include the configured starting block")
		}
	}
	return genesis, tip, nil
}

type Candidate struct {
	Block consensus.Block `json:"block"`
	Mode  consensus.Mode  `json:"mode"`
}

// CanonicalCandidate independently checks both the header and the block's
// strongest registry policy. Unavailable execution data never produces a vote.
func (n *Network) CanonicalCandidate(ctx context.Context, rpc chainrpc.Client, tip consensus.Block) (*Candidate, error) {
	var finalized *consensus.Block
	if n.requireFinalized {
		var err error
		finalized, err = rpc.Finalized(ctx)
		if err != nil {
			return nil, err
		}
		if finalized == nil {
			return nil, errors.New("execution RPC did not return a finalized block")
		}
		if finalized.Height < tip.Height || (finalized.Height == tip.Height && finalized.Hash != tip.Hash) {
			return nil, errors.New("execution finalized head no longer includes the certified tip")
		}
		if finalized.Height == tip.Height {
			return nil, nil
		}
	}
	block, err := rpc.Block(ctx, tip.Height+1)
	if err != nil || block == nil {
		return nil, err
	}
	if block.Parent != tip.Hash {
		return nil, errors.New("candidate does not extend the certified tip")
	}
	if finalized != nil && finalized.Height == block.Height && *finalized != *block {
		return nil, errors.New("execution RPC returned inconsistent finalized and canonical headers")
	}
	mode, err := rpc.Classify(ctx, *block, n.registry, consensus.Change{})
	if err != nil {
		return nil, err
	}
	return &Candidate{Block: *block, Mode: mode}, nil
}

type Vote struct {
	Network   string    `json:"network"`
	Validator string    `json:"validator"`
	Candidate Candidate `json:"candidate"`
	Signature []byte    `json:"signature"`
}

func (v Vote) message() ([]byte, error) {
	return json.Marshal(struct {
		Domain    string
		Network   string
		Validator string
		Candidate Candidate
	}{protocol + "/vote", v.Network, v.Validator, v.Candidate})
}

func (n *Network) signVote(name string, key ed25519.PrivateKey, candidate Candidate) (Vote, error) {
	vote := Vote{Network: n.id, Validator: name, Candidate: candidate}
	message, err := vote.message()
	if err != nil {
		return Vote{}, err
	}
	vote.Signature = ed25519.Sign(key, message)
	return vote, nil
}

func (n *Network) validVote(v Vote) bool {
	key := n.keys[v.Validator]
	if v.Network != n.id || len(key) != ed25519.PublicKeySize {
		return false
	}
	message, err := v.message()
	return err == nil && ed25519.Verify(key, message, v.Signature)
}

type Certificate struct {
	Candidate Candidate `json:"candidate"`
	Votes     []Vote    `json:"votes"`
}

func (n *Network) quorum(mode consensus.Mode) int {
	// A real network needs intersecting quorums even in Routine and Transfer.
	count := len(n.keys)
	return max(count*2/3+1, consensus.MinimumVotes(mode, count))
}

func (n *Network) Verify(c Certificate, tip consensus.Block) error {
	candidate := c.Candidate
	block := candidate.Block
	if block.Height != tip.Height+1 || block.Parent != tip.Hash || block.Hash == tip.Hash || !chainrpc.IsHexWord(block.Hash, 32) {
		return errors.New("certificate does not extend certified tip")
	}
	switch candidate.Mode {
	case consensus.Routine, consensus.Transfer, consensus.Critical:
	default:
		return errors.New("certificate has no adaptive mode")
	}
	if len(c.Votes) < n.quorum(candidate.Mode) || len(c.Votes) > len(n.keys) {
		return errors.New("certificate lacks a valid quorum size")
	}
	seen := make(map[string]bool, len(c.Votes))
	for _, vote := range c.Votes {
		if seen[vote.Validator] || vote.Candidate != candidate || !n.validVote(vote) {
			return errors.New("certificate contains an invalid or duplicate vote")
		}
		seen[vote.Validator] = true
	}
	return nil
}
