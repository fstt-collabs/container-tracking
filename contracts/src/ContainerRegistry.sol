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

    address public immutable REGISTRAR;

    mapping(bytes32 => Container) public containers;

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

        address incomingCustodian = container.pendingCustodian;

        if (incomingCustodian == address(0)) {
            revert NoPendingTransfer();
        }

        if (msg.sender != incomingCustodian) {
            revert Unauthorized();
        }

        address outgoingCustodian = container.custodian;

        // Transfer custody without changing ownership.
        container.custodian = incomingCustodian;
        container.pendingCustodian = address(0);

        emit CustodyTransferAccepted(
            equipmentId,
            outgoingCustodian,
            incomingCustodian
        );
    }
}
