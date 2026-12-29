// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ContainerRegistry} from "../src/ContainerRegistry.sol";
import {PortOperations} from "../src/PortOperations.sol";

interface PortVm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert(bytes4) external;
}

contract PortOperationsTest {
    PortVm constant VM = PortVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address constant OWNER = address(1);
    address constant TERMINAL = address(2);
    address constant CARRIER = address(3);
    address constant RECIPIENT = address(4);
    address constant AUTHORITY = address(5);
    bytes32 constant EQUIPMENT = "MSCU1234567";
    bytes32 constant PROOF = "evidence-digest";

    ContainerRegistry registry;

    function setUp() public {
        registry = new ContainerRegistry();
        registry.register(EQUIPMENT, OWNER, TERMINAL);
        registry.setPortAuthority(AUTHORITY, true);
        registry.setPortTariff(1 hours, 2 hours, 120, 80);
        VM.warp(1 days);
        VM.prank(TERMINAL);
        registry.recordVesselArrival(EQUIPMENT, TERMINAL, RECIPIENT, PROOF);
        VM.prank(TERMINAL);
        registry.confirmTerminalReceipt(EQUIPMENT, PROOF);
    }

    function testFeesUseSnapshottedTermsAndStopAtExitAndEmptyReturn() public {
        registry.setPortTariff(0, 0, 1, 1);
        uint256 deadline = block.timestamp + 1 hours;
        VM.warp(deadline);
        _assertFees(0, 0);
        VM.warp(deadline + 1 days + 1);
        _assertFees(240, 0);

        VM.prank(TERMINAL);
        registry.recordPortStorage(EQUIPMENT, PROOF);
        VM.prank(AUTHORITY);
        registry.recordPortInspection(EQUIPMENT, true, PROOF);
        VM.prank(AUTHORITY);
        registry.authorizePortExit(EQUIPMENT, CARRIER, PROOF);
        _handover(TERMINAL, CARRIER);
        VM.prank(CARRIER);
        registry.recordPortExit(EQUIPMENT, PROOF);
        _assertFees(240, 0);

        VM.warp(block.timestamp + 2 hours + 1);
        _assertFees(240, 80);
        VM.prank(RECIPIENT);
        registry.confirmPortDelivery(EQUIPMENT, PROOF);
        _handover(CARRIER, TERMINAL);
        VM.prank(TERMINAL);
        registry.confirmEmptyReturn(EQUIPMENT, "empty-return-proof");
        VM.warp(block.timestamp + 10 days);
        _assertFees(240, 80);

        VM.prank(TERMINAL);
        registry.recordVesselArrival(EQUIPMENT, TERMINAL, RECIPIENT, "second-voyage");
        require(registry.currentPortCycle(EQUIPMENT) == 2, "container could not start another cycle");
        _assertFees(240, 80);
    }

    function testCasesNeedIndependentArbitrationAndAllOpenCasesBlockProgress() public {
        VM.prank(OWNER);
        uint64 dispute = registry.reportPortCase(EQUIPMENT, true, "dispute-proof");
        VM.prank(TERMINAL);
        uint64 incident = registry.reportPortCase(EQUIPMENT, false, "incident-proof");
        VM.prank(TERMINAL);
        VM.expectRevert(PortOperations.InvalidEvidence.selector);
        registry.reportPortCase(EQUIPMENT, false, "incident-proof");

        registry.setPortAuthority(OWNER, true);
        VM.prank(OWNER);
        VM.expectRevert(PortOperations.PortUnauthorized.selector);
        registry.qualifyPortCase(EQUIPMENT, dispute, 2, "self-assessment");

        VM.prank(AUTHORITY);
        registry.qualifyPortCase(EQUIPMENT, dispute, 2, "qualified");
        VM.prank(AUTHORITY);
        registry.resolvePortCase(EQUIPMENT, dispute, false, "dismissed");
        VM.prank(TERMINAL);
        VM.expectRevert(PortOperations.PortBlocked.selector);
        registry.recordPortStorage(EQUIPMENT, PROOF);

        VM.prank(AUTHORITY);
        registry.qualifyPortCase(EQUIPMENT, incident, 3, "examined");
        VM.prank(AUTHORITY);
        registry.resolvePortCase(EQUIPMENT, incident, true, "upheld");
        VM.prank(TERMINAL);
        registry.recordPortStorage(EQUIPMENT, PROOF);
        require(registry.portCase(incident).decision == bytes32("upheld"), "decision not preserved");
    }

    function _handover(address from, address to) private {
        VM.prank(from);
        registry.proposeCustodyTransfer(EQUIPMENT, to);
        VM.prank(to);
        registry.acceptCustodyTransfer(EQUIPMENT);
    }

    function _assertFees(uint256 expectedDemurrage, uint256 expectedDetention) private view {
        (uint256 demurrage, uint256 detention) = registry.portFees(EQUIPMENT, 1);
        require(demurrage == expectedDemurrage && detention == expectedDetention, "unexpected port fees");
    }
}
