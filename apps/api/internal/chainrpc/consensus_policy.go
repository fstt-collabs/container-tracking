package chainrpc

import (
	"context"
	"errors"
	"strings"

	"container-tracking/api/internal/consensus"
)

const (
	CustodyProposed = "0xe956e5026423c7bbb0d1ee11a719bec3d8f55cf02707258376a5b91de51df1ab"
	CustodyAccepted = "0x393edab35d9add7927ed83027d20df9dcd1b42e871f958fe1474f043bda8ae8d"
	Lifecycle       = "0xcd6b1deb1f4a005545566065e6def4371cc5828fb93a9c4f1e51014277efac2a"
)

func (c Client) Classify(
	ctx context.Context, block consensus.Block, registry string, change consensus.Change,
) (consensus.Mode, error) {
	var logs []struct {
		Address, BlockHash, BlockNumber, Data string
		Removed                               bool
		Topics                                []string
	}
	err := c.call(ctx, "eth_getLogs", []any{map[string]any{
		"address": registry, "blockHash": block.Hash,
		"topics": []any{[]string{CustodyProposed, CustodyAccepted, Lifecycle, PortOperation}},
	}}, &logs)
	if err != nil {
		return consensus.Legacy, err
	}
	if logs == nil {
		return consensus.Legacy, errors.New("RPC did not return registry logs")
	}
	mode := consensus.Routine
	if change != (consensus.Change{}) {
		mode = consensus.Critical
	}
	recipients := make(map[string]string)
	for _, event := range logs {
		height, err := quantity(event.BlockNumber)
		if err != nil || height != block.Height || !strings.EqualFold(event.BlockHash, block.Hash) ||
			!strings.EqualFold(event.Address, registry) || event.Removed || len(event.Topics) != 4 ||
			!IsHexWord(event.Topics[1], 32) {
			return consensus.Legacy, errors.New("invalid registry event for consensus candidate")
		}
		switch strings.ToLower(event.Topics[0]) {
		case CustodyProposed, CustodyAccepted:
			if !isAddressTopic(event.Topics[2]) || !isAddressTopic(event.Topics[3]) {
				return consensus.Legacy, errors.New("invalid custody participants in consensus candidate")
			}
			if mode == consensus.Routine {
				mode = consensus.Transfer
			}
			if strings.EqualFold(event.Topics[0], CustodyProposed) {
				equipment := strings.ToLower(event.Topics[1])
				incoming := strings.ToLower(event.Topics[3])
				if previous := recipients[equipment]; previous != "" && previous != incoming {
					mode = consensus.Critical
				}
				recipients[equipment] = incoming
			}
		case Lifecycle:
			action, err := quantity(event.Topics[2])
			if err != nil || !IsHexWord(event.Topics[2], 32) || action > 4 || !isAddressTopic(event.Topics[3]) {
				return consensus.Legacy, errors.New("invalid lifecycle action in consensus candidate")
			}
			switch action {
			case 1, 2, 4: // Place hold, clear hold, retire.
				mode = consensus.Critical
			case 0, 3: // Authorize pickup or transfer ownership.
				if mode == consensus.Routine {
					mode = consensus.Transfer
				}
			}
		case PortOperation:
			_, policy, _, err := DecodePortEvent(event.Topics, event.Data)
			if err != nil {
				return consensus.Legacy, err
			}
			if policy == consensus.Critical || (policy == consensus.Transfer && mode == consensus.Routine) {
				mode = policy
			}
		default:
			return consensus.Legacy, errors.New("unexpected registry event in consensus candidate")
		}
	}
	return mode, nil
}

func isAddressTopic(value string) bool {
	return IsHexWord(value, 32) && value[2:26] == "000000000000000000000000"
}
