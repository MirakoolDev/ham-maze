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
/// Fair reveal: the trait table (12 bytes per PFP, 12,288 in all) is fixed before the mint by `traitsHash`,
/// a hash published at deploy, so it can't be edited after anyone mints. Which PFP gets which row is only
/// decided at reveal, by a block hash nobody knows when the reveal is requested: PFP #n gets row
/// (n - 1 + offset) % 1024, and its image is that row's render. The reveal waits until the mint is over
/// (sold out, or the owner lowered the max supply to what was minted), so nobody can mint the next ID
/// knowing what it is.
///
/// Metadata: before reveal, set the base URI to one placeholder JSON (no trailing slash): every PFP shows
/// it. After reveal, set it to the metadata folder ("ipfs://<CID>/"): PFP #n is <CID>/n.json.
contract HamPfp is ERC721SeaDrop {
    uint256 public constant SUPPLY = 1024;
    uint256 public constant ROW = 12; // trait slots per PFP, one byte each
    uint256 public constant REVEAL_WAIT = 5; // blocks between requestReveal and reveal

    /// keccak256 of the full 12,288-byte trait table, fixed at deploy.
    bytes32 public immutable traitsHash;

    address[] internal _traitChunks; // the uploaded table, stored as contract code
    uint256 public traitsUploaded; // bytes uploaded so far
    uint256 public revealBlock; // 0 = not requested
    bool public revealed;
    uint256 public offset;

    event TraitsUploaded(uint256 bytesSoFar);
    event RevealRequested(uint256 block_);
    event Revealed(uint256 offset);

    error NoSuchToken();
    error TraitsFull();
    error TraitsIncomplete();
    error TraitsMismatch();
    error AlreadyRevealed();
    error NotRequested();
    error TooEarly();
    error MintNotOver();
    error SupplyLocked();

    /// @param allowedSeaDrop OpenSea's SeaDrop: [0x00005EA00Ac477B1030CE78506496e8C2dE24bf5] on Ethereum.
    constructor(string memory name_, string memory symbol_, address[] memory allowedSeaDrop, bytes32 traitsHash_)
        ERC721SeaDrop(name_, symbol_, allowedSeaDrop)
    {
        traitsHash = traitsHash_;
        setMaxSupply(SUPPLY);
    }

    // ── supply ───────────────────────────────────────────────────────────────────
    /// @notice Never above 1,024, and fixed once the reveal is requested. Lower it to the number minted
    /// to end the mint early.
    function setMaxSupply(uint256 newMaxSupply) public override(ERC721ContractMetadata, ISeaDropTokenContractMetadata) {
        if (newMaxSupply > SUPPLY) revert MintQuantityExceedsMaxSupply(newMaxSupply, SUPPLY);
        if (revealBlock != 0) revert SupplyLocked();
        super.setMaxSupply(newMaxSupply);
    }

    /// @notice True once no more can be minted: sold out, or the max supply was lowered to what was minted.
    function mintOver() public view returns (bool) {
        return _totalMinted() == maxSupply();
    }

    // ── traits and reveal ────────────────────────────────────────────────────────
    /// @notice Append part of the trait table (any size up to ~24 KB per call). Must add up to exactly
    /// SUPPLY * ROW bytes, matching `traitsHash`, before `reveal` will run.
    function uploadTraits(bytes calldata part) external onlyOwner {
        if (revealed) revert AlreadyRevealed();
        if (traitsUploaded + part.length > SUPPLY * ROW) revert TraitsFull();
        _traitChunks.push(_store(part));
        traitsUploaded += part.length;
        emit TraitsUploaded(traitsUploaded);
    }

    /// @notice Start over if a part went up wrong. Only before reveal.
    function clearTraits() external onlyOwner {
        if (revealed) revert AlreadyRevealed();
        delete _traitChunks;
        traitsUploaded = 0;
        emit TraitsUploaded(0);
    }

    /// @notice Fix the block whose hash will decide the offset. Only once the mint is over. Re-requestable
    /// only if that hash aged out (more than 256 blocks) before anyone called `reveal`.
    function requestReveal() external onlyOwner {
        if (revealed) revert AlreadyRevealed();
        if (!mintOver()) revert MintNotOver();
        if (revealBlock != 0 && block.number <= revealBlock + 256) revert TooEarly();
        revealBlock = block.number + REVEAL_WAIT;
        emit RevealRequested(revealBlock);
    }

    /// @notice Anyone can reveal once the requested block has passed. Checks the whole table against
    /// `traitsHash` first, so the table that went up is the one promised at deploy.
    function reveal() external {
        if (revealed) revert AlreadyRevealed();
        uint256 b = revealBlock;
        if (b == 0) revert NotRequested();
        if (block.number <= b) revert TooEarly();
        bytes32 h = blockhash(b);
        if (h == bytes32(0)) revert NotRequested(); // aged out: request again
        if (traitsUploaded != SUPPLY * ROW) revert TraitsIncomplete();
        if (keccak256(_table()) != traitsHash) revert TraitsMismatch();
        offset = uint256(keccak256(abi.encode(h, address(this)))) % SUPPLY;
        revealed = true;
        emit Revealed(offset);
        if (_totalMinted() != 0) emit BatchMetadataUpdate(1, _totalMinted());
    }

    /// @notice Which row of the trait table (and which render) a PFP is. Before reveal, none.
    function rowOf(uint256 tokenId) public view returns (uint256) {
        if (!_exists(tokenId)) revert NoSuchToken();
        if (!revealed) revert NotRequested();
        return (tokenId - 1 + offset) % SUPPLY;
    }

    /// @notice A PFP's twelve trait slots as value ids (the trait list says what each means). All zero
    /// before reveal.
    function traitsOf(uint256 tokenId) public view returns (bytes12 traits) {
        if (!_exists(tokenId)) revert NoSuchToken();
        if (!revealed) return bytes12(0);
        return bytes12(_slice(rowOf(tokenId) * ROW, ROW));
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
    /// Before reveal, SeaDrop's own rule (a base URI without a trailing slash is everyone's URI). After,
    /// base URI + id + ".json".
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        string memory base = _baseURI();
        if (!revealed || bytes(base).length == 0 || bytes(base)[bytes(base).length - 1] != "/") {
            return super.tokenURI(tokenId);
        }
        if (!_exists(tokenId)) revert URIQueryForNonexistentToken();
        return string.concat(base, _toString(tokenId), ".json");
    }

    // ── internals ────────────────────────────────────────────────────────────────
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
