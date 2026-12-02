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
        pfp = new HamPfp("Jordy in HAM", "JORDY", allowed, keccak256(table));
    }

    function _mint(address to, uint256 qty) internal {
        vm.prank(seaDrop);
        pfp.mintSeaDrop(to, qty);
    }

    function _upload() internal {
        vm.startPrank(owner);
        pfp.uploadTraits(_part(0, 5002));
        pfp.uploadTraits(_part(5002, 7286));
        vm.stopPrank();
    }

    function _seal() internal {
        _upload();
        vm.prank(owner);
        pfp.sealTraits();
    }

    /// mints all 1,024 over several blocks, the way a real mint goes
    function _mintAll() internal {
        for (uint256 i; i < 1024; i += 64) {
            _mint(i < 512 ? alice : bob, 64);
            vm.roll(block.number + 1);
        }
    }

    function _revealAll() internal {
        vm.roll(block.number + 6);
        while (pfp.revealedCount() < pfp.totalSupply()) pfp.reveal(200);
    }

    function _part(uint256 from, uint256 n) internal view returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; ++i) out[i] = table[from + i];
    }

    function test_setup() public view {
        assertEq(pfp.owner(), owner);
        assertEq(pfp.name(), "Jordy in HAM");
        assertEq(pfp.symbol(), "JORDY");
        assertEq(pfp.maxSupply(), 1024);
        assertEq(pfp.totalSupply(), 0);
        assertTrue(pfp.supportsInterface(0x80ac58cd)); // ERC-721
        assertTrue(pfp.supportsInterface(0x2a55205a)); // ERC-2981
    }

    // ── the table ────────────────────────────────────────────────────────────────
    function test_nothingMintsBeforeTheTableIsSealed() public {
        vm.prank(seaDrop);
        vm.expectRevert(HamPfp.TraitsNotSealed.selector);
        pfp.mintSeaDrop(alice, 1);
        _upload();
        vm.prank(seaDrop);
        vm.expectRevert(HamPfp.TraitsNotSealed.selector);
        pfp.mintSeaDrop(alice, 1); // uploaded is not enough: it has to be checked and sealed
        vm.prank(owner);
        pfp.sealTraits();
        _mint(alice, 1);
        assertEq(pfp.ownerOf(1), alice);
    }

    function test_sealRefusesAnIncompleteOrEditedTable() public {
        vm.startPrank(owner);
        pfp.uploadTraits(_part(0, 5002));
        vm.expectRevert(HamPfp.TraitsIncomplete.selector);
        pfp.sealTraits();
        pfp.clearTraits();
        bytes memory bad = _part(0, 12288);
        bad[0] = 0x09;
        pfp.uploadTraits(bad);
        vm.expectRevert(HamPfp.TraitsMismatch.selector);
        pfp.sealTraits();
        vm.expectRevert(HamPfp.TraitsFull.selector);
        pfp.uploadTraits(hex"00");
        vm.stopPrank();
    }

    function test_tableIsFrozenOnceSealed() public {
        _seal();
        vm.startPrank(owner);
        vm.expectRevert(HamPfp.TraitsAreSealed.selector);
        pfp.clearTraits();
        vm.expectRevert(HamPfp.TraitsAreSealed.selector);
        pfp.uploadTraits(hex"00");
        vm.expectRevert(HamPfp.TraitsAreSealed.selector);
        pfp.sealTraits();
        vm.stopPrank();
    }

    // ── minting ──────────────────────────────────────────────────────────────────
    function test_onlySeaDropMints_inOrderFromOne() public {
        _seal();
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
        _seal();
        _mintAll();
        assertTrue(pfp.mintOver());
        vm.prank(seaDrop);
        vm.expectRevert();
        pfp.mintSeaDrop(alice, 1);
        vm.prank(owner);
        vm.expectRevert();
        pfp.setMaxSupply(1025);
    }

    function test_endTheMintEarly() public {
        _seal();
        _mint(alice, 10);
        vm.startPrank(owner);
        vm.expectRevert();
        pfp.setMaxSupply(9); // never below what was minted
        pfp.setMaxSupply(10);
        vm.stopPrank();
        assertTrue(pfp.mintOver());
        _revealAll();
        assertEq(pfp.revealedCount(), 10);
    }

    // ── reveal ───────────────────────────────────────────────────────────────────
    function test_eachMintWaitsForItsOwnFutureBlock() public {
        _seal();
        uint256 start = block.number;
        _mint(alice, 2);
        assertEq(pfp.drawBlockOf(1), start + 5);
        assertEq(pfp.drawBlockOf(2), start + 5);
        vm.expectRevert(HamPfp.NothingToReveal.selector);
        pfp.reveal(10);
        vm.roll(start + 5); // the draw block itself: its hash isn't known yet
        vm.expectRevert(HamPfp.NothingToReveal.selector);
        pfp.reveal(10);
        assertEq(pfp.revealable(), 0);
        vm.roll(start + 6);
        assertEq(pfp.revealable(), 2);
        assertEq(pfp.reveal(10), 2);
        assertTrue(pfp.isRevealed(1));
        assertTrue(pfp.isRevealed(2));
    }

    function test_revealsInMintOrderAndStopsAtAnUnreadyBatch() public {
        _seal();
        _mint(alice, 3); // draws at +5
        vm.roll(block.number + 3);
        _mint(bob, 2); // draws at +8
        vm.roll(block.number + 3); // alice's batch is ready, bob's isn't
        assertEq(pfp.reveal(100), 3);
        assertFalse(pfp.isRevealed(4));
        vm.expectRevert(HamPfp.NothingToReveal.selector);
        pfp.reveal(100);
        vm.roll(block.number + 3);
        assertEq(pfp.reveal(1), 1); // a cap splits a batch fine
        assertEq(pfp.reveal(100), 1);
        assertEq(pfp.revealedCount(), 5);
        assertEq(pfp.nextBatch(), 2);
    }

    function test_theDeckGivesEveryRowExactlyOnce() public {
        _seal();
        _mintAll();
        _revealAll();
        bool[] memory seen = new bool[](1024);
        for (uint256 id = 1; id <= 1024; ++id) {
            uint256 row = pfp.rowOf(id);
            assertFalse(seen[row]);
            seen[row] = true;
            if (id % 41 == 0 || row == 416) {
                // row 416 straddles the two uploaded parts (bytes 4992..5003)
                assertEq(pfp.traitsOf(id), bytes12(_part(row * 12, 12)));
            }
        }
    }

    function test_howTheCallsAreSplitDoesNotChangeTheRows() public {
        _seal();
        _mintAll();
        vm.roll(block.number + 6);
        uint256 snap = vm.snapshotState();
        pfp.reveal(1024);
        uint256[] memory rows = new uint256[](1025);
        for (uint256 id = 1; id <= 1024; ++id) rows[id] = pfp.rowOf(id);
        vm.revertToState(snap);
        while (pfp.revealedCount() < 1024) pfp.reveal(7);
        for (uint256 id = 1; id <= 1024; ++id) assertEq(pfp.rowOf(id), rows[id]);
    }

    function test_aDifferentBlockHashDrawsDifferently() public {
        _seal();
        _mint(alice, 20);
        uint256 draw = pfp.drawBlockOf(1);
        vm.roll(draw + 1);
        uint256 snap = vm.snapshotState();
        vm.setBlockhash(draw, keccak256("one"));
        pfp.reveal(20);
        uint256 a = pfp.rowOf(1) ^ (pfp.rowOf(2) << 10) ^ (pfp.rowOf(3) << 20);
        vm.revertToState(snap);
        vm.setBlockhash(draw, keccak256("two"));
        pfp.reveal(20);
        uint256 b = pfp.rowOf(1) ^ (pfp.rowOf(2) << 10) ^ (pfp.rowOf(3) << 20);
        assertTrue(a != b);
    }

    function test_anAgedOutHashGetsANewFutureBlock() public {
        _seal();
        _mint(alice, 2);
        vm.roll(block.number + 4);
        _mint(bob, 1);
        vm.roll(block.number + 400); // nobody revealed for 256+ blocks
        assertEq(pfp.revealable(), 0);
        assertEq(pfp.reveal(10), 0); // no reveal, but the batch gets a new draw block
        uint256 next = block.number + 5;
        assertEq(pfp.drawBlockOf(1), next);
        assertFalse(pfp.isRevealed(1));
        vm.expectRevert(HamPfp.NothingToReveal.selector);
        pfp.reveal(10); // and it waits for that block
        vm.roll(next + 1);
        assertEq(pfp.reveal(10), 2); // bob's batch aged out too: it waits behind
        assertFalse(pfp.isRevealed(3));
        vm.expectRevert(HamPfp.NothingToReveal.selector);
        pfp.reveal(10);
        vm.roll(block.number + 6);
        assertEq(pfp.reveal(10), 1);
        assertTrue(pfp.isRevealed(3));
    }

    function test_revealCanRunInsideAMintedReceiver() public {
        // a contract minter is called back after its mint; its own draw block is still in the future
        _seal();
        Market m = new Market();
        _mint(address(m), 1);
        assertEq(pfp.ownerOf(1), address(m));
        vm.expectRevert(HamPfp.NothingToReveal.selector);
        pfp.reveal(1);
    }

    // ── views and metadata ───────────────────────────────────────────────────────
    function test_unrevealedShowsThePlaceholder() public {
        _seal();
        vm.startPrank(owner);
        pfp.setPlaceholderURI("ipfs://cover.json");
        pfp.setBaseURI("ipfs://cid/");
        vm.stopPrank();
        _mint(alice, 2);
        assertEq(pfp.traitsOf(1), bytes12(0));
        assertEq(pfp.tokenURI(1), "ipfs://cover.json");
        vm.expectRevert(HamPfp.NotRevealed.selector);
        pfp.rowOf(1);
        _revealAll();
        uint256 row = pfp.rowOf(1);
        assertEq(pfp.tokenURI(1), string.concat("ipfs://cid/", vm.toString(row), ".json"));
        assertEq(pfp.traitsOf(1), bytes12(_part(row * 12, 12)));
    }

    function test_holdingsOfListsIdsWithTraits() public {
        _seal();
        _mintAll();
        _revealAll();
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
        _seal();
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
        pfp.sealTraits();
        vm.expectRevert();
        pfp.clearTraits();
        vm.expectRevert();
        pfp.setMaxSupply(10);
        vm.expectRevert();
        pfp.setBaseURI("x");
        vm.expectRevert();
        pfp.setPlaceholderURI("x");
        vm.stopPrank();
    }

    function test_revealGas() public {
        _seal();
        _mint(alice, 10);
        vm.roll(block.number + 6);
        uint256 g = gasleft();
        pfp.reveal(10);
        emit log_named_uint("reveal gas per PFP", (g - gasleft()) / 10);
    }
}
