// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {HamBackers} from "../src/HamBackers.sol";
import {HamPotFeeder} from "../src/HamPotFeeder.sol";
import {Refuser} from "./HamPowerUps.t.sol";

/// A stand-in for the FundingWorks pass: burn and remint as FundingWorks does, ownerOf reverts once burned.
contract MockPass {
    mapping(uint256 => address) public owners;

    function mint(uint256 id, address to) external {
        owners[id] = to;
    }

    function burn(uint256 id) external {
        delete owners[id];
    }

    function ownerOf(uint256 id) external view returns (address a) {
        a = owners[id];
        require(a != address(0), "TokenDoesNotExist");
    }
}

/// A holder that burns every bit of gas it's given.
contract GasBurner {
    receive() external payable {
        while (true) {}
    }
}

contract HamBackersTest is Test {
    MockPass passNft;
    HamBackers eth; // the Ethereum copy (reads the pass)
    HamBackers rh; // the Robinhood copy (holders copied in)
    address owner = makeAddr("owner");
    address keeper = makeAddr("keeper");
    address payer = makeAddr("payer");
    address[7] who;

    function setUp() public {
        passNft = new MockPass();
        for (uint256 i; i < 7; ++i) {
            who[i] = makeAddr(string(abi.encodePacked("backer", vm.toString(i + 1))));
            passNft.mint(i + 1, who[i]);
        }
        eth = new HamBackers(7, address(passNft), owner);
        rh = new HamBackers(7, address(0), owner);
        vm.prank(owner);
        rh.setKeeper(keeper);
        vm.deal(payer, 100 ether);
    }

    function _send(HamBackers b, uint256 amount) internal {
        vm.prank(payer);
        (bool ok,) = address(b).call{value: amount}("");
        assertTrue(ok);
    }

    function _copyHolders() internal {
        uint256[] memory ids = new uint256[](7);
        address[] memory hs = new address[](7);
        for (uint256 i; i < 7; ++i) {
            ids[i] = i + 1;
            hs[i] = who[i];
        }
        vm.prank(keeper);
        rh.setHolders(ids, hs);
    }

    function test_takesATransfer() public {
        vm.prank(payer);
        payable(address(eth)).transfer(0.7 ether);
        assertEq(eth.owed(1), 0.1 ether);
    }

    function test_eachPassGetsAnEvenShare() public {
        _send(eth, 0.7 ether);
        eth.payAll();
        for (uint256 i; i < 7; ++i) assertEq(who[i].balance, 0.1 ether);
        assertEq(address(eth).balance, 0);
    }

    function test_paysTheHolderWhoeverCalls() public {
        _send(eth, 0.7 ether);
        uint256[] memory ids = new uint256[](1);
        ids[0] = 3;
        vm.prank(makeAddr("stranger"));
        eth.pay(ids);
        assertEq(who[2].balance, 0.1 ether);
        assertEq(eth.owed(3), 0);
        assertEq(eth.owed(1), 0.1 ether);
    }

    function test_laterMoneyKeepsAddingUp() public {
        _send(eth, 0.7 ether);
        uint256[] memory ids = new uint256[](1);
        ids[0] = 1;
        eth.pay(ids); // pass 1 takes its first share early
        _send(eth, 1.4 ether);
        assertEq(eth.owed(1), 0.2 ether);
        assertEq(eth.owed(2), 0.3 ether);
        eth.payAll();
        for (uint256 i; i < 7; ++i) assertEq(who[i].balance, 0.3 ether);
    }

    function test_aBurnedPassKeepsItsShareForWhoeverRemintsIt() public {
        _send(eth, 0.7 ether);
        passNft.burn(5);
        eth.payAll();
        assertEq(who[4].balance, 0);
        assertEq(eth.owed(5), 0.1 ether);
        address newcomer = makeAddr("newcomer");
        passNft.mint(5, newcomer);
        eth.payAll();
        assertEq(newcomer.balance, 0.1 ether);
    }

    function test_aRefusingHolderDoesntBlockTheOthers() public {
        Refuser r = new Refuser();
        passNft.mint(2, address(r));
        GasBurner g = new GasBurner();
        passNft.mint(4, address(g));
        _send(eth, 0.7 ether);
        eth.payAll{gas: 2_000_000}();
        assertEq(eth.owed(2), 0.1 ether);
        assertEq(eth.owed(4), 0.1 ether);
        assertEq(who[0].balance, 0.1 ether);
        assertEq(who[6].balance, 0.1 ether);
    }

    function test_robinhoodPaysOnlyCopiedHolders() public {
        _send(rh, 0.7 ether);
        rh.payAll();
        assertEq(address(rh).balance, 0.7 ether); // no holders yet: nothing leaves
        _copyHolders();
        rh.payAll();
        for (uint256 i; i < 7; ++i) assertEq(who[i].balance, 0.1 ether);
    }

    function test_onlyKeeperOrOwnerCopiesHolders() public {
        uint256[] memory ids = new uint256[](1);
        address[] memory hs = new address[](1);
        ids[0] = 1;
        hs[0] = makeAddr("thief");
        vm.prank(makeAddr("thief"));
        vm.expectRevert(HamBackers.NotKeeper.selector);
        rh.setHolders(ids, hs);
        vm.prank(owner);
        rh.setHolders(ids, hs);
        assertEq(rh.holder(1), hs[0]);
    }

    function test_ethereumCopyCantBeGivenHolders() public {
        uint256[] memory ids = new uint256[](1);
        address[] memory hs = new address[](1);
        ids[0] = 1;
        hs[0] = owner;
        vm.prank(owner);
        vm.expectRevert(HamBackers.LivePass.selector);
        eth.setHolders(ids, hs);
    }

    function test_passNumbersOutsideTheRangeEarnNothing() public {
        _send(eth, 0.7 ether);
        assertEq(eth.owed(0), 0);
        assertEq(eth.owed(8), 0);
        vm.prank(keeper);
        vm.expectRevert(HamBackers.BadPass.selector);
        uint256[] memory ids = new uint256[](1);
        address[] memory hs = new address[](1);
        ids[0] = 8;
        hs[0] = owner;
        rh.setHolders(ids, hs);
    }

    function test_passInfoListsEveryPass() public {
        _send(eth, 0.7 ether);
        (address[] memory hs, uint256[] memory o, uint256[] memory p) = eth.passInfo();
        assertEq(hs.length, 7);
        assertEq(hs[6], who[6]);
        assertEq(o[0], 0.1 ether);
        assertEq(p[0], 0);
    }

    /// The feeder's backers share lands here and is shared out.
    function test_feederPaysIntoIt() public {
        vm.warp(20_440 days);
        HamPotFeeder f = new HamPotFeeder(owner);
        vm.prank(owner);
        f.setPayees(address(eth), makeAddr("buyback"));
        _sendTo(address(f), 7 ether);
        f.payShares();
        assertEq(address(eth).balance, 0.7 ether);
        eth.payAll();
        assertEq(who[0].balance, 0.1 ether);
    }

    function _sendTo(address to, uint256 amount) internal {
        vm.prank(payer);
        (bool ok,) = to.call{value: amount}("");
        assertTrue(ok);
    }
}
