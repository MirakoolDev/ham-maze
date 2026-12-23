// Bundles what the deploy page needs for mainnet into src/mainnet-artifacts.json: the compiled contracts
// (ABI + bytecode, from contracts/out after `forge build`), the PFP trait table and its hash, and the
// Power-Up art. Run it after any contract change:  cd contracts && forge build && cd .. && node scripts/export-artifacts.mjs
import fs from 'node:fs';
import { keccak256, hexlify } from 'ethers';

const out = {};
for (const name of ['HamRobinhood', 'HamPoints', 'HamScoreArt', 'HamPfp', 'HamPowerUps', 'HamPotFeeder', 'HamBackers']) {
  const j = JSON.parse(fs.readFileSync(`contracts/out/${name}.sol/${name}.json`, 'utf8'));
  if (Object.keys(j.bytecode.linkReferences || {}).length) throw new Error(`${name} needs linked libraries`);
  out[name] = { abi: j.abi, bytecode: j.bytecode.object };
}
const table = fs.readFileSync('design/pfp/out/traits.bin');
const { hash } = JSON.parse(fs.readFileSync('design/pfp/out/rows.json', 'utf8'));
if (table.length !== 12288) throw new Error('traits.bin should be 12,288 bytes');
if (keccak256(table) !== hash) throw new Error('traits.bin no longer matches rows.json');
out.pfpTraits = { hash, table: hexlify(table) };
const art = (f) => fs.readFileSync(`contracts/art/${f}`, 'utf8');
out.powerUps = {
  pack: { head: art('pack.head.svg'), tail: art('pack.tail.svg') },
  kinds: [
    ['marker', 'Marker', 'COMMON', 4000], ['frost', 'Freeze', 'RARE', 2000], ['pulse', 'Pulse', 'RARE', 2000],
    ['blinker', 'Blinker', 'EPIC', 1000], ['snare', 'Snare', 'EPIC', 1000],
  ].map(([key, name, rarity, cap]) => ({ key, name, rarity, cap, head: art(`${key}.head.svg`), tail: art(`${key}.tail.svg`) })),
};
fs.writeFileSync('src/mainnet-artifacts.json', JSON.stringify(out));
console.log('wrote src/mainnet-artifacts.json', (fs.statSync('src/mainnet-artifacts.json').size / 1024).toFixed(0), 'KB; traits hash', hash);
