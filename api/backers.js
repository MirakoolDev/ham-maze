// GET /api/backers: pays the FundingWorks backers their 10%, so nobody has to claim. Vercel Cron calls it once a
// day, after /api/settle has paid out yesterday (vercel.json). On Robinhood Chain it
//   1. pushes the game's backers share into HamBackers (HamRobinhood.withdrawTreasury(), open to anyone),
//   2. copies each pass's holder over from Ethereum, if one changed (a pass burned or reminted), as the keeper,
//   3. pays every pass (HamBackers.payAll(), open to anyone).
// On Ethereum it pays every pass once there is enough waiting to be worth the gas (MIN_PAY_ETH). The feeder's
// backers share gets there from /api/pack-money.
// A backer can always send themselves their share sooner from ham3d.fun/backers.
// ?dry=1 says what it would do without sending anything. With CRON_SECRET set, only Vercel Cron can run it for real.
// Env: HAM_BACKERS_ROBINHOOD, HAM_BACKERS_ETHEREUM (or BACKERS in src/config.js), HAM_CONTRACT_ROBINHOOD,
// ETH_RPC, RH_RPC (default Robinhood's), BACKERS_KEEPER_KEY or REFEREE_KEY (Robinhood: the HamBackers keeper),
// PACK_KEEPER_KEY or REFEREE_KEY (Ethereum gas).
import { JsonRpcProvider, Contract, Wallet, formatEther, parseEther, ZeroAddress, getAddress } from 'ethers';
import { CHAINS, BACKERS } from '../src/config.js';
import { contractFor } from './referee.js';

const BACKERS_ABI = [
  'function passes() view returns (uint256)',
  'function passInfo() view returns (address[] holders, uint256[] owed, uint256[] paid)',
  'function holderOf(uint256) view returns (address)',
  'function keeper() view returns (address)',
  'function setHolders(uint256[] ids, address[] holders)',
  'function payAll()',
];
const GAME_ABI = ['function backersOwed() view returns (uint256)', 'function backers() view returns (address)', 'function withdrawTreasury()'];
const PASS_ABI = ['function ownerOf(uint256) view returns (address)'];
const MIN_PAY_ETH = parseEther('0.005'); // Ethereum: all passes together, before paying gas for it

const err = (e) => ({ error: e.shortMessage || e.message });
const sum = (xs) => xs.reduce((a, b) => a + b, 0n);

/** Who holds each pass on Ethereum right now (zero for a burned one). */
export async function passHolders(eth, passes, passAddr = process.env.HAM_BACKER_PASS || BACKERS.pass) {
  const p = new Contract(passAddr, PASS_ABI, eth);
  return Promise.all(Array.from({ length: passes }, (_, i) => p.ownerOf(i + 1).then(getAddress, () => ZeroAddress)));
}

async function send(dry, label, fn) {
  if (dry) return `would ${label}`;
  try { const tx = await fn(); await tx.wait(); return tx.hash; } catch (e) { return err(e); }
}

export async function payBackers({ dry = false,
  rhKey = process.env.BACKERS_KEEPER_KEY || process.env.REFEREE_KEY,
  ethKey = process.env.PACK_KEEPER_KEY || process.env.REFEREE_KEY } = {}) {
  const addr = { robinhood: process.env.HAM_BACKERS_ROBINHOOD || BACKERS.robinhood, ethereum: process.env.HAM_BACKERS_ETHEREUM || BACKERS.ethereum };
  if (!addr.robinhood && !addr.ethereum) return { status: 200, body: { skipped: 'No HamBackers address set yet' } };
  if (!dry && !rhKey && !ethKey) return { status: 500, body: { error: 'No BACKERS_KEEPER_KEY, PACK_KEEPER_KEY or REFEREE_KEY configured' } };
  const eth = new JsonRpcProvider(process.env.ETH_RPC || 'https://ethereum-rpc.publicnode.com', undefined, { staticNetwork: !process.env.ETH_RPC });
  const body = { dry };

  if (addr.robinhood) {
    const out = body.robinhood = {};
    try {
      const rh = new JsonRpcProvider(process.env.RH_RPC || CHAINS.robinhood.rpc);
      const w = rhKey ? new Wallet(rhKey, rh) : null;
      const b = new Contract(addr.robinhood, BACKERS_ABI, w || rh);
      // 1. the game's share
      const gameAddr = contractFor('robinhood');
      if (gameAddr) {
        const g = new Contract(gameAddr, GAME_ABI, w || rh);
        const [owedG, to] = await Promise.all([g.backersOwed(), g.backers()]);
        out.gameOwed = formatEther(owedG);
        if (getAddress(to) !== getAddress(addr.robinhood)) out.game = 'the game pays its backers share somewhere else: setBackers in admin';
        else if (owedG > 0n) out.game = await send(dry, 'pull the game’s share in', () => g.withdrawTreasury());
      }
      // 2. holders
      const passes = Number(await b.passes());
      const [live, info] = await Promise.all([passHolders(eth, passes), b.passInfo()]);
      const ids = [], hs = [];
      live.forEach((h, i) => { if (getAddress(info.holders[i]) !== h) { ids.push(i + 1); hs.push(h); } });
      if (ids.length) {
        if (w && getAddress(await b.keeper()) !== w.address) out.holders = `not the keeper (${w.address}): setKeeper on HamBackers`;
        else out.holders = await send(dry, `copy ${ids.length} holder(s) over`, () => b.setHolders(ids, hs));
      } else out.holders = 'up to date';
      // 3. pay
      const after = await b.passInfo();
      const owed = sum(after.owed.filter((_, i) => live[i] !== ZeroAddress));
      out.owed = formatEther(owed);
      out.pay = owed > 0n ? await send(dry, 'pay every pass', () => b.payAll()) : 'nothing owed';
    } catch (e) { Object.assign(out, err(e)); }
  }

  if (addr.ethereum) {
    const out = body.ethereum = {};
    try {
      const w = ethKey ? new Wallet(ethKey, eth) : null;
      const b = new Contract(addr.ethereum, BACKERS_ABI, w || eth);
      const info = await b.passInfo();
      const owed = sum(info.owed.filter((_, i) => info.holders[i] !== ZeroAddress));
      out.owed = formatEther(owed);
      out.pay = owed < MIN_PAY_ETH ? `waiting: under ${formatEther(MIN_PAY_ETH)} ETH` : await send(dry, 'pay every pass', () => b.payAll());
    } catch (e) { Object.assign(out, err(e)); }
  }
  return { status: 200, body };
}

export default async function handler(req, res) {
  const dry = req.query?.dry === '1' || /[?&]dry=1/.test(req.url || '');
  const secret = process.env.CRON_SECRET;
  if (!dry && secret && req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const out = await payBackers({ dry });
    res.status(out.status).json(out.body);
  } catch (e) {
    res.status(500).json(err(e));
  }
}
