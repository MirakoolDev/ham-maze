// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Robinhood Chain's Delayed Inbox on Ethereum (Arbitrum's), the part used here.
interface IRetryableInbox {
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

/// @title HamPotFeeder
/// @notice Takes ETH on Ethereum (the Jordy in HAM mint's payout, or anything else sent here) and moves it on:
/// 10% to the FundingWorks backers (through June 4, 2027; after that their share goes to the pot too),
/// 10% to the $PFWA buyback, and 80% to the HAM pot on Robinhood Chain.
///
/// Receiving costs the sender nothing extra: ETH just lands. New ETH is split into the three shares the next
/// time anyone calls `payShares()` or `sendToPot()`. Nobody, the owner included, can take it out any other way.
/// `sendToPot()` sends the pot's share across Robinhood's bridge (its Delayed Inbox on Ethereum); it lands
/// about 10 minutes later as a call to the game's `fundToday()`, so it joins whichever day's pot is open then.
/// The bridge's fee comes out of the pot's share, capped by `maxBridgeFee` and at half the share.
contract HamPotFeeder {
    uint256 public constant BPS = 10_000;
    uint256 public constant BACKERS_BPS = 1000;
    uint256 public constant BACKERS_END = 20_974 days; // 5 June 2027 00:00 UTC, as HamRobinhood's backersEndDay
    uint256 public constant BUYBACK_BPS = 1000;
    uint256 public constant MIN_L2_GAS = 100_000;

    address public owner;
    address public backers;
    address public buyback;
    address public inbox; // Robinhood Chain's Delayed Inbox on Ethereum
    address public potGame; // HamRobinhood on Robinhood Chain
    address public potRefund; // a Robinhood address for bridge refunds (unused fee, a ticket nobody redeemed)
    uint256 public maxBridgeFee = 0.003 ether;

    uint256 public backersOwed;
    uint256 public buybackOwed;
    uint256 public potOwed;
    uint256 public totalIn; // all ETH ever split here
    uint256 private _lock = 1;

    event Received(uint256 amount, uint256 toBackers, uint256 toBuyback, uint256 toPot);
    event SharePaid(address indexed to, uint256 amount, bool backersShare);
    event SentToPot(uint256 indexed ticket, uint256 toPot, uint256 bridgeFee);
    event PayeesSet(address backers, address buyback);
    event PotRouteSet(address inbox, address game, address refund, uint256 maxBridgeFee);
    event OwnerSet(address owner);

    error NotOwner();
    error ZeroAddress();
    error NoRoute();
    error BadBridgeFee();
    error TooLittle();
    error Reentrancy();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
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

    receive() external payable {}

    /// @notice ETH that has arrived but isn't split into shares yet.
    function unsplit() public view returns (uint256) {
        return address(this).balance - backersOwed - buybackOwed - potOwed;
    }

    /// @notice Split whatever has arrived since the last call. payShares and sendToPot do this first.
    function split() public {
        uint256 amount = unsplit();
        if (amount == 0) return;
        uint256 toBackers = block.timestamp < BACKERS_END ? amount * BACKERS_BPS / BPS : 0;
        uint256 toBuyback = amount * BUYBACK_BPS / BPS;
        uint256 toPot = amount - toBackers - toBuyback;
        backersOwed += toBackers;
        buybackOwed += toBuyback;
        potOwed += toPot;
        totalIn += amount;
        emit Received(amount, toBackers, toBuyback, toPot);
    }

    /// @notice Send the backers' and the buyback's shares. Anyone can call it. A share whose address isn't
    /// set yet, or won't take ETH, stays here for the next call.
    function payShares() external nonReentrant {
        split();
        backersOwed = _pay(backers, backersOwed, true);
        buybackOwed = _pay(buyback, buybackOwed, false);
    }

    function _pay(address to, uint256 amount, bool backersShare) internal returns (uint256) {
        if (to == address(0) || amount == 0) return amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) return amount;
        emit SharePaid(to, amount, backersShare);
        return 0;
    }

    /// @notice Send the pot's share to the Robinhood game through Robinhood's bridge. Anyone can call it.
    /// The three fee figures are the bridge's usual ones (as for any Arbitrum retryable ticket). If the ticket
    /// doesn't run on its own, anyone can redeem it on Robinhood within 7 days; after that its ETH goes to
    /// `potRefund`.
    function sendToPot(uint256 maxSubmissionCost, uint256 gasLimit, uint256 maxFeePerGas)
        external
        nonReentrant
        returns (uint256 ticket)
    {
        if (inbox == address(0)) revert NoRoute();
        split();
        uint256 amount = potOwed;
        uint256 fee = maxSubmissionCost + gasLimit * maxFeePerGas;
        if (gasLimit < MIN_L2_GAS || fee > maxBridgeFee) revert BadBridgeFee();
        if (amount < fee * 2) revert TooLittle();
        potOwed = 0;
        ticket = IRetryableInbox(inbox).createRetryableTicket{value: amount}(
            potGame, amount - fee, maxSubmissionCost, potRefund, potRefund, gasLimit, maxFeePerGas,
            abi.encodeWithSignature("fundToday()")
        );
        emit SentToPot(ticket, amount - fee, fee);
    }

    // ── owner ───────────────────────────────────────────────────────────────────
    function setPayees(address backers_, address buyback_) external onlyOwner {
        backers = backers_;
        buyback = buyback_;
        emit PayeesSet(backers_, buyback_);
    }

    function setPotRoute(address inbox_, address game_, address refund_, uint256 maxBridgeFee_) external onlyOwner {
        if (inbox_ == address(0) || game_ == address(0) || refund_ == address(0)) revert ZeroAddress();
        inbox = inbox_;
        potGame = game_;
        potRefund = refund_;
        maxBridgeFee = maxBridgeFee_;
        emit PotRouteSet(inbox_, game_, refund_, maxBridgeFee_);
    }

    function transferOwner(address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        owner = to;
        emit OwnerSet(to);
    }
}
