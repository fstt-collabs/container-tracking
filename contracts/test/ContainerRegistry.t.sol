// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ContainerRegistry} from "../src/ContainerRegistry.sol";

contract ContainerRegistryTest {
    function testRegistrationStoresOwnerAndCustodian() external {
        ContainerRegistry registry = new ContainerRegistry();
        bytes32 equipmentId = "CONTAINER-1";
        registry.register(equipmentId, address(1), address(2));

        (address owner, address custodian) = registry.containers(equipmentId);
        require(owner == address(1) && custodian == address(2), "wrong registration");
    }

    function testDuplicateRegistrationReverts() external {
        ContainerRegistry registry = new ContainerRegistry();
        bytes32 equipmentId = "CONTAINER-1";
        registry.register(equipmentId, address(1), address(2));

        try registry.register(equipmentId, address(3), address(4)) {
            revert("duplicate accepted");
        } catch (bytes memory reason) {
            require(bytes4(reason) == ContainerRegistry.AlreadyRegistered.selector, "unexpected error");
        }
    }

    function testOtherAccountCannotRegister() external {
        ContainerRegistry registry = new ContainerRegistry();
        RegistryCaller caller = new RegistryCaller();

        try caller.register(registry) {
            revert("unauthorized registration accepted");
        } catch (bytes memory reason) {
            require(bytes4(reason) == ContainerRegistry.Unauthorized.selector, "unexpected error");
        }
    }
}

contract RegistryCaller {
    function register(ContainerRegistry registry) external {
        registry.register("CONTAINER-1", address(1), address(2));
    }
}
