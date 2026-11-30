// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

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
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    uint256 constant PRICE = 0.0008 ether; // about $2
    bytes table;

    function setUp() public {
        table = new bytes(8192);
        for (uint256 i; i < 1024; ++i) {
            for (uint256 j; j < 8; ++j) table[i * 8 + j] = bytes1(uint8((i * (j + 3) + j) % 251));
        }
        pfp = new HamPfp("HAM", "HAM", owner, keccak256(table), "ipfs://sealed.json", PRICE, 10);
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
    }

    function _open() internal {
        vm.prank(owner);
        pfp.setMint(PRICE, 10, true);
    }

    function _mintAll() internal {
        vm.prank(owner);
        pfp.ownerMint(owner, 1024);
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

    function test_mintGivesTheNextIdsInOrder() public {
        _open();
        vm.prank(alice);
        pfp.mint{value: PRICE * 3}(3);
        vm.prank(bob);
        pfp.mint{value: PRICE}(1);
        assertEq(pfp.totalSupply(), 4);
        assertEq(pfp.ownerOf(1), alice);
        assertEq(pfp.ownerOf(3), alice);
        assertEq(pfp.ownerOf(4), bob);
        assertEq(pfp.balanceOf(alice), 3);
        assertEq(address(pfp).balance, PRICE * 4);
    }

    function test_mintRules() public {
        vm.prank(alice);
        vm.expectRevert(HamPfp.MintClosed.selector);
        pfp.mint{value: PRICE}(1); // not open yet
        _open();
        vm.startPrank(alice);
        vm.expectRevert(HamPfp.WrongPrice.selector);
        pfp.mint{value: PRICE - 1}(1);
        vm.expectRevert(HamPfp.WrongPrice.selector);
        pfp.mint{value: PRICE * 2}(1); // no overpaying
        vm.expectRevert(HamPfp.WrongPrice.selector);
        pfp.mint{value: 0}(0);
        pfp.mint{value: PRICE * 10}(10);
        vm.expectRevert(HamPfp.WalletCap.selector);
        pfp.mint{value: PRICE}(1);
        vm.stopPrank();
    }

    function test_noTokenZeroOrUnminted() public {
        _open();
        vm.prank(alice);
        pfp.mint{value: PRICE}(1);
        vm.expectRevert(HamPfp.NoSuchToken.selector);
        pfp.ownerOf(0);
        vm.expectRevert(HamPfp.NoSuchToken.selector);
        pfp.ownerOf(2);
        vm.expectRevert(HamPfp.NoSuchToken.selector);
        pfp.tokenURI(2);
    }

    function test_soldOutAt1024AndEndsTheMint() public {
        vm.prank(owner);
        pfp.ownerMint(owner, 1020);
        _open();
        vm.prank(alice);
        vm.expectRevert(HamPfp.SoldOut.selector);
        pfp.mint{value: PRICE * 5}(5);
        vm.prank(owner);
        pfp.ownerMint(bob, 4);
        assertTrue(pfp.mintEnded());
        assertEq(pfp.totalSupply(), 1024);
        vm.prank(alice);
        vm.expectRevert(HamPfp.MintClosed.selector);
        pfp.mint{value: PRICE}(1);
    }

    function test_revealWaitsForTheMintToEnd() public {
        _open();
        vm.prank(alice);
        pfp.mint{value: PRICE}(1);
        _upload();
        vm.prank(owner);
        vm.expectRevert(HamPfp.MintNotOver.selector);
        pfp.requestReveal();
        vm.prank(owner);
        pfp.endMint(); // ended early: the collection is what was minted
        vm.prank(owner);
        pfp.requestReveal();
        vm.roll(block.number + 6);
        pfp.reveal();
        assertTrue(pfp.revealed());
        vm.prank(owner);
        vm.expectRevert(HamPfp.MintClosed.selector);
        pfp.ownerMint(owner, 1);
    }

    function test_withdrawSendsTheMintMoney() public {
        _open();
        vm.prank(alice);
        pfp.mint{value: PRICE * 5}(5);
        address payable to = payable(makeAddr("treasury"));
        vm.prank(alice);
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.withdraw(to);
        vm.prank(owner);
        pfp.withdraw(to);
        assertEq(to.balance, PRICE * 5);
        assertEq(address(pfp).balance, 0);
    }

    function test_tradeThroughAMarket() public {
        _open();
        vm.prank(alice);
        pfp.mint{value: PRICE * 5}(5);
        Market m = new Market();
        vm.prank(alice);
        pfp.setApprovalForAll(address(m), true);
        vm.prank(address(m));
        pfp.safeTransferFrom(alice, address(m), 5);
        assertEq(pfp.ownerOf(5), address(m));
        assertEq(pfp.balanceOf(alice), 4);
        vm.prank(address(m));
        pfp.transferFrom(address(m), bob, 5);
        assertEq(pfp.ownerOf(5), bob);
        vm.prank(bob);
        vm.expectRevert(HamPfp.NotTokenOwner.selector);
        pfp.transferFrom(alice, bob, 5);
    }

    function test_traitsAreHiddenUntilReveal() public {
        _mintAll();
        _upload();
        assertEq(pfp.traitsOf(1), bytes8(0));
        assertEq(pfp.tokenURI(1), "ipfs://sealed.json");
    }

    function test_revealUsesTheCommittedTableWithAnOffset() public {
        _mintAll();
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
        _mintAll();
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

    function test_metadataAfterRevealAndLock() public {
        _mintAll();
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
        _mintAll();
        _reveal();
        vm.startPrank(owner);
        pfp.transferFrom(owner, alice, 3);
        pfp.transferFrom(owner, alice, 900);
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
        vm.startPrank(alice);
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.uploadTraits(hex"00");
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.requestReveal();
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.setMint(0, 1000, true);
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.ownerMint(alice, 1);
        vm.expectRevert(HamPfp.NotOwner.selector);
        pfp.endMint();
        vm.stopPrank();
    }
}
