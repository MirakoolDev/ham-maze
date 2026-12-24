// The HAM Table: every runner of a day, ranked, read straight off the chain (each recorded run is an event),
// any day picked from the calendar, plus 7-day and all-time tables and the day's pot split. No wallet needed to
// read it; a wallet is only asked for to pay a day out or claim a prize. ?demo shows made-up data.
import { CHAINS, CHAIN, CHAIN_KEY, setChain } from './config.js';
import { chain } from './chain.js';

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');
const RH = DEMO || chain.payAfter(); // HamRobinhood: prizes follow the Score NFT and are claimed in two steps

const sel = $('netSel');
for (const [k, c] of Object.entries(CHAINS)) if (!c.dev) sel.add(new Option(c.name + (c.contract ? '' : ' (soon)'), k, false, k === CHAIN_KEY));
sel.addEventListener('change', () => setChain(sel.value));

// ── formatting ──────────────────────────────────────────────────────────────
const eth = (v, d = 4) => `${Number(v).toFixed(d)} ETH`;
const ethB = (v, d = 4) => `${Number(v).toFixed(d)}<small>ETH</small>`;
const short = (a) => (innerWidth < 640 ? a.slice(0, 5) : a.slice(0, 6)) + '…' + a.slice(-4);
const clock = (ms) => { const s = ms / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`; };
const fmtDay = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d * 86400000).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
const longDay = (d) => fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' });
const iso = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
const left = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.floor(s / 86400)}d ${Math.round((s % 86400) / 3600)}h`);
const num = (n) => n.toLocaleString('en-US');
const SHARE = [0.4, 0.2, 0.1];
const PAGE = 50;

// A runner's avatar: two of HAM's colours picked from the address, as a soft gradient
const PAL = ['#ff8fa6', '#bde2ff', '#c9b6f0', '#f6e4b4', '#ff8a3d', '#8fe0b0', '#ffccdd', '#9fb8e8'];
function avatar(a) {
  const h = parseInt(a.slice(2, 10), 16), x = PAL[h % 8], y = PAL[(h >>> 3) % 8 === h % 8 ? (h + 3) % 8 : (h >>> 3) % 8];
  return `<span class="av" style="background:linear-gradient(${(h >>> 6) % 360}deg,${x},${y})"></span>`;
}
const link = (a) => (CHAIN.explorer && !DEMO ? `<a href="${CHAIN.explorer}/address/${a}" target="_blank" rel="noopener" title="${a}">${short(a)}</a>` : `<a title="${a}">${short(a)}</a>`);
const runnerCell = (a, sub) => `<td class="who"><div class="runner">${avatar(a)}<span>${link(a)}${sub ? `<small>${sub}</small>` : ''}</span></div></td>`;

// ── state ───────────────────────────────────────────────────────────────────
let api = chain;
let today = null; // api.today()
let period = 'today'; // 'today' | 'yesterday' | '7d' | 'all' | a day number
let shown = PAGE;
const cache = new Map(); // key -> { at, data }

const dayOf = (p) => (p === 'today' ? today.day : p === 'yesterday' ? today.day - 1 : typeof p === 'number' ? p : null);

// ── a day's table ───────────────────────────────────────────────────────────
async function dayBoard(d) {
  const isToday = d === today.day;
  const [info, runs] = await Promise.all([isToday ? { ...today, settled: false } : api.pastDays(d + 1, 1).then((x) => x[0]), api.runs([d])]);
  const by = new Map();
  for (const r of runs) {
    const k = r.player.toLowerCase();
    const p = by.get(k) || { player: r.player, runs: 0, best: null };
    p.runs++;
    if (!p.best || r.points > p.best.points || (r.points === p.best.points && r.timeMs < p.best.timeMs)) p.best = r;
    by.set(k, p);
  }
  const rows = [...by.values()].sort((a, b) => b.best.points - a.best.points || a.best.timeMs - b.best.timeMs);
  // the contract's own top three decide the prizes (it ranks Score NFTs, so one wallet could hold two places)
  (info.top || []).forEach((pl, i) => {
    const row = rows.find((r) => r.player.toLowerCase() === pl.who.toLowerCase());
    if (row) (row.places ||= []).push({ i, ...pl });
  });
  return { d, info, isToday, rows, runs: runs.length };
}

function prizeCell(b, row) {
  if (!row.places) return '<td class="won r dim">–</td>';
  const { info } = b, now = Date.now() / 1000;
  const parts = row.places.map((pl) => {
    const est = Number(info.pot) * SHARE[pl.i];
    if (!info.settled) return `${eth(est)}<small>${b.isToday ? 'if the day ended now' : 'once the day is paid out'}</small>`;
    const prize = Number(pl.prize || 0);
    if (!RH) {
      if (prize === 0) return 'Claimed';
      if (now > info.settledAt + 7 * 86400) return `${eth(prize)}<small>not claimed in time</small>`;
      return `${eth(prize)}<br><button class="btn sm" data-claim="${info.day}">Claim</button>`;
    }
    const held = pl.holder && pl.holder.toLowerCase() !== pl.who.toLowerCase() ? ` · held by ${short(pl.holder)}` : '';
    if (pl.claimed) return `Claimed<small>Score #${pl.token}</small>`;
    if (prize === 0) return '<span class="dim">Unclaimed</span><small>back in the pot</small>';
    if (!pl.intentAt) {
      if (now > info.settledAt + 7 * 86400) return `${eth(prize)}<small>not claimed in time</small>`;
      return `${eth(prize)}<small>Score #${pl.token}${held} · ${left(info.settledAt + 7 * 86400 - now)} left</small><button class="btn sm" data-start="${pl.token}">Claim</button>`;
    }
    if (now < pl.intentAt + 600) return `${eth(prize)}<small>collect in ${left(pl.intentAt + 600 - now)}</small>`;
    return `${eth(prize)}<small>Score #${pl.token}${held}</small><button class="btn sm" data-finish="${pl.token}">Collect</button>`;
  });
  return `<td class="won r">${parts.join('<br>')}</td>`;
}

function renderDay(b) {
  const { info, isToday } = b, now = Date.now() / 1000;
  $('ledeV').textContent = isToday ? `Today’s maze · ${longDay(b.d)}` : `${longDay(b.d)} · ${info.settled ? 'paid out' : 'waiting to be paid out'}`;
  let status;
  if (isToday) status = '<span>Closes in</span><b id="clockV">–</b>';
  else if (!info.settled && now >= (b.d + 1) * 86400 + 900 && info.entries) status = `<span>Status</span><b>Ready</b><button class="btn sm" data-settle="${b.d}">${(info.top || []).length ? 'Pay out this day' : 'Roll the pot over'}</button>`;
  else if (!info.settled) status = `<span>Status</span><b>${info.entries ? 'Pays out 00:15' : 'No runs'}</b>`;
  else status = `<span>Status</span><b>${(info.top || []).some((p) => Number(p.prize) > 0 && !p.claimed) ? 'To claim' : 'Paid out'}</b>`;
  $('figsV').innerHTML = `
    <div class="fig pot"><span>${isToday ? 'Pot so far' : 'The pot'}</span><b>${ethB(info.pot)}</b></div>
    <div class="fig"><span>Runners</span><b>${num(b.rows.length)}</b></div>
    <div class="fig"><span>Runs recorded</span><b>${num(Math.max(b.runs, info.entries || 0))}</b></div>
    <div class="fig"><span>1st place</span><b>${ethB(Number(info.pot) * 0.4)}</b></div>
    <div class="fig">${status}</div>`;
  tickClock();
  $('boardT').textContent = isToday ? 'Today’s runners' : `Runners, ${fmtDay(b.d)}`;
  $('boardN').textContent = b.rows.length ? `${num(b.rows.length)} runner${b.rows.length === 1 ? '' : 's'}, ranked by their best run` : '';
  $('boardH').innerHTML = '<tr><th>#</th><th>Runner</th><th class="r hide-sm">Runs</th><th class="r hide-sm">Best time</th><th class="r">Points</th><th class="r">Prize</th></tr>';
  $('boardV').innerHTML = b.rows.length ? b.rows.slice(0, shown).map((r, i) => {
    const place = r.places ? Math.min(...r.places.map((p) => p.i)) + 1 : 0;
    return `<tr class="${place ? 'p' + place : ''}">
      <td class="rk">${i + 1}</td>
      ${runnerCell(r.player, RH && r.best.token ? `Score #${r.best.token}` : '')}
      <td class="r hide-sm">${r.runs}</td>
      <td class="r hide-sm">${clock(r.best.timeMs)}</td>
      <td class="r pts">${num(r.best.points)}</td>
      ${prizeCell(b, r)}
    </tr>`;
  }).join('') : `<tr><td class="empty" colspan="6"><span class="bi">${isToday ? 'The top spot is open.' : 'Nobody ran this one.'}</span><p>${isToday ? 'Nobody has recorded a run yet today.' : 'No runs were recorded on this day.'}</p>${isToday ? '<a class="btn" href="/">Play today’s maze</a>' : ''}</td></tr>`;
  more(b.rows.length);
  renderSplit(info.pot, isToday ? 'today’s' : `${fmtDay(b.d)}’s`, info);
}

// ── the 7-day and all-time tables ───────────────────────────────────────────
async function periodBoard(p) {
  const list = p === '7d' ? Array.from({ length: 7 }, (_, i) => today.day - i) : null;
  const [runs, setts] = await Promise.all([api.runs(list), api.settlements(list)]);
  const by = new Map(), tokenOwner = new Map();
  for (const r of runs) {
    if (r.token) tokenOwner.set(r.token, r.player);
    const k = r.player.toLowerCase();
    const s = by.get(k) || { player: r.player, runs: 0, days: new Map(), wins: 0, won: 0 };
    s.runs++;
    s.days.set(r.day, Math.max(s.days.get(r.day) || 0, r.points));
    by.set(k, s);
  }
  let paid = 0;
  for (const st of setts) st.winners.forEach((w, i) => {
    if (!w) return;
    const who = typeof w === 'number' ? tokenOwner.get(w) : w;
    const s = who && by.get(who.toLowerCase());
    paid += st.prizes[i];
    if (s) { s.wins++; s.won += st.prizes[i]; }
  });
  const rows = [...by.values()].map((s) => ({ ...s, total: [...s.days.values()].reduce((a, v) => a + v, 0) }))
    .sort((a, b) => b.won - a.won || b.total - a.total);
  return { p, rows, runs: runs.length, paid, dayCount: new Set(runs.map((r) => r.day)).size };
}

function renderPeriod(b) {
  $('ledeV').textContent = b.p === '7d' ? 'The last 7 days, ranked by prizes won, then points' : 'Every day since the pot opened, ranked by prizes won, then points';
  $('figsV').innerHTML = `
    <div class="fig pot"><span>Prizes won</span><b>${ethB(b.paid)}</b></div>
    <div class="fig"><span>Runners</span><b>${num(b.rows.length)}</b></div>
    <div class="fig"><span>Runs recorded</span><b>${num(b.runs)}</b></div>
    <div class="fig"><span>Days played</span><b>${num(b.dayCount)}</b></div>
    <div class="fig"><span>Today’s pot</span><b>${ethB(today.pot)}</b></div>`;
  $('boardT').textContent = b.p === '7d' ? 'The last 7 days' : 'All time';
  $('boardN').textContent = b.rows.length ? `${num(b.rows.length)} runners` : '';
  $('boardH').innerHTML = '<tr><th>#</th><th>Runner</th><th class="r hide-sm">Days</th><th class="r hide-sm">Runs</th><th class="r hide-sm">Top 3</th><th class="r">Points</th><th class="r">Won</th></tr>';
  $('boardV').innerHTML = b.rows.length ? b.rows.slice(0, shown).map((r, i) => `<tr class="${i < 3 && r.won > 0 ? 'p' + (i + 1) : ''}">
      <td class="rk">${i + 1}</td>
      ${runnerCell(r.player, '')}
      <td class="r hide-sm">${r.days.size}</td>
      <td class="r hide-sm">${r.runs}</td>
      <td class="r hide-sm">${r.wins || '–'}</td>
      <td class="r pts">${num(r.total)}</td>
      <td class="r won${r.won ? '' : ' dim'}">${r.won ? eth(r.won) : '–'}</td>
    </tr>`).join('') : '<tr><td class="empty" colspan="7"><span class="bi">Nothing yet.</span><p>No runs recorded in this stretch.</p><a class="btn" href="/">Play today’s maze</a></td></tr>';
  more(b.rows.length);
  renderSplit(today.pot, 'today’s', today);
}

function more(total) {
  const m = $('moreB');
  m.hidden = total <= shown;
  m.textContent = `Show all ${num(total)} runners`;
}

// ── the pot split, the story page's bar with the day's own figures ──────────
function renderSplit(pot, whose, info) {
  pot = Number(pot);
  const backers = !RH || info.backersPaid !== false;
  const parts = [
    ['First', 40, 'var(--c1)', 'To whoever holds the highest-scoring Score.'],
    ['Second', 20, 'var(--c2)', 'To the holder of the runner-up.'],
    ['Third', 10, 'var(--c3)', 'To the holder of third place.'],
    ...(backers ? [['Backers', 10, 'var(--c4)', 'The FundingWorks campaign backers, through June 4, 2027.']] : []),
    ['$PFWA buyback', 10, 'var(--c5)', 'Holder bonuses and referral rewards come out of this first.'],
    ['Rollover', backers ? 10 : 20, 'var(--c6)', 'Starts tomorrow’s pot, so no day opens at zero.'],
  ];
  $('potWhose').textContent = whose;
  $('barV').innerHTML = parts.map(([, p, c]) => `<div style="flex:${p};background:${c}"><span>${p}%</span></div>`).join('');
  $('legendV').innerHTML = parts.map(([n, p, c, t]) => `<div><h4><i style="background:${c}"></i>${n}, ${p}%</h4><b>${eth(pot * p / 100)}</b><p>${t}</p></div>`).join('');
}

// ── drawing and refreshing ──────────────────────────────────────────────────
let drawing = 0;
async function draw(force = false) {
  const n = ++drawing, key = String(period), d = dayOf(period);
  document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === key)));
  $('pickL').classList.toggle('on', typeof period === 'number');
  $('dateI').value = d !== null ? iso(d) : '';
  $('prevD').disabled = d === null;
  $('nextD').disabled = d === null || d >= today.day;
  try {
    let b = cache.get(key);
    const live = d === today.day || period === '7d' || period === 'all';
    if (!b || force || (live && Date.now() - b.at > 14000)) { b = { at: Date.now(), data: d !== null ? await dayBoard(d) : await periodBoard(period) }; cache.set(key, b); }
    if (n !== drawing) return;
    d !== null ? renderDay(b.data) : renderPeriod(b.data);
    $('boardMsg').textContent = ''; $('boardMsg').className = 'msg';
  } catch (e) {
    console.warn(e);
    if (n !== drawing) return;
    $('boardMsg').textContent = 'Can’t read the chain right now. Trying again in a moment.';
    $('boardMsg').className = 'msg bad';
  }
}

function go(p) {
  if (typeof p === 'number') p = p === today.day ? 'today' : p === today.day - 1 ? 'yesterday' : p;
  if (p !== period) shown = PAGE;
  period = p;
  draw();
}

async function refresh(force = false) {
  if (!DEMO && !chain.enabled()) return notLive();
  try {
    today = await api.today();
    $('dateI').max = iso(today.day);
  } catch (e) {
    $('boardMsg').textContent = 'Can’t read the chain right now. Trying again in a moment.';
    $('boardMsg').className = 'msg bad';
    return;
  }
  await draw(force);
}

function notLive() {
  $('ledeV').textContent = `The pot opens on ${CHAIN.name} soon. You can play the maze now.`;
  $('figsV').innerHTML = '';
  $('boardH').innerHTML = '';
  $('boardV').innerHTML = '<tr><td class="empty"><span class="bi">No table yet.</span><p>The table fills up once the pot opens.</p><a class="btn" href="/">Play the maze</a></td></tr>';
  renderSplit(0, 'each day’s', {});
}

function tickClock() {
  const el = document.getElementById('clockV');
  if (!el) return;
  const ms = 86400000 - (Date.now() % 86400000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  el.textContent = `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

document.querySelectorAll('.seg').forEach((s) => s.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-p]');
  if (b && today) go(b.dataset.p);
}));
$('dateI').addEventListener('change', (e) => {
  if (!today || !e.target.value) return;
  const d = Math.floor(Date.parse(e.target.value + 'T00:00:00Z') / 86400000);
  go(Math.min(d, today.day));
});
$('prevD').addEventListener('click', (e) => { e.preventDefault(); const d = dayOf(period); if (d !== null) go(d - 1); });
$('nextD').addEventListener('click', (e) => { e.preventDefault(); const d = dayOf(period); if (d !== null && d < today.day) go(d + 1); });
$('moreB').addEventListener('click', () => { shown = Infinity; draw(); });

// ── wallet actions: pay a day out, claim a prize ────────────────────────────
const WHY = {
  NothingToClaim: 'There’s nothing left to claim on this one.',
  NotTokenOwner: 'Only the wallet holding this Score can claim it. Switch to that wallet and try again.',
  ClaimClosed: 'The 7-day claim window has closed.',
  ClaimNotIntended: 'Start the claim first.',
  AlreadyClaimed: 'Already claimed.',
  AlreadySettled: 'Someone already paid this day out.',
  TooEarly: 'Not yet. Try again in a few minutes.',
  NotSettled: 'Pay this day out first.',
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-settle], button[data-claim], button[data-start], button[data-finish]');
  if (!b || b.disabled) return;
  const msg = $('boardMsg');
  msg.className = 'msg';
  if (DEMO) { msg.textContent = 'This is demo data, so nothing is sent.'; return; }
  const ds = b.dataset, label = b.textContent;
  const job = 'settle' in ds ? ['Paying out the day.', () => chain.settleDay(Number(ds.settle)), 'Paid out. Winners can claim now.']
    : 'claim' in ds ? ['Claiming the prize to your wallet.', () => chain.claimDay(Number(ds.claim)), 'Claimed. The ETH is in your wallet.']
    : 'start' in ds ? ['Starting the claim. The Score can’t be sold until it’s collected.', () => chain.claimStart(Number(ds.start)), 'Claim started. Come back in 10 minutes to collect.']
    : ['Collecting the prize to your wallet.', () => chain.claimFinish(Number(ds.finish)), 'Collected. The ETH is in your wallet.'];
  b.disabled = true; b.textContent = 'Check your wallet…';
  msg.textContent = job[0];
  try {
    const hash = await job[1]();
    msg.innerHTML = `${job[2]} <a href="${chain.explorerTx(hash)}" target="_blank" rel="noopener">View transaction</a>`;
    cache.clear(); refresh(true);
  } catch (err) {
    const name = err?.revert?.name;
    msg.className = 'msg bad';
    msg.textContent = WHY[name] || (err?.code === 'ACTION_REJECTED' ? 'Cancelled in the wallet.' : (err?.shortMessage || err?.message || 'That didn’t go through.'));
    b.disabled = false; b.textContent = label;
    if (name === 'AlreadySettled') { cache.clear(); refresh(true); }
  }
});

// ── demo data (?demo): a made-up stretch of runs with the same shapes as the chain reads ──
function demoApi() {
  const T = Math.floor(Date.now() / 86400000), now = Date.now() / 1000;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const wallets = Array.from({ length: 64 }, () => '0x' + Array.from({ length: 40 }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join(''));
  const all = [];
  let token = 0;
  for (let d = T - 13; d <= T; d++) {
    const n = d === T ? 78 : 90 + Math.floor(rnd() * 70);
    for (let i = 0; i < n; i++) {
      const w = wallets[Math.floor(Math.pow(rnd(), 1.5) * wallets.length)];
      const found = rnd() < 0.55, timeMs = Math.floor((found ? 80 : 30) * 1000 + rnd() * 110000);
      all.push({ day: d, player: w, token: ++token, timeMs, points: Math.floor(found ? 5200 + (190000 - timeMs) / 40 + rnd() * 900 : 900 + rnd() * 2600) });
    }
  }
  const potOf = (d) => (all.filter((r) => r.day === d).length * 0.0006 + (d === T ? 0.012 : 0.009)).toFixed(4);
  const podium = (d) => {
    const best = new Map();
    for (const r of all.filter((x) => x.day === d)) if (!best.has(r.player) || r.points > best.get(r.player).points) best.set(r.player, r);
    return [...best.values()].sort((a, b) => b.points - a.points).slice(0, 3).map((r) => ({ token: r.token, who: r.player, holder: r.player, points: r.points, timeMs: r.timeMs }));
  };
  const dayObj = (d) => {
    if (d < T - 13) return { day: d, pot: '0', entries: 0, settled: false, settledAt: 0, top: [] };
    const settled = d <= T - 2, settledAt = (d + 1) * 86400 + 1400;
    const top = podium(d).map((p, i) => settled ? { ...p, prize: d === T - 2 ? (Number(potOf(d)) * SHARE[i]).toFixed(4) : '0', claimed: d !== T - 2, intentAt: d === T - 2 && i === 0 ? now - 200 : 0 } : p);
    return { day: d, pot: potOf(d), entries: all.filter((r) => r.day === d).length, settled, settledAt: settled ? settledAt : 0, top, backersPaid: true };
  };
  return {
    today: async () => ({ day: T, fee: '0.0006', pot: potOf(T), entries: all.filter((r) => r.day === T).length, top: podium(T), backersPaid: true }),
    pastDays: async (before, count) => Array.from({ length: count }, (_, i) => dayObj(before - 1 - i)),
    runs: async (ds) => all.filter((r) => !ds || ds.includes(r.day)),
    settlements: async (ds) => Array.from({ length: 12 }, (_, i) => T - 2 - i).filter((d) => !ds || ds.includes(d))
      .map((d) => ({ day: d, winners: podium(d).map((p) => p.token), prizes: podium(d).map((_, i) => Number(potOf(d)) * SHARE[i]) })),
  };
}

if (DEMO) { api = demoApi(); $('demoV').hidden = false; }
setInterval(tickClock, 1000);
refresh(true);
setInterval(() => refresh(false), 15000);
