// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {HamPfp} from "../src/HamPfp.sol";

contract Market {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}

contract HamPfpTest is Test {
    HamPfp pfp;
    address owner = makeAddr("owner");
    address seaDrop = makeAddr("seaDrop"); // stands in for OpenSea's SeaDrop, the only minter
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    bytes table;

    function setUp() public {
        table = new bytes(12288);
        for (uint256 i; i < 1024; ++i) {
            for (uint256 j; j < 12; ++j) table[i * 12 + j] = bytes1(uint8((i * (j + 3) + j) % 251));
        }
        address[] memory allowed = new address[](1);
        allowed[0] = seaDrop;
        vm.prank(owner);
        pfp = new HamPfp("HAM", "HAM", allowed, keccak256(table));
    }

    function _mint(address to, uint256 qty) internal {
        vm.prank(seaDrop);
        pfp.mintSeaDrop(to, qty);
    }

    function _mintAll() internal {
        for (uint256 i; i < 1024; i += 128) _mint(i < 512 ? alice : bob, 128);
    }

    function _upload() internal {
        vm.startPrank(owner);
        pfp.uploadTraits(_part(0, 5002));
        pfp.uploadTraits(_part(5002, 7286));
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

    function test_setup() public view {
        assertEq(pfp.owner(), owner);
        assertEq(pfp.maxSupply(), 1024);
        assertEq(pfp.totalSupply(), 0);
        assertTrue(pfp.supportsInterface(0x80ac58cd)); // ERC-721
        assertTrue(pfp.supportsInterface(0x2a55205a)); // ERC-2981
    }

    function test_onlySeaDropMints_inOrderFromOne() public {
        vm.prank(alice);
        vm.expectRevert();
        pfp.mintSeaDrop(alice, 1);
        _mint(alice, 3);
        _mint(bob, 1);
        assertEq(pfp.totalSupply(), 4);
        assertEq(pfp.ownerOf(1), alice);
        assertEq(pfp.ownerOf(3), alice);
        assertEq(pfp.ownerOf(4), bob);
        (uint256 aliceMinted, uint256 total, uint256 max) = pfp.getMintStats(alice);
        assertEq(aliceMinted, 3);
        assertEq(total, 4);
        assertEq(max, 1024);
    }

    function test_neverPast1024() public {
        _mintAll();
        assertTrue(pfp.mintOver());
        vm.prank(seaDrop);
        vm.expectRevert();
        pfp.mintSeaDrop(alice, 1);
        vm.prank(owner);
        vm.expectRevert();
        pfp.setMaxSupply(1025);
    }

    function test_revealWaitsForTheMintToEnd() public {
        _mint(alice, 10);
        _upload();
        vm.prank(owner);
        vm.expectRevert(HamPfp.MintNotOver.selector);
        pfp.requestReveal();
        vm.prank(owner);
        pfp.setMaxSupply(10); // end the mint early at what was minted
        assertTrue(pfp.mintOver());
        vm.prank(owner);
        pfp.requestReveal();
        vm.prank(owner);
        vm.expectRevert(HamPfp.SupplyLocked.selector);
        pfp.setMaxSupply(20); // no reopening once the reveal is on its way
        vm.roll(block.number + 6);
        pfp.reveal();
        assertTrue(pfp.revealed());
        uint256 off = pfp.offset();
        assertEq(pfp.traitsOf(7), bytes12(_part(((6 + off) % 1024) * 12, 12)));
    }

    function test_traitsAreHiddenUntilReveal() public {
        _mintAll();
        _upload();
        vm.prank(owner);
        pfp.setBaseURI("ipfs://sealed.json");
        assertEq(pfp.traitsOf(1), bytes12(0));
        assertEq(pfp.tokenURI(1), "ipfs://sealed.json");
    }

    function test_revealUsesTheCommittedTableWithAnOffset() public {
        _mintAll();
        _reveal();
        uint256 off = pfp.offset();
        for (uint256 id = 1; id <= 1024; id += 37) {
            uint256 row = (id - 1 + off) % 1024;
            assertEq(pfp.rowOf(id), row);
            assertEq(pfp.traitsOf(id), bytes12(_part(row * 12, 12)));
        }
        // a row that straddles the two uploaded parts (bytes 4992..5003 = row 416)
        uint256 straddle = (416 + 1024 - off) % 1024 + 1;
        assertEq(pfp.traitsOf(straddle), bytes12(_part(4992, 12)));
    }

    function test_revealRefusesAnEditedTable() public {
        _mintAll();
        vm.startPrank(owner);
        bytes memory bad = _part(0, 12288);
        bad[0] = 0x09;
        pfp.uploadTraits(bad);
        pfp.requestReveal();
        vm.stopPrank();
        vm.roll(block.number + 6);
        vm.expectRevert(HamPfp.TraitsMismatch.selector);
        pfp.reveal();
    }

    function test_revealWaitsForTheRequestedBlock() public {
        _mintAll();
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
        _mintAll();
        _reveal();
        vm.startPrank(owner);
        vm.expectRevert(HamPfp.AlreadyRevealed.selector);
        pfp.clearTraits();
        vm.expectRevert(HamPfp.AlreadyRevealed.selector);
        pfp.uploadTraits(hex"00");
        vm.stopPrank();
    }

    function test_metadataAfterReveal() public {
        _mintAll();
        _reveal();
        vm.prank(owner);
        pfp.setBaseURI("ipfs://cid/");
        assertEq(pfp.tokenURI(42), "ipfs://cid/42.json");
    }

    function test_holdingsOfListsIdsWithTraits() public {
        _mintAll();
        _reveal();
        vm.startPrank(alice);
        pfp.transferFrom(alice, makeAddr("carol"), 3);
        pfp.transferFrom(alice, makeAddr("carol"), 300);
        vm.stopPrank();
        (uint256[] memory ids, bytes memory traits) = pfp.holdingsOf(makeAddr("carol"));
        assertEq(ids.length, 2);
        assertEq(ids[0], 3);
        assertEq(ids[1], 300);
        assertEq(traits.length, 24);
        assertEq(traits[12], pfp.traitsOf(300)[0]);
    }

    function test_tradeThroughAMarket() public {
        _mint(alice, 5);
        Market m = new Market();
        vm.prank(alice);
        pfp.setApprovalForAll(address(m), true);
        vm.prank(address(m));
        pfp.safeTransferFrom(alice, address(m), 5);
        assertEq(pfp.ownerOf(5), address(m));
        assertEq(pfp.balanceOf(alice), 4);
    }

    function test_onlyOwnerAdmin() public {
        vm.startPrank(alice);
        vm.expectRevert();
        pfp.uploadTraits(hex"00");
        vm.expectRevert();
        pfp.requestReveal();
        vm.expectRevert();
        pfp.setMaxSupply(10);
        vm.expectRevert();
        pfp.setBaseURI("x");
        vm.stopPrank();
    }
}
