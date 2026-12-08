// Sentry drones: patrol the corridors, notice you by sight or gunfire, hunt along the maze graph, fire slow bolts.
// About one sentry in ten is a Roller instead: it rolls along the floor, winds up when it sees you, then rams in a
// straight line until it hits a wall. It sits low enough to jump over. A Roller counts as a sentry for kills and
// points, so the referee and the contracts don't change.
// Spawns are seeded from the daily seed, so everyone faces the same placement on the same day.
import * as THREE from 'three';
import { DotNetRandom } from './rng.js';
import { cellCenter } from './world.js';
import { buildDrone } from './dronemodel.js';
import { buildRoller } from './rollermodel.js';

import { CFG } from './config.js';
const HOVER = 2.3, RADIUS = 0.6;
const SPEED_PATROL = 2.4, SPEED_HUNT = 4.6;
const SIGHT = 42, FOV_COS = Math.cos((75 * Math.PI) / 180), REACT = 0.5;
const BOLT_SPEED = 26, RANGE = 30;
const REST_Y = 0.4; // wreck height: the lower shell (0.37 below centre) just touches the floor
// the Roller
const ROLL_PATROL = 2.2, ROLL_HUNT = 4.2, RAM_SPEED = 12, WIND = 0.8, RAM_MAX = 32, ROLL_SIGHT = 30;
const ROLL_R = 0.36, CLEAR = 0.6; // feet above CLEAR clear it (a jump peaks at 1.1 m)
/** How many of the day's sentries are Rollers: a tenth, at least one once there are five. */
export const rollerCount = (n) => (n >= 5 ? Math.max(1, Math.round(n * 0.1)) : 0);

const shared = {
  bolt: new THREE.SphereGeometry(0.11, 12, 8),
  boltMat: new THREE.MeshBasicMaterial({ color: 0xff7a3a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
};

export function createEnemies(scene, world, maze, effects, audio, { count = 8 } = {}) {
  const drones = [], bolts = [];
  // lure: a Decoy crate's walking copy ({ pos, eye, vel }), or null. A sentry that can see it chases and shoots
  // it instead of you, and keeps hunting where it last saw it.
  const api = { drones, kills: 0, total: count, onPlayerHit: null, onKill: null, lure: null };

  function spawn() {
    for (const d of drones) scene.remove(d.group);
    for (const b of bolts) scene.remove(b.mesh);
    drones.length = 0; bolts.length = 0; api.kills = 0;
    const rng = new DotNetRandom(maze.seed + 7919);
    // candidate cells: at least 5 steps from the start, not the goal cell itself
    const cand = [];
    for (let x = 0; x < maze.width; x++) for (let z = 0; z < maze.depth; z++) {
      if (x === maze.goal.x && z === maze.goal.z) continue;
      if (world.path({ x: 0, z: 0 }, { x, z }).length >= 5) cand.push({ x, z });
    }
    const firstRoller = count - rollerCount(count);
    for (let i = 0; i < count && cand.length; i++) {
      const c = cand.splice(rng.next(cand.length), 1)[0];
      const roller = i >= firstRoller;
      const model = roller ? buildRoller() : buildDrone(), group = model.group;
      const p = cellCenter(c.x, c.z); p.y = roller ? 0 : HOVER;
      group.position.copy(p); scene.add(group);
      drones.push({
        kind: roller ? 'roller' : 'drone', wind: 0, stun: 0, ramDir: new THREE.Vector3(), ramLeft: 0, hitDone: false,
        group, model, pos: p, vel: new THREE.Vector3(), yaw: rng.next(4) * Math.PI / 2, hp: CFG.sentryHealth, dead: false,
        state: 'patrol', route: [], wait: rng.sample() * 2, repath: 0, seeT: 0, lostT: 0, lastSeen: new THREE.Vector3(),
        cooldown: 1 + rng.sample(), charge: 0, flash: 0, phase: rng.sample() * 6, fall: 0, rng, strafe: rng.sample() < 0.5 ? -1 : 1,
      });
    }
  }

  function routeTo(d, target) { d.route = world.path(world.cellOf(d.pos), world.cellOf(target)).map(([x, z]) => cellCenter(x, z)); }

  function alert(d, where) {
    if (d.dead) return;
    d.lastSeen.copy(where);
    if (d.state === 'patrol') { d.state = 'hunt'; d.repath = 0; }
    d.lostT = 0;
  }

  api.hearShot = (origin, radius = 34) => {
    for (const d of drones) if (!d.dead && d.pos.distanceTo(origin) < radius) alert(d, origin);
  };

  /** Hitscan vs drones: nearest { t, drone, crit, point } within maxT. */
  const tmpC = new THREE.Vector3();
  api.raycast = (o, dir, maxT) => {
    let best = null;
    const sph = (c, r) => {
      const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
      const b = ox * dir.x + oy * dir.y + oz * dir.z, cc = ox * ox + oy * oy + oz * oz - r * r, disc = b * b - cc;
      if (disc < 0) return Infinity;
      const t = -b - Math.sqrt(disc);
      return t > 0 ? t : Infinity;
    };
    const eyeW = new THREE.Vector3();
    for (const d of drones) {
      if (d.dead) continue;
      if (d.kind === 'roller') {
        const t = sph(tmpC.set(d.pos.x, ROLL_R, d.pos.z), ROLL_R + 0.04);
        if (t < maxT && (!best || t < best.t)) best = { t, drone: d, crit: false, point: o.clone().addScaledVector(dir, t) };
        continue;
      }
      const tb = sph(d.pos, RADIUS);
      eyeW.copy(d.model.eyeLocal).applyEuler(d.group.rotation).add(d.pos);
      const te = sph(eyeW, d.model.eyeRadius);
      const t = Math.min(tb, te);
      if (t < maxT && (!best || t < best.t)) best = { t, drone: d, crit: te <= tb + 0.25, point: o.clone().addScaledVector(dir, t) };
    }
    return best;
  };

  api.damage = (d, amount, from) => {
    if (d.dead) return false;
    d.hp -= amount; d.flash = 0.08;
    alert(d, from);
    if (d.hp > 0) return false;
    d.dead = true; api.kills++;
    d.model.kill();
    effects.burst(d.kind === 'roller' ? d.pos.clone().setY(ROLL_R) : d.pos, 0xffa040, 70, 9);
    audio.kill(d.pos);
    d.vel.set((d.rng.sample() - 0.5) * 3, 2.5, (d.rng.sample() - 0.5) * 3);
    api.onKill && api.onKill(d);
    return true;
  };

  function fire(d, player, eye) {
    const dist = d.pos.distanceTo(eye);
    const lead = player.vel.clone().setY(0).multiplyScalar((dist / BOLT_SPEED) * 0.55);
    const err = 0.35 + dist * 0.035;
    const target = eye.clone().add(lead).add(new THREE.Vector3((d.rng.sample() - 0.5) * err, (d.rng.sample() - 0.5) * err * 0.6 - 0.15, (d.rng.sample() - 0.5) * err));
    const from = new THREE.Vector3(0, 0, -0.55).applyEuler(d.group.rotation).add(d.pos);
    const vel = target.sub(from).normalize().multiplyScalar(BOLT_SPEED);
    const mesh = new THREE.Mesh(shared.bolt, shared.boltMat);
    mesh.position.copy(from); mesh.scale.set(1, 1, 3.2); mesh.lookAt(from.clone().add(vel));
    scene.add(mesh);
    bolts.push({ mesh, pos: from, vel, life: 3, origin: d.pos.clone() });
    audio.enemyShot(d.pos);
  }

  const tmp = new THREE.Vector3();

  // A Roller: patrols like a drone but on the floor; on sight it stops and revs (WIND s), then rams in a straight line.
  function updateRoller(d, dt, player, eye, active) {
    const g = d.group;
    if (d.dead) { g.position.copy(d.pos); return; } // the split wreck stays where it stopped
    d.phase += dt; d.flash = Math.max(0, d.flash - dt); d.cooldown -= dt;
    const lure = api.lure, myEye = new THREE.Vector3(d.pos.x, 0.5, d.pos.z);
    const lureSeen = active && lure && myEye.distanceTo(lure.eye) < ROLL_SIGHT && world.los(myEye, lure.eye);
    const tPos = lureSeen ? lure.pos : player.pos;
    const flat = new THREE.Vector3(tPos.x - d.pos.x, 0, tPos.z - d.pos.z), dist = flat.length(); flat.normalize();
    const fwd = new THREE.Vector3(-Math.sin(d.yaw), 0, -Math.cos(d.yaw));
    const sees = lureSeen || (active && dist < ROLL_SIGHT && world.los(myEye, eye) && (d.state !== 'patrol' || fwd.dot(flat) > FOV_COS || dist < 6));
    if (sees) { if (d.state === 'patrol') audio.alert(d.pos); alert(d, tPos); d.seeT += dt; } else d.seeT = 0;

    let roll = 0, faceYaw = null;
    if (d.state === 'wind') { // rev in place, turning to track the target; lock on just before letting go
      d.wind -= dt; roll = 18 * dt; d.vel.set(0, 0, 0);
      if (d.wind > 0.15) d.ramDir.copy(flat);
      faceYaw = Math.atan2(-d.ramDir.x, -d.ramDir.z);
      if (d.wind <= 0) { d.state = 'ram'; d.ramLeft = RAM_MAX; d.hitDone = false; }
    } else if (d.state === 'ram') {
      const want = RAM_SPEED * dt, before = d.pos.clone();
      d.pos.addScaledVector(d.ramDir, want); world.collide(d.pos, ROLL_R + 0.05);
      const moved = Math.hypot(d.pos.x - before.x, d.pos.z - before.z);
      roll = moved; d.ramLeft -= moved; faceYaw = Math.atan2(-d.ramDir.x, -d.ramDir.z);
      // you: knocked flying, unless your feet are above it
      if (!d.hitDone && active && Math.hypot(player.pos.x - d.pos.x, player.pos.z - d.pos.z) < ROLL_R + 0.45 && player.pos.y < CLEAR) {
        d.hitDone = true;
        api.onPlayerHit && api.onPlayerHit(CFG.sentryDamage * 2, d.pos.clone());
        player.vel.x += d.ramDir.x * 9; player.vel.z += d.ramDir.z * 9; player.vel.y = 5; player.grounded = false;
        audio.thud(d.pos);
      }
      if (moved < want * 0.5) { // hit a wall: sparks, a thud, and it sits dazed for a moment
        d.state = 'stun'; d.stun = 1.1; d.cooldown = 1.4;
        effects.sparks(d.pos.clone().addScaledVector(d.ramDir, ROLL_R).setY(ROLL_R), d.ramDir.clone().negate(), 24, 0xffa040, 5);
        audio.thud(d.pos);
      } else if (d.ramLeft <= 0) { d.state = 'hunt'; d.cooldown = 1.2; }
    } else if (d.state === 'stun') {
      d.stun -= dt; if (d.stun <= 0) { d.state = 'hunt'; d.repath = 0; }
    } else {
      let goal = null, speed = ROLL_PATROL;
      if (d.state === 'hunt') {
        speed = ROLL_HUNT;
        if (sees && d.cooldown <= 0 && d.seeT > REACT) { d.state = 'wind'; d.wind = WIND; d.ramDir.copy(flat); audio.rev(d.pos); }
        else {
          if (!sees) d.lostT += dt; else d.lostT = 0;
          d.repath -= dt; if (d.repath <= 0) { routeTo(d, sees ? tPos : d.lastSeen); d.repath = 0.8; }
          goal = d.route[0];
          if (!sees && ((!goal && d.pos.distanceTo(d.lastSeen) < 2.5) || d.lostT > 9)) { d.state = 'patrol'; d.route = []; d.wait = 1.5; }
        }
      } else if (!d.route.length) {
        d.wait -= dt;
        if (d.wait <= 0) {
          const here = world.cellOf(d.pos);
          const tx = Math.max(0, Math.min(maze.width - 1, here.x + d.rng.next(7) - 3)), tz = Math.max(0, Math.min(maze.depth - 1, here.z + d.rng.next(7) - 3));
          routeTo(d, cellCenter(tx, tz)); d.wait = 1 + d.rng.sample() * 2.5;
        }
      } else goal = d.route[0];
      const want = new THREE.Vector3();
      if (goal) {
        want.copy(goal).sub(d.pos).setY(0);
        const L = want.length();
        if (L < 0.5 && d.route[0] === goal) d.route.shift();
        if (L > 0.01) want.multiplyScalar(Math.min(speed, L * 3) / L);
      }
      d.vel.lerp(want, 1 - Math.exp(-5 * dt));
      const before = d.pos.clone();
      d.pos.x += d.vel.x * dt; d.pos.z += d.vel.z * dt; world.collide(d.pos, ROLL_R + 0.1);
      roll = Math.hypot(d.pos.x - before.x, d.pos.z - before.z);
      if (d.vel.lengthSq() > 0.05) faceYaw = Math.atan2(-d.vel.x, -d.vel.z);
    }
    d.pos.y = 0;
    // it's solid: you can't walk through it, only jump over it
    if (active && player.pos.y < CLEAR) {
      const dx = player.pos.x - d.pos.x, dz = player.pos.z - d.pos.z, dd = Math.hypot(dx, dz), min = ROLL_R + 0.4;
      if (dd < min && dd > 0.001) { player.pos.x = d.pos.x + (dx / dd) * min; player.pos.z = d.pos.z + (dz / dd) * min; world.collide(player.pos, 0.4); }
    }
    if (faceYaw != null) {
      const dy = ((faceYaw - d.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      d.yaw += dy * (1 - Math.exp(-(d.state === 'wind' ? 10 : 6) * dt));
    }
    g.position.copy(d.pos);
    g.rotation.set(0, d.yaw, d.state === 'stun' ? Math.sin(d.phase * 30) * 0.06 : 0);
    d.model.animate(dt, { mode: d.state === 'patrol' ? 'patrol' : d.state === 'ram' ? 'ram' : 'hunt', wind: d.state === 'wind' ? d.wind : 0, roll, flash: d.flash });
  }

  api.update = (dt, player, eye, active) => {
    for (const d of drones) {
      if (d.kind === 'roller') { updateRoller(d, dt, player, eye, active); continue; }
      const g = d.group;
      if (d.dead) { // wreck falls and stays
        if (!d.landed) {
          d.vel.y -= 18 * dt; d.pos.addScaledVector(d.vel, dt); g.rotation.x += dt * 3; g.rotation.z += dt * 2;
          if (d.pos.y <= REST_Y) {
            d.pos.y = REST_Y; d.vel.set(0, 0, 0); d.landed = true;
            // settle onto its flat underside: wrap the tumble to the nearest upright angle, keep a slight lean
            const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
            g.rotation.x = wrap(g.rotation.x); g.rotation.z = wrap(g.rotation.z);
            d.restX = (Math.random() - 0.5) * 0.16; d.restZ = (Math.random() - 0.5) * 0.16;
            effects.sparks(d.pos, new THREE.Vector3(0, 1, 0), 20, 0xffa040, 4);
          }
        } else {
          const k = 1 - Math.exp(-10 * dt);
          g.rotation.x += (d.restX - g.rotation.x) * k; g.rotation.z += (d.restZ - g.rotation.z) * k;
        }
        g.position.copy(d.pos); continue;
      }
      d.phase += dt;
      // who it's after: the decoy if it can see it, else you
      const lure = api.lure;
      const lureSeen = active && lure && d.pos.distanceTo(lure.eye) < SIGHT && world.los(d.pos, lure.eye);
      const tgt = lureSeen ? { pos: lure.pos, vel: lure.vel } : player, tEye = lureSeen ? lure.eye : eye;
      tmp.copy(tEye).sub(d.pos);
      const dist = tmp.length();
      const fwd = new THREE.Vector3(-Math.sin(d.yaw), 0, -Math.cos(d.yaw));
      const flat = tmp.clone().setY(0).normalize();
      const sees = lureSeen || (active && dist < SIGHT && world.los(d.pos, eye) && (d.state === 'hunt' || fwd.dot(flat) > FOV_COS || dist < 7));
      if (sees) { if (d.state !== 'hunt') audio.alert(d.pos); alert(d, tgt.pos); d.seeT += dt; } else d.seeT = 0;

      let goal = null, speed = SPEED_PATROL, face = null;
      if (d.state === 'hunt') {
        speed = SPEED_HUNT;
        if (sees) {
          face = tEye;
          if (dist > 18) { d.repath -= dt; if (d.repath <= 0) { routeTo(d, tgt.pos); d.repath = 0.6; } goal = d.route[0]; }
          else { // hold range and strafe across the corridor
            goal = d.pos.clone().add(new THREE.Vector3(-flat.z, 0, flat.x).multiplyScalar(d.strafe * 2));
            if (dist < 7) goal.addScaledVector(flat, -2);
            speed = 1.8;
            if (d.rng.sample() < dt * 0.4) d.strafe *= -1;
          }
          // attack: short charge (eye flares) then a bolt
          d.cooldown -= dt;
          if (d.charge > 0) { d.charge -= dt; if (d.charge <= 0) { fire(d, tgt, tEye); d.cooldown = 1.2 + d.rng.sample(); } }
          else if (d.cooldown <= 0 && d.seeT > REACT && dist < RANGE) { d.charge = 0.45; audio.charge(d.pos); }
        } else {
          d.charge = 0; d.lostT += dt;
          d.repath -= dt; if (d.repath <= 0) { routeTo(d, d.lastSeen); d.repath = 1; }
          goal = d.route[0];
          if (!goal && d.pos.distanceTo(d.lastSeen) < 2.5 || d.lostT > 9) { d.state = 'patrol'; d.route = []; d.wait = 1.5; }
        }
      } else { // patrol: wander to a nearby cell, pause, repeat
        if (!d.route.length) {
          d.wait -= dt;
          if (d.wait <= 0) {
            const here = world.cellOf(d.pos);
            const tx = Math.max(0, Math.min(maze.width - 1, here.x + d.rng.next(7) - 3)), tz = Math.max(0, Math.min(maze.depth - 1, here.z + d.rng.next(7) - 3));
            routeTo(d, cellCenter(tx, tz)); d.wait = 1 + d.rng.sample() * 2.5;
          }
        }
        goal = d.route[0];
      }

      // steer
      let want = new THREE.Vector3();
      if (goal) {
        want.copy(goal).sub(d.pos).setY(0);
        const L = want.length();
        if (L < 0.5 && d.route[0] === goal) d.route.shift();
        if (L > 0.01) want.multiplyScalar(Math.min(speed, L * 3) / L);
      }
      for (const o of drones) { // separation
        if (o === d || o.dead || o.kind === 'roller') continue;
        const dx = d.pos.x - o.pos.x, dz = d.pos.z - o.pos.z, dd = Math.hypot(dx, dz);
        if (dd < 2 && dd > 0.001) { want.x += (dx / dd) * (2 - dd) * 2; want.z += (dz / dd) * (2 - dd) * 2; }
      }
      d.vel.lerp(want, 1 - Math.exp(-4 * dt));
      d.pos.x += d.vel.x * dt; d.pos.z += d.vel.z * dt;
      world.collide(d.pos, RADIUS + 0.1);
      d.pos.y = HOVER + Math.sin(d.phase * 1.7) * 0.12;

      const targetYaw = face ? Math.atan2(-(face.x - d.pos.x), -(face.z - d.pos.z)) : d.vel.lengthSq() > 0.05 ? Math.atan2(-d.vel.x, -d.vel.z) : d.yaw;
      let dy = ((targetYaw - d.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      d.yaw += dy * (1 - Math.exp(-(face ? 7 : 3) * dt));
      g.position.copy(d.pos);
      g.rotation.set(face ? -Math.atan2(face.y - d.pos.y, Math.hypot(face.x - d.pos.x, face.z - d.pos.z)) * 0.6 : 0, d.yaw, -d.vel.x * 0.02);
      d.flash = Math.max(0, d.flash - dt);
      const fv = new THREE.Vector3(-Math.sin(d.yaw), 0, -Math.cos(d.yaw));
      d.model.animate(dt, { mode: d.state, charge: d.charge, speed: Math.hypot(d.vel.x, d.vel.z), fwdSpeed: d.vel.x * fv.x + d.vel.z * fv.z, flash: d.flash });
    }

    // solid to each other: steering only nudges them apart, so two meeting head-on in a corridor (or crossing
    // routes) would slide through each other. Push any overlapping pair apart, then the walls get the last word.
    // Drones hover and Rollers roll on the floor, so only the same kind can touch.
    for (let i = 0; i < drones.length; i++) {
      const a = drones[i];
      if (a.dead) continue;
      for (let j = i + 1; j < drones.length; j++) {
        const b = drones[j];
        if (b.dead || a.kind !== b.kind) continue;
        const r = a.kind === 'roller' ? ROLL_R + 0.1 : RADIUS + 0.1, min = r * 2;
        let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, dd = Math.hypot(dx, dz);
        if (dd >= min) continue;
        if (dd < 0.001) { dx = Math.cos(i + j); dz = Math.sin(i + j); dd = 1; } // exactly stacked: any way out
        const push = (min - dd) / 2, nx = dx / dd, nz = dz / dd;
        a.pos.x -= nx * push; a.pos.z -= nz * push; b.pos.x += nx * push; b.pos.z += nz * push;
        world.collide(a.pos, r); world.collide(b.pos, r);
        a.group.position.x = a.pos.x; a.group.position.z = a.pos.z; b.group.position.x = b.pos.x; b.group.position.z = b.pos.z;
        // stuck nose to nose on patrol: the later one turns round and picks somewhere else to go
        b.blockT = (b.blockT || 0) + dt;
        if (b.blockT > 1 && b.state === 'patrol') { b.route = []; b.wait = 0.2; b.blockT = 0; }
      }
    }
    for (const d of drones) if (d.blockT) d.blockT = Math.max(0, d.blockT - dt * 0.5);

    // bolts
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      const step = b.vel.clone().multiplyScalar(dt);
      const n = Math.max(1, Math.ceil(step.length() / 0.3));
      let gone = false;
      for (let s = 0; s < n && !gone; s++) {
        b.pos.addScaledVector(step, 1 / n);
        // player capsule: segment from feet+0.2 to eye
        const py = Math.max(player.pos.y + 0.2, Math.min(eye.y, b.pos.y));
        if (active && Math.hypot(b.pos.x - player.pos.x, b.pos.y - py, b.pos.z - player.pos.z) < 0.5) {
          api.onPlayerHit && api.onPlayerHit(CFG.sentryDamage, b.origin); gone = true;
        } else if (world.solidAt(b.pos)) {
          effects.sparks(b.pos, b.vel.clone().normalize().negate(), 14, 0xff7a3a, 4); gone = true;
        }
      }
      b.life -= dt;
      if (gone || b.life <= 0) { scene.remove(b.mesh); bolts.splice(i, 1); continue; }
      b.mesh.position.copy(b.pos);
    }
  };

  spawn();
  api.reset = spawn;
  return api;
}
