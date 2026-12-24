// HAM's assets live on Ethereum, the game on Robinhood Chain. This reads what a wallet holds on Ethereum and
// turns it into the perks the referee signs into a run (HamRobinhood never reads Ethereum itself):
//   pass     - a pass with a free run still unused, as HamRobinhood's key, or 0n (a paid run). A wallet gets at most
//              one daily free run a day (a Home key PFP, Perk with dailyRun, or the backer pass) and one weekly free
//              run a game week (any other PFP; weeks start every 7th game day), however many it holds.
//              HamRobinhood only records the day a pass was used, so the week rule and the wallet cap are kept here.
//   boostBps - the point boost, from the best Perk among the wallet's PFPs (capped at 5000)
//   skins, guns - what the wallet's PFPs unlock in the game (cosmetic; not signed)
// What each PFP trait slot and value means is design/pfp/traits.json, the same list the art is made from.
// GET /api/perks?chain=robinhood&player=0x... returns them, so the lobby can show "free run" before playing,
// plus `polaroids`: each PFP with its traits, so the lobby can dress the runner. Without a live Robinhood
// contract (or on another chain) it returns only { polaroids, backer }.
//
// Pass keys: (collection << 160) | id. Collection 1 is the HAM PFP and id its token id. Collection 2 is the
// FundingWorks backer pass; it can't be transferred, so one pass per wallet and id is the holder's address.
//
// Env: ETH_RPC (default a public node), HAM_PFP_ADDRESS, HAM_BACKER_PASS (the FundingWorks pass ERC-721).
// With neither set, every run is a plain paid run with no boost.
//
// Known gap: a PFP held by a contract (an NFT pool, a staking or lending escrow) earns nobody a perk
// until someone takes it back out. Plain OpenSea listings don't move the PFP, so a listed one still counts.
import { JsonRpcProvider, Contract, isAddress, getAddress } from 'ethers';
import TRAITS from '../design/pfp/traits.json' with { type: 'json' };

const slotOf = (game) => TRAITS.slots.find((s) => s.game === game);
const SKIN = slotOf('skin'), GUN = slotOf('gun'), PERK = slotOf('perk');
export const PERKS = PERK.values; // value id -> { name, boostBps }
export const BACKER_BOOST_BPS = 0; // the backer pass gives a free run; its 10% of pots is paid separately
const MAX_BOOST_BPS = 5000;
const ROW = 12; // bytes per PFP in HamPfp.holdingsOf (HamPfp.ROW)

const PFP_ABI = ['function holdingsOf(address) view returns (uint256[] ids, bytes traits)'];
const PASS_ABI = ['function balanceOf(address) view returns (uint256)'];
const RH_ABI = ['function freeRunUsed(uint256,uint256) view returns (bool)', 'function currentDay() view returns (uint256)'];

export const passKey = (collection, id) => (BigInt(collection) << 160n) | BigInt(id);

let _eth = null;
function eth() {
  if (!_eth) _eth = new JsonRpcProvider(process.env.ETH_RPC || 'https://ethereum-rpc.publicnode.com', 1, { staticNetwork: true });
  return _eth;
}

/** The wallet's Ethereum holdings: PFPs with traits, and whether it holds a backer pass. */
export async function holdings(player, provider = eth()) {
  const pfpAddr = process.env.HAM_PFP_ADDRESS, passAddr = process.env.HAM_BACKER_PASS;
  const [pfp, backer] = await Promise.all([
    isAddress(pfpAddr) ? new Contract(pfpAddr, PFP_ABI, provider).holdingsOf(player) : null,
    isAddress(passAddr) ? new Contract(passAddr, PASS_ABI, provider).balanceOf(player) : 0n,
  ]);
  const pfps = [];
  if (pfp) {
    const t = typeof pfp.traits === 'string' ? Buffer.from(pfp.traits.slice(2), 'hex') : Buffer.from(pfp.traits);
    pfp.ids.forEach((id, i) => {
      const row = t.subarray(i * ROW, i * ROW + ROW);
      // all zero = not revealed yet (it reveals a few blocks after its mint)
      const revealed = row.some((b) => b !== 0);
      const traits = revealed ? Object.fromEntries(TRAITS.slots.map((s) => [s.trait, s.values[row[s.slot]]?.name ?? null])) : null;
      pfps.push({ id: BigInt(id), revealed, traits, skin: revealed ? SKIN.values[row[SKIN.slot]]?.unlocks : undefined, gun: revealed ? GUN.values[row[GUN.slot]]?.unlocks : undefined, perk: revealed ? row[PERK.slot] : 0, daily: revealed && !!PERKS[row[PERK.slot]]?.dailyRun });
    });
  }
  return { pfps, backer: BigInt(backer) > 0n };
}

/**
 * The perks to sign into today's run for `player`. `game` is HamRobinhood (a Contract on Robinhood), used only to
 * skip passes whose free run is already spent (today for daily passes, this week for the rest).
 */
/** The period a pass's free run belongs to: the day for daily passes, the game week (from every 7th day) for the rest. */
export const passPeriod = (day, daily) => (daily ? `d${day}` : `w${BigInt(day) - (BigInt(day) % 7n)}`);

// A wallet's cap, whatever it holds: one daily free run a day (a Home key or the backer pass) and one weekly free
// run a week (any other polaroid). Kept by the referee (Redis), since the contract only counts per pass.
export const FREE_TTL = 8 * 86400; // longer than a game week, so a weekly claim outlives its week
export const walletFreeKey = (contract, day, daily, player) => `ham:wfree:${contract}:${passPeriod(day, daily)}:${String(player).toLowerCase()}`;

export async function perksFor(player, game, day, provider, skip = null, capped = null) {
  const p = getAddress(player);
  const h = await holdings(p, provider);
  let boostBps = h.backer ? BACKER_BOOST_BPS : 0;
  for (const f of h.pfps) boostBps = Math.max(boostBps, PERKS[f.perk]?.boostBps ?? 0);
  boostBps = Math.min(boostBps, MAX_BOOST_BPS);

  // daily passes first (a Home key, the backer pass), then the weekly ones
  const candidates = [
    ...h.pfps.filter((f) => f.daily).map((f) => ({ key: passKey(1, f.id), daily: true })),
    ...(h.backer ? [{ key: passKey(2, BigInt(p)), daily: true }] : []),
    ...h.pfps.filter((f) => !f.daily).map((f) => ({ key: passKey(1, f.id), daily: false })),
  ];
  const today = BigInt(day), weekStart = today - (today % 7n);
  let pass = 0n, passDaily = false;
  const full = capped ? { true: await capped(true), false: await capped(false) } : { true: false, false: false };
  for (const c of candidates.filter((c) => !full[c.daily]).slice(0, 25)) {
    const days = c.daily ? [today] : Array.from({ length: Number(today - weekStart) + 1 }, (_, i) => weekStart + BigInt(i));
    const used = await Promise.all(days.map((d) => game.freeRunUsed(d, c.key)));
    if (used.some(Boolean)) continue;
    if (skip && await skip(c.key, c.daily)) continue; // already spent on a run that started (pay-first)
    pass = c.key; passDaily = c.daily; break;
  }
  return { pass, passDaily, boostBps, skins: [...new Set(h.pfps.map((f) => f.skin).filter(Boolean))], guns: [...new Set(h.pfps.map((f) => f.gun).filter(Boolean))], pfps: h.pfps.length, backer: h.backer, polaroids: polaroidsOut(h.pfps) };
}

/** Each polaroid for the lobby: its id, its traits by name, and what it does in the game. */
export const polaroidsOut = (pfps) => pfps.map((f) => ({ id: f.id.toString(), revealed: f.revealed, traits: f.traits, skin: f.skin || null, gun: f.gun || null, perk: PERKS[f.perk]?.name || 'None', boostBps: PERKS[f.perk]?.boostBps ?? 0, daily: f.daily }));

export default async function handler(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  try {
    const url = new URL(req.url, 'http://x');
    const { CHAINS } = await import('../src/config.js');
    const { contractFor } = await import('./referee.js');
    const c = CHAINS[url.searchParams.get('chain')], player = url.searchParams.get('player');
    if (!isAddress(player)) return res.status(400).json({ error: 'Bad player' });
    // the lobby on any chain: just what the wallet holds on Ethereum
    if (!c || c.flow !== 'robinhood' || !contractFor(url.searchParams.get('chain'))) {
      const h = await holdings(getAddress(player));
      return res.status(200).json({ polaroids: polaroidsOut(h.pfps), backer: h.backer });
    }
    const game = new Contract(contractFor(url.searchParams.get('chain')), RH_ABI, new JsonRpcProvider(c.rpc, c.id, { staticNetwork: true }));
    const day = await game.currentDay(), contract = (await game.getAddress()).toLowerCase();
    const { get } = await import('./run-counter.js');
    // pay-first: a pass spent on a run that started (not recorded yet) isn't free any more
    const skip = async (key, daily) => { try { return (await get(`ham:free:${contract}:${passPeriod(day, daily)}:${key}`)) !== null; } catch { return false; } };
    const capped = async (daily) => { try { return (await get(walletFreeKey(contract, day, daily, player))) !== null; } catch { return false; } };
    const out = await perksFor(player, game, day, undefined, skip, capped);
    res.status(200).json({ ...out, pass: out.pass.toString() });
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message || 'Perks error' });
  }
}
