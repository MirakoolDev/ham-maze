// The lobby: the room you wait in before a run. Your runner stands on a plinth of maze concrete in the day's
// room (the same room the day's Score NFTs are drawn in), with the monolith behind her. Pick a look, see the
// pot and your streak, then enter the maze. It has its own small renderer, running only while it's open.
// Built from the mockup in design/lobby.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { createRunner, LOOKS } from './runner.js';
import { DotNetRandom } from './rng.js';
import { urls } from './assets.js';
import { PFP } from './config.js';

// the five rooms, in design/nft/ham-art.js's order, so the day picks the same one as its Score art
const ROOMS = [
  { name: 'Red Room', top: '#d24a37', bottom: '#8d2119', slab: '#f6e6e3', light: true },
  { name: 'Dusk', top: '#7c9fd9', bottom: '#f4d0bb', slab: '#f5f0f1' },
  { name: 'Pool', top: '#58b8b0', bottom: '#d7efe9', slab: '#eff5f3' },
  { name: 'Iris', top: '#9985de', bottom: '#f3d1e4', slab: '#f4eff7' },
  { name: 'Dunes', top: '#d99770', bottom: '#f7e5d4', slab: '#f7f0e9' },
];
export const roomOf = (seed) => ROOMS[new DotNetRandom(seed ^ 0x4841).next(ROOMS.length)];

const SKINS = [
  { id: 'rim', name: 'Blue glow', sw: 'radial-gradient(circle at 35% 30%, #3a3644, #07060a 70%)', glow: 'rgba(95, 244, 255, .7)' },
  { id: 'pearl', name: 'Pearl', sw: 'radial-gradient(circle at 35% 30%, #fff, #cfcadc 75%)', glow: 'rgba(230, 239, 255, .8)' },
  { id: 'pink', name: 'Pink glass', sw: 'radial-gradient(circle at 35% 30%, #ffe6ee, #e8bccb 75%)', glow: 'rgba(255, 111, 163, .6)' },
  { id: 'pinkglow', name: 'Pink glow', sw: 'radial-gradient(circle at 35% 30%, #fff0f5, #f2c4d4 75%)', glow: 'rgba(255, 79, 147, .7)', note: 'From a Pink glow polaroid', locked: true, onlyOwned: true },
  { id: 'yellow', name: 'Yellow glow', sw: 'radial-gradient(circle at 35% 30%, #fff6dc, #f3e2b0 75%)', glow: 'rgba(255, 194, 58, .7)', note: 'From a Yellow glow polaroid', locked: true, onlyOwned: true },
  { id: 'ember', name: 'Ember', sw: 'radial-gradient(circle at 35% 30%, #3a3644, #07060a 70%)', glow: 'rgba(255, 90, 46, .8)', note: 'Backers only', backer: true },
  { id: 'frost', name: 'Frost glass', sw: 'radial-gradient(circle at 35% 30%, #dff6ff, #c9dcea 75%)', glow: 'rgba(95, 208, 255, .5)', note: 'Coming soon', locked: true },
  { id: 'season', name: 'Season 1', sw: 'conic-gradient(#ff9a5c, #cdb0ff, #58b8b0, #ff9a5c)', glow: 'transparent', note: 'Unlocks in May', locked: true },
];
// A polaroid's Outfit trait -> the look she wears. (The trait list's own `unlocks` covers only some of them.)
// Season 1's suit isn't built yet: wearing one keeps her look and says so.
const OUTFIT_LOOK = { 'Ember': 'ember', 'Blue glow': 'rim', 'Pink glow': 'pinkglow', 'Yellow glow': 'yellow', 'Pearl': 'pearl', 'Pink glass': 'pink', 'Frost glass': 'frost', 'Season 1': 'season' };
const lookOf = (p) => (p && p.revealed && ((p.traits && OUTFIT_LOOK[p.traits.Outfit]) || p.skin)) || null;
// What's new: the latest first. Short lines, one at a time.
const NEWS = [
  'New in the maze: the Roller. It winds up, then rams. Jump it.',
  'Freeze is a frost beacon now: it stops the nearest sentry for 3 s.',
  'Second audit done. All 10 findings fixed and tested.',
];
// the guns Jordy can carry: the K-7 is everyone's; a polaroid with a gun on her back brings its own
const GUN_NAMES = { k7: ['K-7', 'K-7 carbine'], blinker: ['BLK', 'Blinker'] };
// a few polaroids to try the picker with, before the PFP is live: add ?pfpdemo to the URL
export const DEMO_POLAROIDS = [
  { id: '12', revealed: true, traits: { Outfit: 'Pearl', Back: 'Blinker', Hair: 'Paisley hat, red' }, skin: 'pearl', gun: 'blinker', perk: '+10% points', boostBps: 1000, daily: false },
  { id: '57', revealed: true, traits: { Outfit: 'Frost glass', Back: 'K-7', Hair: 'Cap' }, skin: 'frost', gun: 'k7', perk: 'Home key', boostBps: 1500, daily: true },
  { id: '301', revealed: true, traits: { Outfit: 'Yellow glow', Back: 'None', Hair: 'Bald' }, skin: null, gun: null, perk: 'None', boostBps: 0, daily: false },
  { id: '640', revealed: false, traits: null, skin: null, gun: null, perk: 'None', boostBps: 0, daily: false },
];
const LOCK = '<svg viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><rect x="1.5" y="4.5" width="7" height="5" rx="1"/><path d="M3 4.5V3a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';

export function createLobby({ seed, crates, sentries, rollers }) {
  const room = roomOf(seed);
  const el = document.createElement('section');
  el.className = 'lobby' + (room.light ? ' lb-light' : ''); el.hidden = true; el.setAttribute('aria-label', 'Lobby');
  el.style.setProperty('--lb-top', room.top);
  el.innerHTML = `
    <canvas class="lb-view" aria-hidden="true"></canvas>
    <div class="lb-ui">
      <header class="lb-top">
        <button class="lb-back" type="button" data-lb="back" aria-label="Back to the title">&larr; HAM</button>
        <div class="lb-status"><span class="lb-chip" data-lb="streak" hidden><span class="lb-dot"></span><span></span></span><button class="lb-wallet" type="button" data-lb="wallet">Connect wallet</button></div>
      </header>
      <section class="lb-day">
        <div class="lb-k">Today &middot; Maze No. ${seed}</div>
        <h1 class="lb-room"></h1>
        <div class="lb-facts">
          <div><b data-lb="clock">--:--:--</b> until the next maze</div>
          <div>${crates} crates hidden inside</div>
          <div>${sentries} sentries${rollers ? `, ${rollers === 1 ? 'one of them a Roller' : `${rollers} of them Rollers`}` : ''}</div>
        </div>
      </section>
      <section class="lb-pot" data-lb="pot" hidden>
        <div class="lb-k">Today&rsquo;s pot</div>
        <div class="lb-big" data-lb="potv">&ndash;</div>
        <div class="lb-split" aria-label="Top three split it 40, 20, 10 percent"><i style="width:80px"></i><i style="width:40px;opacity:.6"></i><i style="width:20px;opacity:.35"></i></div>
        <p>Top three split it at 00:00 UTC</p>
      </section>
      <section class="lb-carry" aria-label="Your polaroids and gun">
        <div class="lb-pfp" data-lb="pfp">
          <div class="lb-k" data-lb="pfpK">Your polaroids</div>
          <button class="lb-devbtn" type="button" data-lb="devbtn" hidden><img alt="" data-lb="devthumb"><b></b><span></span></button>
          <div class="lb-pols" role="group" aria-label="Play as" data-lb="pols"></div>
          <p class="lb-perk" data-lb="perk" hidden></p>
          <button class="lb-link" type="button" data-lb="connect">Connect a wallet to play as your polaroid</button>
          <a class="lb-link" data-lb="buy" href="https://opensea.io/collection/jordy-in-ham" target="_blank" rel="noopener">Get a polaroid on OpenSea &#8599;</a>
        </div>
        <div class="lb-k">Carrying</div>
        <div class="lb-guns" role="group" aria-label="Gun" data-lb="guns"></div>
      </section>
      <section class="lb-news">
        <div class="lb-k">What&rsquo;s new</div>
        <p data-lb="news"></p>
        <div class="lb-pager">${NEWS.map((_, i) => `<i data-i="${i}"></i>`).join('')}</div>
      </section>
      <section class="lb-dock">
        <div class="lb-look"><b data-lb="lookName"></b><span data-lb="lookNote"></span></div>
        <div class="lb-swatches" role="group" aria-label="Runner look"></div>
        <button class="lb-enter" type="button" data-lb="enter">Enter the maze<span class="lb-fee" data-lb="fee"></span></button>
      </section>
      <div class="lb-dcwrap" data-lb="dcwrap" hidden>
        <div class="lb-dc" data-lb="dc" role="dialog" aria-modal="true" aria-labelledby="lb-dc-title">
          <button class="lb-dc-x" type="button" data-lb="dcx" aria-label="Close">&times;</button>
          <div class="lb-dc-photo"><img data-lb="dcCover" alt="Polaroid cover: still developing" decoding="async"><img data-lb="dcImg" alt="" decoding="async"><i class="lb-dc-fx"></i><span class="lb-dc-tag" data-lb="dcTag"></span></div>
          <div class="lb-dc-text"><b id="lb-dc-title" data-lb="dcTitle"></b><span data-lb="dcNote"></span></div>
          <button class="lb-dc-btn" type="button" data-lb="dcbtn"><b></b><span></span></button>
          <div class="lb-dc-nav" data-lb="dcnav"><button type="button" data-lb="dcprev" aria-label="Previous polaroid">&lsaquo;</button><span data-lb="dcpos"></span><button type="button" data-lb="dcnext" aria-label="Next polaroid">&rsaquo;</button></div>
        </div>
      </div>
    </div>`;
  document.getElementById('app').append(el);
  const $ = (k) => el.querySelector(`[data-lb="${k}"]`);
  el.querySelector('.lb-room').textContent = room.name;

  // ---- looks ----
  let look = 'rim', backer = false, gun = 'k7', pfp = null, polaroids = [];
  const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
  try { const s = localStorage.getItem('ham.look'); if (s && LOOKS[s]) look = s; } catch {}
  try { gun = localStorage.getItem('ham.gun') || 'k7'; pfp = localStorage.getItem('ham.pfp'); } catch {}
  // what was picked last time; a polaroid's look or gun comes back once the wallet's polaroids load
  const want = { look, gun };
  const ownSkins = () => new Set(polaroids.map(lookOf).filter(Boolean));
  const ownGuns = () => ['k7', ...new Set(polaroids.map((p) => p.gun).filter((g) => g && g !== 'k7' && GUN_NAMES[g]))];
  const box = el.querySelector('.lb-swatches');
  const locked = (s) => !LOOKS[s.id] || ((s.locked || (s.backer && !backer)) && !ownSkins().has(s.id)); // no model look yet (Season 1): locked for all
  const showName = (s) => {
    $('lookName').textContent = s.name;
    $('lookNote').textContent = ownSkins().has(s.id) && (s.locked || s.backer) ? 'From your polaroids' : locked(s) || s.backer ? s.note : '';
  };
  const current = () => SKINS.find((s) => s.id === look) || SKINS[0];
  let spin = 0, runner = null;
  const buttons = SKINS.map((s) => {
    const b = document.createElement('button'); b.className = 'lb-sw'; b.type = 'button';
    b.style.setProperty('--sw', s.sw); b.style.setProperty('--glow', s.glow);
    b.title = s.name;
    b.addEventListener('mouseenter', () => showName(s));
    b.addEventListener('mouseleave', () => showName(current()));
    b.addEventListener('click', () => {
      if (locked(s)) { showName(s); return; }
      look = want.look = s.id; spin = 1; runner && runner.setLook(look);
      store('ham.look', look);
      paintSwatches(); showName(s);
    });
    box.append(b);
    return { b, s };
  });
  function paintSwatches() {
    for (const { b, s } of buttons) {
      const lk = locked(s);
      b.innerHTML = lk ? `<span class="lb-lk">${LOCK}</span>` : s.backer ? '<span class="lb-star" aria-hidden="true">&#9733;</span>' : '';
      b.setAttribute('aria-label', s.name + (s.note && (lk || s.backer) ? ` (${s.note})` : ''));
      b.setAttribute('aria-disabled', String(lk));
      b.setAttribute('aria-pressed', String(s.id === look));
      b.hidden = !!s.onlyOwned && lk; // looks that only come from a polaroid show once you hold one
    }
  }
  if (locked(current())) look = 'rim';
  paintSwatches(); showName(current());

  // ---- your polaroids: pick one to dress her in its outfit and gun, then change either on its own ----
  const SW = Object.fromEntries(SKINS.map((s) => [s.id, s]));
  function paintPolaroids() {
    const list = $('pols'), revealed = polaroids.filter((p) => p.revealed);
    $('pfp').classList.toggle('lb-has', polaroids.length > 0);
    el.classList.toggle('lb-haspfp', polaroids.length > 0);
    $('buy').innerHTML = polaroids.length ? 'More on OpenSea &#8599;' : 'Get a polaroid on OpenSea &#8599;';
    $('pfpK').textContent = polaroids.length ? `Your polaroids · ${polaroids.length}` : 'Your polaroids';
    // the panel's button opens the big card; it shimmers while any polaroid is still sealed
    const waiting = polaroids.filter((p) => !p.revealed), db = $('devbtn');
    db.hidden = !waiting.length;
    if (waiting.length) {
      const busy = waiting.some((p) => dev[p.id]);
      if (!$('devthumb').src) $('devthumb').src = PFP.cover;
      db.children[1].textContent = busy ? 'Developing…' : `Develop (reveal) ${waiting.length > 1 ? waiting.length + ' polaroids' : 'No. ' + waiting[0].id}`;
      db.children[2].textContent = busy ? 'Open to see where it’s at' : 'See the sealed cover and develop it here';
      db.onclick = () => openCard(waiting[0].id);
    }
    paintCard();
    list.innerHTML = '';
    if (polaroids.length) {
      const plain = document.createElement('button'); plain.type = 'button'; plain.className = 'lb-pol lb-plain';
      plain.innerHTML = '<b>Plain</b><span>No polaroid</span>';
      plain.setAttribute('aria-pressed', String(!pfp));
      plain.addEventListener('click', () => choose(null));
      list.append(plain);
    }
    // ones still developing come first, so the button to develop them is never scrolled out of sight
    for (const p of [...polaroids].sort((a, c) => Number(a.revealed) - Number(c.revealed))) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'lb-pol';
      const sw = SW[lookOf(p)];
      b.style.setProperty('--sw', sw ? sw.sw : 'linear-gradient(135deg, #e8e2f0, #c9c0d6)');
      const what = !p.revealed ? (dev[p.id] ? 'Developing…' : 'Sealed · tap to develop') : p.perk && p.perk !== 'None' ? p.perk : (p.traits && p.traits.Outfit) || '';
      b.innerHTML = '<i></i><b></b><span></span>';
      b.children[1].textContent = `No. ${p.id}`;
      // her photo in the chip (the outfit colour shows until it loads); a sealed one shows the cover
      const got = p.revealed ? img[p.id] : [PFP.cover];
      const row = Array.isArray(got) && /(\d{4})\.png$/.exec(got[0] || '');
      const urls = row ? [`/pfp/thumb/${row[1]}.webp`] : got;
      if (Array.isArray(urls)) {
        const ph = document.createElement('img'); ph.alt = ''; ph.decoding = 'async'; ph.loading = 'lazy';
        let k = 0; ph.onerror = () => { if (++k < urls.length) ph.src = urls[k]; else ph.remove(); };
        ph.onload = () => ph.classList.add('on'); ph.src = urls[0]; b.firstElementChild.append(ph);
      } else if (p.revealed && !urls && imageOf) {
        img[p.id] = 'loading';
        imageOf(p).then((u) => { img[p.id] = u && u.length ? u : null; paintPolaroids(); }).catch(() => { img[p.id] = null; });
      }
      b.lastElementChild.textContent = what;
      b.title = p.revealed && p.traits ? Object.entries(p.traits).filter(([, v]) => v && v !== 'None').map(([k, v]) => `${k}: ${v}`).join(' · ')
        : 'Still sealed. Develop (reveal) it in the card above.';
      if (!p.revealed) b.classList.add('lb-dev');
      b.setAttribute('aria-pressed', String(p.revealed ? pfp === p.id : focus === p.id));
      b.addEventListener('click', () => { if (p.revealed) { choose(p); if (fresh === p.id || !$('dcwrap').hidden) openCard(p.id); } else openCard(p.id); });
      list.append(b);
    }
    // perks come from every polaroid you hold, whichever one you dress her as
    const best = revealed.reduce((m, p) => (p.boostBps > m.boostBps ? p : m), { boostBps: 0 });
    const daily = revealed.some((p) => p.daily);
    const bits = [];
    if (best.boostBps) bits.push(`<b>+${best.boostBps / 100}% points</b> on every run`);
    const weekly = revealed.some((p) => !p.daily);
    if (daily) bits.push('a <b>free run every day</b> (Home key)');
    if (weekly) bits.push(daily ? 'one more <b>free run every week</b>' : 'a <b>free run every week</b>');
    $('perk').hidden = !bits.length;
    $('perk').innerHTML = bits.length ? `Your polaroids give ${bits.join(' and ')}.` : '';
    paintGuns();
  }
  function paintGuns() {
    const gbox = $('guns'), guns = ownGuns();
    if (!guns.includes(gun)) gun = 'k7';
    gbox.innerHTML = '';
    for (const g of guns) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'lb-gun';
      b.innerHTML = `<span class="lb-ic">${GUN_NAMES[g][0]}</span><span>${GUN_NAMES[g][1]}</span>`;
      b.setAttribute('aria-pressed', String(g === gun));
      b.addEventListener('click', () => { gun = want.gun = g; store('ham.gun', g); runner && runner.ready && runner.setGun(g); spin = 0.6; paintGuns(); });
      gbox.append(b);
    }
  }
  function choose(p) {
    pfp = p ? p.id : null; store('ham.pfp', pfp);
    if (p) {
      const lk = lookOf(p);
      if (lk && LOOKS[lk]) { look = want.look = lk; store('ham.look', look); }
      gun = want.gun = p.gun && GUN_NAMES[p.gun] ? p.gun : 'k7'; store('ham.gun', gun);
    }
    spin = 1;
    if (runner && runner.ready) { runner.setLook(look); runner.setGun(gun); }
    paintSwatches(); showName(current()); paintPolaroids();
  }
  // ---- the develop card: one polaroid, big. Sealed (the cover) -> developing -> developed (her photo) ----
  // dev[id] = { phase: 'wallet' | 'mining' | 'wait' | 'ready' | 'error', until } while one is on its way
  const dev = {}, img = {}; // img[id] = the developed photo's URLs (gateways in order), once known
  let focus = null, fresh = null, onDevelop = null, imageOf = null;
  const mmss = (ms) => { const t = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  function cardPick() {
    const byId = (id) => polaroids.find((p) => p.id === id);
    return byId(focus) || byId(fresh) || polaroids.find((p) => !p.revealed) || byId(pfp) || null;
  }
  function paintCard() {
    const card = $('dc'), p = cardPick(), waiting = polaroids.filter((x) => !x.revealed);
    if (!p) { $('dcwrap').hidden = true; return; }
    const d = dev[p.id], btn = $('dcbtn');
    const i = polaroids.indexOf(p);
    $('dcnav').hidden = polaroids.length < 2; $('dcpos').textContent = `${i + 1} of ${polaroids.length}`;
    $('dcprev').onclick = () => openCard(polaroids[(i - 1 + polaroids.length) % polaroids.length].id);
    $('dcnext').onclick = () => openCard(polaroids[(i + 1) % polaroids.length].id);
    if (d && d.phase === 'wait' && Date.now() >= d.until) d.phase = 'ready';
    const set = (tag, title, note, label, sub, opts = {}) => {
      $('dcTag').textContent = tag; $('dcTitle').textContent = title; $('dcNote').textContent = note;
      btn.firstChild.textContent = label; btn.lastChild.textContent = sub; btn.lastChild.hidden = !sub;
      btn.disabled = !!opts.busy; btn.onclick = opts.click || null; btn.hidden = !label;
      card.dataset.state = opts.state || 'sealed';
    };
    const cover = $('dcCover'), photo = $('dcImg');
    if (!cover.src) cover.src = PFP.cover;
    const n = waiting.length, upTo = n > 1 ? `all ${n} of yours` : 'it';
    if (!p.revealed) {
      photo.classList.remove('on');
      if (!d) set('Sealed', `No. ${p.id} is still developing`, `Develop (reveal) it to see who she is. One transaction on Ethereum develops ${upTo}, plus any older ones waiting in line.`,
        n > 1 ? `Develop (reveal) ${n} polaroids` : 'Develop (reveal)', '', { click: () => develop(p) });
      else if (d.phase === 'wallet') set('Developing', 'Confirm in your wallet', 'One transaction on Ethereum. Your wallet will switch to Ethereum for it, then back.', 'Waiting for your wallet…', '', { busy: true, state: 'dev' });
      else if (d.phase === 'mining') set('Developing', 'Developing…', 'Sent. Waiting for Ethereum to include it, usually 15 to 30 seconds.', 'Developing…', '', { busy: true, state: 'dev' });
      else if (d.phase === 'wait') set('Developing', 'Almost there', 'Her traits are drawn from a fresh Ethereum block. Once it lands, tap once more to finish.', `Ready in ${mmss(d.until - Date.now())}`, '', { busy: true, state: 'dev' });
      else if (d.phase === 'ready') set('Ready', 'Ready to finish', 'The block landed. One more transaction prints her.', 'Finish developing', '', { click: () => develop(p), state: 'dev' });
      else set('Sealed', 'That didn’t go through', d.msg || 'Nothing was spent. Try again.', 'Try again', '', { click: () => develop(p) });
      return;
    }
    // developed: fetch her photo once, then fade it in over the cover
    const traits = p.traits ? Object.entries(p.traits).filter(([, v]) => v && v !== 'None').map(([, v]) => v).join(' · ') : '';
    const perk = p.perk && p.perk !== 'None' ? p.perk : '';
    const wearing = pfp === p.id;
    const label = wearing ? 'She’s running as this one' : 'Wear this one';
    const note = [perk, traits].filter(Boolean).join(' · ') + (lookOf(p) && !LOOKS[lookOf(p)] ? '. Her Season 1 suit arrives in May; until then she keeps her current look and takes this one’s gun and perk.' : '');
    if (!img[p.id] && imageOf) {
      img[p.id] = 'loading';
      imageOf(p).then((u) => { img[p.id] = u && u.length ? u : null; paintCard(); }).catch(() => { img[p.id] = null; paintCard(); });
    }
    const urls = Array.isArray(img[p.id]) ? img[p.id] : null;
    if (urls) {
      if (photo.dataset.id !== p.id) {
        photo.classList.remove('on'); photo.dataset.id = p.id; photo.dataset.k = '0';
        photo.onload = () => { if (photo.dataset.id === p.id) { photo.classList.add('on'); paintCard(); } };
        photo.onerror = () => { const k = Number(photo.dataset.k) + 1; if (k < urls.length) { photo.dataset.k = String(k); photo.src = urls[k]; } };
        photo.src = urls[0];
      }
    } else if (photo.dataset.id !== p.id) { photo.classList.remove('on'); photo.removeAttribute('src'); photo.dataset.id = ''; }
    const shown = photo.classList.contains('on') && photo.dataset.id === p.id;
    const name = `No. ${p.id}${p.traits && p.traits.Outfit ? ' · ' + p.traits.Outfit : ''}`;
    if (shown || img[p.id] === null) set(fresh === p.id ? 'Developed' : `No. ${p.id}`, name, (note || 'Developed.') + (shown ? '' : ' Her photo is still on its way from IPFS.'), label, '', { busy: wearing, click: () => choose(p), state: 'done' });
    else set('Developed', 'Printing her photo…', 'Developed. Her photo is on its way from IPFS, which can take a few seconds the first time.', label, '', { busy: wearing, click: () => choose(p), state: 'dev' });
  }
  function openCard(id) { focus = id; $('dcwrap').hidden = false; paintCard(); }
  const closeCard = () => { $('dcwrap').hidden = true; };
  $('dcx').addEventListener('click', closeCard);
  $('dcwrap').addEventListener('click', (e) => { if (e.target === $('dcwrap')) closeCard(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('dcwrap').hidden) closeCard(); });
  async function develop(p) {
    if (!onDevelop) return;
    focus = p.id;
    const upTo = polaroids.filter((x) => !x.revealed).reduce((m, x) => (BigInt(x.id) > BigInt(m) ? x.id : m), p.id);
    dev[p.id] = { phase: 'wallet' }; paintPolaroids();
    try {
      const r = await onDevelop(p, upTo, (phase) => { dev[p.id] = { phase }; paintPolaroids(); });
      if (r && r.revealed) { delete dev[p.id]; fresh = p.id; focus = p.id; }
      else if (r && r.waitBlocks) dev[p.id] = { phase: 'wait', until: Date.now() + r.waitBlocks * 12000 + 6000 };
      else delete dev[p.id];
    } catch (e) {
      const m = e?.shortMessage || e?.message || '';
      if (/reject|denied|cancel/i.test(m)) delete dev[p.id];
      else dev[p.id] = { phase: 'error', msg: /insufficient funds/i.test(m) ? 'Not enough ETH on Ethereum for gas.' : 'Nothing was spent. Try again.' };
    }
    paintPolaroids();
  }
  // the countdown ticks on its own
  setInterval(() => { if (Object.values(dev).some((d) => d.phase === 'wait')) paintCard(); }, 1000);
  let onConnect = null;
  let account = '';
  const paintWallet = () => { const w = $('wallet'); w.textContent = account ? `${account.slice(0, 6)}…${account.slice(-4)}` : 'Connect wallet'; w.classList.toggle('lb-on', !!account); };
  async function connectNow() {
    if (!onConnect) return;
    const b = $('connect'), w = $('wallet'); b.disabled = w.disabled = true; b.textContent = w.textContent = 'Connecting…';
    try { await onConnect(); } catch {}
    b.disabled = w.disabled = false; b.textContent = 'Connect a wallet to play as your polaroid'; paintWallet();
  }
  $('connect').addEventListener('click', connectNow);
  $('wallet').addEventListener('click', () => { if (!account) connectNow(); else if (api.onWallet) api.onWallet(); });
  paintPolaroids();

  // ---- what's new: one line at a time ----
  let newsI = 0;
  const showNews = () => { $('news').textContent = NEWS[newsI]; el.querySelectorAll('.lb-pager i').forEach((p, i) => p.classList.toggle('on', i === newsI)); };
  showNews();

  // ---- the scene (built on first open) ----
  let renderer = null, composer = null, camera = null, scene = null, core = null, last = 0, t = 0, yaw = 0.5;
  const canvas = el.querySelector('.lb-view');
  const phone = () => innerWidth <= 860;
  function build() {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    scene = new THREE.Scene();
    const hemi = new THREE.HemisphereLight(new THREE.Color(room.top).lerp(new THREE.Color('#ffffff'), 0.6), '#d9c0b8', 1.5); scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff3e8', 2.4); sun.position.set(-3, 6, 3); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 5, bottom: -2 }); sun.shadow.radius = 6;
    scene.add(sun);
    const sky = document.createElement('canvas'); sky.width = 2; sky.height = 256;
    const g = sky.getContext('2d'), grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, room.top); grad.addColorStop(1, room.bottom); g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
    const skyTex = new THREE.CanvasTexture(sky); skyTex.colorSpace = THREE.SRGBColorSpace; scene.background = skyTex;
    scene.fog = new THREE.Fog(room.bottom, 13, 34);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.MeshStandardMaterial({ color: room.slab, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    // the plinth: maze concrete, pink on the x faces, pale blue on z, white top (like the maze walls)
    const conc = new THREE.TextureLoader().load(urls.concreteAlbedo); conc.colorSpace = THREE.SRGBColorSpace; conc.wrapS = conc.wrapT = THREE.RepeatWrapping; conc.repeat.set(0.6, 0.25);
    const srgb = (r, gg, b, k = 1) => new THREE.Color().setRGB(r, gg, b, THREE.SRGBColorSpace).multiplyScalar(k);
    const face = (c) => new THREE.MeshStandardMaterial({ map: conc, color: c, roughness: 0.9 });
    const pink = face(srgb(1, 0.8, 0.87, 2.4)), blue = face(srgb(0.74, 0.885, 1, 2.4)), topM = face(srgb(0.95, 0.94, 0.97, 2.4));
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.36, 1.5), [pink, pink, topM, topM, blue, blue]);
    plinth.position.y = 0.18; plinth.castShadow = plinth.receiveShadow = true; scene.add(plinth);
    // the monolith behind her
    const mono = new THREE.Group(); mono.position.set(3.1, 0, -7.5); scene.add(mono);
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.75, 9, 0.75), new THREE.MeshPhysicalMaterial({ color: srgb(0.95, 0.34, 0.06), emissive: srgb(1, 0.3, 0.04), emissiveIntensity: 1.1, roughness: 0.12, transmission: 0.35, thickness: 0.8, transparent: true, opacity: 0.88, fog: false }));
    shell.position.y = 4.5; shell.castShadow = true;
    core = new THREE.Mesh(new THREE.BoxGeometry(0.34, 8.9, 0.34), new THREE.MeshBasicMaterial({ color: srgb(1, 0.5, 0.15, 2.2), transparent: true, opacity: 0.6, depthWrite: false, fog: false }));
    core.position.y = 4.45;
    const glow = new THREE.PointLight('#ff8a45', 14, 8, 2); glow.position.y = 1.2;
    mono.add(core, shell, glow);
    camera = new THREE.PerspectiveCamera(24, 1, 0.05, 80);
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.6, 1.2));
    composer.addPass(new OutputPass());
    // the runner: from /models beside the page; where there are none (an embed), the lobby goes on without her
    runner = createRunner(scene);
    runner.setGun(gun); runner.look = look;
    if (location.protocol.startsWith('http')) {
      runner.load(location.origin).then(() => { if (runner.ready) { runner.setLook(look); runner.setGun(gun); runner.setVisible(true); } }).catch(() => {});
    }
    fit();
  }
  function fit() {
    if (!renderer) return;
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false); composer.setSize(w, h);
    camera.aspect = w / h; camera.fov = phone() ? 34 : 24; camera.updateProjectionMatrix();
  }
  addEventListener('resize', fit);

  const target = new THREE.Vector3(0, 1.3, 0), up = new THREE.Vector3(0, 0.36, 0), still = new THREE.Vector3();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now; t += dt;
    spin = Math.max(0, spin - dt * 1.4);
    yaw += dt * (0.05 + spin * 3.2);
    if (runner && runner.ready) runner.update(dt, { pos: up, vel: still, yaw: Math.PI - 0.7 + Math.sin(yaw) * 0.25 + spin * Math.PI * 2, pitch: 0,
      speed: 0, air: false, clipLift: true, crouch: 0, aim: 0, kick: 0, flash: false });
    const a = -0.55 + Math.sin(t * 0.12) * 0.22, dist = phone() ? 8.6 : 9, cy = phone() ? 2.3 : 2.1;
    camera.position.set(Math.sin(a) * dist, cy, Math.cos(a) * dist);
    camera.lookAt(target.x, target.y + (phone() ? -0.05 : -0.45), target.z);
    core.material.opacity = 0.5 + Math.sin(t * 1.7) * 0.08;
    composer.render();
  }

  // countdown to 00:00 UTC, and the news turning over
  let clockIv = 0, newsIv = 0;
  const tick = () => { const ms = 86400000 - (Date.now() % 86400000), s = Math.floor(ms / 1000); $('clock').textContent = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

  let onEnter = null, onBack = null;
  $('enter').addEventListener('click', () => { const f = onEnter; api.close(); f && f(look); });
  $('back').addEventListener('click', () => { const f = onBack; api.close(); f && f(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); $('back').click(); } });

  const api = {
    get look() { return look; },
    get gun() { return gun; },
    /** The polaroid she is dressed as (its token id), or null. */
    get polaroid() { return pfp; },
    /** Open the lobby. o: { pot: text or null, fee: the line on the Enter button, streak: { count, today } }. */
    open(o = {}, enter, back) {
      onEnter = enter; onBack = back;
      if (!renderer) build();
      $('pot').hidden = !o.pot; if (o.pot) $('potv').innerHTML = o.pot;
      $('fee').textContent = o.fee || ''; $('fee').hidden = !o.fee;
      const st = o.streak, chip = $('streak');
      chip.hidden = !st || st.count < 1;
      if (st && st.count >= 1) chip.lastElementChild.textContent = st.today ? `Day ${st.count} in a row` : `${st.count}-day streak`;
      el.hidden = false; fit();
      tick(); clockIv = setInterval(tick, 1000);
      newsIv = setInterval(() => { newsI = (newsI + 1) % NEWS.length; showNews(); }, 6000);
      last = performance.now(); renderer.setAnimationLoop(frame);
      $('enter').focus({ preventScroll: true });
    },
    close() {
      el.hidden = true; clearInterval(clockIv); clearInterval(newsIv);
      renderer && renderer.setAnimationLoop(null);
    },
    /** A backer pass was found in the wallet: the Ember look opens. */
    setBacker(v) { backer = !!v; paintSwatches(); showName(current()); },
    /**
     * The wallet's polaroids, from /api/perks: [{ id, revealed, traits, skin, gun, perk, boostBps, daily }].
     * Their outfits and guns unlock in the lobby; the one picked last time stays picked while it's still held.
     */
    setPolaroids(list, { connected = true, account: acc = '' } = {}) {
      polaroids = Array.isArray(list) ? list : [];
      $('connect').hidden = connected;
      account = connected ? acc || account : ''; paintWallet();
      if (pfp && !polaroids.some((p) => p.id === pfp && p.revealed)) { pfp = null; store('ham.pfp', null); }
      if (!pfp && polaroids.length === 1 && polaroids[0].revealed) { choose(polaroids[0]); return; }
      if (SW[want.look] && !locked(SW[want.look])) look = want.look;
      if (ownGuns().includes(want.gun)) gun = want.gun;
      if (locked(current())) look = 'rim';
      runner && runner.ready && runner.setLook(look);
      paintSwatches(); showName(current()); paintPolaroids();
      if (runner && runner.ready) runner.setGun(gun);
    },
    /** What tapping a developing polaroid does: (p, upTo, status) => { revealed, waitBlocks }; it should reload polaroids. */
    set onDevelop(fn) { onDevelop = fn; },
    set imageOf(fn) { imageOf = fn; },
    /** What the "connect a wallet" link does (it should end by calling setPolaroids). */
    set onConnect(fn) { onConnect = fn; },
    get isOpen() { return !el.hidden; },
  };
  return api;
}
