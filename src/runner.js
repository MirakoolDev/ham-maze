// The runner: the player's own body for third person. hamrunner.glb with Mixamo's rifle set
// (idle, aiming idle, walk, run, reload, jump, crouch; baked onto this rig by
// design/character/bake-clips.mjs), shaded like the HAM art: near-black gloss with a neon rim, holding
// the same K-7 the first-person view uses. The clips carry the whole hold, arms and fingers included,
// the way a game engine plays authored weapon animations; the code only places the gun between the
// hands, lays aim and reload over the upper body, and offers small tweaks on top.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildGun, BORE } from './gunmodel.js';
import { NFT_GUNS, buildNftGun } from './nftguns.js';

const HEIGHT = 1.75;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const P = (o) => o.getWorldPosition(new THREE.Vector3());
const Q = (o) => o.getWorldQuaternion(new THREE.Quaternion());
const DEG = Math.PI / 180;

/** Near-black gloss with a fresnel glow, built like a Blender Layer Weight (facing) into emission:
 *  a wide soft falloff in the rim colour that fades in toward the silhouette, and a thin bright edge
 *  that goes toward white. Both are emission, so the game's bloom turns them into light. */
export function rimMaterial({ color = 0x07060a, rim = 0x5ff4ff, edge = 0xeafcff, power = 1.8, strength = 1.1, edgePower = 6, edgeStrength = 1.7 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
  const uniforms = {
    uRim: { value: new THREE.Color(rim) }, uRimPow: { value: power }, uRimStr: { value: strength },
    uEdge: { value: new THREE.Color(edge) }, uEdgePow: { value: edgePower }, uEdgeStr: { value: edgeStrength },
  };
  m.userData.rim = uniforms;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim; uniform float uRimPow; uniform float uRimStr; uniform vec3 uEdge; uniform float uEdgePow; uniform float uEdgeStr;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float facing = 1.0 - saturate(abs(dot(normal, normalize(vViewPosition))));
  totalEmissiveRadiance += uRim * smoothstep(0.15, 1.0, pow(facing, uRimPow)) * uRimStr;
  totalEmissiveRadiance += uEdge * pow(facing, uEdgePow) * uEdgeStr;`);
  };
  m.customProgramCacheKey = () => 'ham-rim2';
  return m;
}

/** Translucent glow: a milky see-through body lit from inside, brightest at the edges (the glowing
 *  translucent objects of the HAM renders). Transmission lets the room tint through; the fresnel rim is
 *  added as emission so it reads as light, not paint. */
// Kept below the bloom threshold over the body (only the outer edge blooms): brighter settings lit the
// whole figure past it and the bloom washed into the room.
export function glowMaterial({ color = '#cfcadc', tint = '#cfe6ff', rim = '#ffffff', glow = '#e6efff', transmission = 0.55, power = 2.8, strength = 0.95, core = 0.05 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({
    color, roughness: 0.22, metalness: 0, transmission, thickness: 0.45, ior: 1.3,
    attenuationColor: new THREE.Color(tint), attenuationDistance: 0.7,
    clearcoat: 1, clearcoatRoughness: 0.12, emissive: new THREE.Color(glow), emissiveIntensity: core,
    sheen: 0.25, sheenColor: new THREE.Color(rim), sheenRoughness: 0.4,
  });
  const uniforms = { uRim: { value: new THREE.Color(rim) }, uRimPow: { value: power }, uRimStr: { value: strength } };
  m.userData.rim = uniforms;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim; uniform float uRimPow; uniform float uRimStr;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  float rimF = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), uRimPow);\n  totalEmissiveRadiance += uRim * rimF * uRimStr;');
  };
  m.customProgramCacheKey = () => 'ham-glow';
  return m;
}

/** Body looks: the body material and the eyes' light. */
export const LOOKS = {
  rim: { name: 'Blue glow', body: () => rimMaterial(), eyes: '#9ff8ff' },
  pearl: { name: 'Pearl glow', body: () => glowMaterial(), eyes: '#bff8ff' },

  pink: { name: 'Pink glow', body: () => glowMaterial({ color: '#e8bccb', tint: '#ff9cbc', rim: '#ffe6ee', glow: '#ff6fa3', core: 0.07 }), eyes: '#ffffff' },
  frost: { name: 'Frost glass', body: () => glowMaterial({ color: '#c9dcea', tint: '#8fd4ff', rim: '#dff6ff', glow: '#5fd0ff', transmission: 0.75, core: 0.05 }), eyes: '#5ff4ff' },
  pinkglow: { name: 'Pink glow', body: () => glowMaterial({ color: '#f2c4d4', tint: '#ff7fae', rim: '#fff0f5', glow: '#ff4f93', transmission: 0.4, core: 0.1 }), eyes: '#ffffff' },
  yellow: { name: 'Yellow glow', body: () => glowMaterial({ color: '#f3e2b0', tint: '#ffd36a', rim: '#fff6dc', glow: '#ffc23a', transmission: 0.45, core: 0.08 }), eyes: '#fff3c4' },
  ember: { name: 'Ember (Blender export)', body: () => rimMaterial({ rim: 0xff5a2e, edge: 0xffe2d0 }), eyes: '#ffb08a' },
};

// ---- hair cards: lashes and brows ----
// The rig ships its lashes and brows as MakeHuman cards (curved strips meant to be cut out by an alpha
// texture) but with no texture, so they render as solid bands over the eyes. Each card gets a
// coordinate (s along the lid, t from root 0 to tip 1) and the shader cuts it into strands: thick at the
// lid, tapering, each a random length. Alpha-tested, so no sorting.
function cardCoords(mesh, skull) {
  const g = mesh.geometry, pos = g.attributes.position, uv = g.attributes.uv, idx = g.index;
  const n = pos.count, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let k = 0; k < idx.count; k += 3) { const a = find(idx.getX(k)); parent[find(idx.getX(k + 1))] = a; parent[find(idx.getX(k + 2))] = a; }
  mesh.updateMatrixWorld(true);
  const d = new Float32Array(n), v = new THREE.Vector3(), lo = {}, hi = {};
  for (let i = 0; i < n; i++) {
    d[i] = v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).distanceTo(skull);
    const c = find(i); lo[c] = Math.min(lo[c] ?? Infinity, d[i]); hi[c] = Math.max(hi[c] ?? -Infinity, d[i]);
  }
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const c = find(i); out[i * 2] = uv.getX(i); out[i * 2 + 1] = (d[i] - lo[c]) / Math.max(1e-6, hi[c] - lo[c]); }
  g.setAttribute('aCard', new THREE.BufferAttribute(out, 2));
}

const CUT = {
  // ~65 lashes per lid, slanted a touch, solid lash line at the root
  lash: `float x = vCard.x * 120.0 + vCard.y * 0.8; float id = floor(x);
    float h = fract(sin(id * 12.9898) * 43758.5453);
    float len = 0.55 + 0.45 * h, w = mix(0.42, 0.12, clamp(vCard.y / len, 0.0, 1.0));
    if (vCard.y > 0.12 && (vCard.y > len || abs(fract(x) - 0.5) > w)) discard;`,
  // short slanted strokes, sparse at the edges of the brow
  brow: `float x = vCard.x * 95.0 + vCard.y * 1.6; float id = floor(x);
    float h = fract(sin(id * 78.233) * 43758.5453), h2 = fract(h * 91.7);
    if (abs(fract(x) - 0.5) > 0.36 || vCard.y < 0.12 * h2 || vCard.y > 0.6 + 0.4 * h) discard;`,
};
function cardMaterial(kind, rim) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0x050407, roughness: 0.35, clearcoat: 0.6, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: new THREE.Color(rim) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCard; varying vec2 vCard;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vCard = aCard;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCard; uniform vec3 uRim;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n  { ${CUT[kind]} }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += uRim * (pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 4.0) * 0.6 + smoothstep(0.25, 1.0, vCard.y) * 0.35);');
  };
  m.customProgramCacheKey = () => 'ham-card-' + kind;
  return m;
}

function boneMap(root) { const m = {}; root.traverse((o) => { if (o.isBone) m[o.name.replace(/^mixamorig:?/, '')] = o; }); return m; }

// turn a rig so hips->head is +y and the chest faces +z, at HEIGHT metres, feet on y = 0
function standUp(wrap, root, b) {
  wrap.updateMatrixWorld(true);
  const up = P(b.Head).sub(P(b.Hips)).normalize();
  const side = P(b.RightArm).sub(P(b.LeftArm)).normalize();
  const fwd = new THREE.Vector3().crossVectors(side, up).normalize().negate();
  side.crossVectors(up, fwd).normalize().negate();
  wrap.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side.clone().negate(), up, fwd)).invert();
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  wrap.scale.setScalar(HEIGHT / (box.max.y - box.min.y));
  wrap.updateMatrixWorld(true);
  box.setFromObject(root, true);
  const c = box.getCenter(new THREE.Vector3());
  wrap.position.set(-c.x, -box.min.y, -c.z);
}

// ---- pose helpers (world space) ----
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _wq = new THREE.Quaternion();
function setWorldQuat(bone, wq) {
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(wq));
  bone.updateMatrixWorld(true);
}
function point(bone, child, dir) {
  const a = P(bone), b = P(child);
  _q.setFromUnitVectors(b.sub(a).normalize(), dir.clone().normalize());
  setWorldQuat(bone, Q(bone).premultiply(_q));
}
function turn(bone, axis, angle) { setWorldQuat(bone, Q(bone).premultiply(_q.setFromAxisAngle(axis, angle))); }
// wPole (0..1): how far the elbow goes over to the pole's side, from the side the animation has it on.
// Blended in with the pose's own weight, so a pose that barely applies barely moves the elbow (at full
// strength the elbow jumped into the pole's plane the moment a pose started blending in).
let reachTick = 0; // counts updates, so reach() knows whether its last turn is from the frame before
function reach(arm, fore, hand, target, pole, wPole = 1) {
  const S = P(arm), a = P(fore).distanceTo(S), b = P(hand).distanceTo(P(fore));
  const d = target.clone().sub(S);
  const dist = Math.min(Math.max(d.length(), Math.abs(a - b) + 1e-3), a + b - 1e-3);
  const dir = d.normalize();
  const cosA = (a * a + dist * dist - b * b) / (2 * a * dist);
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  if (wPole < 1) {
    const own = P(fore).sub(S); own.addScaledVector(dir, -own.dot(dir));
    // turn from the clip's elbow side toward the pole's about the arm's line by wPole (a straight lerp
    // between two sides far apart passes near zero and flips the elbow in a frame)
    if (own.lengthSq() > 1e-8) {
      own.normalize();
      let ang = Math.atan2(new THREE.Vector3().crossVectors(own, side).dot(dir), own.dot(side));
      // the two sides nearly opposite, the short way round can switch from one frame to the next (the
      // elbow flips over): keep turning the way it did last frame
      const last = fore.userData.poleTick === reachTick - 1 ? fore.userData.poleAng : undefined;
      if (last !== undefined) { while (ang - last > Math.PI) ang -= 2 * Math.PI; while (ang - last < -Math.PI) ang += 2 * Math.PI; }
      fore.userData.poleAng = ang; fore.userData.poleTick = reachTick;
      side.copy(own).applyAxisAngle(dir, ang * wPole);
    }
  }
  const E = S.clone().addScaledVector(dir, cosA * a).addScaledVector(side, Math.sqrt(Math.max(0, 1 - cosA * cosA)) * a);
  point(arm, fore, E.clone().sub(S));
  point(fore, hand, S.addScaledVector(dir, dist).sub(P(fore)));
}

/** The hold. Positions are in the gun's own space (barrel along -z, x to its right, y up). */
// every gun she can carry: the K-7 and the Power-Up guns
export const GUNS = { k7: { name: 'K-7', kind: 'rifle', act: { every: 0.11, kick: 1, reload: 'rifle' } }, ...NFT_GUNS };

export const HOLD = {
  gunScale: 0.95,                                   // near a real rifle on her; the slim grip fits her hand
  // where each wrist sits on the gun: the gun hangs from the right wrist and points toward the left
  gripX: 0, gripY: -0.085, gripZ: 0.1,
  supportX: -0.02, supportY: -0.035, supportZ: -0.3,
  gunRoll: 0, gunYaw: 0, gunPitch: 0,               // degrees, on top of what the hands give
  supportPull: 1,                                   // 0..1: pull the left hand exactly onto its spot
  // posture on top of the clips (degrees): the rifle set is a man's mocap; these soften it
  hipSway: 6,                                       // pelvis drops on the swinging side while walking / running
  narrow: 3,                                        // legs drawn in toward the centre line (steps closer to one line)
  chestLift: 4,                                     // chest up and back
  shoulderDrop: 3,                                  // shoulders down and relaxed
  // the pistols (src/nftguns.js; the Power-Up rifles share the K-7's layout and hold): size, where the
  // grip sits in the fist, and the carry when not aiming (gun down by her right leg, left arm relaxed)
  nftScale: 1,
  pGripAlong: 0.62, pGripDepth: 0.015,              // along the palm from wrist to knuckles; off the palm
  pRoll: 0, pYaw: 0, pPitch: 0,                     // degrees, on top of the fist
  pCarryOut: 0.085, pCarryFwd: 0.04,                // metres the gun hand hangs out from the shoulder line, and forward
  pFreeOut: 0.12,                                   // metres the free hand hangs out from the shoulder line (clear of her hip)
  pCarryTilt: 25,                                   // degrees the barrel points forward of straight down
  pSwing: 0.35,                                     // arm swing with the stride
  // fingers, degrees added to the clip's own grip (curl closes toward the palm)
  rCurl: 0, rSpread: 0, rIndex: 0, rMiddle: 0, rRing: 0, rPinky: 0,
  rThumbBend: 0, rThumbAcross: 0, rThumbOut: 0, rThumbTwist: 0,
  lCurl: 0, lSpread: 0, lIndex: 0, lMiddle: 0, lRing: 0, lPinky: 0,
  lThumbBend: 0, lThumbAcross: 0, lThumbOut: 0, lThumbTwist: 0,
};

// bones the aim and reload clips drive (everything above the hips)
// the left wrist on a pistol in the standing aim clip, in gun space (position, then turn)
// the pistols' reload: the gun hand's place before the chest (metres below the shoulders, to her right,
// ahead; degrees muzzle up, how far in and how far the top rolls out)
export const RP = { down: 0.2, side: 0.06, out: 0.3, up: 35, inward: 0.25, roll: 0.5 };
const LEFT_CUP = new THREE.Vector3(-0.067, -0.101, 0.0686);
const LEFT_CUP_Q = new THREE.Quaternion(-0.6314, 0.3021, -0.4172, 0.5797).normalize();
const UPPER = /^(Spine|Neck|Head|LeftShoulder|RightShoulder|LeftArm|RightArm|LeftForeArm|RightForeArm|LeftHand|RightHand)/;

export function createRunner(scene, opts = {}) {
  const root = new THREE.Group(); root.visible = false; scene.add(root);
  const GRIP = V(), GUARD = V();

  const r = { root, gun: null, ready: false, failed: false, show: false, hold: { ...HOLD }, holdWeight: 0, look: opts.look || 'rim', gunId: 'k7', kind: 'rifle' };
  // the gun in her hands: the K-7 (rifle) or one of the Power-Up guns (rifle or pistol, src/nftguns.js)
  let gun, flash, MUZZLE, FIST = null, GUARD0 = null, nft = false, gunTick = null, gunT = 0, gunFire = 0;
  r.setGun = (id) => {
    if (gun) scene.remove(gun);
    if (NFT_GUNS[id]) {
      const b = buildNftGun(id);
      ({ group: gun, flash } = b); MUZZLE = b.muzzle; FIST = b.fist; GUARD0 = b.guard; gunTick = b.tick; nft = true; r.kind = b.kind; r.gunId = id; r.act = b.act || { every: 0.3, kick: 1, reload: 'shake', reloadT: 1 };
    } else {
      ({ group: gun, flash } = buildGun({ slim: true })); MUZZLE = V(0, BORE, -0.66); FIST = null; GUARD0 = null; gunTick = null; nft = false; r.kind = 'rifle'; r.gunId = 'k7'; r.act = GUNS.k7.act;
    }
    gun.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    gun.visible = r.show && r.ready; scene.add(gun); r.gun = gun;
    reloadT = -1;
  };
  let model, mixer, bones, actions = {}, current = null, clipPose = null;
  const overlays = {};

  r.load = async (base = '', urls = {}) => {
    try {
      const [gltf, clips] = await Promise.all([
        new GLTFLoader().loadAsync(urls.glb || `${base}/models/runner.glb`),
        fetch(urls.clips || `${base}/models/runner-clips.json`).then((res) => { if (!res.ok) throw new Error('clips ' + res.status); return res.json(); }),
      ]);
      model = gltf.scene;
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      bones = boneMap(model);
      const wrap = new THREE.Group(); wrap.add(model); root.add(wrap);
      standUp(wrap, model, bones);
      // lashes and brows: cut into strands (see cardCoords); skull centre between Head and its tip
      const skull = P(bones.Head).lerp(P(bones.HeadTop_End), 0.45);
      model.traverse((o) => {
        const kind = /eyelash/i.test(o.name) ? 'lash' : /eyebrow/i.test(o.name) ? 'brow' : null;
        if (o.isMesh && kind && o.geometry.attributes.uv) { cardCoords(o, skull); o.material = cardMaterial(kind, 0x5ff4ff); o.castShadow = false; }
      });
      r.setLook(r.look);
      mixer = new THREE.AnimationMixer(model);
      for (const [k, json] of Object.entries(clips)) {
        const clip = THREE.AnimationClip.parse(json);
        actions[k] = mixer.clipAction(clip);
        // upper-body samplers for the clips laid over the legs (aim, reload)
        overlays[k] = {
          duration: clip.duration,
          tracks: clip.tracks.filter((t) => t.name.endsWith('.quaternion')).map((t) => {
            const name = t.name.replace(/\.quaternion$/, '').replace(/^mixamorig:?/, '');
            return UPPER.test(name) && bones[name] ? { bone: bones[name], it: t.createInterpolant() } : null;
          }).filter(Boolean),
        };
      }
      if (actions.jump) { actions.jump.setLoop(THREE.LoopOnce, 1); actions.jump.clampWhenFinished = true; }
      current = actions.idle; current.play();
      r.ready = true;
    } catch (e) { r.failed = true; console.warn('runner model unavailable', e); }
    return r.ready;
  };

  // body look: body, hair and mouth share it; the eyes glow on their own; lash and brow cards keep theirs
  r.setLook = (k) => {
    const L = LOOKS[k] || LOOKS.rim;
    r.look = LOOKS[k] ? k : 'rim';
    if (!model) return;
    const body = L.body(), eyes = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(L.eyes), emissiveIntensity: 2.4, roughness: 0.2 });
    model.traverse((o) => {
      if (!o.isMesh || /eyelash|eyebrow/i.test(o.name)) return;
      o.material = /high-poly|^eye/i.test(o.name) ? eyes : body;
      o.castShadow = !/high-poly|^eye/i.test(o.name);
    });
  };

  r.setVisible = (v) => { r.show = v; root.visible = v && r.ready; gun.visible = v && r.ready; };

  // the walking and running clips all put the left foot forward at the same point of their cycle (about
  // 0.7), so one can take over from another in step: same foot, same point of the stride, no hop
  const LOCO = new Set(['walk', 'run', 'carryWalk', 'carryRun', 'crouchWalk', 'pistolWalk', 'pistolRun']);
  // crossfades ease in and out (three's own fade changes weight at a constant rate, which starts and
  // stops the blend in a single frame: a jolt through the arms at every start and stop)
  const fades = new Map();
  function play(name, timeScale = 1, fade = 0.22) {
    const next = actions[name];
    if (!next) return;
    if (next !== current) {
      const inStep = LOCO.has(name) && LOCO.has(current.getClip().name);
      // still fading out from a moment ago: bring it back from where it is rather than restart it
      const back = !inStep && fades.has(next) && next.isRunning();
      const w0 = back ? next.getEffectiveWeight() : 0;
      if (!back) next.reset();
      if (inStep) { next.time = (current.time / current.getClip().duration) * next.getClip().duration; fade = 0.32; }
      else if (LOCO.has(name) || LOCO.has(current.getClip().name)) fade = Math.max(fade, 0.3); // setting off, stopping
      next.setEffectiveWeight(w0).play();
      for (const a of new Set([current, ...fades.keys()])) if (a !== next) fades.set(a, { w0: a.getEffectiveWeight(), w1: 0, t: 0, d: fade });
      fades.set(next, { w0, w1: 1, t: 0, d: fade });
      current = next;
    }
    next.timeScale = timeScale;
  }
  function tickFades(dt) {
    for (const [a, f] of fades) {
      f.t += dt;
      const k = THREE.MathUtils.smoothstep(Math.min(1, f.t / f.d), 0, 1);
      a.setEffectiveWeight(f.w0 + (f.w1 - f.w0) * k);
      if (f.t >= f.d) { fades.delete(a); if (f.w1 === 0) a.stop(); }
    }
  }
  // lay a clip's upper body over the current pose at time t, by weight w
  const _o = new THREE.Quaternion();
  function overlay(name, t, w) {
    const o = overlays[name];
    if (!o || w <= 0.001) return;
    for (const { bone, it } of o.tracks) { _o.fromArray(it.evaluate(t)); bone.quaternion.slerp(_o, w); }
  }

  // fingers: degrees added on top of the clip. Curl turns each joint about the knuckle line, spread fans
  // the first joints apart, the thumb bends at its two outer joints and swings / twists at its root.
  const FAN = { Index: 1, Middle: 0.33, Ring: -0.33, Pinky: -1 };
  function tweakFingers(side) {
    const H = r.hold, p = side === 'Right' ? 'r' : 'l', sgn = side === 'Right' ? 1 : -1;
    const w = P(bones[side + 'Hand']), f = P(bones[side + 'HandMiddle1']).sub(w).normalize();
    const a = P(bones[side + 'HandIndex1']).sub(P(bones[side + 'HandPinky1'])); a.addScaledVector(f, -a.dot(f)).normalize();
    const n = new THREE.Vector3().crossVectors(f, a).multiplyScalar(-sgn).normalize(); // palm normal
    const curlAxis = a.clone().multiplyScalar(sgn), fanAxis = n.clone().multiplyScalar(-sgn);
    for (const name of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const c = (H[p + 'Curl'] + H[p + name]) * DEG, sp = H[p + 'Spread'] * FAN[name] * DEG;
      if (sp) turn(bones[`${side}Hand${name}1`], fanAxis, sp);
      if (c) for (let i = 1; i <= 3; i++) { const b = bones[`${side}Hand${name}${i}`]; if (b) turn(b, curlAxis, c); }
    }
    const t1 = bones[side + 'HandThumb1'], t2 = bones[side + 'HandThumb2'], t3 = bones[side + 'HandThumb3'];
    if (!t3) return;
    if (H[p + 'ThumbAcross']) turn(t1, f, sgn * H[p + 'ThumbAcross'] * DEG);
    if (H[p + 'ThumbOut']) turn(t1, n, sgn * H[p + 'ThumbOut'] * DEG);
    if (H[p + 'ThumbTwist']) turn(t2, P(t3).sub(P(t2)).normalize(), H[p + 'ThumbTwist'] * DEG);
    const tb = H[p + 'ThumbBend'] * DEG;
    if (tb) { const td = P(t3).sub(P(t2)).normalize(), ax = new THREE.Vector3().crossVectors(td, n).normalize(); turn(t2, ax, tb); turn(t3, ax, tb); }
  }

  // posture on top of the clip: hip sway synced to the feet (the stance side's hip rides up, the
  // spine takes most of it back so the chest stays level), legs drawn in, chest lifted, shoulders down
  let sway = 0;
  function posture(dt) {
    const H = r.hold;
    root.updateMatrixWorld(true);
    const yaw = root.rotation.y - Math.PI;
    const fwd = V(-Math.sin(yaw), 0, -Math.cos(yaw)), right = V(Math.cos(yaw), 0, -Math.sin(yaw));
    // how much of the pose is walking or running, by the clips' own blend weights: a yes/no here switched
    // the legs in the first frame of every start and stop
    const moving = THREE.MathUtils.clamp(['walk', 'run', 'pistolWalk', 'pistolRun', 'crouchWalk', 'carryWalk', 'carryRun'].reduce((t, k) => t + (actions[k] && actions[k].isRunning() ? actions[k].getEffectiveWeight() : 0), 0), 0, 1);
    const lf = P(bones.LeftFoot).y, rf = P(bones.RightFoot).y;
    // a soft curve of the feet's height difference (tanh, not a hard clamp, so it never flips like a
    // switch), eased over time so the pelvis rolls from side to side instead of snapping
    const target = moving * Math.tanh((rf - lf) / 0.14);
    sway += (target - sway) * (1 - Math.exp(-7 * dt));
    // the pelvis rolls but the legs keep the clip's line (turning the hips alone swung the free foot
    // across the other one, so she crossed her feet)
    const hs = H.hipSway * DEG * sway;
    if (hs) {
      const lq = Q(bones.LeftUpLeg), rq = Q(bones.RightUpLeg);
      turn(bones.Hips, fwd, hs); turn(bones.Spine, fwd, -hs * 0.8);
      setWorldQuat(bones.LeftUpLeg, lq); setWorldQuat(bones.RightUpLeg, rq);
    }
    // legs in only standing: on the move it put the steps on one line and the feet crossed
    if (H.narrow && moving < 0.999) {
      for (const [side, sg] of [['Left', -1], ['Right', 1]]) {
        const fq = Q(bones[side + 'Foot']);
        turn(bones[side + 'UpLeg'], fwd, sg * H.narrow * DEG * (1 - moving));
        setWorldQuat(bones[side + 'Foot'], fq);
      }
    }
    if (H.chestLift) turn(bones.Spine2, right, H.chestLift * DEG);
    if (H.shoulderDrop) { turn(bones.LeftShoulder, fwd, -H.shoulderDrop * DEG); turn(bones.RightShoulder, fwd, H.shoulderDrop * DEG); }
  }

  // Body facing is her own, apart from the camera (the free-orbit third person of open-world
  // shooters): she turns to the way she moves and keeps it when she stops, so the camera can swing
  // round to her face. Aiming or firing turns her to the camera, so shots leave where you look.
  // the speed (m/s) each clip's stride covers at its own pace, so the feet don't slide or patter (measured
  // from the stride, scaled to the rifle walk's 1.7)
  const PACE = { walk: 1.7, run: 5.2, pistolWalk: 3.6, pistolRun: 4.6, carryWalk: 1.9, carryRun: 5.6, crouchWalk: 1.35 };
  // the clips' own jumps (measured from the feet): take-off, where to wait for the ground, landing done
  // Each one's air (start to fall) plays over the game's own air time (0.63 s), so it neither waits
  // frozen for the ground nor lands early; only a longer fall holds at the fall point.
  const AIR = 0.6;
  const JUMPS = { jump: { start: 0, fall: 0.5, end: 0.6 }, pistolJump: { start: 0.77, fall: 1.4, end: 1.62 }, pistolRunJump: { start: 0.03, fall: 0.5, end: 0.75 } };
  // the pistol carry: each hand reaches for a spot below its shoulder (elbows soft and back), then turns
  // to hang thumb-forward; the gun hand's fingers tip forward so the barrel points ahead of her feet
  let carryRun = 0, carryKneel = 0, carryAir = 0;
  // blend weights follow their targets on a critically damped spring: they start and stop moving gently
  // (an exponential ease jumps to full speed on the first frame, so every switch snapped the arms)
  const locoW = () => THREE.MathUtils.clamp([...LOCO].reduce((t, k) => t + (actions[k] && actions[k].isRunning() ? actions[k].getEffectiveWeight() : 0), 0), 0, 1);
  const springs = {};
  function spring(key, target, omega, dt) {
    const sp = springs[key] || (springs[key] = { x: target, v: 0 });
    sp.v += (omega * omega * (target - sp.x) - 2 * omega * sp.v) * dt;
    sp.x += sp.v * dt;
    return sp.x;
  }
  const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
  function handFrame(S) {
    const hw = P(bones[S + 'Hand']), f = P(bones[S + 'HandMiddle1']).sub(hw).normalize();
    const a = P(bones[S + 'HandIndex1']).sub(P(bones[S + 'HandPinky1'])); a.addScaledVector(f, -a.dot(f)).normalize();
    return [f, a];
  }
  // nat: how much of the pose is an ordinary walk or run (their arms already swing, smoothly): there the
  // free arm is left as the clip has it, and the gun arm keeps the clip's swing, only eased out from the
  // thigh so the gun clears the leg. (Driving the swing from the feet fought the clip's: a jerky arm, and a
  // free hand twisted fingers-down while the run bent its elbow up.)
  function carry(c, H, moving, nat, only = null) {
    const fwd = V(-Math.sin(bodyYaw), 0, -Math.cos(bodyYaw)), side = V(Math.cos(bodyYaw), 0, -Math.sin(bodyYaw)), down = V(0, -1, 0);
    root.updateMatrixWorld(true);
    const stride = moving * P(bones.RightFoot).sub(P(bones.LeftFoot)).dot(fwd);
    for (const [S, s] of [['Right', 1], ['Left', -1]]) {
      if (only && S !== only) continue;
      const cs = s > 0 ? c : c * (1 - nat);
      if (cs < 0.001) continue;
      const arm = bones[S + 'Arm'], fore = bones[S + 'ForeArm'], hand = bones[S + 'Hand'];
      const sh = P(arm), el = P(fore), wr = P(hand), len = sh.distanceTo(el) + el.distanceTo(wr);
      // running bends the elbows up; the gun arm swings less than the free one
      const drop = len * (0.93 - 0.38 * carryRun), ahead = (s > 0 ? H.pCarryFwd : 0.02) + 0.1 * carryRun;
      const swing = THREE.MathUtils.clamp(-s * stride * H.pSwing * (s > 0 ? 0.6 : 1), -0.16, 0.16);
      const goal = sh.clone().addScaledVector(down, drop).addScaledVector(side, s * (s > 0 ? H.pCarryOut : H.pFreeOut)).addScaledVector(fwd, ahead + swing);
      // the clip's own hand, out from the leg by the carry's offset (the run's arm also pumps lower)
      const own = wr.clone().addScaledVector(side, s * H.pCarryOut * 0.8).addScaledVector(down, 0.03 * carryRun);
      goal.lerp(own, nat);
      const lq = Q(hand);
      // elbow back and out, and down: with the arm raised in front (blending into aim) "back" alone lies
      // along the arm and the elbow flipped over in a frame
      reach(arm, fore, hand, wr.clone().lerp(goal, cs), fwd.clone().negate().addScaledVector(side, s * 0.5).addScaledVector(down, 0.5), cs);
      setWorldQuat(hand, lq);
      root.updateMatrixWorld(true);
      // turn the hand: fingers down (tipped forward), thumb side forward
      const tilt = (s > 0 ? H.pCarryTilt : 8) * DEG + 0.5 * carryRun;
      const fd = down.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(fwd, Math.sin(tilt)).normalize();
      const ad = fwd.clone().addScaledVector(fd, -fwd.dot(fd)).normalize();
      const [fc, ac] = handFrame(S);
      _m1.makeBasis(fc, ac, new THREE.Vector3().crossVectors(fc, ac));
      _m2.makeBasis(fd, ad, new THREE.Vector3().crossVectors(fd, ad));
      const turnQ = new THREE.Quaternion().setFromRotationMatrix(_m2.multiply(_m1.transpose()));
      const hq = Q(hand), to = hq.clone().premultiply(turnQ);
      setWorldQuat(hand, hq.slerp(to, cs));
    }
  }
  // the reload's gun hand: in front of the chest, muzzle tipped up and in, the gun rolled so the foot of
  // the grip faces the left hand
  function reloadHand(pr, right) {
    const fwd = V(-Math.sin(bodyYaw), 0, -Math.cos(bodyYaw)), up = V(0, 1, 0);
    root.updateMatrixWorld(true);
    const arm = bones.RightArm, hand = bones.RightHand;
    const goal = P(arm).lerp(P(bones.LeftArm), 0.5).addScaledVector(up, -RP.down).addScaledVector(right, RP.side).addScaledVector(fwd, RP.out);
    const wr = P(hand), lq = Q(hand);
    // the hand comes up in an arc out in front of her (a straight line from the thigh to the chest
    // cut across her hip and swung the elbow out)
    const path = wr.lerp(goal, pr).addScaledVector(fwd, 0.16 * Math.sin(Math.PI * Math.min(1, pr * 1.15)));
    reach(arm, bones.RightForeArm, hand, path, V(0, -1, 0).addScaledVector(right, 0.6).addScaledVector(fwd, -0.3), pr);
    setWorldQuat(hand, lq);
    root.updateMatrixWorld(true);
    const fd = fwd.clone().multiplyScalar(Math.cos(RP.up * DEG)).addScaledVector(up, Math.sin(RP.up * DEG)).addScaledVector(right, -RP.inward).normalize();
    const ad = up.clone().addScaledVector(right, RP.roll); ad.addScaledVector(fd, -ad.dot(fd)).normalize();
    const [fc, ac] = handFrame('Right');
    _m1.makeBasis(fc, ac, new THREE.Vector3().crossVectors(fc, ac));
    _m2.makeBasis(fd, ad, new THREE.Vector3().crossVectors(fd, ad));
    const hq = Q(hand);
    setWorldQuat(hand, hq.clone().slerp(hq.clone().premultiply(new THREE.Quaternion().setFromRotationMatrix(_m2.multiply(_m1.transpose()))), pr));
  }
  // a wrist can't fold far off its forearm: past max degrees, turn the hand back toward the forearm's line
  // (the support hand's grip, measured on another clip, could bend it up and in)
  function limitWrist(S, max) {
    root.updateMatrixWorld(true);
    const fa = P(bones[S + 'ForeArm']), h = P(bones[S + 'Hand']), m = P(bones[S + 'HandMiddle1']);
    const arm = h.clone().sub(fa).normalize(), dir = m.sub(h).normalize();
    const bend = arm.angleTo(dir), lim = max * DEG;
    if (bend <= lim) return;
    const axis = new THREE.Vector3().crossVectors(dir, arm).normalize();
    turn(bones[S + 'Hand'], axis, bend - lim);
  }
  let bodyYaw = null, jumpName = 'jump', wasAir = false, wasAirPrev = false, jumpBaseY = null, landT = 0, aimYaw = 0, aimPitch = 0, reloadT = -1, reloadDir = null;
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  r.setGun(opts.gun || 'k7');
  r.reload = () => { reloadT = 0; };
  r.face = (yaw) => { bodyYaw = yaw; }; // turn her on the spot (a cut in a cinematic, a respawn)
  r.reloading = () => reloadT >= 0;
  r.aimTurn = () => aimYaw; // the barrel correction's body turn (radians), for checks

  /** ctx: { pos, vel, yaw, pitch, speed, aim (0..1), kick, flash, air, crouch } (yaw/pitch: the camera's) */
  let tick = 0;
  r.update = (dt, ctx) => {
    reachTick = ++tick; // this character's own count (several can share the page)
    if (!r.ready) return;
    const H = r.hold;
    const pistol = r.kind === 'pistol';
    const scale = pistol ? H.nftScale : H.gunScale;
    gun.scale.setScalar(scale);
    GRIP.set(H.gripX, H.gripY, H.gripZ); GUARD.set(H.supportX, H.supportY, H.supportZ);
    // a Power-Up rifle has a thin barrel where the K-7 has a handguard: its own support spot, moved by the sliders
    if (GUARD0) GUARD.copy(GUARD0).add(V(H.supportX - HOLD.supportX, H.supportY - HOLD.supportY, H.supportZ - HOLD.supportZ));
    if (bodyYaw === null) bodyYaw = ctx.yaw;
    const sp = ctx.speed;
    let rate = 0, target = bodyYaw;
    if (ctx.aim > 0.05 || ctx.flash) { target = ctx.yaw; rate = ctx.flash ? 40 : 16; }
    else if (sp > 0.4) { target = Math.atan2(-ctx.vel.x, -ctx.vel.z); rate = 9; }
    bodyYaw = wrapAngle(bodyYaw + wrapAngle(target - bodyYaw) * (1 - Math.exp(-rate * dt)));
    const w = THREE.MathUtils.clamp(spring('aim', ctx.aim, 15, dt), 0, 1);
    r.holdWeight = w;
    root.position.copy(ctx.pos);
    // aimYaw: the extra turn that brings the barrel onto the view (the aiming clip holds it a little off)
    root.rotation.set(0, bodyYaw + Math.PI + aimYaw * w, 0);

    // base clip by state: jump in the air, crouch when crouched and still, else idle / walk / run
    const along = -Math.sin(bodyYaw) * ctx.vel.x - Math.cos(bodyYaw) * ctx.vel.z;
    const dirSign = along < -0.5 ? -1 : 1;
    const crouch = (ctx.crouch || 0) > 0.5;
    // the jump clip is take-off, top, way down, landing. In the air it plays at its own pace; only a
    // long fall reaches the way down (three quarters in), where it eases to a drift and waits for the
    // ground instead of freezing at the top. Touching down plays the rest as the landing.
    // The pistol's is a standing jump with its own crouch first: it starts at take-off and ends before
    // the slow stand-up.
    // which jump is picked at take-off and kept to the landing: on the run the pistol's is a leap
    if (ctx.air && !wasAir) jumpName = pistol && sp > 2.5 && actions.pistolRunJump ? 'pistolRunJump' : pistol && actions.pistolJump ? 'pistolJump' : 'jump';
    const jn = jumpName, JS = JUMPS[jn];
    const J = actions[jn], jd = J ? J.getClip().duration : 0, fall = JS ? JS.fall : jd * 0.75, jend = JS ? JS.end : jd;
    if (J && ctx.air) {
      // (play() restarts a clip it switches to, so the take-off time goes in after it: set before, the
      // jump started from the clip's crouch and she squatted in the air)
      if (!wasAir) { play(jn, 1, 0.32); J.time = JS ? JS.start : 0; }
      if (J.time > fall) J.time = fall;
      const rate = JS ? (JS.fall - JS.start) / AIR : 1;
      play(jn, rate * THREE.MathUtils.clamp((fall - J.time) / 0.015, 0.05, 1)); // holds only once a long fall outlasts the clip
      landT = 0;
    } else if (J && wasAir) {
      // touching down early (a short hop) skips the rest of the air to the clip's own landing
      if (JS && J.time < JS.fall) J.time = JS.fall;
      landT = jend - J.time;
    }
    if (!ctx.air && landT > 0) { landT -= dt; play(jn, 1); }
    else if (ctx.air) { /* jump, above */ }
    else if (crouch && sp < 0.4) play(pistol && actions.pistolCrouch ? 'pistolCrouch' : 'crouch', 1);
    else if (sp < 0.4) play('idle', 1); // aiming lays the arms over it: the legs don't change
    else {
      // the pistol's own walk and run aim; carried, she walks and runs normally
      const pick = (...ks) => ks.find((k) => actions[k]);
      // one set of legs whether she aims or not (swapping walks mid-stride popped the feet): aiming lays
      // the pistol arms over the upper body
      const k = crouch ? pick('crouchWalk', 'walk')
        : sp < 4.2 ? (pistol ? pick('carryWalk', 'walk') : 'walk')
        : (pistol ? pick('carryRun', 'run') : 'run');
      play(k, dirSign * THREE.MathUtils.clamp(sp / PACE[k], 0.5, 1.8));
    }
    wasAir = !!ctx.air;
    // three's mixer only writes a bone when its keyed value changes, so a bone a clip holds still kept
    // last frame's tweaks and they stacked until the clip moved and snapped it back. Put the clip's
    // pose back before the mixer runs.
    if (!clipPose) { clipPose = []; root.traverse((o) => { if (o.isBone) clipPose.push({ o, q: o.quaternion.clone(), p: o.position.clone() }); }); }
    for (const c of clipPose) { c.o.quaternion.copy(c.q); c.o.position.copy(c.p); }
    tickFades(dt);
    mixer.update(dt);
    for (const c of clipPose) { c.q.copy(c.o.quaternion); c.p.copy(c.o.position); }
    // the jump clip lifts the hips itself; in the game the player's position already rises, so take the
    // clip's lift back out unless the caller wants it (ctx.clipLift: the character page stays on the floor)
    if (J && (ctx.air || landT > 0)) {
      root.updateMatrixWorld(true);
      const hy = P(bones.Hips).y;
      if (ctx.air && !wasAirPrev) jumpBaseY = hy;
      if (!ctx.clipLift && jumpBaseY !== null) root.position.y -= Math.max(0, hy - jumpBaseY);
    } else jumpBaseY = null;
    wasAirPrev = !!ctx.air;

    // aim over the upper body, then reload over that. Standing still and not aiming, the pistol plays
    // the rifle idle with the pistol's arms laid over it
    if (pistol) {
      // the borrowed rifle clips get the pistol arms by however much of the mix they are, so a blend into
      // a pistol clip (run, kneel, aim) doesn't flash the rifle hold
      // (a clip that never played still reports weight 1, so count only the ones running)
      const wt = (ks) => ks.reduce((t, k) => t + (actions[k] && actions[k].isRunning() ? actions[k].getEffectiveWeight() : 0), 0);
      const own = wt(['pistolAim', 'pistolRun', 'pistolCrouch', 'pistolWalk', 'pistolJump', 'pistolRunJump']);
      const carryW = wt(['carryWalk', 'carryRun']); // these keep their own arms until she aims
      const ow = THREE.MathUtils.clamp(1 - own - carryW + carryW * w, 0, 1);
      if (overlays.pistolAim && ow > 0.001) {
        overlay('pistolAim', mixer.time % overlays.pistolAim.duration, ow);
        // the pistol stance stands side-on, so on the rifle legs the arms point off to the left: turn the
        // spine until the hands are in front of her again
        root.updateMatrixWorld(true);
        const h = P(bones.RightHand).add(P(bones.LeftHand)).multiplyScalar(0.5).sub(P(bones.Spine2)).setY(0).normalize();
        const fwd = V(-Math.sin(bodyYaw), 0, -Math.cos(bodyYaw));
        const off = Math.atan2(h.z * fwd.x - h.x * fwd.z, h.dot(fwd));
        if (Math.abs(off * (1 - w) * ow) > 0.001) turn(bones.Spine, V(0, 1, 0), off * (1 - w) * ow); // aiming, the aim correction turns her
      }
    } else if (overlays.aim) overlay('aim', mixer.time % overlays.aim.duration, w);
    let rw = 0, pr = 0, prT = 0;
    // the pistols carry no magazine (see NFT_GUNS act): shaking or flicking, the gun comes in before her
    // chest, muzzle up, and goes back; recharging on its own, she keeps her hold and the gun does it
    const rstyle = pistol ? r.act.reload : 'rifle';
    if (pistol && reloadT >= 0) {
      reloadT += dt; prT = reloadT / (r.act.reloadT || 1);
      if (prT >= 1) { reloadT = -1; prT = 0; }
      else if (rstyle !== 'self') pr = THREE.MathUtils.smootherstep(prT, 0, 0.32) * (1 - THREE.MathUtils.smootherstep(prT, 0.68, 1));
    }
    if (!pistol && reloadT >= 0 && overlays.reload) {
      reloadT += dt;
      const d = overlays.reload.duration;
      if (reloadT >= d) reloadT = -1;
      else { rw = Math.max(0, Math.min(1, reloadT / 0.15, (d - reloadT) / 0.25)); overlay('reload', reloadT, rw); }
    }
    posture(dt); // after the overlays, so aiming keeps it too
    // lean the chest with the view, plus the correction that keeps the barrel on it
    root.updateMatrixWorld(true);
    const right = V(Math.cos(bodyYaw), 0, -Math.sin(bodyYaw));
    const lean = (ctx.pitch * 0.5 + aimPitch) * w;
    if (lean) { turn(bones.Spine1, right, lean); turn(bones.Spine2, right, lean); }
    // the pistol clips all aim. Not aiming, she carries it: gun hand down by her right leg, barrel
    // tipped forward, left arm hanging loose, both swinging with the stride. Reloading lifts it back up.
    if (pistol) {
      // kneeling she keeps it in both hands, muzzle low, instead (hanging by her side it goes into the thigh)
      const ease = 1 - Math.exp(-6 * dt);
      carryRun = spring('run', sp > 4.2 ? 1 : 0, 10, dt);
      carryKneel = spring('kneel', crouch ? 1 : 0, 10, dt); // crouch-walking too: low, in both hands
      // jumping, she keeps the clip's two-handed ready hold (the jump tucks her knees into a hanging gun)
      carryAir = spring('air', ctx.air || landT > 0.15 ? 1 : 0, 11, dt);
      const air = THREE.MathUtils.clamp(carryAir, 0, 1);
      const c = (1 - w) * (1 - pr) * (1 - air);
      const nat = ['carryWalk', 'carryRun'].reduce((t, k) => t + (actions[k] && actions[k].isRunning() ? actions[k].getEffectiveWeight() : 0), 0);
      if (c * (1 - carryKneel) > 0.001) carry(c * (1 - carryKneel), H, locoW(), THREE.MathUtils.clamp(nat, 0, 1));
      // running, the fingers-down carry folded the gun wrist against the pumping forearm
      if (c * (1 - carryKneel) * carryRun > 0.5) limitWrist('Right', 35);
      const down = 40 * c * carryKneel * DEG;
      if (down) { turn(bones.RightArm, right, -down); turn(bones.LeftArm, right, -down); }
      if (pr > 0.001) {
        reloadHand(pr, right);
        // the left hand stays down at her side while she does it (the aim clip's arm under it would put
        // that hand up at her face); walking unaimed, it keeps the walk's own swing
        const lf = pr * (1 - THREE.MathUtils.clamp(carryAir, 0, 1));
        if (lf > 0.001) carry(lf, H, locoW(), THREE.MathUtils.clamp(nat, 0, 1) * (1 - w), 'Left');
        // spray-can shake: the wrist rattles up and down, hardest mid-way
        if (rstyle === 'shake') turn(bones.RightHand, right, 22 * DEG * pr * Math.sin(Math.PI * prT) * Math.sin(reloadT * Math.PI * 2 * 5.5));
        // flick: one snap of the wrist, muzzle down and forward, and back up
        if (rstyle === 'flick') { const x = (prT - 0.38) / 0.22; if (x > 0 && x < 1) turn(bones.RightHand, right, -50 * DEG * Math.sin(Math.PI * x) ** 2); }
      }
      // each shot kicks the muzzle up by the gun's own kick (the single-shot guns hit harder)
      if (gunFire > 0.01 && w > 0.3) turn(bones.RightHand, right, 7 * DEG * gunFire * (r.act.kick || 1) * w);
    }
    tweakFingers('Right'); tweakFingers('Left');

    // the pistol sits in the right fist, read off the hand's own frame (the first character page's
    // hold): barrel along the knuckles' forward line, up along the pinky-to-index line
    if (pistol) {
      const hw = P(bones.RightHand), mid = P(bones.RightHandMiddle1);
      const f = mid.clone().sub(hw).normalize();
      const a = P(bones.RightHandIndex1).sub(P(bones.RightHandPinky1)); a.addScaledVector(f, -a.dot(f)).normalize();
      const n = new THREE.Vector3().crossVectors(f, a).negate().normalize();
      const fwd = f.clone().addScaledVector(a, -f.dot(a)).normalize();
      const back = fwd.clone().negate(); // the gun's +z (barrel along -z)
      gun.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(a, back), a, back));
      gun.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(H.pPitch * DEG, H.pYaw * DEG, H.pRoll * DEG, 'YXZ')));
      const inFist = hw.clone().lerp(mid, H.pGripAlong).addScaledVector(n, H.pGripDepth);
      gun.position.copy(inFist).sub(FIST.clone().multiplyScalar(scale).applyQuaternion(gun.quaternion))
        .addScaledVector(fwd, -(ctx.kick || 0) * 0.02);
      gun.updateMatrixWorld(true);
      // aiming, the left hand cups the right on the grip, where the standing pistol clip has it (measured
      // in gun space). The walk and jump only borrow the clip's arms, which leave that hand loose.
      const cup = Math.max(w, THREE.MathUtils.clamp(carryAir, 0, 1)) * (1 - pr);
      if (cup > 0.001) {
        const wl = P(bones.LeftHand), lq = Q(bones.LeftHand);
        const goal = wl.clone().lerp(gun.localToWorld(LEFT_CUP.clone()), cup);
        reach(bones.LeftArm, bones.LeftForeArm, bones.LeftHand, goal, P(bones.LeftForeArm).sub(P(bones.LeftArm).lerp(wl, 0.5)), cup);
        setWorldQuat(bones.LeftHand, lq.slerp(gun.quaternion.clone().multiply(LEFT_CUP_Q), cup));
      }
      limitWrist('Left', 30);
    }
    // the gun: right wrist on the grip spot, barrel toward the left wrist, rolled with the right hand
    // aiming, the stock goes in the shoulder pocket: the gun then runs from the pocket toward the left hand
    const wr = P(bones.RightHand), wl = P(bones.LeftHand);
    if (!pistol) {
    const pocket = P(bones.RightArm).lerp(P(bones.Neck).setY(P(bones.RightArm).y), 0.3); pocket.y -= 0.03;
    const toL = wl.clone().sub(wr).normalize().lerp(wl.clone().sub(pocket).normalize(), w).normalize();
    // reloading, the left hand leaves the gun: hold the barrel where it was when the reload began
    if (rw > 0) { if (!reloadDir) reloadDir = toL.clone().applyQuaternion(Q(bones.RightHand).invert()); toL.lerp(reloadDir.clone().applyQuaternion(Q(bones.RightHand)), rw).normalize(); }
    else reloadDir = null;
    const upRef = P(bones.RightHandIndex1).sub(P(bones.RightHandPinky1));
    const wy = upRef.addScaledVector(toL, -upRef.dot(toL)).normalize();
    const worldF = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(wy, toL.clone().negate()), wy, toL.clone().negate());
    // the same frame in gun space: along grip spot -> support spot, up as near the gun's up as it goes
    const span = GUARD.clone().sub(GRIP).normalize();
    const gy = V(0, 1, 0).addScaledVector(span, -span.y).normalize();
    const gunF = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(gy, span.clone().negate()), gy, span.clone().negate());
    gun.quaternion.setFromRotationMatrix(worldF.multiply(gunF.transpose()));
    gun.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(H.gunPitch * DEG, H.gunYaw * DEG, H.gunRoll * DEG, 'YXZ')));
    gun.position.copy(wr).sub(GRIP.clone().multiplyScalar(scale).applyQuaternion(gun.quaternion))
      .addScaledVector(V(0, 0, 1).applyQuaternion(gun.quaternion), (ctx.kick || 0) * 0.04);
    gun.updateMatrixWorld(true);
    // left hand onto its spot on the handguard, keeping the clip's elbow plane and hand turn
    // (not while reloading: that hand is off at the magazine)
    const pull = H.supportPull * (1 - rw);
    if (pull > 0.001) {
      const lq = Q(bones.LeftHand), spot = gun.localToWorld(GUARD.clone());
      const goal = wl.clone().lerp(spot, pull);
      const pole = P(bones.LeftForeArm).sub(P(bones.LeftArm).lerp(wl, 0.5));
      reach(bones.LeftArm, bones.LeftForeArm, bones.LeftHand, goal, pole);
      setWorldQuat(bones.LeftHand, lq);
    }
    }
    // keep the barrel on the view while aiming: nudge the body turn and chest lean by what's left over
    // (eased in from half-raised: switched on at once, the body turn jumped to full speed mid-raise)
    const aimK = THREE.MathUtils.smoothstep(w, 0.4, 0.95) * (1 - pr);
    if (aimK > 0.001) {
      const dir = V(0, 0, -1).applyQuaternion(gun.quaternion);
      const yawErr = wrapAngle(Math.atan2(-dir.x, -dir.z) - ctx.yaw);
      const pitchErr = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) - ctx.pitch;
      const k = (1 - Math.exp(-10 * dt)) * aimK;
      aimYaw = THREE.MathUtils.clamp(aimYaw - yawErr * k, -1.2, 1.2);
      aimPitch = THREE.MathUtils.clamp(aimPitch - pitchErr * k, -0.8, 0.8);
    }

    // the gun's own animation (Power-Up guns): its loops, and a flare that eases off after each shot
    gunT += dt; gunFire = ctx.flash ? 1 : gunFire * Math.exp(-5 * dt);
    if (gunTick) gunTick(gunT, gunFire, pistol && reloadT >= 0 ? prT : 0);
    flash.visible = ctx.flash;
    if (flash.visible) { flash.material.rotation = Math.random() * 6.28; flash.scale.setScalar((0.14 + Math.random() * 0.08) / scale); }
  };

  r.muzzle = () => gun.localToWorld(MUZZLE.clone());
  return r;
}

/** Over-the-shoulder camera: behind and right of the head, pulled in so walls never block it. */
export function createThirdCam(world) {
  let dist = 2.6;
  const pivot = new THREE.Vector3(), off = new THREE.Vector3(), d = new THREE.Vector3();
  return (camera, player, ads, dt) => {
    const yaw = player.yaw, pitch = player.pitch;
    const back = V(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = V(Math.cos(yaw), 0, -Math.sin(yaw));
    pivot.set(player.pos.x, player.pos.y + player.eye + 0.05, player.pos.z);
    const want = 2.7 - ads * 1.25;
    off.copy(back).multiplyScalar(want).addScaledVector(right, 0.62 - ads * 0.12).y += 0.12;
    const len = off.length();
    d.copy(off).divideScalar(len);
    const hit = world.raycast(pivot, d, len + 0.3);
    const allowed = hit ? Math.max(0.35, hit.t - 0.3) : len;
    dist += ((Math.min(len, allowed)) - dist) * (allowed < dist ? 1 : 1 - Math.exp(-6 * dt));
    camera.position.copy(pivot).addScaledVector(d, dist);
  };
}
