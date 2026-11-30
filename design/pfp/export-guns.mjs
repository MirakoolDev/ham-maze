// HAM PFP: exports the game's own gun models to .glb for Blender (File > Import > glTF 2.0).
//
//   node design/pfp/export-guns.mjs
//
// Writes design/pfp/assets/guns/<id>.glb: k7 (the standard rifle), blinker and frostrifle (the other rifles), and the
// pistols and Freeze's beacon too, built by the same code the game uses (src/gunmodel.js, src/nftguns.js).
// Units are metres, barrel along -Y in Blender (glTF's -Z), as the game holds them. The muzzle flash and the
// fine grain textures are left out (they're drawn on a canvas in the browser); colours and glows come across.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// the game draws a few small textures on a canvas; in Node there is none, so hand it a blank one
const ctx = new Proxy({}, { get: (_, k) => (k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : k.startsWith?.('create') ? () => ({ addColorStop() {} }) : () => {}) });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }), createElementNS: () => ({ width: 0, height: 0, getContext: () => ctx }) };
globalThis.FileReader = class {
  readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); this.onload?.({ target: this }); }); }
  readAsDataURL(b) { b.arrayBuffer().then((r) => { this.result = `data:${b.type || 'application/octet-stream'};base64,${Buffer.from(r).toString('base64')}`; this.onloadend?.(); this.onload?.({ target: this }); }); }
};

const THREE = await import('three');
const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
const { buildGun } = await import('../../src/gunmodel.js');
const { buildNftGun, NFT_GUNS } = await import('../../src/nftguns.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'assets', 'guns');
fs.mkdirSync(OUT, { recursive: true });

function clean(root) {
  const drop = [];
  root.traverse((o) => {
    if (o.isSprite || o.isLight || o.isPoints) drop.push(o);
    const mats = o.material ? [].concat(o.material) : [];
    for (const m of mats) for (const k of ['map', 'alphaMap', 'roughnessMap', 'bumpMap', 'emissiveMap', 'normalMap']) if (m[k]) m[k] = null;
  });
  drop.forEach((o) => o.parent?.remove(o));
  return root;
}

const guns = { k7: () => buildGun({ slim: false }).group };
for (const id of Object.keys(NFT_GUNS)) guns[id] = () => buildNftGun(id).group;

const exporter = new GLTFExporter();
for (const [id, make] of Object.entries(guns)) {
  const scene = new THREE.Scene();
  const g = clean(make());
  g.name = id;
  scene.add(g);
  const glb = await exporter.parseAsync(scene, { binary: true });
  fs.writeFileSync(path.join(OUT, `${id}.glb`), Buffer.from(glb));
  console.log(`wrote guns/${id}.glb (${(glb.byteLength / 1024).toFixed(0)} KB)`);
}
