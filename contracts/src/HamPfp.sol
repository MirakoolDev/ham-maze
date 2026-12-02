// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {ERC721SeaDrop} from "seadrop/ERC721SeaDrop.sol";
import {ERC721ContractMetadata, ISeaDropTokenContractMetadata} from "seadrop/ERC721ContractMetadata.sol";

/// @title HAM PFP (Ethereum)
/// @notice The 1,024-piece HAM PFP: Blender polaroids of the runner. It lives on Ethereum and mints on
/// OpenSea: it is an ERC721SeaDrop, OpenSea's own drop contract (SeaDrop v1), so the mint page, price,
/// wallet cap, dates and payout are all set in OpenSea Studio, and the mint money goes straight to the
/// payout address set there (OpenSea takes its fee on the way). IDs run 1 to 1,024, in order.
///
/// Each PFP has twelve one-byte trait slots (the trait list uses as many as it has traits; the rest are 0); the trait list (design/pfp/traits.json) says what each slot
/// and value means. Some are only looks; some the game uses (the skin she wears, the gun on her back, her
/// perk). The game, which runs on Robinhood Chain, never reads this contract itself: the referee reads
/// `holdingsOf` here when it signs a run, and signs the holder's perks into it. So perks follow whoever
/// holds the PFP on Ethereum, with no bridging.
///
/// Fair reveal, one PFP at a time: the trait table (12 bytes per PFP, 12,288 in all) is fixed by `traitsHash`,
/// a hash published at deploy, and must be uploaded and sealed before anyone can mint, so it can't be edited
/// after. The 1,024 rows are a deck. Each mint writes down a block a few blocks ahead (`drawBlockOf`); once
/// that block exists, anyone (our reveal bot, in practice) calls `reveal`, and its hash draws the PFP's row
/// from the rows still in the deck. Nobody knows that hash when they mint, so nobody can mint knowing what
/// they get, and the deck keeps exactly the rarities in the table. PFPs are revealed in mint order, so the
/// order of reveal calls can't change who gets what.
///
/// Metadata: `placeholderURI` is every PFP's URI until it is revealed. The base URI is the metadata folder
/// ("ipfs://<CID>/", one JSON per row): a revealed PFP is <CID>/<row>.json.
contract HamPfp is ERC721SeaDrop {
    uint256 public constant SUPPLY = 1024;
    uint256 public constant ROW = 12; // trait slots per PFP, one byte each
    uint256 public constant REVEAL_WAIT = 5; // blocks between a mint and the block whose hash draws its row

    /// keccak256 of the full 12,288-byte trait table, fixed at deploy.
    bytes32 public immutable traitsHash;

    address[] internal _traitChunks; // the uploaded table, stored as contract code
    uint256 public traitsUploaded; // bytes uploaded so far
    bool public traitsSealed; // the table is complete and matches traitsHash: minting is open

    /// One mint call: `count` PFPs from `first`, drawn by the hash of `drawBlock`.
    struct Batch {
        uint32 first;
        uint32 count;
        uint64 drawBlock;
    }

    Batch[] internal _batches;
    uint256 public nextBatch; // first batch not fully revealed
    uint256 public revealedCount; // PFP #1 to #revealedCount are revealed
    mapping(uint256 => uint256) internal _deck; // deck slot -> row + 1 (0 = the slot still holds its own row)
    mapping(uint256 => uint256) internal _rowPlus1; // token -> row + 1 (0 = not revealed)
    string public placeholderURI;

    event TraitsUploaded(uint256 bytesSoFar);
    event TraitsSealed();
    event Revealed(uint256 indexed tokenId, uint256 row);
    event Redrawn(uint256 batch, uint256 drawBlock);
    event PlaceholderURIUpdated(string uri);

    error NoSuchToken();
    error TraitsFull();
    error TraitsIncomplete();
    error TraitsMismatch();
    error TraitsAreSealed();
    error TraitsNotSealed();
    error NotRevealed();
    error NothingToReveal();

    /// @param allowedSeaDrop OpenSea's SeaDrop: [0x00005EA00Ac477B1030CE78506496e8C2dE24bf5] on Ethereum.
    constructor(string memory name_, string memory symbol_, address[] memory allowedSeaDrop, bytes32 traitsHash_)
        ERC721SeaDrop(name_, symbol_, allowedSeaDrop)
    {
        traitsHash = traitsHash_;
        setMaxSupply(SUPPLY);
    }

    // ── supply ───────────────────────────────────────────────────────────────────
    /// @notice Never above 1,024. Lower it to the number minted to end the mint early (SeaDrop refuses
    /// anything below that); rows never drawn just stay in the deck.
    function setMaxSupply(uint256 newMaxSupply) public override(ERC721ContractMetadata, ISeaDropTokenContractMetadata) {
        if (newMaxSupply > SUPPLY) revert MintQuantityExceedsMaxSupply(newMaxSupply, SUPPLY);
        super.setMaxSupply(newMaxSupply);
    }

    /// @notice True once no more can be minted: sold out, or the max supply was lowered to what was minted.
    function mintOver() public view returns (bool) {
        return _totalMinted() == maxSupply();
    }

    // ── traits ───────────────────────────────────────────────────────────────────
    /// @notice Append part of the trait table (any size up to ~24 KB per call). Must add up to exactly
    /// SUPPLY * ROW bytes, matching `traitsHash`, before `sealTraits`.
    function uploadTraits(bytes calldata part) external onlyOwner {
        if (traitsSealed) revert TraitsAreSealed();
        if (traitsUploaded + part.length > SUPPLY * ROW) revert TraitsFull();
        _traitChunks.push(_store(part));
        traitsUploaded += part.length;
        emit TraitsUploaded(traitsUploaded);
    }

    /// @notice Start over if a part went up wrong. Only before sealing.
    function clearTraits() external onlyOwner {
        if (traitsSealed) revert TraitsAreSealed();
        delete _traitChunks;
        traitsUploaded = 0;
        emit TraitsUploaded(0);
    }

    /// @notice Checks the whole table against `traitsHash` and locks it for good. Minting only works after this.
    function sealTraits() external onlyOwner {
        if (traitsSealed) revert TraitsAreSealed();
        if (traitsUploaded != SUPPLY * ROW) revert TraitsIncomplete();
        if (keccak256(_table()) != traitsHash) revert TraitsMismatch();
        traitsSealed = true;
        emit TraitsSealed();
    }

    // ── reveal ───────────────────────────────────────────────────────────────────
    /// @notice Reveal up to `max` PFPs, in mint order, whose draw block has passed. Anyone can call it.
    /// A batch whose block hash aged out (more than 256 blocks) gets a new draw block instead, and it and
    /// everything after it wait for that.
    /// @return done how many were revealed
    function reveal(uint256 max) external returns (uint256 done) {
        uint256 b = nextBatch;
        uint256 r = revealedCount;
        bool redrawn;
        while (done < max && b < _batches.length) {
            Batch memory batch = _batches[b];
            if (block.number <= batch.drawBlock) break;
            bytes32 h = blockhash(batch.drawBlock);
            if (h == bytes32(0)) {
                // aged out: draw from a block nobody knows yet
                uint64 next = uint64(block.number + REVEAL_WAIT);
                _batches[b].drawBlock = next;
                emit Redrawn(b, next);
                redrawn = true;
                break;
            }
            uint256 end = uint256(batch.first) + batch.count; // one past the batch's last id
            uint256 id = r + 1;
            while (id < end && done < max) {
                uint256 left = SUPPLY - r; // rows still in the deck
                uint256 j = uint256(keccak256(abi.encode(h, id))) % left;
                uint256 row = _slot(j);
                _deck[j] = _slot(left - 1) + 1; // the last slot moves into the one drawn
                _rowPlus1[id] = row + 1;
                emit Revealed(id, row);
                ++r;
                ++id;
                ++done;
            }
            if (id == end) ++b;
        }
        if (done == 0 && !redrawn) revert NothingToReveal();
        nextBatch = b;
        if (done != 0) {
            emit BatchMetadataUpdate(revealedCount + 1, r);
            revealedCount = r;
        }
    }

    /// @notice How many minted PFPs can be revealed right now (their draw block has passed and its hash
    /// is still readable). For the reveal bot.
    function revealable() external view returns (uint256 n) {
        uint256 r = revealedCount;
        for (uint256 b = nextBatch; b < _batches.length; ++b) {
            Batch memory batch = _batches[b];
            if (block.number <= batch.drawBlock || blockhash(batch.drawBlock) == bytes32(0)) break;
            uint256 last = uint256(batch.first) + batch.count - 1;
            n += last - r;
            r = last;
        }
    }

    /// @notice The block whose hash draws this PFP's row.
    function drawBlockOf(uint256 tokenId) external view returns (uint256) {
        if (!_exists(tokenId)) revert NoSuchToken();
        for (uint256 b = _batches.length; b > 0; --b) {
            Batch memory batch = _batches[b - 1];
            if (tokenId >= batch.first) return batch.drawBlock;
        }
        revert NoSuchToken();
    }

    /// @notice Whether this PFP has its row yet.
    function isRevealed(uint256 tokenId) public view returns (bool) {
        return _rowPlus1[tokenId] != 0;
    }

    /// @notice Which row of the trait table (and which render) a PFP is.
    function rowOf(uint256 tokenId) public view returns (uint256) {
        if (!_exists(tokenId)) revert NoSuchToken();
        uint256 p = _rowPlus1[tokenId];
        if (p == 0) revert NotRevealed();
        return p - 1;
    }

    /// @notice A PFP's twelve trait slots as value ids (the trait list says what each means). All zero
    /// until it is revealed.
    function traitsOf(uint256 tokenId) public view returns (bytes12 traits) {
        if (!_exists(tokenId)) revert NoSuchToken();
        uint256 p = _rowPlus1[tokenId];
        if (p == 0) return bytes12(0);
        return bytes12(_slice((p - 1) * ROW, ROW));
    }

    /// @notice What a wallet holds, with traits, in one call: for the referee and the game client.
    /// Walks every minted ID, so call it off chain.
    function holdingsOf(address holder) external view returns (uint256[] memory ids, bytes memory traits) {
        uint256 n = balanceOf(holder);
        ids = new uint256[](n);
        traits = new bytes(n * ROW);
        uint256 found;
        uint256 last = _nextTokenId();
        for (uint256 id = 1; id < last && found < n; ++id) {
            if (ownerOf(id) != holder) continue;
            ids[found] = id;
            bytes12 t = traitsOf(id);
            for (uint256 j; j < ROW; ++j) traits[found * ROW + j] = t[j];
            ++found;
        }
    }

    // ── metadata ─────────────────────────────────────────────────────────────────
    /// @notice The URI every PFP shows until it is revealed (one JSON with the sealed polaroid).
    function setPlaceholderURI(string calldata uri) external onlyOwner {
        placeholderURI = uri;
        emit PlaceholderURIUpdated(uri);
        if (_totalMinted() != 0) emit BatchMetadataUpdate(1, _totalMinted());
    }

    /// Unrevealed (or no base URI yet): the placeholder. Revealed: base URI + row + ".json".
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        if (!_exists(tokenId)) revert URIQueryForNonexistentToken();
        uint256 p = _rowPlus1[tokenId];
        string memory base = _baseURI();
        if (p == 0 || bytes(base).length == 0) return placeholderURI;
        return string.concat(base, _toString(p - 1), ".json");
    }

    // ── internals ────────────────────────────────────────────────────────────────
    /// Every mint is written down with its draw block. Nothing mints before the table is sealed.
    function _beforeTokenTransfers(address from, address to, uint256 startTokenId, uint256 quantity)
        internal
        override
    {
        if (from == address(0)) {
            if (!traitsSealed) revert TraitsNotSealed();
            _batches.push(Batch(uint32(startTokenId), uint32(quantity), uint64(block.number + REVEAL_WAIT)));
        }
        super._beforeTokenTransfers(from, to, startTokenId, quantity);
    }

    /// The row in deck slot `j`.
    function _slot(uint256 j) internal view returns (uint256) {
        uint256 v = _deck[j];
        return v == 0 ? j : v - 1;
    }

    function _table() internal view returns (bytes memory out) {
        for (uint256 i; i < _traitChunks.length; ++i) out = bytes.concat(out, _load(_traitChunks[i]));
    }

    /// Reads `len` bytes at `at` across the stored chunks.
    function _slice(uint256 at, uint256 len) internal view returns (bytes memory out) {
        out = new bytes(len);
        uint256 got;
        uint256 base;
        for (uint256 i; i < _traitChunks.length && got < len; ++i) {
            address ptr = _traitChunks[i];
            uint256 size = ptr.code.length - 1;
            if (at + got < base + size) {
                uint256 from = at + got - base;
                uint256 n = size - from;
                if (n > len - got) n = len - got;
                bytes memory part = new bytes(n);
                assembly {
                    extcodecopy(ptr, add(part, 32), add(from, 1), n)
                }
                for (uint256 j; j < n; ++j) out[got + j] = part[j];
                got += n;
            }
            base += size;
        }
    }

    /// Stores `data` as the code of a new contract (prefixed with STOP so it can never run).
    function _store(bytes calldata data) internal returns (address ptr) {
        if (data.length == 0 || data.length > 24575) revert TraitsFull();
        bytes memory init = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df300", data);
        assembly {
            ptr := create(0, add(init, 32), mload(init))
        }
        if (ptr == address(0)) revert TraitsFull();
    }

    function _load(address ptr) internal view returns (bytes memory data) {
        uint256 size = ptr.code.length - 1;
        data = new bytes(size);
        assembly {
            extcodecopy(ptr, add(data, 32), 1, size)
        }
    }
}
