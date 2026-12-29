package validator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"container-tracking/api/internal/chainrpc"
	"container-tracking/api/internal/consensus"
)

// Feed is the organization's read-only connection to a validator. The consumer
// verifies quorum signatures independently using its own public configuration.
type Feed struct {
	network *Network
	url     string
	client  *http.Client
}

func NewFeed(network *Network, endpoint string, client *http.Client) (*Feed, error) {
	parsed, err := url.Parse(endpoint)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return nil, errors.New("invalid validator feed URL")
	}
	return &Feed{network: network, url: strings.TrimRight(parsed.String(), "/"), client: client}, nil
}

func (f *Feed) Registry() string { return f.network.registry }

// Thresholds exposes the same fixed-roster policy used to verify certificates.
func (f *Feed) Thresholds() map[consensus.Mode]int {
	return map[consensus.Mode]int{
		consensus.Routine:  f.network.quorum(consensus.Routine),
		consensus.Transfer: f.network.quorum(consensus.Transfer),
		consensus.Critical: f.network.quorum(consensus.Critical),
	}
}

func (f *Feed) Start(ctx context.Context, rpc chainrpc.Client) (consensus.Block, consensus.Block, error) {
	return f.network.Start(ctx, rpc)
}

func (f *Feed) Next(ctx context.Context, rpc chainrpc.Client, tip consensus.Block) (*Certificate, error) {
	path := f.url + "/certificates/" + strconv.FormatUint(tip.Height+1, 10)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	res, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("validator returned HTTP %d", res.StatusCode)
	}
	var cert Certificate
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&cert); err != nil {
		return nil, err
	}
	if err := f.network.Verify(cert, tip); err != nil {
		return nil, err
	}
	candidate, err := f.network.CanonicalCandidate(ctx, rpc, tip)
	if err != nil {
		return nil, err
	}
	if candidate == nil || *candidate != cert.Candidate {
		return nil, errors.New("signed certificate does not match the local execution chain or event policy")
	}
	return &cert, nil
}
