// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract LogisticsCredits is ERC20, Ownable {
    enum Entitlement { None, TrackingAccess, LogisticsAuthorization }

    error UnauthorizedIssuer();
    error InvalidIssuer();
    error InvalidReward();
    error AlreadyRewarded();
    error InvalidReference();
    error InvalidEntitlement();
    error AlreadyRedeemed();

    event IssuerUpdated(address indexed organization, bool enabled);
    event ContributionRewarded(address indexed issuer, address indexed recipient, uint256 amount, bytes32 referenceId);
    event EntitlementRedeemed(address indexed holder, bytes32 indexed referenceId, Entitlement entitlement);

    uint256 public constant REDEMPTION_COST = 1 ether;

    mapping(address => bool) public issuers;
    mapping(address => mapping(bytes32 => bool)) public rewarded;
    mapping(address => mapping(bytes32 => Entitlement)) public entitlements;

    constructor() ERC20("Portline Logistics Credit", "PLCR") Ownable(msg.sender) {}

    function setIssuer(address organization, bool enabled) external onlyOwner {
        if (organization == address(0)) revert InvalidIssuer();
        issuers[organization] = enabled;
        emit IssuerUpdated(organization, enabled);
    }

    function reward(address recipient, uint256 amount, bytes32 referenceId) external {
        if (msg.sender != owner() && !issuers[msg.sender]) revert UnauthorizedIssuer();
        if (amount == 0 || referenceId == bytes32(0)) revert InvalidReward();
        if (rewarded[msg.sender][referenceId]) revert AlreadyRewarded();
        rewarded[msg.sender][referenceId] = true;
        _mint(recipient, amount);
        emit ContributionRewarded(msg.sender, recipient, amount, referenceId);
    }

    function redeem(Entitlement entitlement, bytes32 referenceId) external {
        if (referenceId == bytes32(0)) revert InvalidReference();
        if (entitlement == Entitlement.None) revert InvalidEntitlement();
        if (entitlements[msg.sender][referenceId] != Entitlement.None) revert AlreadyRedeemed();
        _burn(msg.sender, REDEMPTION_COST);
        entitlements[msg.sender][referenceId] = entitlement;
        emit EntitlementRedeemed(msg.sender, referenceId, entitlement);
    }
}
