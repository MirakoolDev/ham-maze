// Wallet and contract calls for paid runs. Practice runs never touch this. Two contracts, by the chain's `flow`:
//   daily (HamDailyRun):    enter (pay the fee), play, the referee checks the run, submitRun records it.
//   robinhood (HamRobinhood): play first, the referee checks the run, then one playRun call pays the fee (or uses
//                           a holder's free run), mints the Score NFT and ranks it.
import { BrowserProvider, JsonRpcProvider, Contract, formatEther, parseEther, isAddress, getAddress, ZeroAddress } from 'ethers';
import { CHAIN, CHAIN_KEY, FLOW, PFP, FEEDER } from './config.js';
import { pickProvider } from './wallet.js';

const ABI = [
  'function entryFee() view returns (uint256)',
  'function currentDay() view returns (uint256)',
  'function enter(address referrer) payable returns (uint32)',
  'function submitRun(uint256 day, uint32 attempt, uint32 points, uint32 timeMs, bytes signature)',
  'function dayInfo(uint256) view returns (uint256 pot, uint256 unclaimed, uint256 settledAt, uint256 entryCount, address[3] top, uint32[3] topPoints, uint32[3] topTime)',
  'function bestPoints(uint256,address) view returns (uint32)',
  'function boostOf(address) view returns (uint256)',
  'function prizeOf(uint256,address) view returns (uint256)',
  'function settle(uint256)',
  'function claim(uint256)',
  'error TooEarly()', 'error AlreadySettled()', 'error NotSettled()', 'error ClaimClosed()', 'error NothingToClaim()',
  'event Entered(uint256 indexed day, address indexed player, uint32 attempt, bool free, uint256 paid)',
  'event RunSubmitted(uint256 indexed day, address indexed player, uint32 attempt, uint32 points, uint32 boosted, uint32 timeMs, bool best)',
  'event DaySettled(uint256 indexed day, address[3] top, uint256[3] prize, uint256 treasury, uint256 rollover)',
];
const RH_ABI = [
  'function entryFee() view returns (uint256)',
  'function fundPot(uint256 day) payable',
  'function currentDay() view returns (uint256)',
  'function dayInfo(uint256) view returns (uint256 pot, uint256 unclaimed, uint256 settledAt, uint256 entryCount, uint256[3] topToken, uint32[3] topPoints, uint32[3] topTime)',
  'function scores(uint256) view returns (uint64 day, address player, uint32 attempt, uint32 points, uint32 timeMs, uint32 kills, bool completed, bool holder)',
  'function playRun(tuple(uint32 points, uint32 timeMs, uint32 kills, bool completed, uint32 attempt, uint16 boostBps, uint256 pass) r, bytes signature, address referrer) payable returns (uint256)',
  'function playFreeRun(tuple(uint32 points, uint32 timeMs, uint32 kills, bool completed, uint32 attempt, uint16 boostBps, uint256 pass) r, bytes signature, address referrer) returns (uint256)',
  // the leaderboard: prizes belong to whoever holds the winning Score NFT; claiming is two steps, CLAIM_DELAY apart
  'function ownerOf(uint256) view returns (address)',
  'function prizeOf(uint256) view returns (uint256)',
  'function claimIntentAt(uint256) view returns (uint256)',
  'function claimed(uint256) view returns (bool)',
  'function backersEndDay() view returns (uint256)',
  'function tokenURI(uint256) view returns (string)',
  'function settle(uint256)',
  'function claimIntent(uint256)',
  'function claimFinalize(uint256 tokenId, address to)',
  'error TooEarly()', 'error AlreadySettled()', 'error NotSettled()', 'error ClaimClosed()', 'error NothingToClaim()',
  'error NotTokenOwner()', 'error AlreadyClaimed()', 'error ClaimNotIntended()',
  'error WrongFee()', 'error BadSignature()', 'error DayClosed()', 'error BadTime()', 'error Paused()', 'error BadAttempt()', 'error NotPass()',
  'event RunPlayed(uint256 indexed day, address indexed player, uint32 attempt, uint256 tokenId, uint32 points, uint32 boosted, uint32 timeMs, bool paid)',
  'event DaySettled(uint256 indexed day, uint256[3] topToken, uint256[3] prize, uint256 treasury, uint256 rollover)',
];
// The repeat-run rule (HamRobinhood): each run after a wallet's first that day keeps fewer points.
const REPEAT_ABI = [
  'function currentDay() view returns (uint256)',
  'function attempts(uint256,address) view returns (uint32)',
  'function attemptShare(uint32) view returns (uint256)',
  'function streakOf(address) view returns (uint32 length, bool today)',
  'function streakBonusBps(uint32) view returns (uint256)',
];
// HAM PFP on Ethereum: polaroids reveal in mint order, from a block hash a few blocks after each mint
const PFP_ABI = [
  'function reveal(uint256 max) returns (uint256)',
  'function revealedCount() view returns (uint256)',
  'function isRevealed(uint256) view returns (bool)',
  'function drawBlockOf(uint256) view returns (uint256)',
  'function tokenURI(uint256) view returns (string)',
  'error NothingToReveal()',
  'event Redrawn(uint256 batch, uint256 drawBlock)',
];
const NFT_ABI = [
  'function mint() returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function MAX_SUPPLY() view returns (uint256)',
  'error AlreadyMinted()',
  'error SoldOut()',
];
// The referee runs as a Vercel function; on the local dev server (port 5173) it runs beside it on 5174.
const API = typeof location !== 'undefined' && location.port === '5173' ? `${location.protocol}//${location.hostname}:5174` : '';
const HEX = '0x' + CHAIN.id.toString(16);
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);

export const chain = {
  key: CHAIN_KEY, info: CHAIN, account: null, signer: null,
  enabled: () => !!CHAIN.contract,
  /** True on HamRobinhood chains: play first, then pay and record in one call. */
  payAfter: () => FLOW === 'robinhood',
  hasWallet: () => typeof window !== 'undefined' && !!window.ethereum,
  powerupEnabled: () => !!CHAIN.powerup,
  short,
  explorerTx: (h) => `${CHAIN.explorer}/tx/${h}`,

  reader() { return new Contract(CHAIN.contract, this.payAfter() ? RH_ABI : ABI, new JsonRpcProvider(CHAIN.rpc, CHAIN.id, { staticNetwork: true })); },

  // Connecting again (another run, another day) reuses this instead of re-prompting the wallet
  // every time: same provider, same account, as long as nothing actually needs fixing.
  _eth: null,

  /** True once connect() has run and the wallet is still on the right chain and account. */
  async _stillGood() {
    if (!this._eth || !this.signer || !this.account) return false;
    try {
      const [chainIdHex, accounts] = await Promise.all([
        this._eth.request({ method: 'eth_chainId' }),
        this._eth.request({ method: 'eth_accounts' }),
      ]);
      return chainIdHex?.toLowerCase() === HEX.toLowerCase() && accounts[0]?.toLowerCase() === this.account.toLowerCase();
    } catch { return false; }
  },

  /** Forget the connected wallet in this page (the wallet itself may keep its permission until revoked there). */
  disconnect() {
    const eth = this._eth;
    if (eth) eth.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }).catch(() => {}); // MetaMask and some others
    this._eth = null; this.signer = null; this.account = null;
  },

  /**
   * Switch to another account in the same wallet (the wallet shows its own account picker), or with `app`,
   * choose a wallet again from the ones installed. Returns the new account.
   */
  async switchWallet(app = false) {
    if (app || !this._eth) { this.disconnect(); this._eth = await pickProvider(true); }
    else await this._eth.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    this.signer = null; this.account = null;
    return this.connect();
  },

  async connect() {
    if (await this._stillGood()) return this.account; // no wallet popup: already connected, right chain
    const eth = this._eth || await pickProvider();
    let provider = new BrowserProvider(eth, 'any');
    // Silent first (no popup) - eth_requestAccounts re-prompts in some wallets even when already
    // permitted, which is exactly the "asks me to connect again for every run" friction.
    let accounts = await eth.request({ method: 'eth_accounts' }).catch(() => []);
    let acc = accounts[0];
    if (!acc) [acc] = await provider.send('eth_requestAccounts', []);
    const chainIdHex = await eth.request({ method: 'eth_chainId' }).catch(() => null);
    if (chainIdHex?.toLowerCase() !== HEX.toLowerCase()) {
      try { await provider.send('wallet_switchEthereumChain', [{ chainId: HEX }]); }
      catch (e) {
        if (e?.error?.code === 4902 || e?.code === 4902 || /unrecognized|not added|unknown chain/i.test(e?.message || '')) {
          await provider.send('wallet_addEthereumChain', [{ chainId: HEX, chainName: CHAIN.name, rpcUrls: [CHAIN.rpc], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, blockExplorerUrls: [CHAIN.explorer] }]);
        } else throw e;
      }
    }
    provider = new BrowserProvider(eth, 'any');
    this.signer = await provider.getSigner();
    this.account = getAddress(acc);
    this._eth = eth;
    return this.account;
  },

  /** Today's pot, run count and podium (read-only, no wallet needed). */
  /** ETH for the pot waiting in the HamPotFeeder on Ethereum (mint money not bridged yet), as a number. 0 if unknown. */
  async incoming() {
    if (FLOW !== 'robinhood' || !FEEDER) return 0;
    try {
      const f = new Contract(FEEDER, ['function unsplit() view returns (uint256)', 'function potOwed() view returns (uint256)'], new JsonRpcProvider(PFP.rpc, 1, { staticNetwork: true }));
      const [un, pot] = await Promise.all([f.unsplit(), f.potOwed()]);
      return Number(formatEther(pot + un - 2n * (un / 10n)));
    } catch { return 0; }
  },
  async today() {
    const k = this.reader();
    const day = Number(await k.currentDay());
    const [info, fee, backersEnd] = await Promise.all([
      k.dayInfo(day), k.entryFee(), this.payAfter() ? k.backersEndDay().catch(() => 0n) : Promise.resolve(0n),
    ]);
    const end = Number(backersEnd);
    return {
      day, fee: fee === 0n && CHAIN.startFee ? CHAIN.startFee : formatEther(fee), payFirst: this.payAfter() && fee === 0n && !!CHAIN.startFee,
      pot: formatEther(info.pot), entries: Number(info.entryCount),
      backersPaid: this.payAfter() && (end === 0 || day < end), backersEnd: end,
      top: await this._podium(k, info, false),
    };
  },

  // A day's top three. HamRobinhood ranks Score NFTs, not wallets: each place carries its token, who
  // played it, who holds it now (the holder claims), the run's kills and whether it reached the
  // monolith, and, once the day is settled, its prize and claim state.
  async _podium(k, info, settled) {
    if (!this.payAfter()) {
      return info.top.map((a, i) => ({ who: a, points: Number(info.topPoints[i]), timeMs: Number(info.topTime[i]) })).filter((t) => t.who !== ZeroAddress);
    }
    const places = info.topToken.map((t, i) => ({ token: Number(t), points: Number(info.topPoints[i]), timeMs: Number(info.topTime[i]) })).filter((p) => p.token);
    await Promise.all(places.map(async (p) => {
      const [s, owner] = await Promise.all([k.scores(p.token), k.ownerOf(p.token).catch(() => ZeroAddress)]);
      Object.assign(p, { who: s.player, holder: owner, kills: Number(s.kills), completed: s.completed, freeRun: s.holder });
      if (settled) {
        const [prize, done, intent] = await Promise.all([k.prizeOf(p.token), k.claimed(p.token), k.claimIntentAt(p.token)]);
        Object.assign(p, { prize: formatEther(prize), claimed: done, intentAt: Number(intent) });
      }
    }));
    return places;
  },

  // Event logs for `days` (day numbers, or null for every day), oldest first. Reads from CHAIN.fromBlock (the
  // contract's deploy block, when known); if the RPC refuses the whole range, it walks back in windows.
  async _logs(event, days) {
    const k = this.reader(), provider = k.runner;
    const frag = k.interface.getEvent(event);
    const topics = [frag.topicHash, days ? days.map((d) => '0x' + BigInt(d).toString(16).padStart(64, '0')) : null];
    const base = { address: CHAIN.contract, topics };
    const from = CHAIN.fromBlock || 0;
    let raw;
    try { raw = await provider.getLogs({ ...base, fromBlock: from, toBlock: 'latest' }); }
    catch {
      raw = [];
      const WINDOW = 200000, latest = await provider.getBlockNumber();
      for (let hi = latest, n = 0; hi >= from && n < 40; hi -= WINDOW, n++) {
        raw.unshift(...await provider.getLogs({ ...base, fromBlock: Math.max(from, hi - WINDOW + 1), toBlock: hi }));
      }
    }
    return raw.map((l) => ({ ...k.interface.parseLog(l).args.toObject(), block: l.blockNumber }));
  },

  /** Every recorded run on `days` (or every day): { day, player, token, points (as ranked), timeMs, paid }. */
  async runs(days) {
    if (this.payAfter()) {
      return (await this._logs('RunPlayed', days)).map((e) => ({ day: Number(e.day), player: e.player, token: Number(e.tokenId), points: Number(e.boosted), timeMs: Number(e.timeMs), paid: e.paid }));
    }
    return (await this._logs('RunSubmitted', days)).map((e) => ({ day: Number(e.day), player: e.player, token: 0, points: Number(e.boosted), timeMs: Number(e.timeMs), paid: true }));
  },

  /** What each settled day paid its top three: { day, winners: [token or address], prizes: [ETH] }. */
  async settlements(days) {
    return (await this._logs('DaySettled', days)).map((e) => ({
      day: Number(e.day), winners: (e.topToken || e.top).map((w) => (typeof w === 'bigint' ? Number(w) : w)), prizes: e.prize.map((v) => Number(formatEther(v))),
    }));
  },

  /** A Score NFT's image (a data: URI) from its on-chain tokenURI. */
  async scoreImage(tokenId) {
    const uri = await this.reader().tokenURI(tokenId);
    const json = uri.startsWith('data:application/json;base64,') ? atob(uri.slice(29)) : uri.replace(/^data:application\/json[^,]*,/, '');
    return JSON.parse(json).image || null;
  },

  // The `count` days before `before` (a day number), newest first. Same fields as today(), plus
  // whether the day has been settled (paid out).
  async pastDays(before, count) {
    const k = this.reader();
    const days = Array.from({ length: count }, (_, i) => before - 1 - i).filter((d) => d >= 0);
    const infos = await Promise.all(days.map((d) => k.dayInfo(d)));
    const out = await Promise.all(infos.map(async (info, i) => {
      const settled = Number(info.settledAt) > 0;
      return {
        day: days[i], pot: formatEther(info.pot), unclaimed: formatEther(info.unclaimed), entries: Number(info.entryCount),
        settled, settledAt: Number(info.settledAt),
        top: Number(info.entryCount) ? await this._podium(k, info, settled) : [],
      };
    }));
    // HamDailyRun: what each settled winner still has to claim (0 once claimed)
    if (!this.payAfter()) await Promise.all(out.filter((d) => d.settled).flatMap((d) => d.top.map(async (p) => { p.prize = formatEther(await k.prizeOf(d.day, p.who)); })));
    return out;
  },

  /** Pay out a finished day. Anyone can call it once the day is 15 minutes over; it only costs gas. */
  async settleDay(day) {
    await this.connect();
    await this._checkBalance();
    const k = new Contract(CHAIN.contract, this.payAfter() ? RH_ABI : ABI, this.signer);
    const tx = await k.settle(day);
    await tx.wait();
    return tx.hash;
  },

  /** Claim the connected wallet's prize for a settled day. */
  async claimDay(day) {
    await this.connect();
    await this._checkBalance();
    const k = new Contract(CHAIN.contract, ABI, this.signer);
    const tx = await k.claim(day);
    await tx.wait();
    return tx.hash;
  },

  /** HamRobinhood, step 1 of a prize claim: freezes the winning Score NFT; step 2 opens CLAIM_DELAY later. */
  async claimStart(tokenId) {
    await this.connect();
    await this._checkBalance();
    const tx = await new Contract(CHAIN.contract, RH_ABI, this.signer).claimIntent(tokenId);
    await tx.wait();
    return tx.hash;
  },

  /** HamRobinhood, step 2: pays the prize to the connected wallet (the Score NFT's holder). */
  async claimFinish(tokenId) {
    await this.connect();
    await this._checkBalance();
    const tx = await new Contract(CHAIN.contract, RH_ABI, this.signer).claimFinalize(tokenId, this.account);
    await tx.wait();
    return tx.hash;
  },

  /**
   * Checks the connected wallet actually has enough for `need` plus a small gas cushion before
   * sending anything, and throws our own plain message instead of letting it hit the chain and
   * come back as a wallet's opaque "missing revert data" / "insufficient funds" with no reason.
   */
  async _checkBalance(need = 0n) {
    const have = await this.signer.provider.getBalance(this.account);
    const GAS_CUSHION = 50000000000000n; // 0.00005 ETH: generous for Robinhood's low gas, just a floor check
    if (have < need + GAS_CUSHION) {
      const short = need > 0n ? `${formatEther(need)} ETH plus gas` : 'enough ETH for gas';
      throw new Error(`Your wallet only has ${formatEther(have)} ETH on ${CHAIN.name}, which isn't enough (needs ${short}).`);
    }
  },

  /**
   * The connected wallet's next run today and the share of its points that run keeps, e.g.
   * { run: 3, pct: 84 }. Null where the contract has no repeat-run rule (the Aurora test contract)
   * or the chain can't be read, so callers simply say nothing.
   */
  async nextRun(account = this.account) {
    if (!account || !this.enabled()) return null;
    const k = new Contract(CHAIN.contract, REPEAT_ABI, new JsonRpcProvider(CHAIN.rpc, CHAIN.id, { staticNetwork: true }));
    try {
      const attempt = await k.attempts(await k.currentDay(), account);
      const bps = await k.attemptShare(attempt);
      return { run: Number(attempt) + 1, pct: Number(bps) / 100 };
    } catch { return null; }
  },

  /**
   * The wallet's on-chain streak (HamRobinhood): { count, today, bonusPct } where bonusPct is the HAM Points
   * bonus its runs earn while the streak holds. Null where the contract has no streak or can't be read.
   */
  async streak(account = this.account) {
    if (!account || !this.enabled()) return null;
    const k = new Contract(CHAIN.contract, REPEAT_ABI, new JsonRpcProvider(CHAIN.rpc, CHAIN.id, { staticNetwork: true }));
    try {
      const [len, today] = await k.streakOf(account);
      const count = Number(len);
      // the bonus once today's run is in: the streak as it stands, or one longer if today isn't done yet
      const bps = count ? await k.streakBonusBps(today ? count : count + 1) : 0n;
      return { count, today, bonusPct: Number(bps) / 100 };
    } catch { return null; }
  },

  /** Who referred this player (?ref=0x...), or the zero address. */
  _referrer() {
    let ref = null;
    try { ref = new URLSearchParams(location.search).get('ref'); } catch {}
    return ref && isAddress(ref) ? getAddress(ref) : ZeroAddress;
  },

  /** HamRobinhood pay-first: on once the contract's own entry fee is 0 (the fee is then paid before the run). */
  async payFirst() {
    if (!this.payAfter() || !CHAIN.startFee) return false;
    try { return (await this.reader().entryFee()) === 0n; } catch { return false; }
  },

  async _referee(body) {
    const res = await fetch(`${API}/api/referee`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: CHAIN_KEY, player: this.account, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(out.error || `Referee answered ${res.status}`); e.status = res.status; throw e; }
    return out;
  },

  /**
   * HamRobinhood pay-first: open one run. A holder's free run if `free` (the pass is spent now), otherwise pay the
   * start fee into today's pot first. Returns the ticket { id, day, attempt, pass, free, payAfter, payFirst }.
   * Whatever happens to the run after this, the payment stays in the pot.
   */
  async startRun(free, onPaying) {
    await this.connect();
    let out;
    if (free) out = await this._referee({ action: 'start', free: true });
    else {
      const k = new Contract(CHAIN.contract, RH_ABI, this.signer);
      const day = await this.reader().currentDay();
      const value = parseEther(CHAIN.startFee);
      await this._checkBalance(value);
      const tx = await k.fundPot(day, { value });
      onPaying && onPaying();
      await tx.wait();
      // the referee reads the receipt from its own node, which can be a moment behind
      for (let i = 0; ; i++) {
        try { out = await this._referee({ action: 'start', tx: tx.hash }); break; }
        catch (e) { if (e.status !== 402 || i >= 5) throw e; await new Promise((r) => setTimeout(r, 1500)); }
      }
    }
    return { id: out.ticket, day: out.day, attempt: out.attempt, pass: out.pass, free: out.free, payAfter: true, payFirst: true, went: false };
  },

  /** Pay-first: tell the referee the run has started (the timer just started). Once per ticket. */
  go(ticket) {
    if (!ticket || ticket.went) return;
    ticket.went = true;
    const send = (n) => this._referee({ action: 'go', ticket: ticket.id }).catch(() => { if (n) setTimeout(() => send(n - 1), 1500); });
    send(2);
  },

  /**
   * HamRobinhood: a ticket for a run that is paid for at the end, { day, attempt, payAfter: true }. Nothing is
   * sent; it only connects the wallet so the referee can sign for it once the run is over.
   */
  async ticketForLater() {
    await this.connect();
    const k = this.reader();
    const day = Number(await k.currentDay());
    const next = await this.nextRun();
    return { day, attempt: next ? next.run - 1 : 0, payAfter: true };
  },

  /**
   * HamRobinhood: the perks this wallet's Ethereum holdings give today (the HAM PFP, the FundingWorks backer
   * pass), as the referee reads them: { pass, boostBps, skins, guns }. pass !== '0' means today's run is free.
   * The referee signs the same perks into the run, so this is only for showing them. Null if it can't tell.
   */
  async perks() {
    if (!this.account) return null;
    try {
      const res = await fetch(`${API}/api/perks?chain=${CHAIN_KEY}&player=${this.account}`);
      return res.ok ? await res.json() : null;
    } catch { return null; }
  },

  /** HamRobinhood: what recording a run costs this wallet right now, in wei (0 for a holder's free run). */
  async feeNow() {
    const fee = await this.reader().entryFee();
    if (fee === 0n) return 0n; // pay-first: paid before the run
    const perks = await this.perks();
    return perks && perks.pass !== '0' ? 0n : fee;
  },

  /** HamRobinhood: pay (or use the free run), record the signed run and mint its Score, all in one call. */
  async playRun(signed) {
    await this.connect();
    const k = new Contract(CHAIN.contract, RH_ABI, this.signer);
    const pass = BigInt(signed.pass ?? 0);
    const r = [signed.points, signed.timeMs, signed.kills, signed.completed, signed.attempt, signed.boostBps ?? 0, pass];
    let tx;
    if (pass !== 0n) tx = await k.playFreeRun(r, signed.signature, this._referrer()); // the referee found a pass with today's free run
    else {
      const value = await this.reader().entryFee();
      await this._checkBalance(value);
      tx = await k.playRun(r, signed.signature, this._referrer(), { value });
    }
    const rc = await tx.wait();
    for (const log of rc.logs) {
      try {
        const ev = k.interface.parseLog(log);
        if (ev?.name === 'RunPlayed') return { boosted: Number(ev.args.boosted), tokenId: Number(ev.args.tokenId), paid: ev.args.paid, tx: tx.hash };
      } catch {}
    }
    throw new Error('The run went through but its receipt had no RunPlayed event');
  },

  /** Pay for one run. Returns the ticket { day, attempt } the run will be recorded against. */
  async enter() {
    await this.connect(); // cheap if already connected and on the right chain; fixes it otherwise
    const k = new Contract(CHAIN.contract, ABI, this.signer);
    const referrer = this._referrer();
    const fee = await k.entryFee();
    await this._checkBalance(fee);
    const tx = await k.enter(referrer, { value: fee });
    const rc = await tx.wait();
    for (const log of rc.logs) {
      try { const ev = k.interface.parseLog(log); if (ev?.name === 'Entered') return { day: Number(ev.args.day), attempt: Number(ev.args.attempt), tx: tx.hash }; } catch {}
    }
    throw new Error('Entry went through but its receipt had no Entered event');
  },

  /** Ask the referee to check the run and sign its points. */
  async check(ticket, run) {
    const res = await fetch(`${API}/api/referee`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chain: CHAIN_KEY, player: this.account, day: ticket.day, attempt: ticket.attempt, run, ticket: ticket.id || undefined }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Referee answered ${res.status}`);
    return out;
  },

  /** Record the signed run on-chain. Returns { boosted, best, tx }. */
  async submit(signed) {
    await this.connect(); // the wallet may have drifted chain/account since enter()
    await this._checkBalance();
    const k = new Contract(CHAIN.contract, ABI, this.signer);
    const tx = await k.submitRun(signed.day, signed.attempt, signed.points, signed.timeMs, signed.signature);
    const rc = await tx.wait();
    for (const log of rc.logs) {
      try { const ev = k.interface.parseLog(log); if (ev?.name === 'RunSubmitted') return { boosted: Number(ev.args.boosted), best: ev.args.best, tx: tx.hash }; } catch {}
    }
    return { boosted: signed.points, best: false, tx: tx.hash };
  },

  /** Whether `account` already holds the power-up NFT, read-only, no wallet needed. */
  async powerupOwned(account) {
    const k = new Contract(CHAIN.powerup, NFT_ABI, new JsonRpcProvider(CHAIN.rpc, CHAIN.id, { staticNetwork: true }));
    return (await k.balanceOf(account)) > 0n;
  },

  /** How many of the power-up NFT are left, read-only, no wallet needed. */
  async powerupSupply() {
    const k = new Contract(CHAIN.powerup, NFT_ABI, new JsonRpcProvider(CHAIN.rpc, CHAIN.id, { staticNetwork: true }));
    const [total, max] = await Promise.all([k.totalSupply(), k.MAX_SUPPLY()]);
    return { total: Number(total), max: Number(max) };
  },

  /** Mint the power-up NFT. Free; one per wallet. Returns the tx hash. */
  async mintPowerup() {
    await this.connect();
    await this._checkBalance();
    const k = new Contract(CHAIN.powerup, NFT_ABI, this.signer);
    const tx = await k.mint();
    const rc = await tx.wait();
    return rc.hash;
  },

  /**
   * Develop (reveal) a polaroid from the lobby: one transaction on Ethereum, which also develops any older
   * polaroids still waiting in line (they reveal in mint order). Returns { revealed, waitBlocks, redrawn }.
   * The wallet is switched to Ethereum for it and back to the game's chain after.
   */
  /** The developed image of a PFP (null while it's still on the cover): its tokenURI names the row. */
  async pfpImage(id) {
    const reader = new Contract(PFP.address, PFP_ABI, new JsonRpcProvider(PFP.rpc, PFP.chainId, { staticNetwork: true }));
    const m = /(\d+)\.json$/.exec(await reader.tokenURI(BigInt(id)));
    return m ? PFP.images.map((base) => `${base}${m[1].padStart(4, '0')}.png`) : null;
  },
  /** Develop (reveal) up to PFP `upTo` (default `id`): one reveal() that also develops everyone's ahead in line.
   *  `status(phase)` hears 'wallet' (asking the wallet) and 'mining' (sent, waiting for the block). */
  async developPolaroid(id, upTo = id, status = () => {}) {
    const eth = this._eth || await pickProvider();
    const reader = new Contract(PFP.address, PFP_ABI, new JsonRpcProvider(PFP.rpc, PFP.chainId, { staticNetwork: true }));
    const tokenId = BigInt(id), last = BigInt(upTo) > tokenId ? BigInt(upTo) : tokenId;
    if (await reader.isRevealed(tokenId)) return { revealed: true };
    const waitFor = async () => {
      const [draw, head] = await Promise.all([reader.drawBlockOf(tokenId), reader.runner.provider.getBlockNumber()]);
      return BigInt(head) <= draw ? Number(draw - BigInt(head)) + 1 : 0;
    };
    const early = await waitFor();
    if (early) return { revealed: false, waitBlocks: early };
    const done = await reader.revealedCount();
    status('wallet');
    let [acc] = await eth.request({ method: 'eth_accounts' }).catch(() => []);
    if (!acc) [acc] = await eth.request({ method: 'eth_requestAccounts' });
    const pfpHex = '0x' + PFP.chainId.toString(16);
    if ((await eth.request({ method: 'eth_chainId' }))?.toLowerCase() !== pfpHex) {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: pfpHex }] });
    }
    try {
      const signer = await new BrowserProvider(eth, 'any').getSigner();
      const k = new Contract(PFP.address, PFP_ABI, signer);
      const tx = await k.reveal(last - done);
      status('mining');
      const rc = await tx.wait();
      const redrawn = rc.logs.some((l) => { try { return k.interface.parseLog(l)?.name === 'Redrawn'; } catch { return false; } });
      const revealed = await reader.isRevealed(tokenId);
      // its draw block had aged out (over 256 blocks): this one set a fresh one, a few blocks ahead
      return { revealed, redrawn, waitBlocks: revealed ? 0 : Math.max(1, await waitFor()) };
    } finally {
      // back to the game's chain, quietly; the next paid action asks again if this is refused
      eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: HEX }] }).catch(() => {});
    }
  },
};
