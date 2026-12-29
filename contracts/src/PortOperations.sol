// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

abstract contract PortOperations {
    enum Stage { None, Arrived, Received, Stored, Inspected, Cleared, Exited, Delivered, Closed }
    enum Operation {
        VesselArrived, TerminalReceived, StorageRecorded, InspectionPassed, InspectionFailed,
        ExitAuthorized, PortExited, DeliveryConfirmed, CycleClosed, IncidentReported,
        DisputeOpened, CaseQualified, CaseUpheld, CaseDismissed
    }
    enum CaseStatus { None, Reported, Qualified, Upheld, Dismissed }

    struct Tariff {
        uint32 demurrageFreeSeconds;
        uint32 detentionFreeSeconds;
        uint64 demurragePerDay;
        uint64 detentionPerDay;
    }

    struct Cycle {
        Stage stage;
        address terminal;
        address recipient;
        address carrier;
        bytes32 exitDocument;
        uint64 receivedAt;
        uint64 exitedAt;
        uint64 returnedAt;
        uint64 openCases;
        Tariff tariff;
    }

    struct PortCase {
        bytes32 equipmentId;
        uint64 cycle;
        address reporter;
        bool dispute;
        CaseStatus status;
        uint8 severity;
        bytes32 evidence;
        bytes32 assessment;
        bytes32 decision;
    }

    error PortUnauthorized();
    error InvalidPortStage();
    error PortBlocked();
    error InvalidEvidence();
    error InvalidPortParty();
    error InvalidPortCase();
    error InvalidPortTariff();

    event PortAuthorityUpdated(address indexed authority, bool enabled);
    event PortTariffUpdated(uint32 demurrageFreeSeconds, uint32 detentionFreeSeconds, uint64 demurragePerDay, uint64 detentionPerDay);
    event PortOperation(
        bytes32 indexed equipmentId, Operation indexed operation, address indexed actor,
        uint64 cycle, uint64 caseId, bytes32 evidence
    );

    mapping(address => bool) public portAuthorities;
    mapping(bytes32 => uint64) public currentPortCycle;
    mapping(bytes32 => mapping(uint64 => Cycle)) private cycles;
    mapping(uint64 => PortCase) private cases;
    mapping(bytes32 => mapping(uint64 => mapping(bytes32 => bool))) private reportedEvidence;
    Tariff public portTariff;
    uint64 private lastCaseId;

    function _portAdministrator() internal view virtual returns (address);
    function _portParties(bytes32 equipmentId) internal view virtual
        returns (address owner, address custodian, address pending, bool held, bool retired);

    function setPortAuthority(address authority, bool enabled) external {
        if (msg.sender != _portAdministrator()) revert PortUnauthorized();
        if (authority == address(0)) revert InvalidPortParty();
        portAuthorities[authority] = enabled;
        emit PortAuthorityUpdated(authority, enabled);
    }

    function setPortTariff(
        uint32 demurrageFreeSeconds, uint32 detentionFreeSeconds, uint64 demurragePerDay, uint64 detentionPerDay
    ) external {
        if (msg.sender != _portAdministrator()) revert PortUnauthorized();
        if (demurragePerDay == 0 || detentionPerDay == 0) revert InvalidPortTariff();
        portTariff = Tariff(demurrageFreeSeconds, detentionFreeSeconds, demurragePerDay, detentionPerDay);
        emit PortTariffUpdated(demurrageFreeSeconds, detentionFreeSeconds, demurragePerDay, detentionPerDay);
    }

    function portCycle(bytes32 equipmentId, uint64 cycle) external view returns (Cycle memory) {
        return cycles[equipmentId][cycle];
    }

    function portCase(uint64 caseId) external view returns (PortCase memory) {
        return cases[caseId];
    }

    function recordVesselArrival(bytes32 equipmentId, address terminal, address recipient, bytes32 evidence) external {
        _requireEvidence(evidence);
        (address owner, address custodian, address pending, bool held, bool retired) = _portParties(equipmentId);
        if (owner == address(0) || msg.sender != custodian) revert PortUnauthorized();
        if (terminal == address(0) || recipient == address(0)) revert InvalidPortParty();
        if (retired || held || pending != address(0) || _portCycleActive(equipmentId)) revert PortBlocked();
        uint64 cycleId = ++currentPortCycle[equipmentId];
        Cycle storage cycle = cycles[equipmentId][cycleId];
        cycle.stage = Stage.Arrived;
        cycle.terminal = terminal;
        cycle.recipient = recipient;
        emit PortOperation(equipmentId, Operation.VesselArrived, msg.sender, cycleId, 0, evidence);
    }

    function confirmTerminalReceipt(bytes32 equipmentId, bytes32 evidence) external {
        Cycle storage cycle = _progress(equipmentId, evidence);
        _requireTerminal(equipmentId, cycle);
        if (cycle.stage != Stage.Arrived) revert InvalidPortStage();
        if (portTariff.demurragePerDay == 0) revert InvalidPortTariff();
        cycle.tariff = portTariff;
        cycle.receivedAt = uint64(block.timestamp);
        cycle.stage = Stage.Received;
        _record(equipmentId, Operation.TerminalReceived, evidence);
    }

    function recordPortStorage(bytes32 equipmentId, bytes32 evidence) external {
        Cycle storage cycle = _progress(equipmentId, evidence);
        _requireTerminal(equipmentId, cycle);
        if (cycle.stage != Stage.Received && cycle.stage != Stage.Stored) revert InvalidPortStage();
        cycle.stage = Stage.Stored;
        _record(equipmentId, Operation.StorageRecorded, evidence);
    }

    function recordPortInspection(bytes32 equipmentId, bool passed, bytes32 evidence) external {
        _requireAuthority();
        Cycle storage cycle = _progress(equipmentId, evidence);
        if (cycle.stage != Stage.Stored && cycle.stage != Stage.Inspected) revert InvalidPortStage();
        cycle.stage = passed ? Stage.Inspected : Stage.Stored;
        _record(equipmentId, passed ? Operation.InspectionPassed : Operation.InspectionFailed, evidence);
    }

    function authorizePortExit(bytes32 equipmentId, address carrier, bytes32 document) external {
        _requireAuthority();
        Cycle storage cycle = _progress(equipmentId, document);
        if (carrier == address(0) || carrier == cycle.terminal) revert InvalidPortParty();
        if (cycle.stage != Stage.Inspected) revert InvalidPortStage();
        cycle.carrier = carrier;
        cycle.exitDocument = document;
        cycle.stage = Stage.Cleared;
        _record(equipmentId, Operation.ExitAuthorized, document);
    }

    function recordPortExit(bytes32 equipmentId, bytes32 document) external {
        Cycle storage cycle = _progress(equipmentId, document);
        (, address custodian,,,) = _portParties(equipmentId);
        if (cycle.stage != Stage.Cleared) revert InvalidPortStage();
        if (msg.sender != cycle.carrier || msg.sender != custodian) revert PortUnauthorized();
        if (cycle.exitDocument != document) revert InvalidEvidence();
        cycle.exitedAt = uint64(block.timestamp);
        cycle.stage = Stage.Exited;
        _record(equipmentId, Operation.PortExited, document);
    }

    function confirmPortDelivery(bytes32 equipmentId, bytes32 evidence) external {
        Cycle storage cycle = _progress(equipmentId, evidence);
        if (cycle.stage != Stage.Exited) revert InvalidPortStage();
        if (msg.sender != cycle.recipient) revert PortUnauthorized();
        cycle.stage = Stage.Delivered;
        _record(equipmentId, Operation.DeliveryConfirmed, evidence);
    }

    function confirmEmptyReturn(bytes32 equipmentId, bytes32 evidence) external {
        Cycle storage cycle = _progress(equipmentId, evidence);
        _requireTerminal(equipmentId, cycle);
        if (cycle.stage != Stage.Delivered) revert InvalidPortStage();
        cycle.returnedAt = uint64(block.timestamp);
        cycle.stage = Stage.Closed;
        _record(equipmentId, Operation.CycleClosed, evidence);
    }

    function reportPortCase(bytes32 equipmentId, bool dispute, bytes32 evidence) external returns (uint64 caseId) {
        _requireEvidence(evidence);
        uint64 cycleId = currentPortCycle[equipmentId];
        Cycle storage cycle = cycles[equipmentId][cycleId];
        (address owner, address custodian,,, bool retired) = _portParties(equipmentId);
        if (cycleId == 0 || retired) revert InvalidPortStage();
        if (
            msg.sender != owner && msg.sender != custodian && msg.sender != cycle.terminal &&
            msg.sender != cycle.recipient && !portAuthorities[msg.sender]
        ) revert PortUnauthorized();
        if (reportedEvidence[equipmentId][cycleId][evidence]) revert InvalidEvidence();
        reportedEvidence[equipmentId][cycleId][evidence] = true;

        caseId = ++lastCaseId;
        cases[caseId] = PortCase(equipmentId, cycleId, msg.sender, dispute, CaseStatus.Reported, 0, evidence, 0, 0);
        cycle.openCases++;
        emit PortOperation(equipmentId, dispute ? Operation.DisputeOpened : Operation.IncidentReported,
            msg.sender, cycleId, caseId, evidence);
    }

    function qualifyPortCase(bytes32 equipmentId, uint64 caseId, uint8 severity, bytes32 assessment) external {
        _requireEvidence(assessment);
        PortCase storage item = cases[caseId];
        _requireArbiter(item);
        if (item.equipmentId != equipmentId || item.status != CaseStatus.Reported || severity == 0 || severity > 3) {
            revert InvalidPortCase();
        }
        item.status = CaseStatus.Qualified;
        item.severity = severity;
        item.assessment = assessment;
        emit PortOperation(item.equipmentId, Operation.CaseQualified, msg.sender, item.cycle, caseId, assessment);
    }

    function resolvePortCase(bytes32 equipmentId, uint64 caseId, bool upheld, bytes32 decision) external {
        _requireEvidence(decision);
        PortCase storage item = cases[caseId];
        _requireArbiter(item);
        if (item.equipmentId != equipmentId || item.status != CaseStatus.Qualified) revert InvalidPortCase();
        item.status = upheld ? CaseStatus.Upheld : CaseStatus.Dismissed;
        item.decision = decision;
        cycles[item.equipmentId][item.cycle].openCases--;
        emit PortOperation(item.equipmentId, upheld ? Operation.CaseUpheld : Operation.CaseDismissed,
            msg.sender, item.cycle, caseId, decision);
    }

    function portFees(bytes32 equipmentId, uint64 cycleId) external view returns (uint256 demurrage, uint256 detention) {
        Cycle storage cycle = cycles[equipmentId][cycleId];
        Tariff storage tariff = cycle.tariff;
        if (cycle.stage < Stage.Received) return (0, 0);
        demurrage = _fee(cycle.receivedAt, cycle.exitedAt, tariff.demurrageFreeSeconds, tariff.demurragePerDay);
        if (cycle.stage >= Stage.Exited) {
            detention = _fee(cycle.exitedAt, cycle.returnedAt, tariff.detentionFreeSeconds, tariff.detentionPerDay);
        }
    }

    function _fee(uint64 start, uint64 end, uint32 freeSeconds, uint64 perDay) private view returns (uint256) {
        uint256 deadline = uint256(start) + freeSeconds;
        uint256 stop = end == 0 ? block.timestamp : end;
        if (stop <= deadline) return 0;
        return Math.ceilDiv(stop - deadline, 1 days) * perDay;
    }

    function _portCycleActive(bytes32 equipmentId) internal view returns (bool) {
        Cycle storage cycle = cycles[equipmentId][currentPortCycle[equipmentId]];
        return (cycle.stage != Stage.None && cycle.stage != Stage.Closed) || cycle.openCases != 0;
    }

    function _checkPortCustody(bytes32 equipmentId, address incoming) internal view {
        Cycle storage cycle = cycles[equipmentId][currentPortCycle[equipmentId]];
        if (cycle.openCases != 0) revert PortBlocked();
        if (cycle.stage == Stage.None || cycle.stage == Stage.Closed) return;
        if ((cycle.stage == Stage.Arrived || cycle.stage == Stage.Delivered) && incoming == cycle.terminal) return;
        if (cycle.stage == Stage.Cleared && incoming == cycle.carrier) return;
        revert PortBlocked();
    }

    function _progress(bytes32 equipmentId, bytes32 evidence) private view returns (Cycle storage cycle) {
        _requireEvidence(evidence);
        (,,, bool held, bool retired) = _portParties(equipmentId);
        cycle = cycles[equipmentId][currentPortCycle[equipmentId]];
        if (held || retired || cycle.openCases != 0) revert PortBlocked();
    }

    function _requireEvidence(bytes32 evidence) private pure {
        if (evidence == bytes32(0)) revert InvalidEvidence();
    }

    function _requireTerminal(bytes32 equipmentId, Cycle storage cycle) private view {
        (, address custodian,,,) = _portParties(equipmentId);
        if (msg.sender != cycle.terminal || msg.sender != custodian) revert PortUnauthorized();
    }

    function _requireAuthority() private view {
        if (!portAuthorities[msg.sender]) revert PortUnauthorized();
    }

    function _requireArbiter(PortCase storage item) private view {
        _requireAuthority();
        (address owner, address custodian,,,) = _portParties(item.equipmentId);
        Cycle storage cycle = cycles[item.equipmentId][item.cycle];
        if (msg.sender == item.reporter || msg.sender == owner || msg.sender == custodian ||
            msg.sender == cycle.terminal || msg.sender == cycle.recipient || msg.sender == cycle.carrier) {
            revert PortUnauthorized();
        }
    }

    function _record(bytes32 equipmentId, Operation operation, bytes32 evidence) private {
        emit PortOperation(equipmentId, operation, msg.sender, currentPortCycle[equipmentId], 0, evidence);
    }
}
