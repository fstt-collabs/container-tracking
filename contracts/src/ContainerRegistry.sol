// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract ContainerRegistry {
    struct Container {
        address owner;
        address custodian;
    }

    error Unauthorized();
    error InvalidRegistration();
    error AlreadyRegistered();

    address public immutable REGISTRAR;
    mapping(bytes32 => Container) public containers;

    event ContainerRegistered(bytes32 indexed equipmentId, address indexed owner, address indexed custodian);

    constructor() {
        REGISTRAR = msg.sender;
    }

    function register(bytes32 equipmentId, address owner, address custodian) external {
        if (msg.sender != REGISTRAR) revert Unauthorized();
        if (equipmentId == bytes32(0) || owner == address(0) || custodian == address(0)) {
            revert InvalidRegistration();
        }
        if (containers[equipmentId].owner != address(0)) revert AlreadyRegistered();

        containers[equipmentId] = Container(owner, custodian);
        emit ContainerRegistered(equipmentId, owner, custodian);
    }
}
