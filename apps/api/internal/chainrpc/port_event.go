package chainrpc

import (
	"errors"
	"strconv"
	"strings"

	"container-tracking/api/internal/consensus"
)

const PortOperation = "0xc73c292b739ab0b08dcf6e92995df9784999dd192080904f44fabf22d7221e6c"

var portOperations = [...]struct {
	name string
	mode consensus.Mode
}{
	{"VesselArrived", consensus.Routine},
	{"TerminalReceived", consensus.Transfer},
	{"PortStorageRecorded", consensus.Routine},
	{"PortInspectionPassed", consensus.Transfer},
	{"PortInspectionFailed", consensus.Critical},
	{"PortExitAuthorized", consensus.Critical},
	{"PortExited", consensus.Critical},
	{"PortDeliveryConfirmed", consensus.Transfer},
	{"PortCycleClosed", consensus.Transfer},
	{"PortIncidentReported", consensus.Critical},
	{"PortDisputeOpened", consensus.Critical},
	{"PortCaseQualified", consensus.Critical},
	{"PortCaseUpheld", consensus.Critical},
	{"PortCaseDismissed", consensus.Critical},
}

type PortEvent struct {
	Cycle    string `json:"cycle"`
	CaseID   string `json:"caseId,omitempty"`
	Evidence string `json:"evidence"`
}

// DecodePortEvent interprets the common event shape for certificate classification
// and the finalized container timeline.
func DecodePortEvent(topics []string, data string) (string, consensus.Mode, *PortEvent, error) {
	invalid := errors.New("invalid port operation log")
	if len(topics) != 4 || !IsHexWord(topics[2], 32) || !isAddressTopic(topics[3]) || !IsHexWord(data, 96) {
		return "", consensus.Legacy, nil, invalid
	}
	kind, err := quantity(topics[2])
	if err != nil || kind >= uint64(len(portOperations)) {
		return "", consensus.Legacy, nil, invalid
	}
	cycle, cycleErr := strconv.ParseUint(data[2:66], 16, 64)
	caseID, caseErr := strconv.ParseUint(data[66:130], 16, 64)
	evidence := strings.ToLower(data[130:])
	if cycleErr != nil || caseErr != nil || cycle == 0 || (kind >= 9) != (caseID != 0) ||
		evidence == strings.Repeat("0", 64) {
		return "", consensus.Legacy, nil, invalid
	}
	event := &PortEvent{Cycle: strconv.FormatUint(cycle, 10), Evidence: "0x" + evidence}
	if caseID != 0 {
		event.CaseID = strconv.FormatUint(caseID, 10)
	}
	operation := portOperations[kind]
	return operation.name, operation.mode, event, nil
}
