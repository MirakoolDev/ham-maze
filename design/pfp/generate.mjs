// HAM PFP: turns the trait list (traits.json) into the 1,024 polaroids' traits, and later into their metadata.
//
//   node design/pfp/generate.mjs traits [--seed 1]
//     Picks every row's traits by weight, all 1,024 different, and writes to design/pfp/out/:
//       rows.json   one entry per row: the value names (what the Blender script renders) and the slot ids
//       traits.bin  the 12,288-byte on-chain trait table (12 bytes per row, in row order; slots past the last trait are 0)
//       summary.txt how often each value came up, and the table's hash
//     The hash goes into the PFP contract at deploy (HAM_PFP_TRAITS_HASH). After that, rows.json must not change:
//     the contract checks the uploaded table against it before the mint opens (sealTraits).
//
//   node design/pfp/generate.mjs metadata --image <base> [--cover <uri>]
//     Writes out/metadata/<row>.json for all 1,024 rows (image <base><row>.png), and out/placeholder.json
//     (the sealed polaroid, image --cover). Upload the metadata folder before the mint and call
//     setBaseURI("ipfs://<folder CID>/") and setPlaceholderURI(<placeholder.json URI>): each PFP shows the
//     placeholder until it is revealed, then <CID>/<its row>.json.
//
// Renders and metadata are named by row (0000.png ... 1023.png), not by token id: which token gets which row
// is drawn a few blocks after it is minted. So neither the polaroid nor its name carries a token number;
// OpenSea shows the token number beside the name.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256 } from 'ethers';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const LIST = JSON.parse(fs.readFileSync(path.join(HERE, 'traits.json'), 'utf8'));
const SUPPLY = LIST.supply, SLOTS = 12; // bytes per row in HamPfp (ROW): room for up to 12 traits

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };

function check() {
  if (LIST.slots.length > SLOTS) throw new Error(`traits.json can have at most ${SLOTS} slots`);
  LIST.slots.forEach((s, i) => {
    if (s.slot !== i) throw new Error(`slot ${i} is out of order`);
    if (!s.values.length || s.values.length > 256) throw new Error(`${s.trait}: 1 to 256 values`);
    if (s.values.some((v) => !(v.weight > 0))) throw new Error(`${s.trait}: every value needs a weight above 0`);
    const names = new Set(s.values.map((v) => v.name));
    if (names.size !== s.values.length) throw new Error(`${s.trait}: two values share a name`);
  });
  const combos = LIST.slots.filter((s) => s.visual !== false).reduce((n, s) => n * s.values.length, 1);
  if (combos < SUPPLY * 3) throw new Error(`only ${combos} different looks for ${SUPPLY} PFPs: add values`);
}

// a small seeded generator, so the same seed always gives the same collection
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function pick(values, r) {
  const total = values.reduce((n, v) => n + v.weight, 0);
  let x = r() * total;
  for (let i = 0; i < values.length; i++) { x -= values[i].weight; if (x < 0) return i; }
  return values.length - 1;
}
// "exclude": [["Headwear:Hood", "Face:Mask"], ...] - pairs that must never appear together
const EXCLUDE = (LIST.exclude || []).map((pair) => pair.map((e) => {
  const [trait, name] = e.split(':');
  const s = LIST.slots.find((x) => x.trait === trait);
  const id = s?.values.findIndex((v) => v.name === name);
  if (!s || id < 0) throw new Error(`exclude: no value "${e}"`);
  return [s.slot, id];
}));
const allowed = (ids) => !EXCLUDE.some(([[a, x], [b, y]]) => ids[a] === x && ids[b] === y);

function traits() {
  check();
  const seed = Number(opt('seed', 1)), r = rng(seed);
  // a value with "count" (Perk "Home key") goes on exactly that many rows, chosen by the seed; the others never
  // pick it by weight
  const fixed = LIST.slots.map((s) => s.values.flatMap((v, id) => (v.count ? Array(v.count).fill(id) : [])));
  const weighted = LIST.slots.map((s) => s.values.map((v) => (v.count ? { ...v, weight: 0 } : v)));
  const order = [...Array(SUPPLY).keys()];
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const forced = LIST.slots.map((_, j) => new Map(fixed[j].map((id, k) => [order[k], id])));
  const seen = new Set(), rows = [];
  let tries = 0;
  while (rows.length < SUPPLY) {
    if (++tries > SUPPLY * 1000) throw new Error('could not find enough different rows: add values or loosen exclude');
    const ids = LIST.slots.map((s, j) => forced[j].get(rows.length) ?? pick(weighted[j], r));
    const key = ids.filter((_, j) => LIST.slots[j].visual !== false).join(','); // every polaroid must LOOK different
    if (seen.has(key) || !allowed(ids)) continue;
    seen.add(key);
    rows.push(ids);
  }
  const table = Buffer.alloc(SUPPLY * SLOTS);
  rows.forEach((ids, i) => ids.forEach((v, j) => { table[i * SLOTS + j] = v; }));
  const hash = keccak256(table);

  fs.mkdirSync(OUT, { recursive: true });
  const named = rows.map((ids, row) => ({ row, ids, traits: Object.fromEntries(LIST.slots.map((s, j) => [s.trait, s.values[ids[j]].name])) }));
  fs.writeFileSync(path.join(OUT, 'rows.json'), JSON.stringify({ seed, hash, rows: named }, null, 1));
  fs.writeFileSync(path.join(OUT, 'traits.bin'), table);
  const lines = [`HAM PFP traits, seed ${seed}`, `traitsHash ${hash}`, `upload in two parts: bytes 0-6143, then 6144-12287`, ''];
  LIST.slots.forEach((s, j) => {
    lines.push(`${s.trait}${s.game ? `  (game: ${s.game})` : ''}`);
    s.values.forEach((v, id) => {
      const n = rows.filter((ids) => ids[j] === id).length;
      lines.push(`  ${String(n).padStart(4)}  ${(n / SUPPLY * 100).toFixed(1).padStart(5)}%  ${v.name}`);
    });
  });
  fs.writeFileSync(path.join(OUT, 'summary.txt'), lines.join('\n') + '\n');
  console.log(lines.slice(0, 2).join('\n'));
  console.log(`wrote ${SUPPLY} rows to ${path.relative(process.cwd(), OUT)}`);
}

function metadata() {
  const image = opt('image'), cover = opt('cover');
  if (!image) throw new Error('--image <base>, e.g. ipfs://<framed CID>/');
  const { rows, hash } = JSON.parse(fs.readFileSync(path.join(OUT, 'rows.json'), 'utf8'));
  const table = fs.readFileSync(path.join(OUT, 'traits.bin'));
  if (keccak256(table) !== hash) throw new Error('traits.bin no longer matches rows.json');
  const dir = path.join(OUT, 'metadata');
  fs.mkdirSync(dir, { recursive: true });
  const description = "A polaroid from HAM: Home's a Maze. Holding it gives a free run in the game every week (every day for a Home key), and unlocks what she wears and carries.";
  for (let row = 0; row < SUPPLY; row++) {
    const r = rows[row];
    const json = {
      name: 'Jordy in HAM',
      description,
      image: `${image}${String(row).padStart(4, '0')}.png`,
      attributes: LIST.slots.map((s) => ({ trait_type: s.trait, value: r.traits[s.trait] })),
    };
    fs.writeFileSync(path.join(dir, `${row}.json`), JSON.stringify(json)); // the contract serves baseURI + row + ".json"
  }
  const placeholder = { name: 'Jordy in HAM', description: `${description} This one is still developing: its traits are drawn a few blocks after the mint.`, image: cover || `${image}cover.png` };
  fs.writeFileSync(path.join(OUT, 'placeholder.json'), JSON.stringify(placeholder));
  console.log(`wrote metadata for ${SUPPLY} rows to ${path.relative(process.cwd(), dir)}, and placeholder.json`);
}

if (cmd === 'traits') traits();
else if (cmd === 'metadata') metadata();
else console.log('usage: node design/pfp/generate.mjs traits [--seed n] | metadata --image base [--cover uri]');
