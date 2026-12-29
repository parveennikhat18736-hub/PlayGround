import * as THREE from '../vendor/three.module.min.js';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const damp = (current, target, lambda, dt) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// -------- value noise --------
function hash2(ix, iz, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function valueNoise(x, z, seed = 0) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
export function fbm(x, z, octaves = 4, seed = 0) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// -------- canvas textures --------
export function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.anisotropy = opts.anisotropy || 4;
  tex.needsUpdate = true;
  return tex;
}

let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  _glowTex = canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  return _glowTex;
}

export function cloudTexture(seed = 1) {
  return canvasTex(256, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rng = mulberry32(seed * 7717 + 3);
    for (let i = 0; i < 26; i++) {
      const x = rng() * w * 0.76 + w * 0.12;
      const y = h * 0.5 + (rng() - 0.5) * h * 0.34;
      const r = 18 + rng() * 38;
      const g = ctx.createRadialGradient(x, y - r * 0.15, 1, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

// -------- geometry kit --------
export const UNIT = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  cyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cyl12: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  cone8: new THREE.ConeGeometry(0.5, 1, 8),
  cone12: new THREE.ConeGeometry(0.5, 1, 12),
  sphere12: new THREE.SphereGeometry(0.5, 12, 8),
  plane: new THREE.PlaneGeometry(1, 1),
  ico: new THREE.IcosahedronGeometry(0.5, 1),
};

export function mat4(px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

export class ModelKit {
  constructor() {
    this.parts = new Map();
  }
  add(key, geometry, matrix) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    // Guarantee the same attributes on every part so mergeGeometries is happy.
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(g);
    return this;
  }
  box(key, sx, sy, sz, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    return this.add(key, UNIT.box, mat4(x, y, z, rx, ry, rz, sx, sy, sz));
  }
  cyl(key, rTop, rBot, h, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 8) {
    const base = seg <= 6 ? UNIT.cyl6 : seg <= 8 ? UNIT.cyl8 : UNIT.cyl12;
    // scale radius (unit cylinder radius .5 => diameter 1) and height
    return this.add(key, base, mat4(x, y, z, rx, ry, rz, Math.max(rTop, rBot) * 2, h, Math.max(rTop, rBot) * 2));
  }
  cone(key, radius, h, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 8) {
    const base = seg <= 8 ? UNIT.cone8 : UNIT.cone12;
    return this.add(key, base, mat4(x, y, z, rx, ry, rz, radius * 2, h, radius * 2));
  }
  sphere(key, radius, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
    return this.add(key, UNIT.sphere12, mat4(x, y, z, 0, 0, 0, radius * 2 * sx, radius * 2 * sy, radius * 2 * sz));
  }
  finalize() {
    const out = [];
    for (const [key, geos] of this.parts) {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) geos.forEach((g) => g.dispose());
      merged.computeBoundingSphere();
      out.push({ key, geometry: merged });
    }
    this.parts.clear();
    return out;
  }
}

export function instantiate(parts, materials) {
  const group = new THREE.Group();
  for (const p of parts) {
    const mat = materials[p.key];
    if (!mat) continue;
    const mesh = new THREE.Mesh(p.geometry, mat);
    mesh.name = p.key;
    mesh.frustumCulled = true;
    group.add(mesh);
  }
  return group;
}

export function circleTextTexture(opts) {
  const { line1 = '', line2 = '', color = '#4fe7ff', bg = 'rgba(5,14,28,0.72)' } = opts;
  return canvasTex(512, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    roundRect(ctx, 8, 8, w - 16, h - 16, 26);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    roundRect(ctx, 8, 8, w - 16, h - 16, 26);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 96px "Barlow Condensed", sans-serif';
    ctx.fillText(line1, w / 2, h * 0.4);
    ctx.font = '600 46px "Rajdhani", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(line2, w / 2, h * 0.72);
  });
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
