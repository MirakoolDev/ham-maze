# HAM: final audit brief (before mainnet)

The last audit before deploy, as planned: one IMD job on the frozen commit. Repo MirakoolDev/ham-maze,
branch `robinhood-score-nft`, `contracts/` (Foundry; `forge test`: 154 tests pass, 13 suites).

## Where things live

| Chain | Contract | What it does |
|---|---|---|
| Robinhood Chain | `HamRobinhood.sol` | The daily maze: entry fees, the pot, top-3 prizes, claims, the backers' 10%, Score NFTs, streaks, referrals |
| Robinhood Chain | `HamPoints.sol` | HAM Points, minted per run, not transferable |
| Robinhood Chain | `HamScoreArt.sol` | Draws each Score NFT on chain |
| Ethereum | `HamPfp.sol` | **New.** The 1,024 HAM polaroids: an `ERC721SeaDrop` (OpenSea SeaDrop v1), committed trait table, block-hash reveal after the mint ends |
| Ethereum | `HamPowerUps.sol` | Power-Up guns sold in sealed packs; run and kill tallies per gun |
| Ethereum | `HamPassArt.sol` | Backer pass art |

Out of scope: `HamDailyRun.sol` and `HamPowerUp.sol` (the deployed Aurora hackathon build, not part of mainnet).
The seadrop library (`contracts/lib/seadrop`, OpenSea's audited code) is out of scope; how HamPfp extends it is in.

## What changed since the second audit (job d63373cb, fixes in cdaf6e2)

1. **Assets moved to Ethereum, the game stays on Robinhood Chain.** HamRobinhood no longer reads any NFT. The
   referee (our server, which already signs every score) reads the wallet's Ethereum holdings and signs them into the
   run: `boostBps` (point boost, capped on chain at 5000) and `pass` (which pass's free run this is, key
   `collection << 160 | id`). Removed: `holderToken`, `boosters`, `isHolder`, `boostOf`, `setPowerUp`, the
   on-chain Power-Up call. `RUN_TAG` is now `HAM_ROBINHOOD_V2`; the digest includes `pass`.
   `playRun` refuses a non-zero `pass` (a free-run signature can't be spent as a paid run); `playFreeRun` requires
   one and marks `freeRunUsed[day][pass]`.
2. **HamPowerUps.recordRuns**: an allowed keeper posts runs and kills per gun in batches (the game is on
   another chain). Unminted or sealed guns are skipped; tallies saturate at uint32.
3. **HamPfp** (new, 213 lines): SeaDrop mint (price, wallet cap, dates and payout set in OpenSea Studio), max
   supply capped at 1,024 and frozen once the reveal is requested, trait table uploaded as contract-code chunks and
   checked against `traitsHash` (fixed at deploy) before reveal, offset = keccak(blockhash, this) % 1024.
4. The HamBackerPass contract was dropped (the FundingWorks pass is read on Ethereum instead).

## Please look hard at

- HamPfp's reveal: can the owner, a minter or anyone else influence which row a token gets? Is the table check
  sound across chunk boundaries (`_slice`, `_store`, `_load`)?
- The trust shift in HamRobinhood: is there any way to use a signed `pass` or `boostBps` beyond what the referee
  meant (replay across days, wallets, paid vs free)?
- `recordRuns` and the keeper's powers.

## Our own pre-audit notes (not fixed; for the auditors to weigh)

- **PFP reveal re-roll.** If nobody calls `reveal()` within 256 blocks of `revealBlock`, the hash ages out and the
  owner may `requestReveal()` again, a fresh roll. Anyone can call `reveal()`, and we will call it ourselves right
  after the block. Is that enough, or should the re-request be removed or use `block.prevrandao`?
- **SeaDrop owner powers.** The owner can add another allowed SeaDrop address (`updateAllowedSeaDrop`) and mint
  through it until the mint is over. Standard SeaDrop trust; after reveal the supply is frozen, so no minting.
- **The week rule is off chain.** A PFP gives one free run a week (a Home key and the backer pass one a day). The
  contract enforces one per pass per day; the weekly limit is kept by the referee (`api/perks.js`).
- **Escrowed PFPs** (in a pool or lending contract) earn nobody a perk until taken out. Plain OpenSea listings
  don't move the token, so they still count.
- `holdingsOf` walks every minted id; it is a view for the referee, never called on chain.

## Off chain, for context

`api/perks.js` (what a wallet holds on Ethereum, which pass's free run is open) and `api/referee.js` (signs runs).
