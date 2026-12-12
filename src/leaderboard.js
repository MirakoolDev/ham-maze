// The leaderboard: every runner of a day, ranked, read straight off the chain (each recorded run is an event),
// plus 7-day and all-time boards and the list of days. No wallet needed to read it; a wallet is only asked
// for when someone pays a day out or claims a prize. ?demo shows made-up data with the same layout.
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
const ethN = (v, d = 4) => `${Number(v).toFixed(d)}<small>ETH</small>`;
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const clock = (ms) => { const s = ms / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`; };
const fmtDay = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d * 86400000).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
const longDay = (d) => fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' });
const left = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.floor(s / 86400)}d ${Math.round((s % 86400) / 3600)}h`);
const num = (n) => n.toLocaleString('en-US');
const SHARE = [0.4, 0.2, 0.1];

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
let today = null; // chain.today()
let days = []; // pastDays, newest first (today not included)
let period = 'today'; // 'today' | 'yesterday' | '7d' | 'all' | a day number
const cache = new Map(); // board key -> { at, data }

const dayOf = (p) => (p === 'today' ? today.day : p === 'yesterday' ? today.day - 1 : typeof p === 'number' ? p : null);

// ── the day board ───────────────────────────────────────────────────────────
async function dayBoard(d) {
  const isToday = d === today.day;
  const info = isToday ? { ...today, settled: false } : days.find((x) => x.day === d) || (await api.pastDays(d + 1, 1))[0];
  const runs = await api.runs([d]);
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
    if (!RH) {
      const prize = Number(pl.prize || 0);
      if (prize === 0) return `Claimed`;
      if (now > info.settledAt + 7 * 86400) return `${eth(prize)}<small>not claimed in time</small>`;
      return `${eth(prize)}<button class="btn sm" data-claim="${info.day}">Claim</button>`;
    }
    const prize = Number(pl.prize || 0), held = pl.holder && pl.holder.toLowerCase() !== pl.who.toLowerCase() ? ` · held by ${short(pl.holder)}` : '';
    if (pl.claimed) return `Claimed<small>Score #${pl.token}</small>`;
    if (prize === 0) return `<span class="dim">Unclaimed</span><small>back in the pot</small>`;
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
  const { info, isToday } = b;
  $('ledeV').textContent = isToday ? `Today’s maze · ${longDay(b.d)}` : `${longDay(b.d)} · ${info.settled ? 'paid out' : 'not paid out yet'}`;
  const now = Date.now() / 1000;
  const status = isToday ? '<b class="clk" id="clockV"></b>'
    : `<b>${!info.settled ? (now >= (b.d + 1) * 86400 + 900 ? 'Ready to pay out' : 'Paying out soon') : (info.top || []).some((p) => Number(p.prize) > 0 && !p.claimed) ? 'Prizes to claim' : 'Paid out'}</b>`;
  $('figsV').innerHTML = `
    <div class="fig"><span>${isToday ? 'Pot so far' : 'Pot'}</span><b>${ethN(info.pot)}</b></div>
    <div class="fig"><span>Runners</span><b>${num(b.rows.length)}</b></div>
    <div class="fig"><span>Runs recorded</span><b>${num(Math.max(b.runs, info.entries || 0))}</b></div>
    <div class="fig"><span>${isToday ? 'Closes in' : 'Status'}</span>${status}</div>`;
  if (isToday) tickClock();
  $('boardT').textContent = isToday ? 'Today’s runners' : `Runners · ${fmtDay(b.d)}`;
  $('boardN').textContent = b.rows.length ? `${num(b.rows.length)} ranked by their best run` : '';
  $('boardH').innerHTML = '<tr><th>#</th><th>Runner</th><th class="r hide-sm">Runs</th><th class="r hide-sm">Time</th><th class="r">Points</th><th class="r">Prize</th></tr>';
  $('boardV').innerHTML = b.rows.length ? b.rows.map((r, i) => {
    const place = r.places ? Math.min(...r.places.map((p) => p.i)) + 1 : 0;
    return `<tr class="${place ? 'p' + place : ''}">
      <td class="rk">${i + 1}</td>
      ${runnerCell(r.player, RH && r.best.token ? `Score #${r.best.token}` : '')}
      <td class="r hide-sm">${r.runs}</td>
      <td class="r hide-sm">${clock(r.best.timeMs)}</td>
      <td class="r pts">${num(r.best.points)}</td>
      ${prizeCell(b, r)}
    </tr>`;
  }).join('') : `<tr><td class="empty" colspan="6"><p>${isToday ? 'Nobody has recorded a run yet today. The top spot is open.' : 'No runs were recorded this day.'}</p>${isToday ? '<a class="btn" href="/">Play today’s maze</a>' : ''}</td></tr>`;
}

// ── the 7-day and all-time boards ───────────────────────────────────────────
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
  $('ledeV').textContent = b.p === '7d' ? `The last 7 days, ranked by prizes won, then points` : 'Every day since the pot opened, ranked by prizes won, then points';
  $('figsV').innerHTML = `
    <div class="fig"><span>Prizes won</span><b>${ethN(b.paid)}</b></div>
    <div class="fig"><span>Runners</span><b>${num(b.rows.length)}</b></div>
    <div class="fig"><span>Runs recorded</span><b>${num(b.runs)}</b></div>
    <div class="fig"><span>Days played</span><b>${num(b.dayCount)}</b></div>`;
  $('boardT').textContent = b.p === '7d' ? 'Runners · 7 days' : 'Runners · all time';
  $('boardN').textContent = b.rows.length ? `${num(b.rows.length)} runners` : '';
  $('boardH').innerHTML = '<tr><th>#</th><th>Runner</th><th class="r hide-sm">Days</th><th class="r hide-sm">Runs</th><th class="r hide-sm">Top 3</th><th class="r">Points</th><th class="r">Won</th></tr>';
  $('boardV').innerHTML = b.rows.length ? b.rows.map((r, i) => `<tr class="${i < 3 && r.won > 0 ? 'p' + (i + 1) : ''}">
      <td class="rk">${i + 1}</td>
      ${runnerCell(r.player, '')}
      <td class="r hide-sm">${r.days.size}</td>
      <td class="r hide-sm">${r.runs}</td>
      <td class="r hide-sm">${r.wins || '–'}</td>
      <td class="r pts">${num(r.total)}</td>
      <td class="r won${r.won ? '' : ' dim'}">${r.won ? eth(r.won) : '–'}</td>
    </tr>`).join('') : '<tr><td class="empty" colspan="7"><p>No runs recorded yet.</p><a class="btn" href="/">Play today’s maze</a></td></tr>';
}

// ── the days panel ──────────────────────────────────────────────────────────
function renderDays() {
  const now = Date.now() / 1000, sel = dayOf(period);
  const rows = [{ day: today.day, pot: today.pot, entries: today.entries, live: true }, ...days.filter((d) => d.entries > 0)];
  $('daysV').innerHTML = rows.map((d) => {
    let st;
    if (d.live) st = '<span class="tag live">Live</span>';
    else if (!d.settled) st = now >= (d.day + 1) * 86400 + 900 ? `<button class="btn sm quiet" data-settle="${d.day}">${d.top.length ? 'Pay out' : 'Roll over'}</button>` : '<span class="tag open">Pays out 00:15</span>';
    else st = d.top.some((p) => Number(p.prize) > 0 && !p.claimed) ? '<span class="tag open">To claim</span>' : '<span class="tag paid">Paid out</span>';
    return `<tr data-day="${d.day}" aria-selected="${d.day === sel}" tabindex="0">
      <td>${d.live ? 'Today' : fmtDay(d.day)}<small>${num(d.entries)} run${d.entries === 1 ? '' : 's'}</small></td>
      <td class="r">${eth(d.pot)}</td>
      <td class="r">${st}</td></tr>`;
  }).join('');
}

// ── drawing and refreshing ──────────────────────────────────────────────────
let drawing = 0;
async function draw(force = false) {
  const n = ++drawing, key = String(period);
  document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === key)));
  const d = dayOf(period);
  try {
    let b = cache.get(key);
    const stale = !b || force || (d === today.day || period === '7d' || period === 'all') && Date.now() - b.at > 14000;
    if (stale) { b = { at: Date.now(), data: d !== null ? await dayBoard(d) : await periodBoard(period) }; cache.set(key, b); }
    if (n !== drawing) return;
    d !== null ? renderDay(b.data) : renderPeriod(b.data);
    renderDays();
    $('boardMsg').textContent = ''; $('boardMsg').className = 'msg';
  } catch (e) {
    console.warn(e);
    if (n !== drawing) return;
    $('boardMsg').textContent = 'Can’t read the chain right now. Trying again in a moment.';
    $('boardMsg').className = 'msg bad';
  }
}

async function refresh(force = false) {
  if (!DEMO && !chain.enabled()) return notLive();
  try {
    today = await api.today();
    if (force || !days.length || days[0].day !== today.day - 1) days = (await api.pastDays(today.day, 14));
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
  $('boardV').innerHTML = '<tr><td class="empty"><p>No board yet.</p><a class="btn" href="/">Play the maze</a></td></tr>';
  $('daysV').innerHTML = '<tr><td class="empty" colspan="3">No days yet.</td></tr>';
}

function tickClock() {
  const el = document.getElementById('clockV');
  if (!el) return;
  const ms = 86400000 - (Date.now() % 86400000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  el.textContent = `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

document.querySelector('.seg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-p]');
  if (!b || !today) return;
  period = b.dataset.p;
  draw();
});
const pickDay = (tr) => {
  const d = Number(tr.dataset.day);
  period = d === today.day ? 'today' : d === today.day - 1 ? 'yesterday' : d;
  draw();
};
$('daysV').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-day]'); if (tr && !e.target.closest('button')) pickDay(tr); });
$('daysV').addEventListener('keydown', (e) => { const tr = e.target.closest('tr[data-day]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickDay(tr); } });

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
  const msg = b.closest('#daysV') ? $('daysMsg') : $('boardMsg');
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

// ── demo data (?demo): a made-up week of runs with the same shapes as the chain reads ──
function demoApi() {
  const T = Math.floor(Date.now() / 86400000), now = Date.now() / 1000;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const wallets = Array.from({ length: 34 }, () => '0x' + Array.from({ length: 40 }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join(''));
  const all = [];
  let token = 0;
  for (let d = T - 9; d <= T; d++) {
    const n = d === T ? 58 : 70 + Math.floor(rnd() * 60);
    for (let i = 0; i < n; i++) {
      const w = wallets[Math.floor(Math.pow(rnd(), 1.6) * wallets.length)];
      const found = rnd() < 0.55, timeMs = Math.floor((found ? 80 : 30) * 1000 + rnd() * 110000);
      all.push({ day: d, player: w, token: ++token, timeMs, points: Math.floor(found ? 5200 + (190000 - timeMs) / 40 + rnd() * 900 : 900 + rnd() * 2600) });
    }
  }
  const potOf = (d) => (all.filter((r) => r.day === d).length * 0.0003 + (d === T ? 0.012 : 0.009)).toFixed(4);
  const podium = (d) => {
    const best = new Map();
    for (const r of all.filter((x) => x.day === d)) if (!best.has(r.player) || r.points > best.get(r.player).points) best.set(r.player, r);
    return [...best.values()].sort((a, b) => b.points - a.points).slice(0, 3).map((r) => ({ token: r.token, who: r.player, holder: r.player, points: r.points, timeMs: r.timeMs }));
  };
  const dayObj = (d) => {
    const settled = d <= T - 2, settledAt = (d + 1) * 86400 + 1400;
    const top = podium(d).map((p, i) => settled ? { ...p, prize: d === T - 2 ? (Number(potOf(d)) * SHARE[i]).toFixed(4) : '0', claimed: d !== T - 2, intentAt: d === T - 2 && i === 0 ? now - 200 : 0 } : p);
    return { day: d, pot: potOf(d), entries: all.filter((r) => r.day === d).length, settled, settledAt: settled ? settledAt : 0, top };
  };
  return {
    today: async () => ({ day: T, fee: '0.0003', pot: potOf(T), entries: all.filter((r) => r.day === T).length, top: podium(T) }),
    pastDays: async (before, count) => Array.from({ length: count }, (_, i) => before - 1 - i).map((d) => (d >= T - 9 ? dayObj(d) : { day: d, pot: '0', entries: 0, settled: false, settledAt: 0, top: [] })),
    runs: async (ds) => all.filter((r) => !ds || ds.includes(r.day)),
    settlements: async (ds) => Array.from({ length: 8 }, (_, i) => T - 2 - i).filter((d) => !ds || ds.includes(d))
      .map((d) => ({ day: d, winners: podium(d).map((p) => p.token), prizes: podium(d).map((_, i) => Number(potOf(d)) * SHARE[i]) })),
  };
}

if (DEMO) { api = demoApi(); $('demoV').hidden = false; }
setInterval(tickClock, 1000);
refresh(true);
setInterval(() => refresh(false), 15000);
