// Roller: the sentry family on the ground. A ball of the same cream and pale blue halves, split by the glowing
// pink seam, that rolls along the corridors. It sits low (top at 0.72 m), so a jump clears it. While it winds up
// to ram, the seam runs hot and a ring flares on the floor under it.
// Front is -Z. API: { group, radius, animate(dt, { mode, wind, roll, flash }), kill() }.
import * as THREE from 'three';

const R = 0.36;
let S = null;
function shared() {
  if (S) return S;
  S = {
    half: new THREE.SphereGeometry(R, 32, 16, 0, Math.PI),
    seam: new THREE.CylinderGeometry(R * 1.02, R * 1.02, 0.08, 40, 1, true),
    hub: new THREE.CylinderGeometry(0.11, 0.11, R * 2.08, 24),
    ring: new THREE.RingGeometry(0.42, 0.56, 48),
  };
  return S;
}

const COLOR = { patrol: new THREE.Color(1.0, 0.5, 0.66), hunt: new THREE.Color(1.0, 0.16, 0.22) };
const HOT = new THREE.Color(1, 0.9, 0.95);

export function buildRoller() {
  const s = shared();
  const root = new THREE.Group();
  const ball = new THREE.Group(); ball.position.y = R; root.add(ball);
  const cream = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.95, 0.91, 0.85, THREE.SRGBColorSpace).multiplyScalar(0.8), roughness: 0.6 });
  const blue = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.6, 0.74, 0.97, THREE.SRGBColorSpace).multiplyScalar(0.9), roughness: 0.6 });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2c2934, roughness: 0.5, metalness: 0.2 });
  // the two halves meet in a vertical seam facing sideways, so the seam reads as a tyre band as it rolls
  const a = new THREE.Mesh(s.half, cream); a.rotation.y = Math.PI / 2; a.castShadow = true;
  const b = new THREE.Mesh(s.half, blue); b.rotation.y = -Math.PI / 2; b.castShadow = true;
  const seam = new THREE.Mesh(s.seam, glow); seam.rotation.z = Math.PI / 2;
  const hub = new THREE.Mesh(s.hub, dark); hub.rotation.z = Math.PI / 2;
  ball.add(a, b, seam, hub);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
  const ring = new THREE.Mesh(s.ring, ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; root.add(ring);

  let t = Math.random() * 10, dead = false;
  const col = new THREE.Color();
  return {
    group: root, radius: R,
    animate(dt, { mode, wind, roll, flash }) {
      t += dt;
      if (dead) return;
      ball.rotation.x -= roll / R; // roll forward along -Z
      const winding = wind > 0;
      const pulse = winding ? 0.6 + 0.4 * Math.sin(t * 50) : 0.85 + 0.15 * Math.sin(t * 2.2);
      col.copy(winding ? HOT : COLOR[mode] || COLOR.patrol);
      glow.color.copy(col).multiplyScalar((winding ? 7 : mode === 'hunt' || mode === 'ram' ? 3.2 : 1.8) * pulse);
      ringMat.color.copy(col);
      ringMat.opacity = winding ? 0.5 + 0.3 * Math.sin(t * 30) : mode === 'ram' ? 0.35 : 0;
      ring.scale.setScalar(winding ? 1 + 0.15 * Math.sin(t * 20) : 1);
      const f = flash > 0 ? 0.8 : 0;
      cream.emissive.setScalar(f); blue.emissive.setScalar(f);
    },
    kill() {
      dead = true;
      glow.color.setScalar(0); ringMat.opacity = 0;
      cream.color.multiplyScalar(0.45); blue.color.multiplyScalar(0.45); cream.emissive.setScalar(0); blue.emissive.setScalar(0);
      a.position.x = 0.12; b.position.x = -0.12; a.rotation.z = 0.5; b.rotation.z = -0.4; // the halves split open
    },
  };
}
