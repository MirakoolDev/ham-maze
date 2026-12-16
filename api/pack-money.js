// GET /api/pack-money: moves Power-Up pack money where it belongs, so nobody has to do it by hand.
// Vercel Cron calls it once a day just after 00:00 UTC (vercel.json). On HamPowerUps (Ethereum) it calls
//   payShares()  - the 10% backers' and 10% buyback shares go to their addresses
//   sendToPot()  - the 80% pot share crosses Robinhood's bridge and lands ~10 minutes later in today's pot
// Both are open to anyone and only cost gas, so any funded Ethereum wallet works: PACK_KEEPER_KEY if set,
// otherwise the referee's key (that address then needs a little ETH on Ethereum for gas).
// The pot share is only sent once it is worth the bridge fee (MIN_SEND, and the fee under half of it).
// ?dry=1 says what it would do without sending anything. With CRON_SECRET set, only Vercel Cron can run it for real.
// Env: HAM_POWERUPS_ADDRESS, ETH_RPC (default a public node), PACK_KEEPER_KEY or REFEREE_KEY.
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
  const address = process.env.HAM_POWERUPS_ADDRESS;
  if (!address) return { status: 200, body: { skipped: 'HAM_POWERUPS_ADDRESS not set' } };
  if (!key && !dry) return { status: 500, body: { error: 'No PACK_KEEPER_KEY or REFEREE_KEY configured' } };
  const eth = new JsonRpcProvider(process.env.ETH_RPC || 'https://ethereum-rpc.publicnode.com', 1, { staticNetwork: true });
  const wallet = key ? new Wallet(key, eth) : null;
  const pu = new Contract(address, PU_ABI, wallet || eth);
  const [backersOwed, buybackOwed, potOwed, backers, buyback, inbox, maxBridgeFee] = await Promise.all([
    pu.backersOwed(), pu.buybackOwed(), pu.potOwed(), pu.backers(), pu.buyback(), pu.inbox(), pu.maxBridgeFee()]);
  const out = { backersOwed: formatEther(backersOwed), buybackOwed: formatEther(buybackOwed), potOwed: formatEther(potOwed) };
  if (wallet) out.keeper = { address: wallet.address, balance: formatEther(await eth.getBalance(wallet.address)) };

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
  return { status: 200, body: { dry, ...out } };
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
