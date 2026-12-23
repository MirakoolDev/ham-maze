// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// The FundingWorks backer pass on Ethereum, the part used here.
interface IBackerPass {
    function ownerOf(uint256 id) external view returns (address);
}

/// @title HamBackers
/// @notice The backers' 10%, shared evenly between the FundingWorks backer passes. Set it as the `backers`
/// address of HamRobinhood (on Robinhood Chain) and of HamPotFeeder (on Ethereum): one copy on each chain.
///
/// Every pass number from 1 to `passes` earns the same share of all the ETH that ever lands here. The share
/// goes to whoever holds that pass when it's paid, so a pass that's burned (a backer exiting the campaign)
/// and later reminted carries what it earned to its new holder. Anyone can call `pay`, so a daily job can pay
/// everyone, and a backer can also send themselves their own share whenever they like. The ETH only ever goes
/// to the pass's holder, whoever calls it.
///
/// Who holds a pass: on Ethereum (`pass` set) it's read live from the pass contract. Robinhood can't read
/// Ethereum, so there the holders are copied in by the `keeper` (a daily job) or the owner. The passes can't
/// be transferred, so a holder only changes when a pass is burned and reminted.
contract HamBackers {
    uint256 public constant PAY_GAS = 100_000;
    uint256 public immutable passes; // pass numbers 1..passes
    address public immutable pass; // the backer pass on Ethereum; zero on Robinhood Chain

    address public owner;
    address public keeper;
    mapping(uint256 => address) public holderOf; // Robinhood only: copied from Ethereum
    mapping(uint256 => uint256) public paidTo; // ETH paid out so far for each pass
    uint256 public totalPaid;
    uint256 private _lock = 1;

    event Paid(uint256 indexed id, address indexed to, uint256 amount);
    event HolderSet(uint256 indexed id, address holder);
    event KeeperSet(address keeper);
    event OwnerSet(address owner);

    error NotOwner();
    error NotKeeper();
    error ZeroAddress();
    error BadPass();
    error LivePass();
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

    constructor(uint256 passes_, address pass_, address owner_) {
        if (passes_ == 0) revert BadPass();
        if (owner_ == address(0)) revert ZeroAddress();
        passes = passes_;
        pass = pass_;
        owner = owner_;
        emit OwnerSet(owner_);
    }

    /// Takes ETH from anyone, with any amount of gas (a 2,300-gas `transfer()` works).
    receive() external payable {}

    /// @notice What each pass has earned since the start: an even share of everything that ever landed here.
    function earnedPerPass() public view returns (uint256) {
        return (address(this).balance + totalPaid) / passes;
    }

    /// @notice What pass `id` has earned and not been paid yet.
    function owed(uint256 id) public view returns (uint256) {
        if (id == 0 || id > passes) return 0;
        return earnedPerPass() - paidTo[id];
    }

    /// @notice Who holds pass `id` now (zero for a burned pass, or one not copied in yet on Robinhood).
    function holder(uint256 id) public view returns (address) {
        if (id == 0 || id > passes) return address(0);
        if (pass == address(0)) return holderOf[id];
        try IBackerPass(pass).ownerOf(id) returns (address a) {
            return a;
        } catch {
            return address(0);
        }
    }

    /// @notice Every pass at once, for a page: holder, owed and paid so far.
    function passInfo() external view returns (address[] memory holders, uint256[] memory owedNow, uint256[] memory paid) {
        holders = new address[](passes);
        owedNow = new uint256[](passes);
        paid = new uint256[](passes);
        for (uint256 i; i < passes; ++i) {
            holders[i] = holder(i + 1);
            owedNow[i] = owed(i + 1);
            paid[i] = paidTo[i + 1];
        }
    }

    /// @notice Pay these passes their shares, each to its holder. Anyone can call it. A pass with no holder, or
    /// whose holder won't take ETH, keeps its share here for later; the others are paid regardless.
    function pay(uint256[] calldata ids) external nonReentrant {
        for (uint256 i; i < ids.length; ++i) _payOne(ids[i]);
    }

    /// @notice Pay every pass.
    function payAll() external nonReentrant {
        for (uint256 id = 1; id <= passes; ++id) _payOne(id);
    }

    function _payOne(uint256 id) internal {
        address to = holder(id);
        uint256 amount = owed(id);
        if (to == address(0) || amount == 0) return;
        paidTo[id] += amount;
        totalPaid += amount;
        // capped, so one holder burning gas can't stop everyone else being paid (a smart wallet needs far less)
        (bool ok,) = to.call{value: amount, gas: PAY_GAS}("");
        if (!ok) {
            paidTo[id] -= amount;
            totalPaid -= amount;
            return;
        }
        emit Paid(id, to, amount);
    }

    // ── holders on Robinhood ────────────────────────────────────────────────────
    /// @notice Copy pass holders over from Ethereum (zero for a burned pass). Keeper or owner; Robinhood only.
    function setHolders(uint256[] calldata ids, address[] calldata holders) external {
        if (msg.sender != keeper && msg.sender != owner) revert NotKeeper();
        if (pass != address(0)) revert LivePass();
        if (ids.length != holders.length) revert BadPass();
        for (uint256 i; i < ids.length; ++i) {
            uint256 id = ids[i];
            if (id == 0 || id > passes) revert BadPass();
            holderOf[id] = holders[i];
            emit HolderSet(id, holders[i]);
        }
    }

    // ── owner ───────────────────────────────────────────────────────────────────
    function setKeeper(address keeper_) external onlyOwner {
        keeper = keeper_;
        emit KeeperSet(keeper_);
    }

    function transferOwner(address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        owner = to;
        emit OwnerSet(to);
    }
}
