// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title HamPowerUps
/// @notice HAM's Power-Ups: guns you keep, like the Marker, Pulse, Blinker or Snare. Everyone starts
/// a run with the free K-7 carbine, which is not an NFT.
///
/// Every Power-Up is sold as a sealed pack, and every pack costs the same. The price starts low each
/// day (about $1) and every pack sold that day multiplies it by `growth`, which by default is
/// 10^(1/100): ten times dearer after 100 packs, a hundred times after 200. It drops back at 00:00
/// UTC. There are 10,000 packs in all. You strip (open) a pack to see which gun is inside.
///
/// What a pack holds is drawn like a card from a shuffled deck: the lineup's caps add up to exactly
/// 10,000, so each kind's chance is its share of what is still in the deck, and every pack can always
/// be opened. The draw uses the hash of the block the pack was bought in, which nobody knows while
/// buying, so a buyer cannot pick a good pack. Packs are dealt strictly in sale order, so nobody can
/// steer a draw by choosing which packs to open first or when.
/// A sealed pack cannot be transferred: once its block hash exists, anyone could read what is inside,
/// and selling only the bad ones would cheat the buyer.
///
/// Power-Ups live on Ethereum, beside the HAM PFP; the game runs on Robinhood Chain. A game contract on
/// another chain can't call this one, so each gun's run and kill tally is posted here in batches by an
/// allowed keeper (the referee's), which knows what each wallet carried when it signed the run.
///
/// Where pack money goes: 10% to the FundingWorks backers (through June 4, 2027, then it goes to the
/// pot too), 10% to the $PFWA buyback, and 80% to the Robinhood game's pot. Each buy books the three
/// shares; nobody, the owner included, can take them for anything else. Anyone can call `payShares()`
/// to send the two 10% shares out, and `sendToPot()` to send the pot's share across Robinhood's
/// bridge (its Delayed Inbox on Ethereum). It lands about 10 minutes later as a call to the game's
/// `fundToday()`, so it joins whichever day's pot is open when it arrives. The bridge's fee comes out
/// of the pot's share and is capped by `maxBridgeFee`.
///
/// The lineup is data, not code: the owner adds kinds (name, rarity, cap) and uploads each kind's art
/// and the pack art, then calls `lock()`. Sales open at the lock, after which no kind or art changes.
/// Robinhood Chain's Delayed Inbox on Ethereum (Arbitrum's), the part used here.
interface IInbox {
    function createRetryableTicket(
        address to,
        uint256 l2CallValue,
        uint256 maxSubmissionCost,
        address excessFeeRefundAddress,
        address callValueRefundAddress,
        uint256 gasLimit,
        uint256 maxFeePerGas,
        bytes calldata data
    ) external payable returns (uint256);
}

contract HamPowerUps {
    string public constant name = "HAM Power-Ups";
    string public constant symbol = "HAMPU";
    uint256 public constant MAX_PACKS = 10_000;
    uint256 public constant MAX_PER_BUY = 20;

    struct Kind {
        string name;
        string rarity;
        uint32 cap; // how many of this kind are in the 10,000-pack deck
        uint32 minted; // how many have come out of opened packs
        address head; // art before the per-token line, stored as contract code
        address tail; // art after it
    }

    struct Stats {
        uint32 runs;
        uint32 kills;
    }

    address public owner;

    // ── where the money goes ──
    uint256 public constant BPS = 10_000;
    uint256 public constant BACKERS_BPS = 1000; // 10% to the campaign backers...
    uint256 public constant BACKERS_END = 20_974 days; // ...for packs bought before 5 June 2027 00:00 UTC
    uint256 public constant BUYBACK_BPS = 1000; // 10% to the $PFWA buyback
    uint256 public constant MIN_L2_GAS = 100_000; // gas the pot's bridge call gets on Robinhood, at least
    address public backers; // where the backers' share is sent
    address public buyback; // where the buyback share is sent (the vault, once it exists)
    address public inbox; // Robinhood Chain's Delayed Inbox on Ethereum
    address public potGame; // HamRobinhood on Robinhood Chain
    address public potRefund; // a Robinhood address for bridge refunds (unused fee, a ticket nobody redeemed)
    uint256 public maxBridgeFee = 0.003 ether; // the most one sendToPot may spend on the bridge
    uint256 public backersOwed; // booked, not sent yet
    uint256 public buybackOwed;
    uint256 public potOwed;
    mapping(address => bool) public isGame; // who may report runs: a game on this chain, or the referee's keeper for Robinhood
    bool public locked; // lineup and art frozen for good; sales open

    // the price: basePrice for the day's first pack, times `growth` (1e18 = x1) for every pack after
    uint96 public basePrice = 0.00055 ether; // about $1 at $1,800 ETH
    uint64 public growth = 1_023292992280754130; // 10^(1/100): x10 per 100 packs
    uint256 public priceDay; // the UTC day `_nextPrice` belongs to
    uint256 internal _nextPrice;

    Kind[] internal _kinds; // kind id = index + 1
    address internal _packHead;
    address internal _packTail;
    uint256 public totalSupply; // packs sold
    uint256 public opened; // packs dealt so far, always 1..opened: packs are dealt in sale order
    uint256 public constant MAX_DEAL = 64; // packs one call deals at most
    mapping(uint256 => uint256) public kindOf; // tokenId => kind id, 0 = still sealed
    mapping(uint256 => uint256) public boughtAt; // tokenId => block number it was bought in
    mapping(uint256 => bytes32) public blockSeal; // block number => its hash, kept before it ages out
    uint256 internal _lastBuyBlock; // the last block packs were sealed in (bought, or re-sealed)
    mapping(uint256 => uint256) public movedTo; // a block whose hash was lost => the block its packs were re-sealed to
    mapping(uint256 => Stats) public stats;
    mapping(address => uint256) public equipped; // wallet => tokenId it carries into runs, 0 = none

    mapping(uint256 => address) private _owner;
    mapping(address => uint256) private _balance;
    mapping(uint256 => address) private _approved;
    mapping(address => mapping(address => bool)) private _operator;
    uint256 private _lock = 1;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    event KindAdded(uint256 indexed kind, string name, string rarity, uint32 cap);
    event ArtSet(uint256 indexed kind, address head, address tail); // kind 0 = the pack
    event Locked();
    event PricingSet(uint96 basePrice, uint64 growth);
    event Resealed(uint256 indexed fromBlock, uint256 toBlock);
    event PackOpened(uint256 indexed tokenId, address indexed holder, uint256 indexed kind);
    event Equipped(address indexed holder, uint256 indexed tokenId);
    event RunRecorded(uint256 indexed tokenId, uint32 runs, uint32 kills);
    event GameSet(address indexed game, bool allowed);
    event OwnerSet(address owner);
    event Withdrawn(address indexed to, uint256 amount);
    event PayeesSet(address backers, address buyback);
    event PotRouteSet(address inbox, address game, address refund, uint256 maxBridgeFee);
    event SharePaid(address indexed to, uint256 amount, bool backersShare);
    event SentToPot(uint256 indexed ticket, uint256 toPot, uint256 bridgeFee);

    error NotOwner();
    error NotGame();
    error IsLocked();
    error NotOpenYet();
    error NoSuchKind();
    error SoldOut();
    error WrongPrice();
    error BadCount();
    error BadCaps();
    error StillSealed();
    error AlreadyOpened();
    error TooSoon();
    error NotAuthorized();
    error ZeroAddress();
    error NoSuchToken();
    error NotERC721Receiver();
    error BadArt();
    error TransferFailed();
    error Reentrancy();
    error NoRoute();
    error BadBridgeFee();
    error TooLittle();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier unlocked() {
        if (locked) revert IsLocked();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address owner_) {
        if (owner_ == address(0)) revert ZeroAddress();
        owner = owner_;
        emit OwnerSet(owner_);
    }

    // ── buying and opening ───────────────────────────────────────────────────────
    /// @notice What the next pack costs. Back to basePrice at 00:00 UTC.
    function priceNow() public view returns (uint256) {
        return priceDay == block.timestamp / 1 days ? _nextPrice : basePrice;
    }

    /// @notice What `count` packs cost together right now (each one dearer than the last), and the
    /// price of the pack after them.
    function quote(uint256 count) public view returns (uint256 cost, uint256 next) {
        next = priceNow();
        for (uint256 i; i < count; ++i) {
            cost += next;
            next = next * growth / 1e18;
        }
    }

    /// @notice Buy `count` sealed packs. Anything paid over is sent back, so a buyer can pay a
    /// little extra in case someone else's packs land first and push the price up.
    function buy(uint256 count) external payable nonReentrant returns (uint256 firstId) {
        if (!locked) revert NotOpenYet();
        if (count == 0 || count > MAX_PER_BUY) revert BadCount();
        if (totalSupply + count > MAX_PACKS) revert SoldOut();
        (uint256 cost, uint256 next) = quote(count);
        if (msg.value < cost) revert WrongPrice();
        priceDay = block.timestamp / 1 days;
        _nextPrice = next;
        _keepSeal();
        _lastBuyBlock = block.number;
        firstId = totalSupply + 1;
        for (uint256 i; i < count; ++i) {
            uint256 tokenId = ++totalSupply;
            boughtAt[tokenId] = block.number;
            _owner[tokenId] = msg.sender;
            emit Transfer(address(0), msg.sender, tokenId);
        }
        _balance[msg.sender] += count;
        _book(cost);
        if (msg.value > cost) _send(msg.sender, msg.value - cost);
    }

    /// Book a sale's money into the three shares.
    function _book(uint256 cost) internal {
        uint256 toBackers = block.timestamp < BACKERS_END ? cost * BACKERS_BPS / BPS : 0;
        uint256 toBuyback = cost * BUYBACK_BPS / BPS;
        backersOwed += toBackers;
        buybackOwed += toBuyback;
        potOwed += cost - toBackers - toBuyback;
    }

    /// @notice Strip a pack you hold and see which gun is inside. Works from the block after you
    /// bought it. Your first gun is equipped automatically.
    /// Packs are dealt strictly in the order they were sold, so opening first or last changes nothing:
    /// what a pack holds depends only on its own block hash and the packs sold before it. Opening a
    /// pack deals every earlier pack still sealed (up to MAX_DEAL a call). Returns 0 if it isn't dealt
    /// yet (earlier packs still to deal, or a lost hash re-sealed to this block): call again.
    function open(uint256 tokenId) external returns (uint256 kind) {
        if (ownerOf(tokenId) != msg.sender) revert NotAuthorized();
        if (kindOf[tokenId] != 0) revert AlreadyOpened();
        if (block.number <= sealBlock(tokenId)) revert TooSoon();
        _deal(tokenId);
        kind = kindOf[tokenId];
    }

    /// @notice Deal sealed packs in sale order up to `upTo` (at most MAX_DEAL a call). Anyone can call
    /// it; it changes no outcome, only when packs show their gun.
    function deal(uint256 upTo) external returns (uint256) {
        _deal(upTo);
        return opened;
    }

    /// @notice Keep the hash of the last block packs were sealed in, before it ages out. Anyone can call
    /// it; the game's keeper does after every sale.
    function keepSeal() external {
        _keepSeal();
    }

    /// @notice The block whose hash decides `tokenId` (its purchase block, or where it was re-sealed).
    function sealBlock(uint256 tokenId) public view returns (uint256 b) {
        b = boughtAt[tokenId];
        while (movedTo[b] != 0) b = movedTo[b];
    }

    function _deal(uint256 upTo) internal {
        _keepSeal();
        if (upTo > totalSupply) upTo = totalSupply;
        uint256 id = opened;
        uint256 end = id + MAX_DEAL < upTo ? id + MAX_DEAL : upTo;
        while (id < end) {
            uint256 b = sealBlock(id + 1);
            if (b >= block.number) break;
            bytes32 h = blockhash(b);
            if (h == 0) h = blockSeal[b];
            if (h == 0) {
                // Nobody touched this contract for the ~256 blocks after the sale: the hash is gone. The
                // pack (and the rest sold in that block) is re-sealed to this block, whose hash nobody
                // knows yet, so whoever finds it lost cannot pick a new outcome.
                movedTo[b] = block.number;
                _lastBuyBlock = block.number;
                emit Resealed(b, block.number);
                break;
            }
            ++id;
            uint256 kind = _draw(uint256(keccak256(abi.encode(h, id))), MAX_PACKS - (id - 1));
            kindOf[id] = kind;
            address holder = _owner[id];
            emit PackOpened(id, holder, kind);
            if (equipped[holder] == 0) _equip(holder, id);
        }
        opened = id;
    }

    /// @dev Remember the hash of the last block packs were sealed in while it can still be read.
    function _keepSeal() internal {
        uint256 b = _lastBuyBlock;
        if (b != 0 && b < block.number && blockSeal[b] == 0) {
            bytes32 h = blockhash(b);
            if (h != 0) blockSeal[b] = h;
        }
    }

    /// @dev Deal one card from what is left of the deck (`left` cards).
    function _draw(uint256 rnd, uint256 left) internal returns (uint256) {
        uint256 r = rnd % left;
        for (uint256 i; i < _kinds.length; ++i) {
            Kind storage k = _kinds[i];
            uint256 n = k.cap - k.minted;
            if (r < n) {
                k.minted += 1;
                return i + 1;
            }
            r -= n;
        }
        revert SoldOut(); // unreachable: the caps add up to MAX_PACKS
    }

    /// @notice Choose which of your opened guns you carry into runs.
    function equip(uint256 tokenId) external {
        if (ownerOf(tokenId) != msg.sender) revert NotAuthorized();
        if (kindOf[tokenId] == 0) revert StillSealed();
        _equip(msg.sender, tokenId);
    }

    /// @notice The kind a player carries (0 = only the K-7). The game server reads this at spawn.
    function equippedKind(address player) external view returns (uint256) {
        uint256 t = equipped[player];
        return t == 0 || _owner[t] != player ? 0 : kindOf[t];
    }

    /// @notice Called by an allowed game after every run. A no-op for a player carrying nothing.
    function recordRun(address player, uint32 kills, bool) external {
        if (!isGame[msg.sender]) revert NotGame();
        uint256 tokenId = equipped[player];
        if (tokenId == 0 || _owner[tokenId] != player) return;
        _tally(tokenId, 1, kills);
    }

    /// @notice An allowed keeper posts runs played on another chain, by gun: `runs[i]` runs and
    /// `kills[i]` kills for `tokenIds[i]`. Guns still sealed or never minted are skipped, not reverted,
    /// so one bad entry never blocks a batch.
    function recordRuns(uint256[] calldata tokenIds, uint32[] calldata runs, uint32[] calldata kills) external {
        if (!isGame[msg.sender]) revert NotGame();
        if (tokenIds.length != runs.length || tokenIds.length != kills.length) revert BadCount();
        for (uint256 i; i < tokenIds.length; ++i) {
            if (kindOf[tokenIds[i]] == 0) continue;
            _tally(tokenIds[i], runs[i], kills[i]);
        }
    }

    function _tally(uint256 tokenId, uint32 runs, uint32 kills) internal {
        Stats storage s = stats[tokenId];
        // saturate: a uint32 tally must never revert a run
        uint256 r = uint256(s.runs) + runs;
        s.runs = r > type(uint32).max ? type(uint32).max : uint32(r);
        uint256 k = uint256(s.kills) + kills;
        s.kills = k > type(uint32).max ? type(uint32).max : uint32(k);
        emit RunRecorded(tokenId, s.runs, s.kills);
    }

    function _equip(address holder, uint256 tokenId) internal {
        equipped[holder] = tokenId;
        emit Equipped(holder, tokenId);
    }

    // ── the lineup ──────────────────────────────────────────────────────────────
    function addKind(string calldata kindName, string calldata rarity, uint32 cap)
        external
        onlyOwner
        unlocked
        returns (uint256 kind)
    {
        _kinds.push(Kind({name: kindName, rarity: rarity, cap: cap, minted: 0, head: address(0), tail: address(0)}));
        kind = _kinds.length;
        emit KindAdded(kind, kindName, rarity, cap);
    }

    /// @notice Store art: the SVG before and after the per-token line. Kind 0 is the sealed pack.
    function setArt(uint256 kind, bytes calldata head, bytes calldata tail) external onlyOwner unlocked {
        address h = _store(head);
        address t = _store(tail);
        if (kind == 0) {
            (_packHead, _packTail) = (h, t);
        } else {
            Kind storage k = _kind(kind);
            (k.head, k.tail) = (h, t);
        }
        emit ArtSet(kind, h, t);
    }

    /// @notice Freeze the lineup and the art forever, and open sales. The caps must add up to 10,000.
    function lock() external onlyOwner unlocked {
        uint256 sum;
        for (uint256 i; i < _kinds.length; ++i) sum += _kinds[i].cap;
        if (sum != MAX_PACKS) revert BadCaps();
        locked = true;
        emit Locked();
    }

    /// @notice Tune the daily curve: the first pack's price and the per-pack multiplier (1e18 = flat).
    /// Starts over from the new base right away.
    function setPricing(uint96 basePrice_, uint64 growth_) external onlyOwner {
        if (basePrice_ == 0 || growth_ < 1e18) revert WrongPrice();
        (basePrice, growth) = (basePrice_, growth_);
        priceDay = 0;
        emit PricingSet(basePrice_, growth_);
    }

    function kinds() external view returns (Kind[] memory) {
        return _kinds;
    }

    /// @notice Allow or remove a game contract that reports runs. Several can be allowed at once,
    /// so a later mode (multiplayer, tournaments) can count runs on the same guns.
    function setGame(address game_, bool allowed) external onlyOwner {
        if (game_ == address(0)) revert ZeroAddress();
        isGame[game_] = allowed;
        emit GameSet(game_, allowed);
    }

    function transferOwner(address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        owner = to;
        emit OwnerSet(to);
    }

    /// @notice Send ETH that isn't anyone's share (sent here by mistake) somewhere. Pack money can't
    /// leave this way: it is booked to the backers, the buyback and the pot.
    function withdraw(address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = address(this).balance - backersOwed - buybackOwed - potOwed;
        _send(to, amount);
        emit Withdrawn(to, amount);
    }

    // ── paying the shares out ───────────────────────────────────────────────────
    function setPayees(address backers_, address buyback_) external onlyOwner {
        backers = backers_;
        buyback = buyback_;
        emit PayeesSet(backers_, buyback_);
    }

    /// @notice Where the pot's share goes: Robinhood's Delayed Inbox here on Ethereum, the game on
    /// Robinhood Chain, a Robinhood address for bridge refunds, and the most one send may pay the bridge.
    function setPotRoute(address inbox_, address game_, address refund_, uint256 maxBridgeFee_) external onlyOwner {
        if (inbox_ == address(0) || game_ == address(0) || refund_ == address(0)) revert ZeroAddress();
        inbox = inbox_;
        potGame = game_;
        potRefund = refund_;
        maxBridgeFee = maxBridgeFee_;
        emit PotRouteSet(inbox_, game_, refund_, maxBridgeFee_);
    }

    /// @notice Send the backers' and the buyback's shares to their addresses. Anyone can call it. A share
    /// whose address isn't set yet, or won't take ETH, stays booked for the next call.
    function payShares() external nonReentrant {
        backersOwed = _payShare(backers, backersOwed, true);
        buybackOwed = _payShare(buyback, buybackOwed, false);
    }

    function _payShare(address to, uint256 amount, bool backersShare) internal returns (uint256 left) {
        if (to == address(0) || amount == 0) return amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) return amount;
        emit SharePaid(to, amount, backersShare);
        return 0;
    }

    /// @notice Send the pot's share to the Robinhood game through Robinhood's bridge. Anyone can call it;
    /// the fee comes out of the share. The three fee figures are the bridge's usual ones (estimate them
    /// as for any Arbitrum retryable ticket): together they may not pass `maxBridgeFee` or half the
    /// share. If the ticket doesn't run on its own (gas spiked), anyone can redeem it on Robinhood
    /// within 7 days; after that its ETH goes to `potRefund`.
    function sendToPot(uint256 maxSubmissionCost, uint256 gasLimit, uint256 maxFeePerGas)
        external
        nonReentrant
        returns (uint256 ticket)
    {
        if (inbox == address(0)) revert NoRoute();
        uint256 amount = potOwed;
        uint256 fee = maxSubmissionCost + gasLimit * maxFeePerGas;
        if (gasLimit < MIN_L2_GAS || fee > maxBridgeFee) revert BadBridgeFee();
        if (amount < fee * 2) revert TooLittle();
        potOwed = 0;
        ticket = IInbox(inbox).createRetryableTicket{value: amount}(
            potGame, amount - fee, maxSubmissionCost, potRefund, potRefund, gasLimit, maxFeePerGas,
            abi.encodeWithSignature("fundToday()")
        );
        emit SentToPot(ticket, amount - fee, fee);
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _kind(uint256 kind) internal view returns (Kind storage) {
        if (kind == 0 || kind > _kinds.length) revert NoSuchKind();
        return _kinds[kind - 1];
    }

    // ── art storage: data kept as the code of a tiny contract (the SSTORE2 pattern) ──
    function _store(bytes calldata data) internal returns (address ptr) {
        if (data.length == 0 || data.length > 24575) revert BadArt();
        // runtime = 0x00 (STOP, so it can't be called) followed by the data
        bytes memory init = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df300", data);
        assembly {
            ptr := create(0, add(init, 32), mload(init))
        }
        if (ptr == address(0)) revert BadArt();
    }

    function _load(address ptr) internal view returns (bytes memory data) {
        uint256 size = ptr.code.length - 1;
        data = new bytes(size);
        assembly {
            extcodecopy(ptr, add(data, 32), 1, size)
        }
    }

    // ── metadata ────────────────────────────────────────────────────────────────
    /// @notice Fully on-chain. A sealed pack shows the pack art; an opened one shows its gun with
    /// this token's number and run count.
    function tokenURI(uint256 tokenId) external view returns (string memory) {
        ownerOf(tokenId);
        string memory idStr = _toString(tokenId);
        string memory open_ =
            '<text x="560" y="76" text-anchor="end" font-size="11" font-weight="500" letter-spacing="2.6" opacity="0.72">NO. ';
        uint256 kind = kindOf[tokenId];
        if (kind == 0) {
            string memory pline = string.concat(open_, idStr, " OF 10,000</text>");
            string memory psvg = _packHead == address(0)
                ? _plain("Sealed pack", pline)
                : string.concat(string(_load(_packHead)), pline, string(_load(_packTail)));
            return _json(
                string.concat("HAM Sealed pack #", idStr),
                "A sealed HAM Power-Up pack. Strip it to see which gun is inside.",
                psvg,
                '{"trait_type":"Kind","value":"Sealed pack"}'
            );
        }
        Kind storage k = _kinds[kind - 1];
        Stats memory s = stats[tokenId];
        string memory line = string.concat(open_, idStr, " &#183; ", _toString(s.runs), " RUNS</text>");
        string memory svg = k.head == address(0)
            ? _plain(k.name, line)
            : string.concat(string(_load(k.head)), line, string(_load(k.tail)));
        return _json(
            string.concat("HAM ", k.name, " #", idStr),
            "A HAM Power-Up. Carry it into the daily maze for one extra move with a few charges per run.",
            svg,
            string.concat(
                '{"trait_type":"Kind","value":"', k.name,
                '"},{"trait_type":"Rarity","value":"', k.rarity,
                '"},{"trait_type":"Runs","value":', _toString(s.runs),
                '},{"trait_type":"Kills","value":', _toString(s.kills), "}"
            )
        );
    }

    function _plain(string memory title, string memory line) private pure returns (string memory) {
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><rect width="600" height="600" fill="#cfd2dc"/>',
            '<g font-family="sans-serif" fill="#24222c"><text x="38" y="542" font-size="42">', title, "</text>", line, "</g></svg>"
        );
    }

    function _json(string memory title, string memory desc, string memory svg, string memory attrs)
        private
        pure
        returns (string memory)
    {
        string memory json = string.concat(
            '{"name":"', title, '","description":"', desc,
            '","image":"data:image/svg+xml;base64,', _base64(bytes(svg)),
            '","attributes":[', attrs, "]}"
        );
        return string.concat("data:application/json;base64,", _base64(bytes(json)));
    }

    // ── minimal ERC-721 ──────────────────────────────────────────────────────────
    function balanceOf(address holder) external view returns (uint256) {
        if (holder == address(0)) revert ZeroAddress();
        return _balance[holder];
    }

    function ownerOf(uint256 tokenId) public view returns (address holder) {
        holder = _owner[tokenId];
        if (holder == address(0)) revert NoSuchToken();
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
        if (ownerOf(tokenId) != from) revert NotAuthorized();
        if (to == address(0)) revert ZeroAddress();
        if (kindOf[tokenId] == 0) revert StillSealed();
        if (msg.sender != from && msg.sender != _approved[tokenId] && !_operator[from][msg.sender]) revert NotAuthorized();
        delete _approved[tokenId];
        _balance[from] -= 1;
        _balance[to] += 1;
        _owner[tokenId] = to;
        if (equipped[from] == tokenId) _equip(from, 0);
        if (equipped[to] == 0) _equip(to, tokenId);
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

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0x5b5e139f;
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

    function _base64(bytes memory data) private pure returns (string memory) {
        bytes memory alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        if (data.length == 0) return "";
        uint256 encodedLen = 4 * ((data.length + 2) / 3);
        bytes memory result = new bytes(encodedLen + 32);
        assembly {
            let tablePtr := add(alphabet, 1)
            let resultPtr := add(result, 32)
            let end := add(data, mload(data))
            for { let p := data } lt(p, end) {} {
                p := add(p, 3)
                let input := mload(p)
                mstore8(resultPtr, mload(add(tablePtr, and(shr(18, input), 0x3F))))
                resultPtr := add(resultPtr, 1)
                mstore8(resultPtr, mload(add(tablePtr, and(shr(12, input), 0x3F))))
                resultPtr := add(resultPtr, 1)
                mstore8(resultPtr, mload(add(tablePtr, and(shr(6, input), 0x3F))))
                resultPtr := add(resultPtr, 1)
                mstore8(resultPtr, mload(add(tablePtr, and(input, 0x3F))))
                resultPtr := add(resultPtr, 1)
            }
            switch mod(mload(data), 3)
            case 1 { mstore8(sub(resultPtr, 1), 0x3d) mstore8(sub(resultPtr, 2), 0x3d) }
            case 2 { mstore8(sub(resultPtr, 1), 0x3d) }
            mstore(result, encodedLen)
        }
        return string(result);
    }
}

interface IERC721Receiver {
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data) external returns (bytes4);
}
