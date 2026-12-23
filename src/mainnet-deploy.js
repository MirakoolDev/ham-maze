// Mainnet deploy runbook: every HAM contract for launch, one step at a time, signed in your own wallet.
// Robinhood Chain gets the game (HamRobinhood, HAM Points, the Score art); Ethereum gets the PFP and the
// Power-Ups. Each step remembers what it did in this browser (addresses and transactions), so you can stop
// and come back, and a step that already happened on chain is skipped. No key ever touches this page.
import { BrowserProvider, JsonRpcProvider, Contract, ContractFactory, parseEther, isAddress, getAddress, toUtf8Bytes, ZeroAddress } from 'ethers';
import { CHAINS, BACKERS } from './config.js';
import A from './mainnet-artifacts.json';
import { pickProvider } from './wallet.js';

const SEADROP = '0x00005EA00Ac477B1030CE78506496e8C2dE24bf5'; // OpenSea's SeaDrop v1, Ethereum
const BACKERS_END_DAY = 20974; // 2027-06-05: backers are paid through 2027-06-04 (as script/DeployRobinhood.s.sol)
const ETH = { id: 1, name: 'Ethereum', explorer: 'https://etherscan.io' };
const RH = CHAINS.robinhood;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const declined = (e) => e?.code === 'ACTION_REJECTED' || e?.code === 4001;
const errText = (e) => declined(e) ? 'You declined it in your wallet.' : (e?.shortMessage || e?.reason || e?.message || String(e));

// ── saved progress ──────────────────────────────────────────────────────────
const KEY = 'ham.deploy.mainnet';
let S = { addr: {}, done: {}, art: 0 };
try { S = { ...S, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

// ── wallets, one per chain ──────────────────────────────────────────────────
const W = { robinhood: null, ethereum: null };
async function connect(which) {
  const net = which === 'robinhood' ? RH : ETH, hex = '0x' + net.id.toString(16);
  const eth = await pickProvider();
  let p = new BrowserProvider(eth, 'any');
  await p.send('eth_requestAccounts', []);
  try { await p.send('wallet_switchEthereumChain', [{ chainId: hex }]); } catch (e) {
    if (which === 'robinhood' && (e?.error?.code === 4902 || e?.code === 4902 || /unrecognized|not added|unknown chain/i.test(e?.message || ''))) {
      await p.send('wallet_addEthereumChain', [{ chainId: hex, chainName: net.name, rpcUrls: [net.rpc], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, blockExplorerUrls: [net.explorer] }]);
    } else throw e;
  }
  p = new BrowserProvider(eth, 'any');
  if (Number((await p.getNetwork()).chainId) !== net.id) throw new Error(`Switch your wallet to ${net.name}.`);
  const signer = await p.getSigner();
  W[which] = { signer, account: getAddress(await signer.getAddress()) };
  return W[which];
}

// ── the steps ───────────────────────────────────────────────────────────────
const field = (id) => $(id).value.trim();
const addrField = (id, label) => { const v = field(id); if (!isAddress(v)) throw new Error(`${label} is not a valid address.`); return getAddress(v); };
const need = (k, what) => { if (!S.addr[k]) throw new Error(`Do "${what}" first.`); return S.addr[k]; };
const c = (name, k, signer) => new Contract(S.addr[k], A[name].abi, signer);
async function deployIt(name, signer, args) {
  const f = new ContractFactory(A[name].abi, A[name].bytecode, signer);
  const ct = await f.deploy(...args);
  await ct.waitForDeployment();
  return { address: await ct.getAddress(), hash: ct.deploymentTransaction()?.hash };
}
const sent = async (txp) => { const tx = await txp; await tx.wait(); return { hash: tx.hash }; };
const part = (i) => '0x' + A.pfpTraits.table.slice(2 + i * 12288, 2 + (i + 1) * 12288); // 6,144 bytes each

// Robinhood Chain's Delayed Inbox on Ethereum (docs.robinhood.com/chain/protocol-contracts; its bridge's rollup reports chain 4663)
const JORDY = '0xf706241cEcAA7358635503950553EF036796e9DC'; // Jordy in HAM, live since 2026-12-03
const RH_INBOX = '0x1A07cc4BD17E0118BdB54D70990D2158AbAD7a2D';
// Who holds each FundingWorks backer pass on Ethereum now (zero for a burned one), read from a public node.
async function passHolders() {
  const p = new Contract(BACKERS.pass, ['function ownerOf(uint256) view returns (address)'], new JsonRpcProvider('https://ethereum-rpc.publicnode.com', 1, { staticNetwork: true }));
  return Promise.all(Array.from({ length: BACKERS.passes }, (_, i) => p.ownerOf(i + 1).then(getAddress, () => ZeroAddress)));
}
// The backers' 10% on Ethereum goes to HamBackers there, once deployed (step 2b), unless the field says otherwise.
const backersEth = (id) => (field(id) ? addrField(id, 'Backers') : need('backersEth', 'Deploy the backers’ payout on Ethereum (2b)'));

const STEPS = [
  // Robinhood Chain: the game
  { id: 'rh-game', chain: 'robinhood', group: 'rh', title: 'Deploy the game (HamRobinhood)', why: 'The daily maze: entry fees, the pot, prizes, Score NFTs, streaks.',
    run: async (w) => {
      const owner = addrField('rhOwner', 'Owner'), referee = addrField('rhReferee', 'Referee'), treasury = addrField('rhTreasury', 'Treasury');
      const fee = parseEther(field('rhFee') || '0');
      const cfg = [12, 7, 8, 60, 13, 100, 30, 0];
      const r = await deployIt('HamRobinhood', w.signer, [owner, referee, treasury, fee, cfg]);
      S.addr.game = r.address; return r;
    } },
  { id: 'rh-points', chain: 'robinhood', group: 'rh', title: 'Deploy HAM Points', why: 'Points minted after each run, not transferable.',
    run: async (w) => { const r = await deployIt('HamPoints', w.signer, [addrField('rhOwner', 'Owner')]); S.addr.points = r.address; return r; } },
  { id: 'rh-minter', chain: 'robinhood', group: 'rh', title: 'Let the game mint points', why: 'HamPoints.setMinter(game, true)', owner: true,
    run: async (w) => { need('game', 'Deploy the game'); need('points', 'Deploy HAM Points'); return sent(c('HamPoints', 'points', w.signer).setMinter(S.addr.game, true)); } },
  { id: 'rh-setpoints', chain: 'robinhood', group: 'rh', title: 'Point the game at HAM Points', why: 'HamRobinhood.setHamPoints(points)', owner: true,
    run: async (w) => { need('game', 'Deploy the game'); return sent(c('HamRobinhood', 'game', w.signer).setHamPoints(need('points', 'Deploy HAM Points'))); } },
  { id: 'rh-backers', chain: 'robinhood', group: 'rh', title: 'Set the backers’ end: June 5, 2027', why: `HamRobinhood.setBackersEnd(${BACKERS_END_DAY}): backers are paid through June 4, 2027.`, owner: true,
    run: async (w) => { need('game', 'Deploy the game'); return sent(c('HamRobinhood', 'game', w.signer).setBackersEnd(BACKERS_END_DAY)); } },
  { id: 'rh-art', chain: 'robinhood', group: 'rh', title: 'Deploy the Score art (HamScoreArt)', why: 'Draws each Score NFT on chain.',
    run: async (w) => { const r = await deployIt('HamScoreArt', w.signer, []); S.addr.scoreArt = r.address; return r; } },
  { id: 'rh-setart', chain: 'robinhood', group: 'rh', title: 'Point the game at the Score art', why: 'HamRobinhood.setScoreArt(art). Lock it later from the admin page, once it looks right on a marketplace.', owner: true,
    run: async (w) => { need('game', 'Deploy the game'); return sent(c('HamRobinhood', 'game', w.signer).setScoreArt(need('scoreArt', 'Deploy the Score art'))); } },
  { id: 'rh-bk-deploy', chain: 'robinhood', group: 'rh', title: 'Deploy the backers’ payout (HamBackers)', why: `Shares the game's backers 10% evenly between the ${BACKERS.passes} FundingWorks passes and pays each holder.`,
    run: async (w) => { const r = await deployIt('HamBackers', w.signer, [BACKERS.passes, ZeroAddress, addrField('rhOwner', 'Owner')]); S.addr.backersRh = r.address; return r; } },
  { id: 'rh-bk-keeper', chain: 'robinhood', group: 'rh', title: 'Let the referee keep the pass holders up to date', why: 'HamBackers.setKeeper(referee): Robinhood can’t read Ethereum, so the daily job copies a pass’s new holder over if one is burned and reminted.', owner: true,
    run: async (w) => sent(c('HamBackers', 'backersRh', w.signer).setKeeper(addrField('rhReferee', 'Referee'))) },
  { id: 'rh-bk-holders', chain: 'robinhood', group: 'rh', title: 'Copy the pass holders over from Ethereum', why: 'HamBackers.setHolders(1…7, today’s holders, read from Ethereum just now).', owner: true,
    run: async (w, log) => {
      need('backersRh', 'Deploy the backers’ payout'); log('Reading the passes on Ethereum…');
      const hs = await passHolders(); log('Confirm in your wallet…');
      return sent(c('HamBackers', 'backersRh', w.signer).setHolders(hs.map((_, i) => i + 1), hs));
    } },
  { id: 'rh-bk-set', chain: 'robinhood', group: 'rh', title: 'Send the game’s backers 10% to it', why: 'HamRobinhood.setBackers(HamBackers)', owner: true,
    check: async (w) => !!S.addr.backersRh && getAddress(await c('HamRobinhood', 'game', w.signer).backers()) === getAddress(S.addr.backersRh),
    run: async (w) => { need('game', 'Deploy the game'); return sent(c('HamRobinhood', 'game', w.signer).setBackers(need('backersRh', 'Deploy the backers’ payout'))); } },

  // Ethereum: the PFP
  { id: 'pfp-deploy', chain: 'ethereum', group: 'pfp', title: 'Deploy the PFP (Jordy in HAM)', why: `HamPfp on OpenSea's SeaDrop, trait table hash ${A.pfpTraits.hash.slice(0, 10)}…`,
    run: async (w) => {
      const r = await deployIt('HamPfp', w.signer, [field('pfpName') || 'Jordy in HAM', field('pfpSymbol') || 'JORDY', [SEADROP], A.pfpTraits.hash]);
      S.addr.pfp = r.address; return r;
    } },
  { id: 'pfp-up1', chain: 'ethereum', group: 'pfp', title: 'Upload the trait table, part 1 of 2', why: 'The first 6,144 bytes (polaroids 1 to 512).', owner: true,
    check: async (w) => Number(await c('HamPfp', 'pfp', w.signer).traitsUploaded()) >= 6144,
    run: async (w) => sent(c('HamPfp', 'pfp', w.signer).uploadTraits(part(0))) },
  { id: 'pfp-up2', chain: 'ethereum', group: 'pfp', title: 'Upload the trait table, part 2 of 2', why: 'The other 6,144 bytes.', owner: true,
    check: async (w) => Number(await c('HamPfp', 'pfp', w.signer).traitsUploaded()) >= 12288,
    run: async (w) => sent(c('HamPfp', 'pfp', w.signer).uploadTraits(part(1))) },
  { id: 'pfp-seal', chain: 'ethereum', group: 'pfp', title: 'Seal the trait table', why: 'Checks it against the hash and locks it. Nothing can mint before this.', owner: true,
    check: async (w) => c('HamPfp', 'pfp', w.signer).traitsSealed(),
    run: async (w) => sent(c('HamPfp', 'pfp', w.signer).sealTraits()) },
  { id: 'pfp-placeholder', chain: 'ethereum', group: 'pfp', title: 'Set the placeholder (the sealed polaroid)', why: 'What a polaroid shows for the minute before its reveal: the placeholder.json URI.', owner: true,
    run: async (w) => { const u = field('pfpPlaceholder'); if (!/^(ipfs|https):\/\//.test(u)) throw new Error('Paste the placeholder.json URI (ipfs://…) first.'); return sent(c('HamPfp', 'pfp', w.signer).setPlaceholderURI(u)); } },
  { id: 'pfp-base', chain: 'ethereum', group: 'pfp', title: 'Set the metadata folder', why: 'ipfs://<metadata CID>/ — a revealed polaroid is <CID>/<row>.json.', owner: true,
    run: async (w) => { const u = field('pfpBase'); if (!/^(ipfs|https):\/\/.+\/$/.test(u)) throw new Error('Paste the metadata folder URI, ending in a slash.'); return sent(c('HamPfp', 'pfp', w.signer).setBaseURI(u)); } },

  // Ethereum: the Jordy in HAM mint money into the pot
  { id: 'fd-backers', chain: 'ethereum', group: 'fd', title: 'Deploy the backers’ payout (HamBackers)', why: `Shares the backers' 10% of Ethereum money evenly between the ${BACKERS.passes} passes; reads each pass's holder live.`,
    run: async (w) => { const r = await deployIt('HamBackers', w.signer, [BACKERS.passes, BACKERS.pass, w.account]); S.addr.backersEth = r.address; return r; } },
  { id: 'fd-deploy', chain: 'ethereum', group: 'fd', title: 'Deploy the pot feeder (HamPotFeeder)', why: 'Takes the mint payout and splits it: 10% backers, 10% buyback, 80% to the Robinhood pot.',
    run: async (w) => { const r = await deployIt('HamPotFeeder', w.signer, [w.account]); S.addr.feeder = r.address; return r; } },
  { id: 'fd-payees', chain: 'ethereum', group: 'fd', title: 'Set where the two 10% shares go', why: 'HamPotFeeder.setPayees(backers, buyback)', owner: true,
    run: async (w) => { need('feeder', 'Deploy the pot feeder'); return sent(c('HamPotFeeder', 'feeder', w.signer).setPayees(backersEth('fdBackers'), addrField('fdBuyback', 'Buyback'))); } },
  { id: 'fd-route', chain: 'ethereum', group: 'fd', title: 'Send the 80% to the Robinhood game', why: `HamPotFeeder.setPotRoute(Robinhood's Delayed Inbox ${RH_INBOX.slice(0, 6)}…, the game, refunds to, 0.003 ETH fee cap). Needs the game deployed in section 1.`, owner: true,
    run: async (w) => { need('feeder', 'Deploy the pot feeder'); return sent(c('HamPotFeeder', 'feeder', w.signer).setPotRoute(RH_INBOX, need('game', 'Deploy the game (section 1)'), addrField('fdRefund', 'Bridge refunds'), parseEther('0.003'))); } },
  { id: 'fd-payout', chain: 'ethereum', group: 'fd', title: 'Pay the Jordy mint into the feeder', why: 'HamPfp.updateCreatorPayoutAddress(SeaDrop, feeder): from the next mint on, the money goes to the feeder instead of your wallet. (The same as changing the payout address in OpenSea Studio.)', owner: true,
    check: async (w) => { if (!S.addr.feeder) return false; const sd = new Contract(SEADROP, ['function getCreatorPayoutAddress(address) view returns (address)'], w.signer); return getAddress(await sd.getCreatorPayoutAddress(S.addr.pfp || JORDY)) === getAddress(S.addr.feeder); },
    run: async (w) => { const feeder = need('feeder', 'Deploy the pot feeder'); S.addr.pfp ||= JORDY; return sent(c('HamPfp', 'pfp', w.signer).updateCreatorPayoutAddress(SEADROP, feeder)); } },

  // Ethereum: the Power-Ups
  { id: 'pu-deploy', chain: 'ethereum', group: 'pu', title: 'Deploy the Power-Ups (HamPowerUps)', why: 'Power-Up guns, sold in sealed packs.',
    run: async (w) => { const r = await deployIt('HamPowerUps', w.signer, [w.account]); S.addr.powerUps = r.address; S.art = 0; return r; } },
  { id: 'pu-keeper', chain: 'ethereum', group: 'pu', title: 'Let the referee post run tallies', why: 'HamPowerUps.setGame(keeper, true): the keeper posts each gun’s runs and kills from Robinhood.', owner: true,
    run: async (w) => sent(c('HamPowerUps', 'powerUps', w.signer).setGame(addrField('puKeeper', 'Keeper'), true)) },
  { id: 'pu-payees', chain: 'ethereum', group: 'pu', title: 'Set where the two 10% shares go', why: 'HamPowerUps.setPayees(backers, buyback): 10% of pack money to the backers (through June 4, 2027), 10% to the $PFWA buyback.', owner: true,
    run: async (w) => sent(c('HamPowerUps', 'powerUps', w.signer).setPayees(backersEth('puBackers'), addrField('puBuyback', 'Buyback'))) },
  { id: 'pu-route', chain: 'ethereum', group: 'pu', title: 'Send the 80% pot share to the Robinhood game', why: `HamPowerUps.setPotRoute(Robinhood's Delayed Inbox ${RH_INBOX.slice(0, 6)}…, the game, refunds to, 0.003 ETH fee cap). Needs the game deployed above.`, owner: true,
    run: async (w) => sent(c('HamPowerUps', 'powerUps', w.signer).setPotRoute(RH_INBOX, need('game', 'Deploy the game (Robinhood, above)'), addrField('puRefund', 'Bridge refunds'), parseEther('0.003'))) },
  { id: 'pu-kinds', chain: 'ethereum', group: 'pu', title: 'Add the five Power-Ups', why: 'Marker, Freeze, Pulse, Blinker, Snare, with their caps. One transaction each; finished ones are skipped.', owner: true,
    check: async (w) => (await c('HamPowerUps', 'powerUps', w.signer).kinds()).length >= 5,
    run: async (w, log) => {
      const pu = c('HamPowerUps', 'powerUps', w.signer);
      let r;
      for (let i = (await pu.kinds()).length; i < 5; i++) { const k = A.powerUps.kinds[i]; log(`Adding ${k.name}…`); r = await sent(pu.addKind(k.name, k.rarity, k.cap)); }
      return r || {};
    } },
  { id: 'pu-art', chain: 'ethereum', group: 'pu', title: 'Upload the Power-Up art', why: 'The sealed pack and the five guns. Six transactions; it picks up where it stopped.', owner: true,
    check: async () => S.art >= 6,
    run: async (w, log) => {
      const pu = c('HamPowerUps', 'powerUps', w.signer), art = [A.powerUps.pack, ...A.powerUps.kinds];
      let r;
      for (let i = S.art; i < 6; i++) {
        log(`Uploading ${i === 0 ? 'the pack' : art[i].name} (${i + 1} of 6)…`);
        r = await sent(pu.setArt(i, toUtf8Bytes(art[i].head), toUtf8Bytes(art[i].tail)));
        S.art = i + 1; save();
      }
      return r || {};
    } },
];

// ── drawing ─────────────────────────────────────────────────────────────────
const explorer = (chain) => (chain === 'robinhood' ? RH.explorer : ETH.explorer);
function draw() {
  for (const g of ['rh', 'pfp', 'fd', 'pu']) {
    const box = $('steps-' + g); box.innerHTML = '';
    const list = STEPS.filter((s) => s.group === g);
    const next = list.find((s) => !S.done[s.id]);
    list.forEach((s, i) => {
      const d = S.done[s.id], li = document.createElement('li');
      li.className = 'step' + (d ? ' done' : s === next ? ' next' : '');
      const link = d && d.hash ? ` · <a href="${explorer(s.chain)}/tx/${esc(d.hash)}" target="_blank" rel="noopener">tx</a>` : '';
      const where = d && d.address ? ` · <code>${esc(d.address)}</code>` : '';
      li.innerHTML = `<span class="n">${d ? '✓' : i + 1}</span><div><b>${esc(s.title)}</b><p>${esc(s.why)}${where}${link}</p><p class="status" id="st-${s.id}"></p></div>`;
      if (!d) {
        const b = document.createElement('button'); b.className = s === next ? 'primary small' : 'ghost small'; b.textContent = 'Run';
        b.disabled = !W[s.chain] || !confirmed(s.chain);
        b.title = !W[s.chain] ? 'Connect your wallet on this chain first' : !confirmed(s.chain) ? 'Tick the box above first' : '';
        b.addEventListener('click', () => runStep(s, b));
        li.append(b);
      }
      box.append(li);
    });
  }
  drawSummary();
}
const confirmed = (chain) => $(chain === 'robinhood' ? 'rhConfirm' : 'ethConfirm').checked;

async function runStep(s, b) {
  const st = $('st-' + s.id), say = (m, k = '') => { st.textContent = m; st.className = 'status ' + k; };
  const w = W[s.chain];
  b.disabled = true;
  try {
    if (s.owner && s.group === 'rh' && getAddress(field('rhOwner') || w.account) !== w.account) throw new Error('This step has to come from the owner wallet. Connect it, or set Owner to this wallet before deploying.');
    if (s.check && (await s.check(w).catch(() => false))) { S.done[s.id] = { skipped: true }; save(); draw(); return; }
    say('Confirm in your wallet…');
    const r = await s.run(w, (m) => say(m));
    S.done[s.id] = { ...r, at: Date.now() }; save();
    draw();
  } catch (e) {
    say(errText(e), 'bad'); b.disabled = false;
  }
}

function drawSummary() {
  const a = S.addr, lines = [];
  if (a.game) lines.push(`HAM_CONTRACT_ROBINHOOD=${a.game}`);
  if (a.pfp) lines.push(`HAM_PFP_ADDRESS=${a.pfp}`);
  if (a.feeder) lines.push(`HAM_FEEDER_ADDRESS=${a.feeder}`);
  if (a.powerUps) lines.push(`HAM_POWERUPS_ADDRESS=${a.powerUps}`);
  if (a.backersRh) lines.push(`HAM_BACKERS_ROBINHOOD=${a.backersRh}`);
  if (a.backersEth) lines.push(`HAM_BACKERS_ETHEREUM=${a.backersEth}`);
  const rows = [['Game (Robinhood)', a.game, 'robinhood'], ['HAM Points (Robinhood)', a.points, 'robinhood'], ['Score art (Robinhood)', a.scoreArt, 'robinhood'], ['Backers payout (Robinhood)', a.backersRh, 'robinhood'], ['Backers payout (Ethereum)', a.backersEth, 'ethereum'], ['Pot feeder (Ethereum)', a.feeder, 'ethereum'], ['PFP (Ethereum)', a.pfp, 'ethereum'], ['Power-Ups (Ethereum)', a.powerUps, 'ethereum']];
  $('summary').innerHTML = rows.filter((r) => r[1]).map(([k, v, ch]) => `<div><span>${esc(k)}</span><a href="${explorer(ch)}/address/${esc(v)}" target="_blank" rel="noopener"><code>${esc(v)}</code></a></div>`).join('') || '<p class="note">Nothing deployed from this browser yet.</p>';
  $('envOut').textContent = lines.join('\n') || '(fills in as you deploy)';
}

// ── wiring ──────────────────────────────────────────────────────────────────
for (const [which, btn, status] of [['robinhood', 'rhConnect', 'rhWallet'], ['ethereum', 'ethConnect', 'ethWallet']]) {
  $(btn).addEventListener('click', async () => {
    const say = (m, k = '') => { $(status).textContent = m; $(status).className = 'status ' + k; };
    try {
      say('Connecting…');
      const w = await connect(which);
      say(`Connected: ${short(w.account)} on ${which === 'robinhood' ? RH.name : 'Ethereum'}`, 'ok');
      if (which === 'robinhood') { if (!field('rhOwner')) $('rhOwner').value = w.account; if (!field('rhTreasury')) $('rhTreasury').value = w.account; }
      if (which === 'ethereum') for (const id of ['puBuyback', 'puRefund', 'fdBuyback', 'fdRefund']) if (!field(id)) $(id).value = w.account;
    } catch (e) { say(errText(e), 'bad'); }
    draw();
  });
}
$('rhConfirm').addEventListener('change', draw);
$('ethConfirm').addEventListener('change', draw);
$('copyEnv').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('envOut').textContent); $('copyEnv').textContent = 'Copied'; } catch { $('copyEnv').textContent = 'Select and copy it'; }
});
$('resetProgress').addEventListener('click', () => {
  if ($('resetProgress').dataset.sure !== '1') { $('resetProgress').dataset.sure = '1'; $('resetProgress').textContent = 'Click again to forget this browser’s progress'; return; }
  S = { addr: {}, done: {}, art: 0 }; save(); $('resetProgress').dataset.sure = ''; $('resetProgress').textContent = 'Start over'; draw();
});
$('pfpHash').textContent = A.pfpTraits.hash;
draw();
