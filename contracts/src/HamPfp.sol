// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title HAM PFP (Ethereum)
/// @notice The 1,024-piece HAM PFP: Blender polaroids of the runner. It lives on Ethereum and launches
/// through an FWAIR Launch on FWA. Each PFP has eight one-byte trait slots; the trait list
/// (design/pfp/traits.json) says what each slot and value means. Some are only looks; some the game
/// uses (the skin she wears, the gun she holds, her perk). The game, which runs on Robinhood Chain,
/// never reads this contract itself: the referee reads `traitsOf` here when it signs a run, and signs
/// the holder's perks into it. So perks follow whoever holds the PFP on Ethereum, with no bridging.
///
/// Launch: a public mint at a flat `price` (about $2 in ETH; the owner can move it with the ETH price),
/// IDs 1 to 1,024 in order, at most `maxPerWallet` each. The owner can also mint some (giveaways) and can
/// end the mint early, which caps the collection at what was minted. The mint money stays here until
/// the owner withdraws it. Trading is anywhere (OpenSea picks it up from the Transfer events).
///
/// Fair reveal: the trait table (8 bytes per PFP, 8,192 in all) is fixed before launch by
/// `traitsHash`, a hash published at deploy, so it can't be edited after anyone backs. Which PFP gets
/// which row is only decided at reveal, by a block hash nobody knows when the reveal is requested:
/// PFP #n gets row (n - 1 + offset) % 1024, and its image is that row's render. The owner can upload
/// the table any time before, but can't pick the offset. The reveal waits until the mint is over (sold
/// out or ended), so nobody can mint the next ID knowing what it is.
contract HamPfp {
    uint256 public constant SUPPLY = 1024;
    uint256 public constant ROW = 8; // trait slots per PFP, one byte each
    uint256 public constant REVEAL_WAIT = 5; // blocks between requestReveal and reveal
    uint96 public constant MAX_ROYALTY_BPS = 1000;

    string public name;
    string public symbol;
    address public owner;
    address public pendingOwner;

    /// keccak256 of the full 8,192-byte trait table, fixed at deploy.
    bytes32 public immutable traitsHash;

    uint256 public minted; // IDs 1..minted exist
    uint256 public price; // wei per PFP
    uint256 public maxPerWallet;
    bool public mintOpen;
    bool public mintEnded; // for good: sold out, or ended by the owner
    mapping(address => uint256) public mintedBy;

    address[] internal _traitChunks; // the uploaded table, stored as contract code
    uint256 public traitsUploaded; // bytes uploaded so far
    uint256 public revealBlock; // 0 = not requested
    bool public revealed;
    uint256 public offset;

    string public placeholderURI; // every PFP's metadata before reveal
    string public baseURI; // after reveal: baseURI + id + ".json"
    bool public metadataLocked;

    address public royaltyReceiver;
    uint96 public royaltyBps;

    mapping(uint256 => address) private _owner;
    mapping(address => uint256) private _balance;
    mapping(uint256 => address) private _approved;
    mapping(address => mapping(address => bool)) private _operator;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    event BatchMetadataUpdate(uint256 fromTokenId, uint256 toTokenId);
    event TraitsUploaded(uint256 bytesSoFar);
    event RevealRequested(uint256 block_);
    event Revealed(uint256 offset);
    event MetadataLocked();
    event RoyaltySet(address receiver, uint96 bps);
    event MintSet(uint256 price, uint256 maxPerWallet, bool open);
    event MintEnded(uint256 supply);
    event Withdrawn(address to, uint256 amount);
    event OwnershipTransferStarted(address indexed from, address indexed to);
    event OwnershipTransferred(address indexed from, address indexed to);

    error NotOwner();
    error NotPendingOwner();
    error ZeroAddress();
    error NoSuchToken();
    error NotAuthorized();
    error NotTokenOwner();
    error NotERC721Receiver();
    error TraitsFull();
    error TraitsIncomplete();
    error TraitsMismatch();
    error AlreadyRevealed();
    error NotRequested();
    error TooEarly();
    error Locked();
    error RoyaltyTooHigh();
    error MintClosed();
    error SoldOut();
    error WalletCap();
    error WrongPrice();
    error MintNotOver();
    error SendFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        string memory name_,
        string memory symbol_,
        address owner_,
        bytes32 traitsHash_,
        string memory placeholderURI_,
        uint256 price_,
        uint256 maxPerWallet_
    ) {
        if (owner_ == address(0)) revert ZeroAddress();
        name = name_;
        symbol = symbol_;
        owner = owner_;
        traitsHash = traitsHash_;
        placeholderURI = placeholderURI_;
        price = price_;
        maxPerWallet = maxPerWallet_;
        emit OwnershipTransferred(address(0), owner_);
        emit MintSet(price_, maxPerWallet_, false);
    }

    // ── mint ─────────────────────────────────────────────────────────────────────
    /// @notice Mint `qty` PFPs at `price` each, the next IDs in order. Pay exactly price * qty.
    function mint(uint256 qty) external payable {
        if (!mintOpen || mintEnded) revert MintClosed();
        if (msg.value != price * qty) revert WrongPrice();
        if (mintedBy[msg.sender] + qty > maxPerWallet) revert WalletCap();
        mintedBy[msg.sender] += qty;
        _mint(msg.sender, qty);
    }

    /// @notice The owner mints `qty` to `to` for free (giveaways, the team). Counts toward the 1,024.
    function ownerMint(address to, uint256 qty) external onlyOwner {
        if (mintEnded) revert MintClosed();
        if (to == address(0)) revert ZeroAddress();
        _mint(to, qty);
    }

    function setMint(uint256 price_, uint256 maxPerWallet_, bool open) external onlyOwner {
        if (mintEnded) revert MintClosed();
        price = price_;
        maxPerWallet = maxPerWallet_;
        mintOpen = open;
        emit MintSet(price_, maxPerWallet_, open);
    }

    /// @notice End the mint for good, keeping the collection at what was minted. Lets the reveal run.
    function endMint() external onlyOwner {
        if (mintEnded) revert MintClosed();
        mintEnded = true;
        mintOpen = false;
        emit MintEnded(minted);
    }

    /// @notice Send the mint money to `to`.
    function withdraw(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = address(this).balance;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert SendFailed();
        emit Withdrawn(to, amount);
    }

    function _mint(address to, uint256 qty) internal {
        if (qty == 0) revert WrongPrice();
        if (minted + qty > SUPPLY) revert SoldOut();
        uint256 first = minted + 1;
        minted += qty;
        _balance[to] += qty;
        for (uint256 id = first; id < first + qty; ++id) {
            _owner[id] = to;
            emit Transfer(address(0), to, id);
        }
        if (minted == SUPPLY) {
            mintEnded = true;
            mintOpen = false;
            emit MintEnded(SUPPLY);
        }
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

    /// @notice Fix the block whose hash will decide the offset. Re-requestable only if that hash
    /// aged out (more than 256 blocks) before anyone called `reveal`.
    function requestReveal() external onlyOwner {
        if (revealed) revert AlreadyRevealed();
        if (!mintEnded) revert MintNotOver();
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
        emit BatchMetadataUpdate(1, SUPPLY);
    }

    /// @notice Which row of the trait table (and which render) a PFP is. Before reveal, none.
    function rowOf(uint256 tokenId) public view returns (uint256) {
        if (tokenId == 0 || tokenId > SUPPLY) revert NoSuchToken();
        if (!revealed) revert NotRequested();
        return (tokenId - 1 + offset) % SUPPLY;
    }

    /// @notice A PFP's eight trait slots as value ids (the trait list says what each means). All
    /// zero before reveal.
    function traitsOf(uint256 tokenId) public view returns (bytes8 traits) {
        if (tokenId == 0 || tokenId > SUPPLY) revert NoSuchToken();
        if (!revealed) return bytes8(0);
        return bytes8(_slice(rowOf(tokenId) * ROW, ROW));
    }

    /// @notice What a wallet holds, with traits, in one call: for the referee and the game client.
    /// Walks all 1,024 IDs, so call it off chain.
    function holdingsOf(address holder) external view returns (uint256[] memory ids, bytes memory traits) {
        uint256 n = _balance[holder];
        ids = new uint256[](n);
        traits = new bytes(n * ROW);
        uint256 found;
        for (uint256 id = 1; id <= minted && found < n; ++id) {
            if (_ownerOf(id) != holder) continue;
            ids[found] = id;
            bytes8 t = traitsOf(id);
            for (uint256 j; j < ROW; ++j) traits[found * ROW + j] = t[j];
            ++found;
        }
    }

    // ── metadata ─────────────────────────────────────────────────────────────────
    function tokenURI(uint256 tokenId) external view returns (string memory) {
        if (tokenId == 0 || tokenId > minted) revert NoSuchToken();
        if (!revealed || bytes(baseURI).length == 0) return placeholderURI;
        return string.concat(baseURI, _toString(tokenId), ".json");
    }

    function setPlaceholderURI(string calldata uri) external onlyOwner {
        if (metadataLocked) revert Locked();
        placeholderURI = uri;
        emit BatchMetadataUpdate(1, SUPPLY);
    }

    function setBaseURI(string calldata uri) external onlyOwner {
        if (metadataLocked) revert Locked();
        baseURI = uri;
        emit BatchMetadataUpdate(1, SUPPLY);
    }

    /// @notice Freeze the metadata for good. Only after reveal, with a base URI set.
    function lockMetadata() external onlyOwner {
        if (!revealed || bytes(baseURI).length == 0) revert TraitsIncomplete();
        metadataLocked = true;
        emit MetadataLocked();
    }

    // ── royalties (ERC-2981) ─────────────────────────────────────────────────────
    function setRoyalty(address receiver, uint96 bps) external onlyOwner {
        if (bps > MAX_ROYALTY_BPS) revert RoyaltyTooHigh();
        if (bps != 0 && receiver == address(0)) revert ZeroAddress();
        royaltyReceiver = receiver;
        royaltyBps = bps;
        emit RoyaltySet(receiver, bps);
    }

    function royaltyInfo(uint256, uint256 salePrice) external view returns (address, uint256) {
        return (royaltyReceiver, salePrice * royaltyBps / 10_000);
    }

    // ── ERC-721 ──────────────────────────────────────────────────────────────────
    function totalSupply() external view returns (uint256) {
        return minted;
    }

    function balanceOf(address holder) external view returns (uint256) {
        if (holder == address(0)) revert ZeroAddress();
        return _balance[holder];
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        if (tokenId == 0 || tokenId > minted) revert NoSuchToken();
        return _ownerOf(tokenId);
    }

    function approve(address to, uint256 tokenId) external {
        address holder = ownerOf(tokenId);
        if (msg.sender != holder && !_operator[holder][msg.sender]) revert NotAuthorized();
        _approved[tokenId] = to;
        emit Approval(holder, to, tokenId);
    }

    function getApproved(uint256 tokenId) external view returns (address) {
        ownerOf(tokenId);
        return _approved[tokenId];
    }

    function setApprovalForAll(address operator, bool approved) external {
        _operator[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function isApprovedForAll(address holder, address operator) external view returns (bool) {
        return _operator[holder][operator];
    }

    function transferFrom(address from, address to, uint256 tokenId) public {
        if (ownerOf(tokenId) != from) revert NotTokenOwner();
        if (to == address(0)) revert ZeroAddress();
        if (msg.sender != from && msg.sender != _approved[tokenId] && !_operator[from][msg.sender]) revert NotAuthorized();
        delete _approved[tokenId];
        unchecked {
            _balance[from] -= 1;
            _balance[to] += 1;
        }
        _owner[tokenId] = to;
        emit Transfer(from, to, tokenId);
    }

    function safeTransferFrom(address from, address to, uint256 tokenId) external {
        safeTransferFrom(from, to, tokenId, "");
    }

    function safeTransferFrom(address from, address to, uint256 tokenId, bytes memory data) public {
        transferFrom(from, to, tokenId);
        if (to.code.length > 0) {
            try IERC721Receiver(to).onERC721Received(msg.sender, from, tokenId, data) returns (bytes4 ret) {
                if (ret != IERC721Receiver.onERC721Received.selector) revert NotERC721Receiver();
            } catch {
                revert NotERC721Receiver();
            }
        }
    }

    /// ERC-165, ERC-721, ERC-721 Metadata, ERC-2981, ERC-4906.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0x5b5e139f || id == 0x2a55205a || id == 0x49064906;
    }

    // ── owner ────────────────────────────────────────────────────────────────────
    function transferOwnership(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnershipTransferStarted(owner, to);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    // ── internals ────────────────────────────────────────────────────────────────
    function _ownerOf(uint256 tokenId) internal view returns (address) {
        return _owner[tokenId];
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

    function _toString(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 n = v;
        uint256 len;
        while (n != 0) { len++; n /= 10; }
        bytes memory buf = new bytes(len);
        while (v != 0) { len--; buf[len] = bytes1(uint8(48 + (v % 10))); v /= 10; }
        return string(buf);
    }
}

interface IERC721Receiver {
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data) external returns (bytes4);
}
