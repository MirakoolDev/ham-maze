// POST /api/referee: checks a finished run and signs its points, for HamDailyRun.submitRun or, on a chain whose
// flow is 'robinhood', for HamRobinhood.playRun.
// Body: { chain, player, day, attempt, run: { timeMs, walked, kills, rivals, completed } }
// For HamRobinhood the attempt is not the client's to choose: the run is signed for the wallet's next attempt
// today (attempts(day, player)), which is what playRun checks the signature against.
// The referee rebuilds the day's maze from the seed and the on-chain settings, computes the shortest route itself,
// rejects runs that are physically impossible, scores the run with the shared formula and signs that score.
// It never trusts points sent by the client. Env: REFEREE_KEY (hex private key), optional HAM_CONTRACT_<CHAIN>.
import { JsonRpcProvider, Contract, Wallet, getBytes, isAddress, getAddress, parseEther } from 'ethers';
import { CHAINS, FIELDS } from '../src/config.js';
import { dailySeed } from '../src/maze.js';
import { dayMaze, shortestMetres, scoreRun, implausible, stepsToGoal, scorePartial, implausiblePartial } from '../src/score.js';
import { blinkSkipMetres } from '../src/crates.js';
import { nextAttempt, CounterUnavailable, claim, put, get, del } from './run-counter.js';
import { perksFor, passPeriod, walletFreeKey, FREE_TTL } from './perks.js';

const ABI = [
  'function configFor(uint256) view returns (tuple(uint8,uint8,uint8,uint8,uint8,uint8,uint8,uint8))',
  'function attempts(uint256,address) view returns (uint32)',
  'function attemptUsed(uint256,address,uint32) view returns (bool)',
  'function runDigest(uint256,address,uint32,uint32,uint32) view returns (bytes32)',
  'function referee() view returns (address)',
  'function currentDay() view returns (uint256)',
];

const RH_ABI = [
  'function configFor(uint256) view returns (tuple(uint8,uint8,uint8,uint8,uint8,uint8,uint8,uint8))',
  'function attempts(uint256,address) view returns (uint32)',
  'function runDigest(uint256,address,uint32,uint32,uint32,uint32,bool,uint16,uint256) view returns (bytes32)',
  'function freeRunUsed(uint256,uint256) view returns (bool)',
  'function MAX_RUN_POINTS() view returns (uint32)',
  'function referee() view returns (address)',
  'function currentDay() view returns (uint256)',
  'function entryFee() view returns (uint256)',
  'event PotSeeded(uint256 indexed day, address indexed from, uint256 amount)',
];

export function contractFor(chainKey) {
  const env = process.env[`HAM_CONTRACT_${chainKey.toUpperCase().replace(/-/g, '_')}`];
  return env || CHAINS[chainKey]?.contract || '';
}

export async function referee(body, key = process.env.REFEREE_KEY) {
  if (!key) return fail(500, 'Referee key not configured');
  const { chain, player, day, attempt, run } = body || {};
  const c = CHAINS[chain];
  if (c && c.flow === 'robinhood' && (body.action === 'start' || body.action === 'go')) {
    const address = contractFor(chain);
    if (!isAddress(address) || !isAddress(player)) return fail(400, 'Bad contract or player');
    const k = new Contract(address, RH_ABI, new JsonRpcProvider(c.rpc, c.id, { staticNetwork: true }));
    try { return body.action === 'start' ? await startRun({ chain, c, p: getAddress(player), tx: body.tx, free: body.free === true }, k, new Wallet(key)) : await goRun(body.ticket, getAddress(player)); }
    catch (e) { if (e instanceof CounterUnavailable) return fail(503, e.message); throw e; }
  }
  if (!c) return fail(400, 'Unknown chain');
  const address = contractFor(chain);
  if (!isAddress(address)) return fail(400, 'No contract on this chain yet');
  if (!isAddress(player)) return fail(400, 'Bad player');
  if (!Number.isInteger(day) || !Number.isInteger(attempt) || attempt < 0) return fail(400, 'Bad day or attempt');
  if (!run || typeof run !== 'object') return fail(400, 'Missing run');
  const r = { timeMs: Math.round(Number(run.timeMs)), walked: Number(run.walked), kills: Math.round(Number(run.kills) || 0), rivals: Math.round(Number(run.rivals) || 0) };

  const provider = new JsonRpcProvider(c.rpc, c.id, { staticNetwork: true });
  const wallet = new Wallet(key);
  const p = getAddress(player);
  if (c.flow === 'robinhood') {
    r.stepsLeft = Math.round(Number(run.stepsLeft));
    try { return await robinhood({ chain, day, p, r, completed: run.completed === true, ticket: body.ticket }, new Contract(address, RH_ABI, provider), wallet); }
    catch (e) { if (e instanceof CounterUnavailable) return fail(503, e.message); throw e; }
  }
  const k = new Contract(address, ABI, provider);
  const [ref, today, bought, used, cfgRaw] = await Promise.all([k.referee(), k.currentDay(), k.attempts(day, p), k.attemptUsed(day, p, attempt), k.configFor(day)]);
  if (getAddress(ref) !== wallet.address) return fail(500, 'This server is not the contract\'s referee');
  if (BigInt(day) !== today && BigInt(day) + 1n !== today) return fail(400, 'That day is closed');
  if (BigInt(attempt) >= bought) return fail(400, 'No paid run with that number');
  if (used) return fail(400, 'That run was already recorded');

  const cfg = Object.fromEntries(FIELDS.map((f, i) => [f.key, Number(cfgRaw[i])]));
  const maze = dayMaze(dailySeed(new Date(day * 86400e3)), cfg);
  const shortest = shortestMetres(maze, cfg.cellSize);
  const why = implausible(r, shortest, cfg, blinkSkipMetres(maze, cfg.cellSize));
  if (why) return fail(422, `Run rejected: ${why}`);

  const score = scoreRun(r, shortest);
  const points = Math.min(score.total, 0xffffffff);
  const digest = await k.runDigest(day, p, attempt, points, r.timeMs);
  const signature = await wallet.signMessage(getBytes(digest));
  return { status: 200, body: { chain, day, attempt, player: p, points, timeMs: r.timeMs, breakdown: score, shortest: Math.round(shortest), signature } };
}

// ── HamRobinhood, pay first ────────────────────────────────────────────────────────────────
// Once the owner sets the contract's entryFee to 0, a pot run is paid before it starts: the player sends the
// fee into today's pot with fundPot(today), then asks for a run here ({ action: 'start', tx }). The payment
// is spent at that moment and opens exactly one run (a ticket). The ticket is held to the time the run
// actually starts ({ action: 'go' }, sent when the timer starts) and gets exactly one signature, for the run
// it was opened for. Not recording it, dying or quitting leaves the money in the pot. A holder's free run
// works the same way ({ action: 'start', free: true }): the pass is spent at the start, not at the record.
// While entryFee is above 0 the old pay-at-the-end flow still works, so switching is one owner transaction.
const START_SLACK_MS = 5 * 60_000; // from 'go' to the check: the run's own time plus this, for pauses and the network
const fail = (status, error) => ({ status, body: { error } });

async function startRun({ chain, c, p, tx, free }, k, wallet) {
  const [ref, today, onChainFee] = await Promise.all([k.referee(), k.currentDay(), k.entryFee()]);
  if (getAddress(ref) !== wallet.address) return fail(500, 'This server is not the contract\'s referee');
  if (onChainFee !== 0n) return fail(409, 'Pay-first is not switched on: pay when you record instead');
  const day = Number(today), contract = (await k.getAddress()).toLowerCase();
  let pass = 0n, id;
  if (free) {
    const perks = await perksFor(p, k, today, undefined, async (key, daily) => (await get(`ham:free:${contract}:${passPeriod(today, daily)}:${key}`)) !== null,
      async (daily) => (await get(walletFreeKey(contract, today, daily, p))) !== null);
    if (perks.pass === 0n) return fail(409, 'No free run left: pay to play');
    pass = perks.pass;
    const daily = perks.passDaily;
    id = `f:${day}:${pass.toString(36)}`;
    // the wallet's cap first (one daily, one weekly), then the pass itself
    const wkey = walletFreeKey(contract, today, daily, p);
    if (!(await claim(wkey, pass.toString(), FREE_TTL))) return fail(409, 'That free run was just used: try again');
    if (!(await claim(`ham:free:${contract}:${passPeriod(today, daily)}:${pass}`, p, FREE_TTL))) { await del(wkey); return fail(409, 'That free run was just used: try again'); }
  } else {
    if (!/^0x[0-9a-fA-F]{64}$/.test(tx || '')) return fail(400, 'Missing payment');
    const rc = await k.runner.provider.getTransactionReceipt(tx);
    if (!rc || rc.status !== 1) return fail(402, 'That payment has not gone through yet');
    if (getAddress(rc.from) !== p || !rc.to || rc.to.toLowerCase() !== contract) return fail(402, 'That payment is not this wallet\'s payment to the game');
    const need = parseEther(c.startFee || '0');
    const paid = rc.logs.filter((l) => l.address.toLowerCase() === contract).map((l) => { try { return k.interface.parseLog(l); } catch { return null; } })
      .find((e) => e?.name === 'PotSeeded' && Number(e.args.day) === day && getAddress(e.args.from) === p && e.args.amount >= need);
    if (!paid) return fail(402, `That payment isn't ${c.startFee} ETH into today's pot`);
    id = `p:${tx.toLowerCase()}`;
    if (!(await claim(`ham:paid:${id}`, p))) return fail(409, 'That payment already started a run');
  }
  // the run counts toward the repeat-run cut now, whether or not it's ever recorded
  const attempt = await nextAttempt({ contract, day, player: p, onChain: Number(await k.attempts(day, p)) });
  await put(`ham:ticket:${id}`, JSON.stringify({ day, player: p, attempt, pass: pass.toString(), at: Date.now() }));
  return { status: 200, body: { chain, ticket: id, day, attempt, pass: pass.toString(), free: pass !== 0n } };
}

async function goRun(id, p) {
  const t = JSON.parse((await get(`ham:ticket:${id}`)) || 'null');
  if (!t || t.player !== p) return fail(404, 'No such run');
  await claim(`ham:go:${id}`, Date.now()); // only the first go counts
  return { status: 200, body: { ok: true } };
}

// HamRobinhood: the run is signed for today's maze. Pay-first (entryFee 0): only against its ticket, once, with
// the ticket's attempt and pass. Pay-at-the-end (entryFee above 0): with the referee's own count of runs it has
// signed for this wallet today (see run-counter.js) and a pass whose free run today is unused, if it holds one.
// Perks are read now on Ethereum (perks.js), so a token borrowed for one transaction can't boost a run.
async function robinhood({ chain, day, p, r, completed, ticket }, k, wallet) {
  const [ref, today, fee] = await Promise.all([k.referee(), k.currentDay(), k.entryFee()]);
  if (getAddress(ref) !== wallet.address) return fail(500, 'This server is not the contract\'s referee');
  if (BigInt(day) !== today) return fail(400, 'That day\'s maze has closed, so this run can no longer be recorded');

  let t = null;
  if (fee === 0n) {
    if (!ticket) return fail(402, 'This run was not paid for before it started');
    t = JSON.parse((await get(`ham:ticket:${ticket}`)) || 'null');
    if (!t || t.player !== p || t.day !== day) return fail(404, 'No paid run found for this wallet today');
    const done = await get(`ham:sig:${ticket}`);
    if (done) return JSON.parse(done); // one answer per run: a repeat ask gets the same one
    const go = Number(await get(`ham:go:${ticket}`));
    if (!go) return fail(409, 'This run never started');
    const since = Date.now() - go;
    if (r.timeMs > since + 5000 || since > r.timeMs + START_SLACK_MS) {
      const out = fail(422, 'This run does not match the run that was paid for');
      await put(`ham:sig:${ticket}`, JSON.stringify(out));
      return out;
    }
  }
  // A finished run scores speed, route and sentries; an unfinished one (died, or ended early) scores its sentries
  // and how far along the route it got. With a ticket, the check itself spends it either way, so a paid run
  // can't be tried again.
  const spend = async (out) => { if (t) await put(`ham:sig:${ticket}`, JSON.stringify(out)); return out; };
  const [onChain, cfgRaw, perks, maxPoints] = await Promise.all([k.attempts(day, p), k.configFor(day), perksFor(p, k, day), k.MAX_RUN_POINTS()]);

  const cfg = Object.fromEntries(FIELDS.map((f, i) => [f.key, Number(cfgRaw[i])]));
  const maze = dayMaze(dailySeed(new Date(day * 86400e3)), cfg);
  const shortest = shortestMetres(maze, cfg.cellSize);
  const skip = blinkSkipMetres(maze, cfg.cellSize);
  let score;
  if (completed) {
    const why = implausible(r, shortest, cfg, skip);
    if (why) return spend(fail(422, `Run rejected: ${why}`));
    score = scoreRun(r, shortest);
  } else {
    const dist = stepsToGoal(maze), start = dist[0];
    if (!Number.isInteger(r.stepsLeft) || r.stepsLeft < 0 || r.stepsLeft > Math.max(...dist)) return spend(fail(422, 'Run rejected: bad numbers'));
    r.progress = start > 0 ? Math.max(0, 1 - r.stepsLeft / start) : 0;
    const why = implausiblePartial(r, shortest, cfg, skip);
    if (why) return spend(fail(422, `Run rejected: ${why}`));
    score = scorePartial(r);
    if (score.total <= 0) return spend(fail(422, 'Nothing to record yet: no sentries destroyed and no ground gained'));
  }
  const points = Math.min(score.total, Number(maxPoints));
  const boostBps = perks.boostBps;
  let attempt, pass;
  if (t) { attempt = t.attempt; pass = BigInt(t.pass); }
  else {
    pass = perks.pass;
    attempt = await nextAttempt({ contract: await k.getAddress(), day, player: p, onChain: Number(onChain) });
  }
  const digest = await k.runDigest(day, p, attempt, points, r.timeMs, r.kills, completed, boostBps, pass);
  const signature = await wallet.signMessage(getBytes(digest));
  const out = { status: 200, body: { chain, day, attempt, boostBps, pass: pass.toString(), player: p, points, timeMs: r.timeMs, kills: r.kills, completed, breakdown: score, shortest: Math.round(shortest), signature, ticket: ticket || null } };
  if (t && !(await claim(`ham:sig:${ticket}`, JSON.stringify(out)))) return JSON.parse(await get(`ham:sig:${ticket}`));
  return out;
}

export default async function handler(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const out = await referee(body);
    res.status(out.status).json(out.body);
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message || 'Referee error' });
  }
}
