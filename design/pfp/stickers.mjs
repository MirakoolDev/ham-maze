// HAM PFP: the 2D art that goes on the 3D portrait: the Face stickers and the Perk stamps.
//
//   node design/pfp/stickers.mjs
//
// Writes design/pfp/assets/<name>.svg and, through Edge in headless mode, a transparent <name>.png at 2x.
// In Blender: File > Import > Images as Planes, put the plane just in front of her face (or on the polaroid's
// bottom strip for a stamp), and move it into its trait's collection (Face/Band-aid, Perk/+15% points, ...).
//
// Look: flat pastel shapes with a soft underside and a gloss line on top, like enamel stickers; the accents
// are the game's (monolith orange, the rooms' teal and iris, the guns' pink and cyan).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'assets');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const FONT = "'Jost', 'Futura', 'Segoe UI', sans-serif";

const shadow = (id, color = '#7a3b3b', o = 0.18) =>
  `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="${color}" flood-opacity="${o}"/></filter>`;

// a rounded stroke with a darker underside and a gloss line on top: the enamel look
function pill(d, w, light, dark, gloss = true) {
  return `<path d="${d}" fill="none" stroke="${dark}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 4)"/>
  <path d="${d}" fill="none" stroke="${light}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>
  ${gloss ? `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="${Math.max(3, w * 0.16)}" stroke-linecap="round" transform="translate(0 ${-w * 0.22})"/>` : ''}`;
}
const dot = (x, y, r, fill, ring) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>${ring ? `<circle cx="${x}" cy="${y}" r="${r * 0.45}" fill="${ring}"/>` : ''}`;

const STICKERS = {
  // Face: a band-aid, a little tilted, with an orange monolith sliver printed on the pad
  'face-band-aid': [600, 260, `<defs>${shadow('s')}
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe6da"/><stop offset="1" stop-color="#f4c2b1"/></linearGradient>
    <linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb27d"/><stop offset="1" stop-color="#ff7a2e"/></linearGradient></defs>
    <g transform="rotate(-11 300 130)" filter="url(#s)">
      <rect x="45" y="75" width="510" height="112" rx="56" fill="url(#g)" stroke="#e7a896" stroke-width="2"/>
      ${[0, 1, 2].flatMap((i) => [0, 1].map((j) => `<circle cx="${95 + i * 26}" cy="${113 + j * 36}" r="5" fill="#e3a090" opacity=".55"/><circle cx="${453 + i * 26}" cy="${113 + j * 36}" r="5" fill="#e3a090" opacity=".55"/>`)).join('')}
      <rect x="215" y="86" width="170" height="90" rx="16" fill="#fff6f1" stroke="#efcbbd" stroke-width="2"/>
      <rect x="291" y="99" width="18" height="64" rx="9" fill="url(#m)"/>
      <rect x="295" y="104" width="4" height="30" rx="2" fill="#fff" opacity=".7"/>
      <rect x="95" y="86" width="100" height="9" rx="4.5" fill="#fff" opacity=".7"/>
    </g>`],
  // Face: blush, two soft strokes and a fine line, for one cheek (mirror the plane for the other)
  'face-blush-strokes': [600, 300, `<defs>${shadow('s', '#b0466a', 0.14)}</defs>
    <g filter="url(#s)">
      ${pill('M90 180 C170 130 240 205 320 160 S450 120 515 160', 58, '#ffb6c8', '#f592ad')}
      ${pill('M150 118 C215 92 265 130 330 104', 26, '#ff8fb0', '#e66d93')}
      <path d="M120 182 C190 145 250 205 330 168" fill="none" stroke="#ff5e8e" stroke-width="7" stroke-linecap="round"/>
      ${dot(470, 110, 9, '#ff7a2e')}${dot(505, 228, 6, '#5fd0ff')}
    </g>`],
  // Face: the shapes cluster: a bridge pill, a ring, an angle, a bracket and dots
  'face-shapes': [800, 520, `<defs>${shadow('s', '#3a3f7a', 0.16)}</defs>
    <g filter="url(#s)">
      ${pill('M300 250 L420 250', 34, '#8fe3b8', '#5cc495')}
      <path d="M318 250 L402 250" stroke="#2e9c68" stroke-width="7" stroke-linecap="round"/>
      ${dot(300, 250, 8, '#fff')}${dot(420, 250, 8, '#fff')}
      ${pill('M110 330 L170 250', 30, '#c9c3ef', '#a59ddd')}${dot(170, 250, 20, '#ff9a5c', '#fff')}
      <path d="M70 120 L70 70 L130 70" fill="none" stroke="#6f8cff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="600" cy="140" r="52" fill="none" stroke="#a9c0ff" stroke-width="24"/>
      <circle cx="600" cy="140" r="52" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="5" stroke-dasharray="60 400" transform="rotate(200 600 140)"/>
      ${dot(600, 140, 20, '#2f6fe0', '#fff')}
      ${pill('M560 330 C600 300 660 300 700 330 S770 380 730 420 C690 450 620 430 580 450', 32, '#ffc59e', '#f5a074')}
      <path d="M585 330 C620 312 660 312 690 332" fill="none" stroke="#ff6fa3" stroke-width="8" stroke-linecap="round"/>
      ${dot(250, 120, 10, '#ff6fa3')}${dot(470, 420, 8, '#5fd0ff')}${dot(760, 250, 7, '#ff7a2e')}
      <path d="M440 100 L490 100 M450 120 L480 120" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".9"/>
    </g>`],
};

// Perk stamps: a round enamel badge for the polaroid's bottom strip
const TIERS = [
  ['perk-5', '+5%', '#6cc6be', '#3f9d96'],
  ['perk-10', '+10%', '#a796e6', '#7a66c8'],
  ['perk-15', '+15%', '#ffa264', '#ff6f24', true],
];
for (const [name, label, a, b, holo] of TIERS) {
  const ring = 'HAM · POINTS BOOST · HAM · POINTS BOOST ·';
  STICKERS[name] = [400, 400, `<defs>${shadow('s', '#40304a', 0.22)}
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
    <linearGradient id="h" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9a5c"/><stop offset=".35" stop-color="#cdb0ff"/><stop offset=".65" stop-color="#58b8b0"/><stop offset="1" stop-color="#ff6fa3"/></linearGradient>
    <path id="r" d="M200 200 m-138 0 a138 138 0 1 1 276 0 a138 138 0 1 1 -276 0"/></defs>
    <g filter="url(#s)">
      <circle cx="200" cy="200" r="178" fill="${holo ? 'url(#h)' : '#fff'}"/>
      <circle cx="200" cy="200" r="166" fill="url(#g)"/>
      <circle cx="200" cy="200" r="114" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="3"/>
      <text font-family="${FONT}" font-size="21" font-weight="600" fill="#fff"><textPath href="#r" textLength="852" lengthAdjust="spacing">${ring}</textPath></text>
      <text x="200" y="${label.length > 3 ? 222 : 224}" text-anchor="middle" font-family="${FONT}" font-size="${label.length > 3 ? 74 : 82}" font-weight="600" fill="#fff">${label}</text>
      <text x="200" y="262" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="600" letter-spacing="5" fill="#fff" fill-opacity=".85">POINTS</text>
    </g>`];
}

fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(OUT, '.render-'));
for (const [name, [w, h, body]] of Object.entries(STICKERS)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`;
  fs.writeFileSync(path.join(OUT, `${name}.svg`), svg);
  const html = path.join(tmp, `${name}.html`);
  fs.writeFileSync(html, `<!doctype html><html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jost:wght@600&display=block"><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style></head><body>${svg}</body></html>`);
  if (!fs.existsSync(EDGE)) continue;
  execFileSync(EDGE, ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--window-size=${w},${h}`,
    '--default-background-color=00000000', '--virtual-time-budget=4000', `--screenshot=${path.join(OUT, `${name}.png`)}`, pathToFileURL(html).href], { stdio: 'ignore' });
  console.log(`wrote ${name}.svg and .png (${w * 2}x${h * 2})`);
}
fs.rmSync(tmp, { recursive: true, force: true });
