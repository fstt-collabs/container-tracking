// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {PortOperations} from "./PortOperations.sol";

contract ContainerRegistry is ERC721, PortOperations {
    struct Container {
        address custodian;
        address pendingCustodian;
    }

    error Unauthorized();
    error InvalidRegistration();
    error AlreadyRegistered();
    error ContainerNotRegistered();
    error InvalidCustodian();
    error NoPendingTransfer();
    error InactiveContainer();
    error PickupBlocked();
    error InvalidLifecycleChange();

    struct Lifecycle {
        address pickupParty;
        bool held;
        bool retired;
    }

    address public immutable REGISTRAR;

    mapping(bytes32 => Container) private custody;
    mapping(bytes32 => Lifecycle) public lifecycle;

    enum Action { PickupAuthorized, HoldPlaced, HoldCleared, OwnershipTransferred, Retired }
    event LifecycleChanged(bytes32 indexed equipmentId, Action indexed action, address indexed party);

    event ContainerRegistered(
        bytes32 indexed equipmentId,
        address indexed owner,
        address indexed custodian
    );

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

    constructor() ERC721("Portline Container", "PLC") {
        REGISTRAR = msg.sender;
    }

    // Preserve the registry read API. NFT ownership is the single source of truth.
    function containers(bytes32 equipmentId)
        external
        view
        returns (address owner, address custodian, address pendingCustodian)
    {
        Container storage container = custody[equipmentId];
        return (_ownerOf(uint256(equipmentId)), container.custodian, container.pendingCustodian);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        Lifecycle storage state = lifecycle[bytes32(tokenId)];
        string memory status = "Active";
        if (state.retired) {
            status = "Retired";
        } else if (state.held) {
            status = "Held";
        } else if (state.pickupParty != address(0)) {
            status = "Pickup authorized";
        }

        string memory equipmentId = Strings.toHexString(tokenId, 32);
        bytes memory metadata = abi.encodePacked(
            '{"name":"Portline Container ', equipmentId,
            '","equipmentId":"', equipmentId,
            '","attributes":[{"trait_type":"Operational status","value":"', status, '"}]}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(metadata));
    }

    function register(
        bytes32 equipmentId,
        address owner,
        address custodian
    ) external {
        if (msg.sender != REGISTRAR) revert Unauthorized();

        if (
            equipmentId == bytes32(0) ||
            owner == address(0) ||
            custodian == address(0)
        ) {
            revert InvalidRegistration();
        }

        if (_ownerOf(uint256(equipmentId)) != address(0)) {
            revert AlreadyRegistered();
        }

        custody[equipmentId].custodian = custodian;
        _mint(owner, uint256(equipmentId));
        emit ContainerRegistered(equipmentId, owner, custodian);
    }

    function proposeCustodyTransfer(
        bytes32 equipmentId,
        address incomingCustodian
    ) external {
        if (_ownerOf(uint256(equipmentId)) == address(0)) {
            revert ContainerNotRegistered();
        }
        if (lifecycle[equipmentId].retired) revert InactiveContainer();

        Container storage container = custody[equipmentId];
        if (msg.sender != container.custodian) {
            revert Unauthorized();
        }

        if (
            incomingCustodian == address(0) ||
            incomingCustodian == container.custodian
        ) {
            revert InvalidCustodian();
        }
        _checkPortCustody(equipmentId, incomingCustodian);
        if (_portCycleActive(equipmentId) && container.pendingCustodian != address(0)) revert PortBlocked();

        address outgoingCustodian = container.custodian;

        // A new proposal replaces any previous pending proposal.
        container.pendingCustodian = incomingCustodian;

        emit CustodyTransferProposed(
            equipmentId,
            outgoingCustodian,
            incomingCustodian
        );
    }

    function acceptCustodyTransfer(bytes32 equipmentId) external {
        if (_ownerOf(uint256(equipmentId)) == address(0)) {
            revert ContainerNotRegistered();
        }
        Lifecycle storage state = lifecycle[equipmentId];
        if (state.retired) revert InactiveContainer();

        Container storage container = custody[equipmentId];
        address incomingCustodian = container.pendingCustodian;

        if (incomingCustodian == address(0)) {
            revert NoPendingTransfer();
        }

        if (msg.sender != incomingCustodian) {
            revert Unauthorized();
        }
        if (state.held || (state.pickupParty != address(0) && state.pickupParty != msg.sender)) {
            revert PickupBlocked();
        }
        _checkPortCustody(equipmentId, incomingCustodian);

        address outgoingCustodian = container.custodian;

        // Transfer custody without changing ownership.
        container.custodian = incomingCustodian;
        container.pendingCustodian = address(0);
        state.pickupParty = address(0);

        emit CustodyTransferAccepted(
            equipmentId,
            outgoingCustodian,
            incomingCustodian
        );
    }

    function configurePickup(bytes32 equipmentId, address pickupParty) external {
        Lifecycle storage state = ownedLifecycle(equipmentId);
        state.pickupParty = pickupParty;
        emit LifecycleChanged(equipmentId, Action.PickupAuthorized, pickupParty);
    }

    function setHold(bytes32 equipmentId, bool held) external {
        Lifecycle storage state = ownedLifecycle(equipmentId);
        if (state.held == held) revert InvalidLifecycleChange();
        state.held = held;
        emit LifecycleChanged(equipmentId, held ? Action.HoldPlaced : Action.HoldCleared, msg.sender);
    }

    function transferOwnership(bytes32 equipmentId, address newOwner) external {
        ownedLifecycle(equipmentId);
        if (newOwner == address(0) || newOwner == msg.sender) revert InvalidLifecycleChange();
        _transfer(msg.sender, newOwner, uint256(equipmentId));
    }

    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0)) {
            bytes32 equipmentId = bytes32(tokenId);
            if (lifecycle[equipmentId].retired) revert InactiveContainer();
            if (from != to) {
                emit LifecycleChanged(equipmentId, Action.OwnershipTransferred, to);
            }
        }
    }

    function retire(bytes32 equipmentId) external {
        Lifecycle storage state = ownedLifecycle(equipmentId);
        if (_portCycleActive(equipmentId)) revert PortBlocked();
        state.retired = true;
        state.pickupParty = address(0);
        custody[equipmentId].pendingCustodian = address(0);
        emit LifecycleChanged(equipmentId, Action.Retired, msg.sender);
    }

    function _portAdministrator() internal view override returns (address) {
        return REGISTRAR;
    }

    function _portParties(bytes32 equipmentId) internal view override
        returns (address owner, address custodian, address pending, bool held, bool retired)
    {
        Container storage container = custody[equipmentId];
        Lifecycle storage state = lifecycle[equipmentId];
        return (_ownerOf(uint256(equipmentId)), container.custodian, container.pendingCustodian, state.held, state.retired);
    }

    function ownedLifecycle(bytes32 equipmentId) private view returns (Lifecycle storage state) {
        address owner = _ownerOf(uint256(equipmentId));
        if (owner == address(0)) revert ContainerNotRegistered();
        if (msg.sender != owner) revert Unauthorized();
        state = lifecycle[equipmentId];
        if (state.retired) revert InactiveContainer();
    }
}
