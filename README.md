# HAM: Home's a Maze

A first-person maze shooter for the browser. One maze a day, the same for everyone: find the orange monolith, get past the sentries, and score as many points as you can. Pay a small fee in ETH to play for the day's pot; the top three runs split it.

**Play it:** https://ham3d.fun

Music by **Rere Aiyemomi**.

## Live on Robinhood Chain

HAM runs on **Robinhood Chain** (chain 4663). It went live there on 23 December 2026.

| Contract | Address | What it does |
| --- | --- | --- |
| `HamRobinhood` | [`0xC2A22223AE0baC801FF36227f6Cf35D433b72545`](https://explorer.chain.robinhood.com/address/0xC2A22223AE0baC801FF36227f6Cf35D433b72545) | The daily maze: entry fees, the pot, prizes, the "ham3d.fun Results" Score NFTs (HAMRESULTS, [on OpenSea](https://opensea.io/collection/ham3d-fun-results)), streaks |
| `HamPoints` | [`0x933Ad45E620D7145a156de08DDdbF418B655ab79`](https://explorer.chain.robinhood.com/address/0x933Ad45E620D7145a156de08DDdbF418B655ab79) | HAM Points (HAMP), minted after each run and not transferable |
| `HamScoreArt` | [`0xfbFd1aAE9aA79a55328A426d91F97374250AC637`](https://explorer.chain.robinhood.com/address/0xfbFd1aAE9aA79a55328A426d91F97374250AC637) | Draws each Score NFT on chain |
| `HamBackers` | [`0x963D7EFB994821DBD30F0a5FCFE37F2642cA901f`](https://explorer.chain.robinhood.com/address/0x963D7EFB994821DBD30F0a5FCFE37F2642cA901f) | Shares the backers' 10% of every pot evenly between the 7 FundingWorks passes, through 4 June 2027 |

On Ethereum:

| Contract | Address | What it does |
| --- | --- | --- |
| `HamPfp` | [`0xf706241cEcAA7358635503950553EF036796e9DC`](https://etherscan.io/address/0xf706241cEcAA7358635503950553EF036796e9DC) | "Jordy in HAM", the polaroid PFPs |
| `HamPotFeeder` | [`0xaB2e404429d509fF7e94f15bAFbb4bbcFB7e599e`](https://etherscan.io/address/0xaB2e404429d509fF7e94f15bAFbb4bbcFB7e599e) | Takes the Jordy mint money: 10% backers, 10% buyback, 80% bridged into the Robinhood pot |
| `HamBackers` | [`0x1433F1D236dFaB4e9D88fD642B420859a8968Fe9`](https://etherscan.io/address/0x1433F1D236dFaB4e9D88fD642B420859a8968Fe9) | Shares the backers' 10% of the mint money evenly between the 7 passes, reading each holder live |
| FundingWorks pass | [`0x0C185ad21a28c62969711b8F57f1Ed3ceEB504d2`](https://etherscan.io/address/0x0C185ad21a28c62969711b8F57f1Ed3ceEB504d2) | The 7 backer passes |

| What | Where |
| --- | --- |
| The daily game (Robinhood) | `contracts/src/HamRobinhood.sol` |
| Backers' payout | `contracts/src/HamBackers.sol`, paid daily by `api/backers.js`, claimable on `/backers` |
| Jordy mint money into the pot | `contracts/src/HamPotFeeder.sol`, run daily by `api/pack-money.js` |
| Network settings (RPC, explorer, addresses) | `src/config.js` (`CHAINS`, `BACKERS`) |
| Wallet: pay, play, submit a signed score | `src/chain.js` |
| Referee that checks a run and signs its points | `api/referee.js` (Vercel function) |
| Daily settle | `api/settle.js` (Vercel cron) |
| Shared points formula and cheat checks | `src/score.js` |
| Owner settings page | `/admin` (`src/admin.js`) |
| Deploy page: connect your own wallet and sign | `/deploy` (`src/mainnet-deploy.js`) |

### How a pot run works (Robinhood Chain)

1. **Pay first.** Press *Play for the pot*. Your wallet sends 0.0006 ETH (`startFee` in `src/config.js`) into today's pot with `fundPot(today)` before the maze starts. A holder's free run skips the payment. Each wallet gets at most 1 free run a day (if it holds a Home key polaroid or the backer pass) plus 1 free run a game week (if it holds any other polaroid), however many it holds, so 8 a week at most. The referee keeps the per-wallet cap; the contract also stops any one pass giving more than one free run a day.
2. **One payment, one run.** `/api/referee` (`action: 'start'`) reads that payment's receipt, spends it and opens one run (a ticket) with your next attempt number for the day. The same payment can't open a second run. The run is spent once you move: dying, quitting or never recording leaves the fee in the pot, and another try is another payment.
3. **Play.** Reach the monolith, die, or stop with *End run, keep my score* in the pause menu. The game tells the referee when the timer starts (`action: 'go'`).
4. **Referee.** The game sends the finished run. The referee rebuilds the day's maze from the seed and the on-chain settings, rejects impossible runs, checks that the run's time matches the real time since it started (pauses up to 5 minutes are allowed), and signs the points. It signs each ticket once; asking again returns the same result.
5. **Record.** `playRun` (or `playFreeRun`) records the signed run and mints its Score NFT, with no fee because it was paid at the start. Each run after your first of the day keeps 8% fewer points, down to 60%.
6. **Payout.** After the UTC day ends, `settle()` splits the pot (see [the story page](https://ham3d.fun/story)).

Pay-first is on while the contract's `entryFee` is 0 (admin → Money → *When players pay*). With an `entryFee` above 0 the older flow runs instead: play first, and `playRun` takes the fee when you record.

### Points

- **A finish** (the monolith): speed (up to 12,000) + route (up to 2,000 for walking the shortest way) + 400 per sentry.
- **An unfinished run** (died or ended early): 400 per sentry + up to 800 for ground gained, measured in route steps toward the monolith. The referee works out the progress from the closest cell reached and checks it against the distance walked and the time. A finish always scores more.
- Then polaroid boosts (from their traits) and the repeat-run cut apply. Ties go to the faster time.

### Earlier: Aurora (NEAR hackathon)

HAM was first built for a NEAR hackathon on **Aurora**. The hackathon version, `HamDailyRun` and `HamPowerUp`, is still live on Aurora Testnet ([`0xa05A…1869`](https://explorer.testnet.aurora.dev/address/0xa05A8D95a26c7CD12d4Ae26CBbE8906c92FA1869), [`0xe28b…22a1`](https://explorer.testnet.aurora.dev/address/0xe28b8E86028dED8D25b6B3800027032da37922a1)). You can still pick it with `?chain=aurora-testnet`. The sections below about `HamDailyRun` describe that version.

### How a paid run worked on Aurora

1. **Enter.** Pick a chain on the title screen and press *Play for the pot*. Your wallet pays the entry fee to `HamDailyRun.enter()`. 100% of it goes into today's pot.
2. **Play.** Reach the monolith. Retries during the run are free.
3. **Referee.** The game sends the run (time, distance walked, sentries destroyed) to `/api/referee`. The referee rebuilds the day's maze from the seed and the on-chain settings, works out the shortest route itself, rejects impossible runs and signs the points. It never trusts points sent by the browser.
4. **Record.** Your wallet submits the signed points to `submitRun()`. The contract checks the signature, adds any holder boosts (for example $PFWA holders) and keeps your best run of the day.
5. **Payout.** After the UTC day ends, `settle()` pays the top three 40/20/10. 20% goes to the treasury for the project's backers, and 10% rolls into tomorrow's pot.

### Points on Aurora

Speed (up to 12,000) + route (up to 2,000 for walking the shortest way) + 400 per sentry + 600 per rival beaten, then multiplied by holder boosts (up to +50%). Ties go to the faster time.

## Try it

- `npm install`
- `npm run dev`: game on http://localhost:5173, admin on http://localhost:5173/admin.html
- `node api/dev.mjs`: local referee on http://localhost:5174 (reads `REFEREE_KEY` from `.env.local`, which is never committed)
- `npm run build`: single-file build in `dist/` (`index.html`, `admin.html`, and `artifact.html` for Claude artifacts)

Practice runs need no wallet. To play for the pot you need a wallet on Robinhood Chain with a little ETH (0.0006 a run plus gas). For local testing, `anvil` plus the `local` chain in `src/config.js` works the same way.

### Deploy the contract

Easiest: open `/deploy` in a browser with a wallet extension. It connects your wallet, switches to Aurora Testnet, and lets you sign and send the deploy transaction yourself. No private key ever touches the page.

Or from the CLI:

```
cd contracts
forge test
HAM_OWNER=0x… HAM_REFEREE=0x… HAM_TREASURY=0x… HAM_ENTRY_FEE=300000000000000 \
  forge script script/Deploy.s.sol --rpc-url https://testnet.aurora.dev --broadcast --account <keystore>
```

Either way, put the deployed address in `CHAINS['aurora-testnet'].contract` in `src/config.js` (or the `HAM_CONTRACT_AURORA_TESTNET` env var for the referee).

### Deploy the site (Vercel)

1. Import this repo in Vercel. It auto-detects `vercel.json` (`buildCommand: npm run build`, `outputDirectory: dist`); no framework preset needed.
2. Add the environment variables: `REFEREE_KEY`, the private key in `.env.local` (never commit that file), which signs run scores server-side at `/api/referee`; and a Redis (Vercel's Upstash integration, `KV_REST_API_URL` + `KV_REST_API_TOKEN`), which holds the run tickets and the run counter. Without Redis the referee refuses to start or sign pot runs.
3. Deploy. The game, `/admin` and `/deploy` are all static pages built into `dist/`; the referee runs as a Vercel serverless function at `/api/referee`.

## Admin page

`/admin`. Connect the owner wallet and sign a free message to open it. It edits the settings stored in the contract (maze size, cell size, sentries, sentry health and damage, player health, magazine size and loops), the entry fee, holder token, point boosters, referee, treasury and pause, on whichever chain you pick. Settings apply from the next UTC day, or right away if nobody has entered today. *Preview in game* lets you walk a setting before saving it.

## Contracts

`contracts/` is a Foundry project with 26 tests, including a solvency fuzz test. Not audited.

### What HamDailyRun.sol does

One contract runs the whole daily game. A day is a UTC calendar day.

- **Entry.** `enter(referrer)` pays the entry fee (max 1 ETH, owner sets it) into that day's pot. Holders of `holderToken` call `enterFree(referrer)` instead and play free. Each entry is numbered (an "attempt") so a wallet can buy several runs in one day.
- **Scoring.** The game's referee server checks a finished run and signs its points off chain. `submitRun(day, attempt, points, timeMs, signature)` recovers the signer from that signature with `ecrecover` and only accepts it if it matches the on-chain `referee` address, the attempt exists, and it has not already been submitted. A wallet's best score each day is the one that counts.
- **Boosters.** Up to 4 tokens can be registered (`setBoosters`), each giving a points bonus to anyone holding at least a set balance. Bonuses add up to at most +50% total, applied on top of the submitted points.
- **Ranking.** The top 3 scores each day are tracked live as runs come in, ranked by points and then by faster time.
- **Payout.** `settle(day)`, callable by anyone 15 minutes after the day ends, splits that day's pot: 40% to 1st, 20% to 2nd, 10% to 3rd, 20% to the treasury, and the remaining 10% rolls into the next day's pot. Before the treasury gets its share, it first pays a 10% prize bonus to any winner who held `holderToken`, and a 5% referral reward to whoever referred them.
- **Claiming.** Winners have 7 days to call `claim(day)`. After that, anyone can call `sweep(day)` to move unclaimed prizes into the current day's pot instead of leaving them stuck.
- **Settings.** The owner can change the maze's settings, the entry fee, the holder token, the boosters, the referee address and the treasury address, and can pause new entries (submitting, settling and claiming keep working while paused). A settings change applies from the next UTC day, or immediately if nobody has entered the current day yet. Ownership transfers are two-step (the new owner has to accept).

Nothing here custodies funds beyond a single day's pot and its 7-day claim window; the referee key never touches the chain (it only signs off chain, see "How a paid run works" above).

### HamPowerUp.sol: an NFT that does something

**Live on Aurora Testnet:** [`0xe28b8E86028dED8D25b6B3800027032da37922a1`](https://explorer.testnet.aurora.dev/address/0xe28b8E86028dED8D25b6B3800027032da37922a1), source verified on the explorer.

`mint()` is free, one per wallet, up to 500 total. Each one is a self contained ERC-721: `tokenURI` returns its metadata and art as an on-chain data URI (an inline SVG), so there is nothing hosted off-chain to go missing.

Holding one is not just cosmetic. `HamDailyRun.boostOf()` reads `balanceOf(player)` on any registered booster token, and that function has the same signature on an ERC-721 as it does on an ERC-20 (both return a token count for an address). Registering `HamPowerUp` as a booster from `/admin`, minimum balance `1`, needs no change to `HamDailyRun.sol` at all: owning the NFT then measurably raises a player's points, and their share of a real daily pot, on every run.

Deploy it from `/deploy` alongside the main contract, then register it as a booster from `/admin`.

## Built with

[three.js](https://threejs.org) (rendering), [ethers](https://docs.ethers.org) (wallet and contract calls), [esbuild](https://esbuild.github.io) (bundling), [Foundry](https://getfoundry.sh) with forge-std (contracts and tests), Aurora on NEAR (chain).

## Credits

- Game design, mechanics, art direction and contracts: **Miracle Otugo**
- Music: **Rere Aiyemomi**
- The game's code was written with help from Claude (Anthropic).

## License

MIT, see `LICENSE`. The music is © Rere Aiyemomi and is not covered by the MIT license.
