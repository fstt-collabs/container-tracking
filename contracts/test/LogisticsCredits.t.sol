// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LogisticsCredits} from "../src/LogisticsCredits.sol";

interface CreditsVm {
    function prank(address msgSender) external;
    function expectRevert(bytes4 revertData) external;
}

contract LogisticsCreditsTest {
    CreditsVm constant VM = CreditsVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address constant ORGANIZATION = address(1);
    address constant CONTRIBUTOR = address(2);
    address constant PARTNER = address(3);
    bytes32 constant REFERENCE = "gate-report-1";

    LogisticsCredits credits;

    function setUp() public {
        credits = new LogisticsCredits();
    }

    function testOnlyApprovedOrganizationCanRewardAndItCanBeRevoked() public {
        VM.prank(ORGANIZATION);
        VM.expectRevert(LogisticsCredits.UnauthorizedIssuer.selector);
        credits.reward(CONTRIBUTOR, 1 ether, REFERENCE);

        credits.setIssuer(ORGANIZATION, true);
        VM.prank(ORGANIZATION);
        credits.reward(CONTRIBUTOR, 1 ether, REFERENCE);
        require(credits.balanceOf(CONTRIBUTOR) == 1 ether, "missing reward");

        VM.prank(ORGANIZATION);
        VM.expectRevert(LogisticsCredits.AlreadyRewarded.selector);
        credits.reward(CONTRIBUTOR, 1 ether, REFERENCE);

        credits.setIssuer(ORGANIZATION, false);
        VM.prank(ORGANIZATION);
        VM.expectRevert(LogisticsCredits.UnauthorizedIssuer.selector);
        credits.reward(CONTRIBUTOR, 1 ether, "gate-report-2");
    }

    function testTransferAndAllowanceFundReferenceSpecificRedemption() public {
        credits.reward(CONTRIBUTOR, 3 ether, REFERENCE);
        VM.prank(CONTRIBUTOR);
        credits.transfer(PARTNER, 1 ether);
        VM.prank(CONTRIBUTOR);
        credits.approve(PARTNER, 1 ether);
        VM.prank(PARTNER);
        credits.transferFrom(CONTRIBUTOR, PARTNER, 1 ether);

        VM.prank(PARTNER);
        credits.redeem(LogisticsCredits.Entitlement.TrackingAccess, REFERENCE);
        require(credits.balanceOf(PARTNER) == 1 ether && credits.totalSupply() == 2 ether, "wrong burn");
        require(credits.entitlements(PARTNER, REFERENCE) == LogisticsCredits.Entitlement.TrackingAccess, "missing right");
        require(credits.entitlements(CONTRIBUTOR, REFERENCE) == LogisticsCredits.Entitlement.None, "right leaked");

        VM.prank(PARTNER);
        VM.expectRevert(LogisticsCredits.AlreadyRedeemed.selector);
        credits.redeem(LogisticsCredits.Entitlement.LogisticsAuthorization, REFERENCE);
        require(credits.balanceOf(PARTNER) == 1 ether, "duplicate redemption burned credits");

        VM.prank(CONTRIBUTOR);
        credits.redeem(LogisticsCredits.Entitlement.LogisticsAuthorization, REFERENCE);
        require(
            credits.entitlements(CONTRIBUTOR, REFERENCE) == LogisticsCredits.Entitlement.LogisticsAuthorization,
            "missing logistics entitlement"
        );
    }
}
