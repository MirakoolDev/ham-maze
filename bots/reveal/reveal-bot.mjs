// HAM PFP reveal bot: keep it running while the mint is open. Every mint is drawn from a block 5 blocks
// after it; once that block exists, this calls HamPfp.reveal so the polaroid shows its traits a minute or
// two after minting. Anyone may call reveal, so this only costs gas (~56k per PFP; all 1,024 ≈ 57M gas).
// If it is down for more than 256 blocks (~50 min), nothing is lost: the next call gives the waiting mints
// a new draw block and they reveal a minute later.
//
//   ETH_RPC=https://... HAM_PFP=0x... REVEALER_KEY=0x... node scripts/reveal-bot.mjs
//   add --once to run a single pass (for a cron), --dry to only print what it would do.
import { JsonRpcProvider, Contract, Wallet, formatEther } from 'ethers';

const ABI = [
  'function reveal(uint256 max) returns (uint256)',
  'function revealable() view returns (uint256)',
  'function revealedCount() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
];
const PER_TX = 150; // ~8.4M gas
const EVERY_MS = 24_000; // about two Ethereum blocks

const once = process.argv.includes('--once'), dry = process.argv.includes('--dry');
const { ETH_RPC, HAM_PFP, REVEALER_KEY } = process.env;
if (!ETH_RPC || !HAM_PFP || (!REVEALER_KEY && !dry)) {
  console.error('set ETH_RPC, HAM_PFP and REVEALER_KEY (any funded wallet; it only pays gas)');
  process.exit(1);
}
const provider = new JsonRpcProvider(ETH_RPC);
const signer = REVEALER_KEY ? new Wallet(REVEALER_KEY, provider) : null;
const pfp = new Contract(HAM_PFP, ABI, signer || provider);

async function pass() {
  const [ready, done, minted] = await Promise.all([pfp.revealable(), pfp.revealedCount(), pfp.totalSupply()]);
  if (done === minted) return;
  // ready = 0 with mints waiting means their draw block is still ahead, or its hash aged out; a static call
  // tells the two apart (an aged-out batch gets a new draw block, which is worth sending).
  let n;
  try {
    n = await pfp.reveal.staticCall(PER_TX);
  } catch {
    return; // nothing to do yet
  }
  const what = n === 0n ? 'new draw block for mints whose hash aged out' : `reveal ${n} (of ${minted - done} waiting, ${ready} ready)`;
  if (dry) return console.log(new Date().toISOString(), 'would', what);
  const tx = await pfp.reveal(PER_TX);
  await tx.wait();
  const bal = formatEther(await provider.getBalance(signer.address));
  console.log(new Date().toISOString(), what, tx.hash, `wallet ${bal} ETH`);
}

// a line at start and every ~10 minutes, so the host's logs show it's alive
let beat = 0;
async function heartbeat() {
  const [done, minted] = await Promise.all([pfp.revealedCount(), pfp.totalSupply()]);
  const bal = signer ? ` · wallet ${formatEther(await provider.getBalance(signer.address))} ETH` : '';
  console.log(new Date().toISOString(), `watching ${HAM_PFP}: ${done}/${minted} revealed${bal}`);
}

do {
  try {
    if (beat++ % 25 === 0) await heartbeat();
    await pass();
  } catch (e) {
    console.error(new Date().toISOString(), e.shortMessage || e.message);
  }
  if (!once) await new Promise((r) => setTimeout(r, EVERY_MS));
} while (!once);
