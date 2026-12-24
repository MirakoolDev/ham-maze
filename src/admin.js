// HAM admin page. Sign in with a wallet (a free signature, checked against the contract's owner), then change the
// game's settings in four tabs: Today, Maze, Money, Roles. Every write is an owner-only transaction, so the contract
// is the real gate; the sign-in just keeps the page closed to everyone else.
// Works with both game contracts: HamDailyRun (the earlier free test) and HamRobinhood (the paid game). Cards
// marked data-rh only show for HamRobinhood, data-daily only for HamDailyRun.
import { BrowserProvider, JsonRpcProvider, Contract, formatEther, parseEther, formatUnits, parseUnits, verifyMessage, isAddress, getAddress, ZeroAddress } from 'ethers';
import { CHAIN, CHAINS, CHAIN_KEY, setChain, FIELDS, DEFAULTS, FEEDER, PFP } from './config.js';
import { generateMaze, dailySeed } from './maze.js';
import { pickProvider } from './wallet.js';

const RH = CHAIN.flow === 'robinhood';
const CFG_T = 'tuple(uint8 mazeSize,uint8 cellSize,uint8 sentries,uint8 sentryHealth,uint8 sentryDamage,uint8 playerHealth,uint8 magSize,uint8 loops)';
const COMMON = [
  'function owner() view returns (address)', 'function referee() view returns (address)', 'function treasury() view returns (address)',
  'function entryFee() view returns (uint256)', 'function paused() view returns (bool)', 'function treasuryOwed() view returns (uint256)',
  'function currentDay() view returns (uint256)', 'function nextConfigDay() view returns (uint256)', `function configFor(uint256) view returns (${CFG_T})`,
  `function setConfig(${CFG_T} config_, bool immediate)`, 'function setEntryFee(uint256)', 'function setPaused(bool)',
  'function setReferee(address)', 'function setTreasury(address)', 'function settle(uint256)', 'function withdrawTreasury()',
];
const ABI = RH ? [...COMMON,
  'function dayInfo(uint256) view returns (uint256 pot, uint256 unclaimed, uint256 settledAt, uint256 entryCount, uint256[3] topToken, uint32[3] topPoints, uint32[3] topTime)',
  'function backers() view returns (address)', 'function backersOwed() view returns (uint256)', 'function setBackers(address)',
  'function pendingReferee() view returns (address)', 'function pendingRefereeAt() view returns (uint256)', 'function acceptReferee()',
  'function scoreArt() view returns (address)', 'function scoreArtLocked() view returns (bool)', 'function setScoreArt(address)', 'function lockScoreArt()',
  'function hamPoints() view returns (address)',
] : [...COMMON,
  'function dayInfo(uint256) view returns (uint256 pot, uint256 unclaimed, uint256 settledAt, uint256 entryCount, address[3] top, uint32[3] topPoints, uint32[3] topTime)',
  'function holderToken() view returns (address)', 'function setHolderToken(address)',
  'function boosters() view returns (tuple(address token, uint96 minBalance, uint16 bps)[])',
  'function setBoosters(tuple(address token, uint96 minBalance, uint16 bps)[] list)',
];
const CHAIN_HEX = '0x' + CHAIN.id.toString(16);
const SESSION_KEY = 'ham.admin.session', CONTRACT_KEY = 'ham.admin.contract.' + CHAIN_KEY;
const TOKEN_ABI = ['function decimals() view returns (uint8)'];
const $ = (id) => document.getElementById(id);
const store = { get: (k, s = localStorage) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v, s = localStorage) => { try { s.setItem(k, v); } catch {} } };

let provider = null, signer = null, account = null, owner = null;
let contractAddr = store.get(CONTRACT_KEY) || CHAIN.contract;
const rpc = new JsonRpcProvider(CHAIN.rpc, CHAIN.id, { staticNetwork: true });
const read = () => (isAddress(contractAddr) ? new Contract(contractAddr, ABI, rpc) : null);
const write = () => (isAddress(contractAddr) && signer ? new Contract(contractAddr, ABI, signer) : null);
const short = (a) => (a && a !== ZeroAddress ? a.slice(0, 6) + '…' + a.slice(-4) : 'not set');
const eth = (v) => `${Number(formatEther(v)).toFixed(4)}<small>ETH</small>`;
const say = (el, msg, kind = '') => { el.textContent = msg; el.className = 'status ' + kind; };
const pill = (el, text, kind) => { el.textContent = text; el.className = 'pill ' + (kind || ''); el.hidden = false; };
const link = (a) => (CHAIN.explorer && a && a !== ZeroAddress ? `<a href="${CHAIN.explorer}/address/${a}" target="_blank" rel="noopener">${a}</a>` : (a && a !== ZeroAddress ? a : 'not set'));

// only the cards for this contract
document.querySelectorAll(RH ? '[data-daily]' : '[data-rh]').forEach((el) => { el.hidden = true; });

// ── tabs ────────────────────────────────────────────────────────────────────
const TABS = ['today', 'maze', 'money', 'roles'];
function show(name) {
  if (!TABS.includes(name)) name = 'today';
  for (const t of TABS) { $('t-' + t).setAttribute('aria-selected', String(t === name)); $('p-' + t).hidden = t !== name; }
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}
TABS.forEach((t) => $('t-' + t).addEventListener('click', () => show(t)));
$('app').querySelector('.tabs').addEventListener('keydown', (e) => {
  const i = TABS.findIndex((t) => $('t-' + t).getAttribute('aria-selected') === 'true');
  const j = e.key === 'ArrowRight' ? (i + 1) % 4 : e.key === 'ArrowLeft' ? (i + 3) % 4 : -1;
  if (j >= 0) { show(TABS[j]); $('t-' + TABS[j]).focus(); }
});
addEventListener('hashchange', () => show(location.hash.slice(1)));

// ── wallet ──────────────────────────────────────────────────────────────────
async function connect() {
  const ext = await pickProvider();
  provider = new BrowserProvider(ext, 'any');
  [account] = await provider.send('eth_requestAccounts', []);
  account = getAddress(account);
  try { await provider.send('wallet_switchEthereumChain', [{ chainId: CHAIN_HEX }]); }
  catch (e) {
    if (e?.error?.code === 4902 || e?.code === 4902 || /unrecognized|not added/i.test(e?.message || '')) {
      await provider.send('wallet_addEthereumChain', [{ chainId: CHAIN_HEX, chainName: CHAIN.name, rpcUrls: [CHAIN.rpc], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, blockExplorerUrls: [CHAIN.explorer] }]);
    } else throw e;
  }
  provider = new BrowserProvider(ext, 'any');
  signer = await provider.getSigner();
  $('walletBtn').textContent = short(account);
  pill($('netPill'), CHAIN.name, 'on');
}

async function signIn() {
  const gs = $('gateStatus');
  try {
    say(gs, 'Waiting for your wallet…');
    await connect();
    const nonce = crypto.getRandomValues(new Uint32Array(2)).join('');
    const message = `HAM admin sign-in\n\nAddress: ${account}\nContract: ${contractAddr || 'not deployed'}\nChain: ${CHAIN.id}\nIssued: ${new Date().toISOString()}\nNonce: ${nonce}\n\nThis signature costs nothing and does not send a transaction.`;
    say(gs, 'Sign the message in your wallet…');
    const sig = await signer.signMessage(message);
    if (verifyMessage(message, sig) !== account) throw new Error('The signature does not match this wallet.');
    owner = await readOwner();
    if (owner && owner !== account) throw new Error(`This wallet is not the owner. The owner is ${short(owner)}.`);
    store.set(SESSION_KEY, JSON.stringify({ account, until: Date.now() + 12 * 3600e3 }), sessionStorage);
    open();
  } catch (e) { say(gs, e.shortMessage || e.message || String(e), 'bad'); }
}

async function readOwner() {
  const c = read();
  if (!c) return null; // not deployed yet: settings can be designed and previewed, not saved
  try { return getAddress(await c.owner()); } catch { return null; }
}

function open() {
  $('gate').hidden = true; $('app').hidden = false;
  const name = RH ? 'HamRobinhood' : 'HamDailyRun';
  $('contractNote').textContent = isAddress(contractAddr)
    ? `${name} on ${CHAIN.name}.`
    : `No ${name} on ${CHAIN.name} yet. Deploy it, paste its address here, and everything can be saved. Until then you can design and preview the maze.`;
  $('ownerLine').textContent = owner ? `Owner ${short(owner)}${owner === account ? ' (you)' : ''}` : '';
  $('contractIn').value = contractAddr || '';
  show(location.hash.slice(1));
  refresh(); refreshFeeder();
}

// ── maze settings ───────────────────────────────────────────────────────────
const values = { ...DEFAULTS };
function buildFields() {
  $('fields').innerHTML = FIELDS.map((f) => `
    <div class="row"><label for="f-${f.key}">${f.label}</label>
      <input type="range" id="f-${f.key}" min="${f.min}" max="${f.max}" step="1" value="${values[f.key]}">
      <input type="number" id="n-${f.key}" min="${f.min}" max="${f.max}" step="1" value="${values[f.key]}" aria-label="${f.label} (${f.unit})"></div>`).join('');
  for (const f of FIELDS) {
    const r = $('f-' + f.key), n = $('n-' + f.key);
    const set = (v) => { v = Math.max(f.min, Math.min(f.max, Math.round(Number(v) || f.min))); values[f.key] = v; r.value = v; n.value = v; draw(); };
    r.addEventListener('input', () => set(r.value));
    n.addEventListener('change', () => set(n.value));
  }
}
const when = () => document.querySelector('input[name=when]:checked').value;
document.querySelectorAll('input[name=when]').forEach((r) => r.addEventListener('change', draw));
function setValues(c) { for (const f of FIELDS) values[f.key] = Number(c[f.key]); buildFields(); draw(); }

// the preview, drawn with the game's own generator
function draw() {
  const now = new Date(), seedDate = when() === 'tomorrow' ? new Date(now.getTime() + 86400e3) : now;
  const seed = dailySeed(seedDate), N = values.mazeSize;
  const maze = generateMaze(N, N, seed, values.loops);
  $('prevSeed').textContent = `Maze No. ${seed}`;
  const q = new URLSearchParams({ preview: '' }); for (const f of FIELDS) q.set(f.key, values[f.key]);
  $('previewLink').href = '/?' + q.toString().replace('preview=', 'preview');

  const cv = $('map'), g = cv.getContext('2d'), W = cv.width, pad = 30, s = (W - pad * 2) / N;
  g.clearRect(0, 0, W, W);
  const X = (x) => pad + x * s, Y = (z) => W - pad - z * s; // z grows upward like the game's map
  g.lineCap = 'round'; g.lineWidth = Math.max(2, s * 0.14);
  const line = (x1, y1, x2, y2, c) => { g.strokeStyle = c; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
  for (const c of maze.cells) {
    if (c.R) line(X(c.x + 1), Y(c.z), X(c.x + 1), Y(c.z + 1), '#ff8fa6');
    if (c.F) line(X(c.x), Y(c.z + 1), X(c.x + 1), Y(c.z + 1), '#bde2ff');
    if (c.x === 0 && c.L) line(X(0), Y(c.z), X(0), Y(c.z + 1), '#ff8fa6');
    if (c.z === 0 && c.B) line(X(c.x), Y(0), X(c.x + 1), Y(0), '#bde2ff');
  }
  // shortest route from the start corner to the monolith
  const key = (x, z) => x * N + z, prev = new Map([[0, -1]]), q2 = [[0, 0]];
  const isOpen = (c, dx, dz) => (dx === 1 ? !c.R : dx === -1 ? !c.L : dz === 1 ? !c.F : !c.B);
  while (q2.length) {
    const [x, z] = q2.shift(); if (x === maze.goal.x && z === maze.goal.z) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = x + dx, b = z + dz; if (a < 0 || b < 0 || a >= N || b >= N || prev.has(key(a, b)) || !isOpen(maze.cell(x, z), dx, dz)) continue;
      prev.set(key(a, b), key(x, z)); q2.push([a, b]);
    }
  }
  let k = key(maze.goal.x, maze.goal.z), steps = 0;
  g.strokeStyle = 'rgba(246,228,180,.55)'; g.lineWidth = Math.max(2, s * 0.12); g.beginPath();
  g.moveTo(X(maze.goal.x + 0.5), Y(maze.goal.z + 0.5));
  while (k > 0 && prev.has(k)) { k = prev.get(k); const x = Math.floor(k / N), z = k % N; g.lineTo(X(x + 0.5), Y(z + 0.5)); steps++; }
  g.stroke();
  g.fillStyle = '#f6e4b4'; g.fillRect(X(maze.goal.x + 0.3), Y(maze.goal.z + 0.7), s * 0.4, s * 0.4);
  g.fillStyle = '#fffaf2'; g.beginPath(); g.arc(X(0.5), Y(0.5), s * 0.18, 0, 7); g.fill();

  const dead = maze.cells.filter((c) => [c.L, c.R, c.F, c.B].filter(Boolean).length === 3).length;
  $('sAcross').textContent = `${N * values.cellSize} m`;
  $('sRoute').textContent = `${steps * values.cellSize} m`;
  $('sDead').textContent = String(dead);
  $('sDensity').textContent = values.sentries ? `1 per ${Math.round((N * N) / values.sentries)}` : 'none';
}

// ── reading the contract ────────────────────────────────────────────────────
async function refresh() {
  const c = read();
  if (!c) { pill($('cfgSource'), 'Defaults'); return; }
  try {
    const day = await c.currentDay();
    $('dayLabel').textContent = `Day ${day} · ${new Date(Number(day) * 86400000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}`;
    const [cfg, next, fee, paused, ref, tre, owed, info] = await Promise.all([
      c.configFor(day), c.nextConfigDay(), c.entryFee(), c.paused(), c.referee(), c.treasury(), c.treasuryOwed(), c.dayInfo(day)]);
    setValues(Object.fromEntries(FIELDS.map((f, i) => [f.key, cfg[i]])));
    pill($('cfgSource'), next > day ? 'Change set for tomorrow' : 'On chain', next > day ? 'wait' : 'on');
    $('feeIn').value = formatEther(fee);
    document.querySelectorAll('[data-start-fee]').forEach((b) => (b.textContent = CHAINS.robinhood.startFee));
    if ($('payMode')) {
      const first = fee === 0n;
      $('payMode').textContent = first ? 'Before the run' : `When recording · ${formatEther(fee)} ETH`;
      document.querySelector('[data-act="payfirst"]').hidden = first;
      document.querySelector('[data-act="payafter"]').hidden = !first;
    }
    $('treasuryIn').value = tre;
    $('refNow').innerHTML = link(ref);
    pill($('pausedPill'), paused ? 'Paused' : 'Open', paused ? 'off' : 'on');
    $('pauseBtn').textContent = paused ? 'Reopen entries' : 'Pause entries';
    $('pauseBtn').className = paused ? 'btn' : 'btn danger';
    $('pauseBtn').dataset.paused = paused ? '1' : '';
    $('dOpen').textContent = paused ? 'Paused' : 'Open';
    $('dPot').innerHTML = eth(info.pot);
    $('dEntries').textContent = Number(info.entryCount).toLocaleString('en-US');
    $('oTreasury').innerHTML = eth(owed);
    $('topWho').textContent = RH ? 'Score' : 'Player';
    const ids = RH ? info.topToken : info.top;
    const rows = [0, 1, 2].filter((i) => (RH ? ids[i] > 0n : ids[i] !== ZeroAddress)).map((i) => `<tr><td class="rk">${i + 1}</td>
      <td>${RH ? '#' + ids[i] : short(ids[i])}</td><td class="r">${Number(info.topPoints[i]).toLocaleString('en-US')}</td>
      <td class="r">${(Number(info.topTime[i]) / 1000).toFixed(2)} s</td></tr>`).join('');
    $('topRows').innerHTML = rows || '<tr><td colspan="4" class="empty">No finished runs yet.</td></tr>';

    let totalOwed = owed;
    if (RH) {
      const [bk, bOwed, pend, pendAt, art, artLocked, pts] = await Promise.all([
        c.backers(), c.backersOwed(), c.pendingReferee(), c.pendingRefereeAt(), c.scoreArt(), c.scoreArtLocked(), c.hamPoints()]);
      totalOwed += bOwed;
      $('backersIn').value = bk;
      $('oBackers').innerHTML = eth(bOwed);
      $('artNow').innerHTML = link(art);
      pill($('artPill'), artLocked ? 'Locked' : art === ZeroAddress ? 'Not set' : 'Unlocked', artLocked ? 'on' : 'wait');
      $('artIn').disabled = $('artBtn').disabled = artLocked;
      $('lockBtn').hidden = artLocked || art === ZeroAddress;
      $('pointsNow').innerHTML = link(pts);
      // referee changes take 2 days: propose, then accept
      const now = Date.now() / 1000;
      if (pend !== ZeroAddress) {
        const ready = now >= Number(pendAt);
        pill($('refPill'), ready ? 'Ready to accept' : `Pending until ${new Date(Number(pendAt) * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, ready ? 'on' : 'wait');
        $('refWhy').innerHTML = `Proposed: <code>${pend}</code>. It takes over only after 2 days, so a stolen owner key can't swap it quietly.`;
        $('acceptRow').hidden = false; $('acceptBtn').disabled = !ready;
      } else {
        $('refPill').hidden = true; $('acceptRow').hidden = true;
        $('refWhy').textContent = 'The key that checks and signs every run. A new one takes over 2 days after you propose it.';
      }
    } else {
      const [holder, list] = await Promise.all([c.holderToken(), c.boosters()]);
      $('holderIn').value = holder === ZeroAddress ? '' : holder;
      $('refBtn').textContent = 'Save';
      $('boostIn').value = (await Promise.all(list.map(async (b) => `${b.token} ${formatUnits(b.minBalance, await tokenDecimals(b.token))} ${Number(b.bps) / 100}`))).join('\n');
    }
    $('dOwed').innerHTML = eth(totalOwed);
  } catch (e) {
    say($('contractStatus'), 'Could not read the contract: ' + (e.shortMessage || e.message), 'bad');
  }
}

async function tokenDecimals(token) {
  try { return Number(await new Contract(token, TOKEN_ABI, rpc).decimals()); }
  catch { return 0; } // NFTs have no decimals: the minimum is a count
}
/** "0xToken 100000 10" per line: token, minimum held (in whole tokens), bonus percent. */
async function parseBoosters(text) {
  const out = [];
  for (const raw of text.split(/\n/).map((l) => l.trim()).filter(Boolean)) {
    const [tok, min, pct] = raw.split(/[\s,]+/);
    if (!isAddress(tok)) throw new Error(`Not an address: ${tok}`);
    const bps = Math.round(Number(pct) * 100);
    if (!(bps > 0 && bps <= 5000)) throw new Error(`Bonus must be between 0.01% and 50%: ${pct}`);
    out.push({ token: getAddress(tok), minBalance: parseUnits(String(min || '1'), await tokenDecimals(tok)), bps });
  }
  return out;
}

// ── writing ─────────────────────────────────────────────────────────────────
async function send(statusEl, label, fn) {
  const c = write();
  if (!c) { say(statusEl, isAddress(contractAddr) ? 'Connect the owner wallet first.' : 'Add the game contract first (Roles tab).', 'bad'); return; }
  try {
    say(statusEl, `${label}: confirm in your wallet…`);
    const tx = await fn(c);
    say(statusEl, `${label}: waiting for the transaction…`);
    await tx.wait();
    say(statusEl, `${label}: done.`, 'ok');
    refresh();
  } catch (e) { say(statusEl, `${label} didn't go through: ${e.shortMessage || e.reason || e.message}`, 'bad'); }
}

$('saveCfg').addEventListener('click', () => send($('cfgStatus'), 'Save settings', (c) => c.setConfig(FIELDS.map((f) => values[f.key]), when() === 'now')));
$('resetCfg').addEventListener('click', () => (read() ? refresh() : setValues(DEFAULTS)));
$('refresh').addEventListener('click', refresh);
$('walletBtn').addEventListener('click', () => (account ? null : signIn()));
$('signBtn').addEventListener('click', signIn);
$('contractSave').addEventListener('click', async () => {
  const v = $('contractIn').value.trim();
  if (!isAddress(v)) { say($('contractStatus'), 'That is not a valid address.', 'bad'); return; }
  contractAddr = getAddress(v); store.set(CONTRACT_KEY, contractAddr);
  owner = await readOwner();
  if (owner && owner !== account) say($('contractStatus'), `The connected wallet is not this contract's owner (${short(owner)}).`, 'bad');
  open();
});
document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
  const st = b.closest('.card').querySelector('.status');
  const addr = (id, allowEmpty = false) => { const v = $(id).value.trim(); if (v === '' && allowEmpty) return ZeroAddress; if (!isAddress(v)) throw new Error('That is not a valid address.'); return getAddress(v); };
  try {
    switch (b.dataset.act) {
      case 'payfirst': return send(st, 'Pay before the run', (c) => c.setEntryFee(0n));
      case 'payafter': return send(st, 'Pay when recording', (c) => c.setEntryFee(parseEther(CHAINS.robinhood.startFee)));
      case 'fee': return send(st, 'Entry fee', (c) => c.setEntryFee(parseEther(String($('feeIn').value || '0'))));
      case 'holder': return send(st, 'Holder NFT', (c) => c.setHolderToken(addr('holderIn', true)));
      case 'referee': return send(st, RH ? 'Propose referee' : 'Referee', (c) => c.setReferee(addr('refereeIn')));
      case 'acceptReferee': return send(st, 'Accept referee', (c) => c.acceptReferee());
      case 'treasury': return send(st, 'Buyback address', (c) => c.setTreasury(addr('treasuryIn')));
      case 'backers': return send(st, 'Backers address', (c) => c.setBackers(addr('backersIn')));
      case 'pause': return send(st, $('pauseBtn').dataset.paused ? 'Reopen entries' : 'Pause entries', (c) => c.setPaused(!$('pauseBtn').dataset.paused));
      case 'settle': return send(st, 'Pay out yesterday', async (c) => c.settle((await c.currentDay()) - 1n));
      case 'boosters': return send(st, 'Point boosters', async (c) => c.setBoosters(await parseBoosters($('boostIn').value)));
      case 'withdraw': return send(st, 'Send the shares', (c) => c.withdrawTreasury());
      case 'feed': return feed(st);
      case 'bridge': return bridge(st);
      case 'art': return send(st, 'Score art', (c) => c.setScoreArt(addr('artIn')));
      case 'lockArt':
        if (!confirm('Lock the Score art for good? It can never be changed after this.')) return;
        return send(st, 'Lock the art', (c) => c.lockScoreArt());
    }
  } catch (e) { say(st, e.message, 'bad'); }
}));

// ── mint money to the pot (HamPotFeeder on Ethereum) ───────────────────────
const FEEDER_ABI = ['function inbox() view returns (address)', 'function maxBridgeFee() view returns (uint256)',
  'function sendToPot(uint256 maxSubmissionCost, uint256 gasLimit, uint256 maxFeePerGas) returns (uint256)', 'function unsplit() view returns (uint256)', 'function potOwed() view returns (uint256)', 'function backersOwed() view returns (uint256)',
  'function buybackOwed() view returns (uint256)', 'function totalIn() view returns (uint256)', 'function BACKERS_END() view returns (uint256)'];
const ethRpc = new JsonRpcProvider(PFP.rpc, 1, { staticNetwork: true });
async function refreshFeeder() {
  if (!RH) return;
  $('fAddr').innerHTML = `<a href="https://etherscan.io/address/${FEEDER}" target="_blank" rel="noopener">${short(FEEDER)}</a>`;
  try {
    const f = new Contract(FEEDER, FEEDER_ABI, ethRpc);
    const [un, pot, bk, bb, tot, end] = await Promise.all([f.unsplit(), f.potOwed(), f.backersOwed(), f.buybackOwed(), f.totalIn(), f.BACKERS_END()]);
    // count ETH that arrived but isn't split yet as it will be split
    const backersOn = BigInt(Math.floor(Date.now() / 1000)) < end;
    const nb = backersOn ? un / 10n : 0n, nbb = un / 10n;
    $('fPot').innerHTML = eth(pot + un - nb - nbb); $('fBackers').innerHTML = eth(bk + nb); $('fBuyback').innerHTML = eth(bb + nbb);
    $('fTotal').innerHTML = eth(tot + un);
    bridgeFee(f).then(([s, g, p]) => { $('fFee').textContent = `Bridge fee now about ${Number(formatEther(s + g * p)).toFixed(6)} ETH, plus Ethereum gas`; }).catch(() => {});
  } catch { $('fPot').textContent = 'couldn’t read'; }
}
// Same figures as the daily job (api/pack-money.js): [maxSubmissionCost, gasLimit, maxFeePerGas]. Unused gas is refunded.
async function bridgeFee(f) {
  const inbox = await f.inbox();
  const rh = new JsonRpcProvider(CHAINS.robinhood.rpc, CHAINS.robinhood.id, { staticNetwork: true });
  const [block, l2Price] = await Promise.all([ethRpc.getBlock('latest'), rh.send('eth_gasPrice', [])]);
  const sub = await new Contract(inbox, ['function calculateRetryableSubmissionFee(uint256,uint256) view returns (uint256)'], ethRpc).calculateRetryableSubmissionFee(4, block.baseFeePerGas);
  const floor = parseUnits('0.05', 'gwei'), p2 = BigInt(l2Price) * 2n;
  return [sub * 3n / 2n, 150000n, p2 > floor ? p2 : floor];
}
async function bridge(st) {
  if (!provider) return say(st, 'Connect the owner wallet first.', 'bad');
  try {
    const f = new Contract(FEEDER, FEEDER_ABI, ethRpc);
    const [un, pot, max] = await Promise.all([f.unsplit(), f.potOwed(), f.maxBridgeFee()]);
    const toPot = pot + un - 2n * (un / 10n);
    const [sub, gas, per] = await bridgeFee(f);
    const fee = sub + gas * per;
    if (toPot === 0n) return say(st, 'Nothing waiting for the pot.', 'bad');
    if (fee > max || fee * 2n > toPot) return say(st, `The bridge fee (${formatEther(fee)} ETH) is too high for ${formatEther(toPot)} ETH right now. Try later.`, 'bad');
    say(st, 'Switch your wallet to Ethereum…');
    await provider.send('wallet_switchEthereumChain', [{ chainId: '0x1' }]);
    const s = await new BrowserProvider(await pickProvider(), 'any').getSigner();
    say(st, `Confirm in your wallet: about ${formatEther(toPot - fee)} ETH goes to today's pot (bridge fee up to ${formatEther(fee)} ETH), plus Ethereum gas.`);
    const tx = await new Contract(FEEDER, FEEDER_ABI, s).sendToPot(sub, gas, per);
    say(st, 'Waiting for the transaction on Ethereum…');
    await tx.wait();
    say(st, "Bridged. It lands in today's pot on Robinhood in about 10–15 minutes.", 'ok');
    refreshFeeder();
  } catch (e) { say(st, `Didn't go through: ${e.shortMessage || e.reason || e.message}`, 'bad'); }
  finally { try { await provider.send('wallet_switchEthereumChain', [{ chainId: CHAIN_HEX }]); } catch {} }
}
async function feed(st) {
  const v = String($('feedIn').value || '').trim();
  let amount; try { amount = parseEther(v); } catch { return say(st, 'Enter an amount in ETH.', 'bad'); }
  if (amount <= 0n) return say(st, 'Enter an amount in ETH.', 'bad');
  if (!provider) return say(st, 'Connect the owner wallet first.', 'bad');
  try {
    say(st, 'Switch your wallet to Ethereum…');
    await provider.send('wallet_switchEthereumChain', [{ chainId: '0x1' }]);
    const s = await new BrowserProvider(await pickProvider(), 'any').getSigner();
    say(st, `Confirm sending ${formatEther(amount)} ETH to the feeder in your wallet…`);
    const tx = await s.sendTransaction({ to: FEEDER, value: amount });
    say(st, 'Waiting for the transaction on Ethereum…');
    await tx.wait();
    say(st, `Sent ${formatEther(amount)} ETH. The pot's share goes to Robinhood at the next 00:05 UTC run.`, 'ok');
    refreshFeeder();
  } catch (e) { say(st, `Didn't go through: ${e.shortMessage || e.reason || e.message}`, 'bad'); }
  finally { try { await provider.send('wallet_switchEthereumChain', [{ chainId: CHAIN_HEX }]); } catch {} }
}

// ── start ───────────────────────────────────────────────────────────────────
for (const [k, ch] of Object.entries(CHAINS)) if (!ch.dev || k === CHAIN_KEY) $('chainSel').add(new Option(ch.name, k, false, k === CHAIN_KEY));
$('chainSel').addEventListener('change', () => setChain($('chainSel').value));
buildFields(); draw();
try {
  const s = JSON.parse(store.get(SESSION_KEY, sessionStorage) || 'null');
  if (s && s.until > Date.now() && window.ethereum) {
    // reuse this tab's sign-in, but make sure the same wallet is still connected and still the owner
    connect().then(async () => { if (account === s.account) { owner = await readOwner(); if (!owner || owner === account) open(); } }).catch(() => {});
  }
} catch {}
// ?peek opens the tabs without a wallet (read-only: every save still needs the owner's transaction)
if (new URLSearchParams(location.search).has('peek')) { readOwner().then((o) => { owner = o; open(); }); }
