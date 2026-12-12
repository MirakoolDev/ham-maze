// Read-only leaderboard page. No wallet needed: everything here comes straight off the chain. A wallet is
// only asked for when someone pays a day out or claims a prize. ?demo shows made-up data with the same layout.
import { CHAINS, CHAIN, CHAIN_KEY, setChain } from './config.js';
import { chain } from './chain.js';

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');
const RH = DEMO || chain.payAfter(); // HamRobinhood: prizes follow the Score NFT, claimed in two steps

const sel = $('netSel');
for (const [k, c] of Object.entries(CHAINS)) if (!c.dev) sel.add(new Option(c.name + (c.contract ? '' : ' (soon)'), k, false, k === CHAIN_KEY));
sel.addEventListener('change', () => setChain(sel.value));

// ── formatting ──────────────────────────────────────────────────────────────
const eth = (v, d = 4) => `${Number(v).toFixed(d)} ETH`;
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const addrLink = (a) => (CHAIN.explorer ? `<a href="${CHAIN.explorer}/address/${a}" target="_blank" rel="noopener" title="${a}">${short(a)}</a>` : short(a));
const clock = (ms) => { const s = ms / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`; };
const fmtDay = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d * 86400000).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
const ORD = ['st', 'nd', 'rd'];
const ago = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`);

// The contract's split (HamRobinhood: FIRST/SECOND/THIRD/BACKERS/TREASURY_BPS); what's left rolls into the next day.
function shares(t) {
  const rows = [
    { k: '1st place', pct: 40, c: 'var(--s1)', note: 'Plus a 10% holder bonus if it was a holder’s free run.' },
    { k: '2nd place', pct: 20, c: 'var(--s2)', note: '' },
    { k: '3rd place', pct: 10, c: 'var(--s3)', note: '' },
  ];
  if (!RH || t.backersPaid) rows.push({ k: 'Backers', pct: 10, c: 'var(--s4)', note: `The FundingWorks backers, through ${t.backersEnd ? fmtDay(t.backersEnd - 1, { day: 'numeric', month: 'short', year: 'numeric' }) : '4 Jun 2027'}.` });
  rows.push({ k: '$PFWA buyback', pct: 10, c: 'var(--s5)', note: 'Holder bonuses and referral rewards come out of this share.' });
  const used = rows.reduce((a, r) => a + r.pct, 0);
  rows.push({ k: 'Rolls into tomorrow', pct: 100 - used, c: 'var(--s6)', note: 'Seeds the next day’s pot. An empty place’s share rolls over too.' });
  return rows;
}

// ── today ───────────────────────────────────────────────────────────────────
function tickClock() {
  const left = 86400000 - (Date.now() % 86400000);
  const h = Math.floor(left / 3600000), m = Math.floor(left / 60000) % 60, s = Math.floor(left / 1000) % 60;
  $('clockV').textContent = `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function renderToday(t) {
  $('dayV').textContent = `Today’s maze · ${fmtDay(t.day, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  $('potV').innerHTML = `${Number(t.pot).toFixed(4)}<small>ETH</small>`;
  $('potSub').textContent = t.entries ? 'In today’s pot, and growing with every run' : 'In today’s pot, carried over from earlier days';
  $('runsV').textContent = t.entries.toLocaleString('en-US');
  $('feeV').textContent = Number(t.fee) ? eth(t.fee, Number(t.fee) < 0.001 ? 4 : 3) : 'Free';
  $('netV').textContent = CHAIN.name;

  const rows = shares(t), pot = Number(t.pot);
  $('barV').innerHTML = rows.filter((r) => r.pct).map((r) => `<span style="flex:${r.pct};background:${r.c}" title="${r.k}: ${r.pct}%"></span>`).join('');
  $('legendV').innerHTML = rows.filter((r) => r.pct).map((r) => `<li><i style="background:${r.c}"></i><b>${r.k} <span style="opacity:.6;font-weight:500">${r.pct}%</span></b><span class="amt num">${eth(pot * r.pct / 100)}</span>${r.note ? `<small>${r.note}</small>` : ''}</li>`).join('');
  $('splitNote').textContent = 'If nobody reaches the board, nothing is taken: the whole pot rolls into tomorrow.';

  const SHARE = [40, 20, 10];
  $('podiumV').innerHTML = [0, 1, 2].map((i) => {
    const p = t.top[i], prize = eth(pot * SHARE[i] / 100);
    const place = `<span class="place">${i + 1}<sup>${ORD[i]}</sup></span>`;
    if (!p) {
      return `<article class="card open"><div class="card-b">${place}
        <p>Open. <b style="color:var(--ink)">${prize}</b> right now for whoever takes it.</p>
        <a class="btn quiet" href="/">Play today’s maze</a></div></article>`;
    }
    const art = RH && p.token ? `<div class="art" data-art="${p.token}"></div>` : '';
    const holderLine = RH && p.holder && p.holder.toLowerCase() !== p.who.toLowerCase() ? `Score #${p.token} · held by ${short(p.holder)}` : RH ? `Score #${p.token}` : '';
    const chips = [
      RH ? (p.completed ? '<span class="chip found">Reached the monolith</span>' : '<span class="chip">Didn’t reach the monolith</span>') : '',
      RH && p.freeRun ? '<span class="chip hold">Holder run · +10% bonus</span>' : '',
    ].join('');
    return `<article class="card${i === 0 ? ' first' : ''}">${art}<div class="card-b">
      <div class="card-h">${place}<span class="prize"><b class="num">${prize}</b><small>if the day ended now</small></span></div>
      <div class="who">${addrLink(p.who)}${holderLine ? `<small>${holderLine}</small>` : ''}</div>
      <dl class="stats">
        <div><dt>Points</dt><dd class="num">${p.points.toLocaleString('en-US')}</dd></div>
        <div><dt>Time</dt><dd class="num">${clock(p.timeMs)}</dd></div>
        <div><dt>Kills</dt><dd class="num">${p.kills ?? '–'}</dd></div>
      </dl>
      ${chips ? `<div class="chips">${chips}</div>` : ''}
    </div></article>`;
  }).join('');
  loadArt();
}

// Each winning Score's own art, from its tokenURI (sealed while the day is live). Fetched once per token.
const artCache = new Map();
function loadArt() {
  for (const el of document.querySelectorAll('[data-art]')) {
    const id = Number(el.dataset.art);
    if (!artCache.has(id)) artCache.set(id, (DEMO ? demoArt(id) : chain.scoreImage(id)).catch(() => null));
    artCache.get(id).then((src) => {
      if (!src) { el.remove(); return; }
      if (!el.firstChild) { const img = new Image(); img.alt = `HAM Score #${id}`; img.src = src; el.append(img); }
    });
  }
}

// ── previous days ───────────────────────────────────────────────────────────
const SETTLE_DELAY = 15 * 60, CLAIM_WINDOW = 7 * 86400, CLAIM_DELAY = 10 * 60;
let pastFor = -1, pastDays = [];
async function loadPast(today) {
  if (pastFor === today) return;
  pastFor = today;
  try {
    pastDays = (DEMO ? demoPast(today) : await chain.pastDays(today, 14)).filter((d) => d.entries > 0);
    renderPast();
    $('pastS').hidden = false;
  } catch (e) {
    pastFor = -1; // try again on the next refresh
  }
}
function renderPast() {
  $('pastV').innerHTML = pastDays.length ? pastDays.map(dayHTML).join('') : '<p class="days-empty">No earlier days with runs yet. Today is the first.</p>';
  $('pastSub').textContent = RH
    ? 'The last two weeks of mazes that had runs. Only the wallet holding a winning Score can claim it: start the claim, then collect 10 minutes later. The Score can’t be sold in between.'
    : 'The last two weeks of mazes that had runs. After a day ends, anyone can pay it out; then its top three have 7 days to claim.';
}

// What a winner's row says or offers, by where its claim stands
function claimCell(d, p) {
  const now = Date.now() / 1000;
  if (!d.settled) return `<span>${eth(Number(d.pot) * [0.4, 0.2, 0.1][d.top.indexOf(p)])} once paid out</span>`;
  if (!RH) {
    if (Number(p.prize) === 0) return '<span>Claimed</span>';
    if (now > d.settledAt + CLAIM_WINDOW) return '<span>Not claimed in time</span>';
    return `<button class="btn" data-claim="${d.day}" data-who="${p.who}">Claim ${eth(p.prize)}</button>`;
  }
  if (p.claimed && Number(p.prize) === 0) return '<span>Claimed</span>';
  if (Number(p.prize) === 0) return '<span>Not claimed in time, back in the pot</span>';
  if (!p.intentAt) {
    if (now > d.settledAt + CLAIM_WINDOW) return '<span>Not claimed in time</span>';
    return `<button class="btn" data-start="${p.token}" title="Step 1 of 2: freezes Score #${p.token}">Claim ${eth(p.prize)}</button><br><span>${ago(d.settledAt + CLAIM_WINDOW - now)} left</span>`;
  }
  if (now < p.intentAt + CLAIM_DELAY) return `<span>Claim started. Collect in <b>${ago(p.intentAt + CLAIM_DELAY - now)}</b></span>`;
  if (now > p.intentAt + CLAIM_WINDOW) return '<span>Not collected in time</span>';
  return `<button class="btn" data-finish="${p.token}">Collect ${eth(p.prize)}</button>`;
}

function dayHTML(d) {
  const now = Date.now() / 1000;
  const canSettle = !d.settled && now >= (d.day + 1) * 86400 + SETTLE_DELAY;
  const owed = d.settled && d.top.some((p) => Number(p.prize) > 0 && !p.claimed);
  const tag = !d.settled ? '<span class="tag open">Not paid out yet</span>' : owed ? '<span class="tag open">Prizes to claim</span>' : '<span class="tag paid">Paid out</span>';
  const rows = d.top.map((p, i) => `<li>
      <span class="n">${i + 1}</span>
      <span class="w">${addrLink(p.who)}<small>${RH ? `Score #${p.token}${p.holder && p.holder.toLowerCase() !== p.who.toLowerCase() ? ` · held by ${short(p.holder)}` : ''}` : ''}</small></span>
      <span class="p num">${p.points.toLocaleString('en-US')} pts · ${clock(p.timeMs)}</span>
      <span class="c">${claimCell(d, p)}</span>
    </li>`).join('');
  return `<div class="day">
    <div class="day-h">
      <span class="day-d">${fmtDay(d.day)}${tag}</span>
      <span class="day-m"><b class="num">${eth(d.pot)}</b> · ${d.entries.toLocaleString('en-US')} run${d.entries === 1 ? '' : 's'}</span>
    </div>
    ${d.top.length ? `<ol class="wins">${rows}</ol>` : '<p class="none">Runs were played, but none made the board.</p>'}
    ${canSettle ? `<div class="settle"><button class="btn quiet" data-settle="${d.day}">${d.top.length ? 'Pay out this day' : 'Roll this pot into today'}</button>
      <span>${d.top.length ? 'Locks in the prizes so the winners can claim.' : 'Nobody made the board, so the pot carries over.'} Anyone can do this; it costs a little gas.</span></div>` : ''}
    <p class="act" hidden></p>
  </div>`;
}

const WHY = {
  NothingToClaim: () => 'There’s nothing left to claim on this one.',
  NotTokenOwner: () => 'Only the wallet holding this Score can claim it. Switch to that wallet and try again.',
  ClaimClosed: () => 'The 7-day claim window has closed.',
  ClaimNotIntended: () => 'Start the claim first.',
  AlreadyClaimed: () => 'Already claimed.',
  AlreadySettled: () => 'Someone already paid this day out. Refreshing.',
  TooEarly: () => 'Not yet. Try again in a few minutes.',
  NotSettled: () => 'Pay this day out first.',
};
$('pastV').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-settle], button[data-claim], button[data-start], button[data-finish]');
  if (!b || b.disabled) return;
  const msg = b.closest('.day').querySelector('.act');
  msg.hidden = false; msg.className = 'act';
  if (DEMO) { msg.textContent = 'This is demo data, so nothing is sent.'; return; }
  const ds = b.dataset, label = b.textContent;
  b.disabled = true; b.textContent = 'Check your wallet…';
  const job = 'settle' in ds ? ['Paying out the day.', () => chain.settleDay(Number(ds.settle)), 'Paid out. Winners can claim now.']
    : 'claim' in ds ? ['Claiming the prize to your wallet.', () => chain.claimDay(Number(ds.claim)), 'Claimed. The ETH is in your wallet.']
    : 'start' in ds ? ['Starting the claim. This freezes the Score until it’s collected.', () => chain.claimStart(Number(ds.start)), 'Claim started. Come back in 10 minutes to collect.']
    : ['Collecting the prize to your wallet.', () => chain.claimFinish(Number(ds.finish)), 'Collected. The ETH is in your wallet.'];
  msg.textContent = job[0];
  try {
    const hash = await job[1]();
    msg.innerHTML = `${job[2]} <a href="${chain.explorerTx(hash)}" target="_blank" rel="noopener">View transaction</a>`;
    pastFor = -1; refresh();
  } catch (err) {
    const name = err?.revert?.name;
    msg.className = 'act bad';
    msg.textContent = WHY[name] ? WHY[name]() : err?.code === 'ACTION_REJECTED' ? 'Cancelled in the wallet.' : (err?.shortMessage || err?.message || 'That didn’t go through.');
    b.disabled = false; b.textContent = label;
    if (name === 'AlreadySettled') { pastFor = -1; refresh(); }
  }
});

// ── refresh loop ────────────────────────────────────────────────────────────
async function refresh() {
  const status = $('statusV');
  if (!DEMO && !chain.enabled()) {
    $('dayV').textContent = 'Today’s maze';
    $('potV').textContent = 'Soon';
    $('potSub').textContent = `The pot opens on ${CHAIN.name} soon. You can play the maze now.`;
    for (const id of ['runsV', 'feeV']) $(id).textContent = '–';
    $('netV').textContent = CHAIN.name;
    $('splitS').hidden = true;
    $('podiumV').innerHTML = '<article class="card open"><div class="card-b"><p>No board yet.</p><a class="btn quiet" href="/">Play the maze</a></div></article>';
    return;
  }
  try {
    const t = DEMO ? demoToday() : await chain.today();
    renderToday(t);
    status.textContent = ''; status.className = 'status';
    if (pastFor === t.day && pastDays.length) renderPast(); // countdowns in the claim cells
    loadPast(t.day);
  } catch (e) {
    status.textContent = 'Can’t reach the chain right now. Trying again in a moment.';
    status.className = 'status bad';
  }
}

// ── demo data (?demo) ───────────────────────────────────────────────────────
const W = ['0x3d03a68CBd8D9525C953D3D56d6D0636aB577068', '0xAf76659E2f54434144DE4Bc1A36cf57d52813562', '0xFc3C962FAD2C1cC77f1a0d46e7B8a2De79A21774', '0x11F46FFf2624737Aa0D38507E761B6Ef770Eb94D', '0x08b296a897b1c8A033066A34Dfde80c66A825D7B'];
const today0 = () => Math.floor(Date.now() / 86400000);
function demoToday() {
  return { day: today0(), fee: '0.0003', pot: '0.0846', entries: 214, backersPaid: true, backersEnd: 20974,
    top: [
      { token: 412, who: W[0], holder: W[0], points: 8420, timeMs: 112400, kills: 4, completed: true, freeRun: true },
      { token: 398, who: W[2], holder: W[3], points: 7160, timeMs: 138050, kills: 2, completed: true },
      { token: 431, who: W[1], holder: W[1], points: 3110, timeMs: 95200, kills: 6, completed: false },
    ] };
}
function demoPast(today) {
  const now = Date.now() / 1000, set = (d) => (d + 1) * 86400 + 1200;
  return [
    { day: today - 1, pot: '0.0712', entries: 188, settled: false, settledAt: 0, top: [
      { token: 380, who: W[4], holder: W[4], points: 8810, timeMs: 101900 }, { token: 377, who: W[0], holder: W[0], points: 6020, timeMs: 150300 }] },
    { day: today - 2, pot: '0.0655', entries: 171, settled: true, settledAt: set(today - 2), top: [
      { token: 341, who: W[1], holder: W[1], points: 9040, timeMs: 98700, prize: '0.0262', claimed: false, intentAt: now - 240 },
      { token: 350, who: W[2], holder: W[2], points: 7400, timeMs: 121000, prize: '0.0131', claimed: false, intentAt: 0 },
      { token: 322, who: W[3], holder: W[0], points: 5520, timeMs: 160400, prize: '0.0066', claimed: false, intentAt: now - 4000 }] },
    { day: today - 3, pot: '0.0590', entries: 160, settled: true, settledAt: set(today - 3), top: [
      { token: 300, who: W[0], holder: W[0], points: 8800, timeMs: 104000, prize: '0', claimed: true },
      { token: 291, who: W[4], holder: W[4], points: 6100, timeMs: 140000, prize: '0', claimed: true }] },
  ];
}
let artLib = null;
function demoArt(id) {
  artLib ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/ham-art.js'; s.onload = () => ok(window.HAMArt); s.onerror = no; document.head.append(s); });
  return artLib.then((A) => {
    const p = demoToday().top.find((x) => x.token === id);
    const svg = A.scoreSVG({ seed: A.seedFromDate(new Date()), uid: 'a' + id, tokenId: id, points: p.points, timeMs: p.timeMs, kills: p.kills, completed: p.completed, sealed: true });
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

if (DEMO) $('demoV').hidden = false;
tickClock();
setInterval(tickClock, 1000);
refresh();
setInterval(refresh, 15000);
