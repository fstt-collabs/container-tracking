
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ContainerRegistry} from "../src/ContainerRegistry.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Metadata} from "@openzeppelin/contracts/token/ERC721/extensions/IERC721Metadata.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

interface Vm {
    function prank(address msgSender) external;

    function expectRevert(bytes4 revertData) external;
    function expectRevert(bytes calldata revertData) external;

    function expectEmit(
        bool checkTopic1,
        bool checkTopic2,
        bool checkTopic3,
        bool checkData,
        address emitter
    ) external;
}

contract ContainerRegistryTest {
    Vm constant VM = Vm(
        address(uint160(uint256(keccak256("hevm cheat code"))))
    );

    ContainerRegistry registry;

    address constant OWNER = address(1);
    address constant CUSTODIAN_A = address(2);
    address constant CUSTODIAN_B = address(3);
    address constant CUSTODIAN_C = address(4);
    address constant UNAUTHORIZED = address(5);

    bytes32 constant EQUIPMENT_ID = "CONTAINER-1";
    uint256 constant TOKEN_ID = uint256(EQUIPMENT_ID);

    event CustodyTransferProposed(
        bytes32 indexed equipmentId,
        address indexed outgoingCustodian,
        address indexed incomingCustodian
    );

    event CustodyTransferAccepted(
        bytes32 indexed equipmentId,
        address indexed outgoingCustodian,
        address indexed incomingCustodian
    );
    event LifecycleChanged(bytes32 indexed equipmentId, ContainerRegistry.Action indexed action, address indexed party);

    function setUp() public {
        registry = new ContainerRegistry();
        registry.register(EQUIPMENT_ID, OWNER, CUSTODIAN_A);
    }

    // Registration tests

    function testRegistrationStoresOwnerAndCustodian() public view {
        (
            address owner,
            address custodian,
            address pendingCustodian
        ) = registry.containers(EQUIPMENT_ID);

        require(owner == OWNER, "wrong owner");
        require(custodian == CUSTODIAN_A, "wrong custodian");
        require(pendingCustodian == address(0), "pending should be empty");
        require(registry.ownerOf(TOKEN_ID) == OWNER && registry.balanceOf(OWNER) == 1, "NFT not minted");
        require(registry.supportsInterface(type(IERC721).interfaceId), "ERC-721 not advertised");
        require(registry.supportsInterface(type(IERC721Metadata).interfaceId), "ERC-721 metadata not advertised");
    }

    function testTokenMetadataChangesWithOperationalStatus() public {
        string memory active = registry.tokenURI(TOKEN_ID);
        require(bytes(active).length > 29, "missing metadata");
        VM.prank(OWNER);
        registry.setHold(EQUIPMENT_ID, true);
        string memory held = registry.tokenURI(TOKEN_ID);
        require(keccak256(bytes(active)) != keccak256(bytes(held)), "hold did not change metadata");
    }

    function testApprovedNFTTransferUpdatesRegistryAndLeavesCustodyIntact() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);
        VM.prank(OWNER);
        registry.approve(UNAUTHORIZED, TOKEN_ID);

        VM.prank(UNAUTHORIZED);
        VM.expectRevert(ContainerRegistry.Unauthorized.selector);
        registry.setHold(EQUIPMENT_ID, true);

        VM.expectEmit(true, true, true, true, address(registry));
        emit LifecycleChanged(EQUIPMENT_ID, ContainerRegistry.Action.OwnershipTransferred, CUSTODIAN_C);
        VM.prank(UNAUTHORIZED);
        registry.safeTransferFrom(OWNER, CUSTODIAN_C, TOKEN_ID);

        (address owner, address custodian, address pending) = registry.containers(EQUIPMENT_ID);
        require(owner == CUSTODIAN_C && registry.ownerOf(TOKEN_ID) == CUSTODIAN_C, "owner mismatch");
        require(registry.getApproved(TOKEN_ID) == address(0), "approval did not clear");
        require(custodian == CUSTODIAN_A && pending == CUSTODIAN_B, "custody changed");
    }

    function testRetiredNFTStillExistsButCannotTransferThroughERC721() public {
        VM.prank(OWNER);
        registry.retire(EQUIPMENT_ID);
        require(registry.ownerOf(TOKEN_ID) == OWNER, "retirement removed NFT");
        VM.prank(OWNER);
        VM.expectRevert(ContainerRegistry.InactiveContainer.selector);
        registry.transferFrom(OWNER, CUSTODIAN_C, TOKEN_ID);
    }

    function testUnregisteredEquipmentDoesNotHaveNFTMetadata() public {
        uint256 unknownTokenId = uint256(bytes32("UNKNOWN"));
        VM.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, unknownTokenId));
        registry.tokenURI(unknownTokenId);
    }

    function testDuplicateRegistrationReverts() public {
        VM.expectRevert(ContainerRegistry.AlreadyRegistered.selector);

        registry.register(EQUIPMENT_ID, address(6), address(7));
    }

    function testOtherAccountCannotRegister() public {
        VM.prank(UNAUTHORIZED);
        VM.expectRevert(ContainerRegistry.Unauthorized.selector);

        registry.register("CONTAINER-2", OWNER, CUSTODIAN_A);
    }

    // Proposal tests

    function testCurrentCustodianCanProposeTransfer() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        (address owner, address custodian, address pending) =
            registry.containers(EQUIPMENT_ID);

        require(owner == OWNER, "owner changed");
        require(custodian == CUSTODIAN_A, "custody changed too early");
        require(pending == CUSTODIAN_B, "wrong pending custodian");
    }

    function testUnauthorizedAccountCannotProposeTransfer() public {
        VM.prank(UNAUTHORIZED);
        VM.expectRevert(ContainerRegistry.Unauthorized.selector);

        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);
    }

    function testCannotProposeForUnregisteredContainer() public {
        VM.prank(CUSTODIAN_A);
        VM.expectRevert(ContainerRegistry.ContainerNotRegistered.selector);

        registry.proposeCustodyTransfer("UNKNOWN", CUSTODIAN_B);
    }

    function testCannotProposeZeroAddress() public {
        VM.prank(CUSTODIAN_A);
        VM.expectRevert(ContainerRegistry.InvalidCustodian.selector);

        registry.proposeCustodyTransfer(EQUIPMENT_ID, address(0));
    }

    function testCannotProposeCurrentCustodian() public {
        VM.prank(CUSTODIAN_A);
        VM.expectRevert(ContainerRegistry.InvalidCustodian.selector);

        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_A);
    }

    function testNewProposalReplacesPreviousProposal() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_C);

        (,, address pending) = registry.containers(EQUIPMENT_ID);

        require(pending == CUSTODIAN_C, "proposal was not replaced");
    }

    // Acceptance tests

    function testPendingRecipientCanAcceptTransfer() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.prank(CUSTODIAN_B);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);

        (address owner, address custodian, address pending) =
            registry.containers(EQUIPMENT_ID);

        require(owner == OWNER, "owner changed");
        require(custodian == CUSTODIAN_B, "custody not transferred");
        require(pending == address(0), "pending not cleared");
    }

    function testUnauthorizedAccountCannotAcceptTransfer() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.prank(UNAUTHORIZED);
        VM.expectRevert(ContainerRegistry.Unauthorized.selector);

        registry.acceptCustodyTransfer(EQUIPMENT_ID);
    }

    function testPreviousRecipientCannotAcceptReplacedProposal() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_C);

        VM.prank(CUSTODIAN_B);
        VM.expectRevert(ContainerRegistry.Unauthorized.selector);

        registry.acceptCustodyTransfer(EQUIPMENT_ID);
    }

    function testCannotAcceptWithoutPendingTransfer() public {
        VM.prank(CUSTODIAN_B);
        VM.expectRevert(ContainerRegistry.NoPendingTransfer.selector);

        registry.acceptCustodyTransfer(EQUIPMENT_ID);
    }

    function testCannotAcceptUnregisteredContainer() public {
        VM.prank(CUSTODIAN_B);
        VM.expectRevert(ContainerRegistry.ContainerNotRegistered.selector);

        registry.acceptCustodyTransfer("UNKNOWN");
    }

    function testCannotAcceptTwice() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.prank(CUSTODIAN_B);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);

        VM.prank(CUSTODIAN_B);
        VM.expectRevert(ContainerRegistry.NoPendingTransfer.selector);

        registry.acceptCustodyTransfer(EQUIPMENT_ID);
    }

    // Sequential handover test

    function testNewCustodianCanProposeNextTransfer() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.prank(CUSTODIAN_B);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);

        VM.prank(CUSTODIAN_B);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_C);

        (address owner, address custodian, address pending) =
            registry.containers(EQUIPMENT_ID);

        require(owner == OWNER, "owner changed");
        require(custodian == CUSTODIAN_B, "wrong current custodian");
        require(pending == CUSTODIAN_C, "wrong next recipient");
    }

    // Event tests

    function testProposalEmitsEvent() public {
        VM.expectEmit(true, true, true, true, address(registry));

        emit CustodyTransferProposed(
            EQUIPMENT_ID,
            CUSTODIAN_A,
            CUSTODIAN_B
        );

        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);
    }

    function testAcceptanceEmitsEvent() public {
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.expectEmit(true, true, true, true, address(registry));

        emit CustodyTransferAccepted(
            EQUIPMENT_ID,
            CUSTODIAN_A,
            CUSTODIAN_B
        );

        VM.prank(CUSTODIAN_B);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);
    }

    function testHoldBlocksAuthorizedPickupUntilCleared() public {
        VM.prank(OWNER);
        registry.configurePickup(EQUIPMENT_ID, CUSTODIAN_B);
        VM.prank(OWNER);
        registry.setHold(EQUIPMENT_ID, true);
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_B);

        VM.expectRevert(ContainerRegistry.PickupBlocked.selector);
        VM.prank(CUSTODIAN_B);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);

        VM.prank(OWNER);
        registry.setHold(EQUIPMENT_ID, false);
        VM.prank(CUSTODIAN_B);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);
        (address pickupParty, bool held, bool retired) = registry.lifecycle(EQUIPMENT_ID);
        require(pickupParty == address(0) && !held && !retired, "pickup not consumed");
    }

    function testOnlyAuthorizedPickupPartyCanAcceptWhileAuthorizationExists() public {
        VM.prank(OWNER);
        registry.configurePickup(EQUIPMENT_ID, CUSTODIAN_B);
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_C);

        VM.expectRevert(ContainerRegistry.PickupBlocked.selector);
        VM.prank(CUSTODIAN_C);
        registry.acceptCustodyTransfer(EQUIPMENT_ID);
    }

    function testOwnershipTransferAndRetirementKeepExistingCustody() public {
        VM.prank(OWNER);
        registry.transferOwnership(EQUIPMENT_ID, CUSTODIAN_B);
        VM.expectRevert(ContainerRegistry.Unauthorized.selector);
        VM.prank(OWNER);
        registry.retire(EQUIPMENT_ID);
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_C);
        VM.prank(CUSTODIAN_B);
        registry.retire(EQUIPMENT_ID);
        (address owner, address custodian, address pending) = registry.containers(EQUIPMENT_ID);
        require(owner == CUSTODIAN_B && custodian == CUSTODIAN_A && pending == address(0), "wrong retired state");

        VM.expectRevert(ContainerRegistry.InactiveContainer.selector);
        VM.prank(CUSTODIAN_A);
        registry.proposeCustodyTransfer(EQUIPMENT_ID, CUSTODIAN_C);
    }
}
