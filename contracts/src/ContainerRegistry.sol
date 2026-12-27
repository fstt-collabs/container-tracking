// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract ContainerRegistry {
    struct Container {
        address owner;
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

    mapping(bytes32 => Container) public containers;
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

    constructor() {
        REGISTRAR = msg.sender;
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

        if (containers[equipmentId].owner != address(0)) {
            revert AlreadyRegistered();
        }

        containers[equipmentId] = Container({
            owner: owner,
            custodian: custodian,
            pendingCustodian: address(0)
        });

        emit ContainerRegistered(equipmentId, owner, custodian);
    }

    function proposeCustodyTransfer(
        bytes32 equipmentId,
        address incomingCustodian
    ) external {
        Container storage container = containers[equipmentId];

        if (container.owner == address(0)) {
            revert ContainerNotRegistered();
        }
        if (lifecycle[equipmentId].retired) revert InactiveContainer();

        if (msg.sender != container.custodian) {
            revert Unauthorized();
        }

        if (
            incomingCustodian == address(0) ||
            incomingCustodian == container.custodian
        ) {
            revert InvalidCustodian();
        }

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
        Container storage container = containers[equipmentId];

        if (container.owner == address(0)) {
            revert ContainerNotRegistered();
        }
        Lifecycle storage state = lifecycle[equipmentId];
        if (state.retired) revert InactiveContainer();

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
        containers[equipmentId].owner = newOwner;
        emit LifecycleChanged(equipmentId, Action.OwnershipTransferred, newOwner);
    }

    function retire(bytes32 equipmentId) external {
        Lifecycle storage state = ownedLifecycle(equipmentId);
        state.retired = true;
        state.pickupParty = address(0);
        containers[equipmentId].pendingCustodian = address(0);
        emit LifecycleChanged(equipmentId, Action.Retired, msg.sender);
    }

    function ownedLifecycle(bytes32 equipmentId) private view returns (Lifecycle storage state) {
        address owner = containers[equipmentId].owner;
        if (owner == address(0)) revert ContainerNotRegistered();
        if (msg.sender != owner) revert Unauthorized();
        state = lifecycle[equipmentId];
        if (state.retired) revert InactiveContainer();
    }
}
