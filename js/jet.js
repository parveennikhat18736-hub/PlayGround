import * as THREE from '../vendor/three.module.min.js';
import { ModelKit, instantiate, glowTexture } from './utils.js';

function signedArea2D(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

// Thin prism from a polygon in the XZ plane, extruded along Y.
function prismXZ(points, thickness) {
  let pts = points.slice();
  if (signedArea2D(pts) < 0) pts.reverse();
  const h = thickness / 2;
  const pos = [], idx = [];
  const n = pts.length;
  // top (+Y) and bottom (-Y)
  for (const [x, z] of pts) pos.push(x, h, z);
  for (const [x, z] of pts) pos.push(x, -h, z);
  for (let i = 1; i < n - 1; i++) {
    idx.push(0, i, i + 1);                 // top
    idx.push(n, n + i + 1, n + i);         // bottom
  }
  // sides
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = i, b = j, c = j + n, d = i + n;
    idx.push(a, c, b, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Thin prism from a polygon in the ZY plane, extruded along X.
function prismZY(points, thickness) {
  let pts = points.slice();
  // For the +X face fan to look outward, order must be negative in (z, y).
  if (signedArea2D(pts) > 0) pts.reverse();
  const h = thickness / 2;
  const pos = [], idx = [];
  const n = pts.length;
  for (const [z, y] of pts) pos.push(h, y, z);
  for (const [z, y] of pts) pos.push(-h, y, z);
  for (let i = 1; i < n - 1; i++) {
    idx.push(0, i, i + 1);
    idx.push(n, n + i + 1, n + i);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = i, b = j, c = j + n, d = i + n;
    idx.push(a, c, b, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createJet(scene) {
  const mats = {
    body: new THREE.MeshStandardMaterial({ color: 0x2a3a52, roughness: 0.38, metalness: 0.72, flatShading: true, side: THREE.DoubleSide }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xa7b8ca, roughness: 0.4, metalness: 0.65, flatShading: true, side: THREE.DoubleSide }),
    dark: new THREE.MeshStandardMaterial({ color: 0x0c131e, roughness: 0.55, metalness: 0.6, flatShading: true, side: THREE.DoubleSide }),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x3d444f, roughness: 0.35, metalness: 0.9, flatShading: true, side: THREE.DoubleSide }),
    accent: new THREE.MeshBasicMaterial({ color: 0xff7a35, toneMapped: false }),
    cyan: new THREE.MeshBasicMaterial({ color: 0x62e6ff, toneMapped: false }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0b2234, roughness: 0.08, metalness: 0.92, emissive: 0x0c4d6a, emissiveIntensity: 0.8, flatShading: true, transparent: true, opacity: 0.94, side: THREE.DoubleSide }),
    burner: new THREE.MeshBasicMaterial({ color: 0x7ee6ff, toneMapped: false }),
  };

  const kit = new ModelKit();

  // Fuselage and nose.
  kit.sphere('body', 2.15, 0, 0, -0.6, 0.86, 0.78, 4.75);
  kit.cone('body', 1.62, 6.8, 0, -0.02, 8.9, Math.PI / 2, 0, 0, 12);
  kit.cone('dark', 0.62, 1.5, 0, -0.02, 12.4, Math.PI / 2, 0, 0, 8);
  kit.sphere('stripe', 0.45, 0, -0.02, 12.7, 1, 1, 1.2);
  // Dorsal spine and livery.
  kit.box('body', 1.45, 0.62, 8.2, 0, 1.38, -2.2);
  kit.box('stripe', 0.2, 0.08, 5.4, 0.52, 1.73, -1.8);
  kit.box('stripe', 0.2, 0.08, 5.4, -0.52, 1.73, -1.8);
  kit.box('accent', 2.3, 0.1, 0.42, 0, 1.7, -4.4);
  // Cockpit canopy.
  kit.sphere('glass', 1.12, 0, 1.26, 4.5, 1.0, 0.72, 2.85);
  kit.sphere('dark', 0.7, 0, 1.72, 3.15, 0.68, 0.32, 1.25);

  // Air intakes.
  for (const sx of [-1, 1]) {
    kit.box('body', 1.15, 1.5, 5.4, sx * 1.95, -0.22, 1.9, 0, 0, 0);
    kit.box('dark', 1.02, 1.3, 0.8, sx * 1.95, -0.22, 4.62);
    kit.box('stripe', 0.11, 1.38, 4.6, sx * 2.54, -0.2, 1.8);
    // Shoulder strakes leading to the wing roots.
    kit.add('body', prismXZ([[sx * 1.7, 5.8], [sx * 3.0, 3.6], [sx * 3.0, 2.2], [sx * 1.7, 2.4]], 0.22));
  }

  // Main wings (swept delta with clipped tips).
  kit.add('body', prismXZ([[1.55, 3.8], [7.35, -3.4], [7.35, -5.25], [2.0, -6.25]], 0.3));
  kit.add('body', prismXZ([[-1.55, 3.8], [-7.35, -3.4], [-7.35, -5.25], [-2.0, -6.25]], 0.3));
  // Light leading-edge strips.
  kit.add('stripe', prismXZ([[1.65, 3.82], [7.28, -3.28], [7.15, -3.55], [1.85, 3.4]], 0.34));
  kit.add('stripe', prismXZ([[-1.65, 3.82], [-7.28, -3.28], [-7.15, -3.55], [-1.85, 3.4]], 0.34));
  // Wingtip rails + orange caps.
  for (const sx of [-1, 1]) {
    kit.box('stripe', 0.26, 0.26, 2.7, sx * 7.36, -0.04, -4.3);
    kit.box('accent', 0.3, 0.3, 0.5, sx * 7.36, -0.04, -5.6);
    // Underwing missiles.
    kit.cyl('stripe', 0.24, 0.24, 4.4, sx * 4.9, -0.36, -1.9, Math.PI / 2, 0, 0, 8);
    kit.cone('stripe', 0.24, 0.95, sx * 4.9, -0.36, 0.75, Math.PI / 2, 0, 0, 8);
    kit.box('dark', 0.08, 0.9, 0.7, sx * 4.9, -0.36, -3.8);
    kit.box('accent', 0.27, 0.27, 0.35, sx * 4.9, -0.36, 0.25);
  }

  // Twin canted tail fins.
  for (const sx of [-1, 1]) {
    const fin = new THREE.Group();
    const geo = prismZY([[1.2, 0], [-2.6, 3.45], [-4.0, 3.45], [-3.35, 0]], 0.2);
    fin.add(new THREE.Mesh(geo.toNonIndexed(), mats.body));
    const tip = new THREE.Mesh(prismZY([[-2.25, 3.05], [-3.7, 3.05], [-3.8, 3.48], [-2.55, 3.48]], 0.24).toNonIndexed(), mats.accent);
    fin.add(tip);
    fin.position.set(sx * 1.78, 1.15, -6.4);
    fin.rotation.z = -sx * 0.3;
    const merged = new THREE.Group();
    merged.userData.fin = true;
    // Bake the transform into the kit so it merges with the rest.
    fin.updateMatrix();
    geo.applyMatrix4(fin.matrix);
    tip.geometry.applyMatrix4(fin.matrix);
    kit.add('body', geo);
    kit.add('accent', tip.geometry);
  }

  // Horizontal stabilators.
  kit.add('body', prismXZ([[1.9, -6.6], [4.9, -8.6], [4.9, -9.7], [2.1, -9.5]], 0.23));
  kit.add('body', prismXZ([[-1.9, -6.6], [-4.9, -8.6], [-4.9, -9.7], [-2.1, -9.5]], 0.23));
  kit.add('accent', prismXZ([[4.35, -8.25], [4.95, -8.62], [4.95, -9.72], [4.5, -9.6]], 0.26));
  kit.add('accent', prismXZ([[-4.35, -8.25], [-4.95, -8.62], [-4.95, -9.72], [-4.5, -9.6]], 0.26));

  // Engine nacelles and nozzles.
  for (const sx of [-1, 1]) {
    kit.cyl('body', 1.05, 1.05, 4.6, sx * 1.05, -0.05, -7.2, Math.PI / 2, 0, 0, 12);
    kit.cyl('nozzle', 0.94, 1.05, 2.4, sx * 1.05, -0.05, -10.25, Math.PI / 2, 0, 0, 12);
    kit.cyl('dark', 0.8, 0.8, 0.5, sx * 1.05, -0.05, -11.35, Math.PI / 2, 0, 0, 12);
    kit.cyl('burner', 0.68, 0.68, 0.3, sx * 1.05, -0.05, -11.48, Math.PI / 2, 0, 0, 12);
    // Ventral fins under the nozzles.
    kit.add('dark', prismXZ([[sx * 2.0, -8.3], [sx * 2.75, -9.5], [sx * 2.1, -9.8], [sx * 1.7, -9.0]], 0.16));
  }
  // Belly pod / sensor.
  kit.sphere('dark', 0.55, 0, -1.45, 1.9, 0.8, 0.65, 2.0);

  const group = new THREE.Group();
  group.name = 'player-jet';
  const staticMesh = instantiate(kit.finalize(), mats);
  group.add(staticMesh);

  // Animated afterburner flames and glow sprites (separate so we can throttle them).
  const flames = [];
  const glows = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x66d8ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const flameMatCore = new THREE.MeshBasicMaterial({ color: 0xffe0a8, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  for (const sx of [-1, 1]) {
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.72, 5.6, 10, 1, true), flameMat);
    outer.rotation.x = -Math.PI / 2;   // cone tip points backward (-Z)
    outer.position.set(sx * 1.05, -0.05, -14.0);
    outer.renderOrder = 4;
    group.add(outer);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.42, 3.6, 8, 1, true), flameMatCore);
    inner.rotation.x = -Math.PI / 2;
    inner.position.set(sx * 1.05, -0.05, -13.0);
    inner.renderOrder = 5;
    group.add(inner);
    flames.push({ outer, inner });
    for (const [matColor, scale, z] of [[0x6fdcff, 3.6, -11.3], [0xffb15e, 2.3, -11.1]]) {
      const sm = new THREE.SpriteMaterial({ map: glowTexture(), color: matColor, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const sp = new THREE.Sprite(sm);
      sp.scale.set(scale, scale, 1);
      sp.position.set(sx * 1.05, -0.05, z);
      group.add(sp);
      glows.push(sp);
    }
  }

  const muzzleL = new THREE.Vector3(-2.8, -0.28, 2.8);
  const muzzleR = new THREE.Vector3(2.8, -0.28, 2.8);
  const hardpointL = new THREE.Vector3(-4.6, -0.55, 0.2);
  const hardpointR = new THREE.Vector3(4.6, -0.55, 0.2);

  function updateFlames(dt, time, throttle, boost, alive) {
    const b = alive ? boost : 0;
    const flick = 0.88 + Math.sin(time * 47.0) * 0.08 + Math.sin(time * 71.0 + 1.3) * 0.05;
    for (let i = 0; i < flames.length; i++) {
      const f = flames[i];
      const len = (0.75 + 0.25 * throttle + b * 0.7) * flick;
      f.outer.scale.set(1 + b * 0.22, len, 1 + b * 0.22);
      f.inner.scale.set(1 + b * 0.18, len * (0.9 + 0.15 * throttle), 1 + b * 0.18);
      f.outer.material.opacity = alive ? 0.55 + 0.3 * throttle + b * 0.15 : 0;
      f.inner.material.opacity = alive ? 0.65 + 0.3 * throttle + b * 0.1 : 0;
    }
    for (let i = 0; i < glows.length; i++) {
      const g = glows[i];
      const base = i % 2 === 0 ? 3.2 + b * 2.4 : 2.2 + b * 1.5;
      const s = base * (0.92 + 0.08 * Math.sin(time * 53 + i));
      g.scale.set(s, s, 1);
      g.material.opacity = alive ? (i % 2 === 0 ? 0.62 + b * 0.3 : 0.5 + b * 0.3) : 0;
    }
  }

  return { group, updateFlames, muzzleL, muzzleR, hardpointL, hardpointR, mats };
}
