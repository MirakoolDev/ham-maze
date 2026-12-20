// GET /api/pack-money: moves HAM's Ethereum money where it belongs, so nobody has to do it by hand: the
// Jordy in HAM mint's payout (HamPotFeeder) and, once they launch, Power-Up pack sales (HamPowerUps).
// Vercel Cron calls it once a day just after 00:00 UTC (vercel.json). On each contract it calls
//   payShares()  - the 10% backers' and 10% buyback shares go to their addresses
//   sendToPot()  - the 80% pot share crosses Robinhood's bridge and lands ~10 minutes later in today's pot
// Both are open to anyone and only cost gas, so any funded Ethereum wallet works: PACK_KEEPER_KEY if set,
// otherwise the referee's key (that address then needs a little ETH on Ethereum for gas).
// The pot share is only sent once it is worth the bridge fee (MIN_SEND, and the fee under half of it).
// ?dry=1 says what it would do without sending anything. With CRON_SECRET set, only Vercel Cron can run it for real.
// Env: HAM_FEEDER_ADDRESS, HAM_POWERUPS_ADDRESS (either may be unset), ETH_RPC (default a public node), PACK_KEEPER_KEY or REFEREE_KEY.
import { JsonRpcProvider, Contract, Wallet, formatEther, parseEther, parseUnits } from 'ethers';
import { CHAINS } from '../src/config.js';

const PU_ABI = [
  'function backersOwed() view returns (uint256)',
  'function buybackOwed() view returns (uint256)',
  'function potOwed() view returns (uint256)',
  'function backers() view returns (address)',
  'function buyback() view returns (address)',
  'function inbox() view returns (address)',
  'function maxBridgeFee() view returns (uint256)',
  'function unsplit() view returns (uint256)', // HamPotFeeder only: arrived, not split yet
  'function payShares()',
  'function sendToPot(uint256 maxSubmissionCost, uint256 gasLimit, uint256 maxFeePerGas) returns (uint256)',
];
const INBOX_ABI = ['function calculateRetryableSubmissionFee(uint256 dataLength, uint256 baseFee) view returns (uint256)'];
const MIN_SEND = parseEther('0.005'); // don't bridge crumbs
const L2_GAS = 150_000n; // fundToday() uses ~50k; the rest is headroom (unused gas is refunded to potRefund)

/** What a sendToPot would pay the bridge right now: [maxSubmissionCost, gasLimit, maxFeePerGas]. */
export async function bridgeFee(eth, inboxAddr) {
  const rh = new JsonRpcProvider(CHAINS.robinhood.rpc, CHAINS.robinhood.id, { staticNetwork: true });
  const [block, l2Price] = await Promise.all([eth.getBlock('latest'), rh.send('eth_gasPrice', [])]);
  const submission = await new Contract(inboxAddr, INBOX_ABI, eth).calculateRetryableSubmissionFee(4, block.baseFeePerGas);
  const floor = parseUnits('0.05', 'gwei');
  const maxFeePerGas = BigInt(l2Price) * 2n > floor ? BigInt(l2Price) * 2n : floor;
  return [submission * 3n / 2n, L2_GAS, maxFeePerGas]; // 50% headroom on the submission fee; the rest is refunded
}

export async function movePackMoney({ dry = false, key = process.env.PACK_KEEPER_KEY || process.env.REFEREE_KEY } = {}) {
  const targets = { feeder: process.env.HAM_FEEDER_ADDRESS, powerUps: process.env.HAM_POWERUPS_ADDRESS };
  if (!targets.feeder && !targets.powerUps) return { status: 200, body: { skipped: 'HAM_FEEDER_ADDRESS and HAM_POWERUPS_ADDRESS not set' } };
  if (!key && !dry) return { status: 500, body: { error: 'No PACK_KEEPER_KEY or REFEREE_KEY configured' } };
  const eth = new JsonRpcProvider(process.env.ETH_RPC || 'https://ethereum-rpc.publicnode.com', 1, { staticNetwork: true });
  const wallet = key ? new Wallet(key, eth) : null;
  const body = { dry };
  if (wallet) body.keeper = { address: wallet.address, balance: formatEther(await eth.getBalance(wallet.address)) };
  for (const [name, address] of Object.entries(targets)) {
    if (!address) continue;
    try { body[name] = await moveOne(new Contract(address, PU_ABI, wallet || eth), eth, dry, name === 'feeder'); } catch (e) { body[name] = { error: e.shortMessage || e.message }; }
  }
  return { status: 200, body };
}

/** One contract: pay the two 10% shares, then bridge the pot's share once it's worth it. */
async function moveOne(pu, eth, dry, feeder) {
  let [backersOwed, buybackOwed, potOwed, backers, buyback, inbox, maxBridgeFee] = await Promise.all([
    pu.backersOwed(), pu.buybackOwed(), pu.potOwed(), pu.backers(), pu.buyback(), pu.inbox(), pu.maxBridgeFee()]);
  if (feeder) { // the feeder splits new ETH when called: count it as it will be split
    const fresh = await pu.unsplit();
    backersOwed += fresh / 10n; buybackOwed += fresh / 10n; potOwed += fresh - 2n * (fresh / 10n);
  }
  const out = { backersOwed: formatEther(backersOwed), buybackOwed: formatEther(buybackOwed), potOwed: formatEther(potOwed) };

  const zero = '0x0000000000000000000000000000000000000000';
  if ((backersOwed > 0n && backers !== zero) || (buybackOwed > 0n && buyback !== zero)) {
    if (dry) out.payShares = 'would send';
    else {
      try { const tx = await pu.payShares(); await tx.wait(); out.payShares = tx.hash; } catch (e) { out.payShares = { error: e.shortMessage || e.message }; }
    }
  } else out.payShares = 'nothing to send';

  if (inbox === zero) out.sendToPot = 'no pot route set yet';
  else if (potOwed < MIN_SEND) out.sendToPot = `waiting: under ${formatEther(MIN_SEND)} ETH`;
  else {
    const [sub, gas, feePerGas] = await bridgeFee(eth, inbox);
    const fee = sub + gas * feePerGas;
    out.bridgeFee = formatEther(fee);
    if (fee > maxBridgeFee || fee * 2n > potOwed) out.sendToPot = 'waiting: the bridge fee is too high right now';
    else if (dry) out.sendToPot = `would send ${formatEther(potOwed - fee)} ETH to the pot`;
    else {
      try { const tx = await pu.sendToPot(sub, gas, feePerGas); await tx.wait(); out.sendToPot = tx.hash; } catch (e) { out.sendToPot = { error: e.shortMessage || e.message }; }
    }
  }
  return out;
}

export default async function handler(req, res) {
  const dry = req.query?.dry === '1' || /[?&]dry=1/.test(req.url || '');
  const secret = process.env.CRON_SECRET;
  if (!dry && secret && req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const out = await movePackMoney({ dry });
    res.status(out.status).json(out.body);
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message || 'Pack money error' });
  }
}
