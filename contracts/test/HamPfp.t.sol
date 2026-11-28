// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {HamPfp} from "../src/HamPfp.sol";

contract Escrow {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}

contract HamPfpTest is Test {
    HamPfp pfp;
    address owner = makeAddr("owner");
    address artist = makeAddr("artist");
    address alice = makeAddr("alice");
    bytes table;

    function setUp() public {
        table = new bytes(8192);
        for (uint256 i; i < 1024; ++i) {
            for (uint256 j; j < 8; ++j) table[i * 8 + j] = bytes1(uint8((i * (j + 3) + j) % 251));
        }
        pfp = new HamPfp("HAM", "HAM", owner, artist, keccak256(table), "ipfs://sealed.json");
    }

    function _upload() internal {
        vm.startPrank(owner);
        pfp.uploadTraits(_part(0, 5002));
        pfp.uploadTraits(_part(5002, 3190));
        vm.stopPrank();
    }

    function _part(uint256 from, uint256 n) internal view returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; ++i) out[i] = table[from + i];
    }

    function _reveal() internal {
        _upload();
        vm.prank(owner);
        pfp.requestReveal();
        vm.roll(block.number + 6);
        pfp.reveal();
    }

    function test_allThousandStartWithTheMinterInOrder() public view {
        assertEq(pfp.totalSupply(), 1024);
        assertEq(pfp.balanceOf(artist), 1024);
        assertEq(pfp.ownerOf(1), artist);
        assertEq(pfp.ownerOf(1024), artist);
    }

    function test_noTokenZeroOrPastTheEnd() public {
        vm.expectRevert(HamPfp.NoSuchToken.selector);
        pfp.ownerOf(0);
        vm.expectRevert(HamPfp.NoSuchToken.selector);
        pfp.ownerOf(1025);
    }

    function test_depositIntoEscrowAndTrade() public {
        Escrow esc = new Escrow();
        vm.prank(artist);
        pfp.setApprovalForAll(address(esc), true);
        vm.prank(address(esc));
        pfp.safeTransferFrom(artist, address(esc), 5);
        assertEq(pfp.ownerOf(5), address(esc));
        assertEq(pfp.balanceOf(artist), 1023);
        vm.prank(address(esc));
        pfp.transferFrom(address(esc), alice, 5);
        assertEq(pfp.ownerOf(5), alice);
        vm.prank(alice);
        vm.expectRevert(HamPfp.NotTokenOwner.selector);
        pfp.transferFrom(artist, alice, 5);
    }

    function test_traitsAreHiddenUntilReveal() public {
        _upload();
        assertEq(pfp.traitsOf(1), bytes8(0));
        assertEq(pfp.tokenURI(1), "ipfs://sealed.json");
    }

    function test_revealUsesTheCommittedTableWithAnOffset() public {
        _reveal();
        uint256 off = pfp.offset();
        for (uint256 id = 1; id <= 1024; id += 37) {
            uint256 row = (id - 1 + off) % 1024;
            assertEq(pfp.rowOf(id), row);
            assertEq(pfp.traitsOf(id), bytes8(_part(row * 8, 8)));
        }
        // a row that straddles the two uploaded parts (bytes 5000..5007 = row 625)
        uint256 straddle = (625 + 1024 - off) % 1024 + 1;
        assertEq(pfp.traitsOf(straddle), bytes8(_part(5000, 8)));
    }

    function test_revealRefusesAnEditedTable() public {
        vm.startPrank(owner);
        bytes memory bad = _part(0, 8192);
        bad[0] = 0x09;
        pfp.uploadTraits(bad);
        pfp.requestReveal();
        vm.stopPrank();
        vm.roll(block.number + 6);
        vm.expectRevert(HamPfp.TraitsMismatch.selector);
        pfp.reveal();
    }

    function test_revealWaitsForTheRequestedBlock() public {
        _upload();
        vm.expectRevert(HamPfp.NotRequested.selector);
        pfp.reveal();
        vm.prank(owner);
        pfp.requestReveal();
        vm.expectRevert(HamPfp.TooEarly.selector);
        pfp.reveal();
        vm.prank(owner);
        vm.expectRevert(HamPfp.TooEarly.selector);
        pfp.requestReveal(); // can't re-roll while the first block is still live
    }

    function test_tableIsFrozenAfterReveal() public {
        _reveal();
        vm.startPrank(owner);
        vm.expectRevert(HamPfp.AlreadyRevealed.selector);
        pfp.clearTraits();
        vm.expectRevert(HamPfp.AlreadyRevealed.selector);
        pfp.uploadTraits(hex"00");
        vm.stopPrank();
    }

    function test_metadataAfterRevealAndLock() public {
        _reveal();
        vm.startPrank(owner);
        pfp.setBaseURI("ipfs://cid/");
        assertEq(pfp.tokenURI(42), "ipfs://cid/42.json");
        pfp.lockMetadata();
        vm.expectRevert(HamPfp.Locked.selector);
        pfp.setBaseURI("ipfs://other/");
        vm.stopPrank();
    }

    function test_holdingsOfListsIdsWithTraits() public {
        _reveal();
        vm.startPrank(artist);
        pfp.transferFrom(artist, alice, 3);
        pfp.transferFrom(artist, alice, 900);
        vm.stopPrank();
        (uint256[] memory ids, bytes memory traits) = pfp.holdingsOf(alice);
        assertEq(ids.length, 2);
        assertEq(ids[0], 3);
        assertEq(ids[1], 900);
        assertEq(traits.length, 16);
        assertEq(traits[8], pfp.traitsOf(900)[0]);
    }

    function test_royaltyCapped() public {
        vm.startPrank(owner);
        vm.expectRevert(HamPfp.RoyaltyTooHigh.selector);
        pfp.setRoyalty(owner, 1001);
        pfp.setRoyalty(owner, 500);
        vm.stopPrank();
        (address to, uint256 amt) = pfp.royaltyInfo(1, 1 ether);
        assertEq(to, owner);
        assertEq(amt, 0.05 ether);
        assertTrue(pfp.supportsInterface(0x2a55205a));
    }

    function test_onlyOwnerAdmin() public {
        vm.prank(alice);
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.uploadTraits(hex"00");
        vm.prank(alice);
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.requestReveal();
    }
}
