// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {HamPotFeeder} from "../src/HamPotFeeder.sol";
import {MockInbox, PotSink, Refuser} from "./HamPowerUps.t.sol";

contract HamPotFeederTest is Test {
    HamPotFeeder f;
    address owner = makeAddr("owner");
    address minter = makeAddr("minter");
    address backers = makeAddr("backers");
    address vault = makeAddr("buyback");
    address refund = makeAddr("refund");

    function setUp() public {
        vm.warp(20_440 days); // December 2026
        f = new HamPotFeeder(owner);
        vm.deal(minter, 10 ether);
    }

    function _pay(uint256 amount) internal {
        vm.prank(minter);
        (bool ok,) = address(f).call{value: amount}("");
        assertTrue(ok);
    }

    function _route() internal returns (MockInbox inbox, PotSink game) {
        inbox = new MockInbox();
        game = new PotSink();
        vm.prank(owner);
        f.setPotRoute(address(inbox), address(game), refund, 0.003 ether);
    }

    /// @notice A SeaDrop payout is a plain ETH send; it lands even with only a transfer's 2,300 gas.
    function test_receivingNeedsNoGas() public {
        vm.prank(minter);
        payable(address(f)).transfer(0.00135 ether);
        assertEq(f.unsplit(), 0.00135 ether);
    }

    function test_splits10_10_80() public {
        _pay(1 ether);
        f.split();
        assertEq(f.backersOwed(), 0.1 ether);
        assertEq(f.buybackOwed(), 0.1 ether);
        assertEq(f.potOwed(), 0.8 ether);
        assertEq(f.unsplit(), 0);
        f.split(); // nothing new: no double count
        assertEq(f.potOwed(), 0.8 ether);
    }

    function test_afterTheBackersEndTheirShareGoesToThePot() public {
        vm.warp(f.BACKERS_END());
        _pay(1 ether);
        f.split();
        assertEq(f.backersOwed(), 0);
        assertEq(f.potOwed(), 0.9 ether);
    }

    function test_paySharesSendsBothTenPercents() public {
        _pay(1 ether);
        f.payShares(); // no addresses yet: stays here
        assertEq(f.backersOwed(), 0.1 ether);
        vm.prank(owner);
        f.setPayees(backers, vault);
        vm.prank(minter); // anyone
        f.payShares();
        assertEq(backers.balance, 0.1 ether);
        assertEq(vault.balance, 0.1 ether);
        assertEq(address(f).balance, 0.8 ether);
    }

    function test_aPayeeThatRefusesDoesntBlockTheOther() public {
        _pay(1 ether);
        address r = address(new Refuser());
        vm.prank(owner);
        f.setPayees(r, vault);
        f.payShares();
        assertEq(vault.balance, 0.1 ether);
        assertEq(f.backersOwed(), 0.1 ether);
    }

    function test_sendToPotBridgesToFundToday() public {
        (MockInbox inbox, PotSink game) = _route();
        _pay(0.05 ether);
        uint256 fee = 0.0001 ether + 150_000 * 0.05 gwei;
        vm.prank(minter); // anyone
        f.sendToPot(0.0001 ether, 150_000, 0.05 gwei);
        assertEq(inbox.paid(), 0.04 ether);
        assertEq(inbox.to(), address(game));
        assertEq(inbox.refund(), refund);
        assertEq(game.funded(), 0.04 ether - fee);
        assertEq(f.potOwed(), 0);
        assertEq(address(f).balance, 0.01 ether, "the two 10% shares stay for payShares");
    }

    function test_sendToPotLimits() public {
        _pay(1 ether);
        vm.expectRevert(HamPotFeeder.NoRoute.selector);
        f.sendToPot(0.0001 ether, 150_000, 0.05 gwei);
        _route();
        vm.expectRevert(HamPotFeeder.BadBridgeFee.selector);
        f.sendToPot(0.003 ether, 150_000, 1 gwei);
        vm.expectRevert(HamPotFeeder.BadBridgeFee.selector);
        f.sendToPot(0.0001 ether, 50_000, 0.05 gwei);
    }

    function test_crumbsWait() public {
        _route();
        _pay(0.0001 ether);
        vm.expectRevert(HamPotFeeder.TooLittle.selector);
        f.sendToPot(0.0001 ether, 150_000, 0.05 gwei);
    }

    function test_onlyOwnerSetsRoutes() public {
        vm.expectRevert(HamPotFeeder.NotOwner.selector);
        f.setPayees(minter, minter);
        vm.expectRevert(HamPotFeeder.NotOwner.selector);
        f.setPotRoute(minter, minter, minter, 1 ether);
    }
}
