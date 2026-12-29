import * as THREE from '../vendor/three.module.min.js';
import { glowTexture, clamp, lerp } from './utils.js';

// ---------------------------------------------------------------------------
// GPU point-sprite particle system (CPU simulated, pooled)
// ---------------------------------------------------------------------------
class ParticleSystem {
  constructor(scene, { max = 1000, additive = true, renderOrder = 5 } = {}) {
    this.max = max;
    this.items = [];
    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 4);
    this.sizes = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 4));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 700 } },
      vertexShader: /* glsl */ `
        attribute vec4 aColor;
        attribute float aSize;
        uniform float uScale;
        varying vec4 vColor;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * uScale / max(-mv.z, 1.0), 1.0, 460.0);
          vColor = aColor;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.08, d) * vColor.a;
          gl_FragColor = vec4(vColor.rgb, a);
          #include <colorspace_fragment>
        }
      `,
    });
    this.material = mat;
    this.geometry = geo;
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
    scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, color, alpha = 1, gravity = 0, drag = 0, fadePow = 1) {
    if (this.items.length >= this.max) {
      // Recycle the oldest particle to keep bursts working under pressure.
      this.items.shift();
    }
    this.items.push({
      x, y, z, vx, vy, vz, life, maxLife: life, s0, s1,
      r: color.r, g: color.g, b: color.b, alpha, gravity, drag, fadePow,
    });
  }
  update(dt) {
    const items = this.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      p.life -= dt;
      if (p.life <= 0) {
        items[i] = items[items.length - 1];
        items.pop();
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy = p.vy * k - p.gravity * dt; p.vz *= k;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    const n = items.length;
    for (let i = 0; i < n; i++) {
      const p = items[i];
      const t = clamp(p.life / p.maxLife, 0, 1);
      const a = p.alpha * Math.pow(t, p.fadePow);
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 4] = p.r;
      this.colors[i * 4 + 1] = p.g;
      this.colors[i * 4 + 2] = p.b;
      this.colors[i * 4 + 3] = a;
      this.sizes[i] = p.s0 + (p.s1 - p.s0) * (1 - t);
    }
    this.geometry.setDrawRange(0, n);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aColor.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
  }
  clear() { this.items.length = 0; this.geometry.setDrawRange(0, 0); }
}

// ---------------------------------------------------------------------------
// Player cannon tracers (additive line segments)
// ---------------------------------------------------------------------------
export class TracerPool {
  constructor(scene, max = 90) {
    this.max = max;
    this.tracers = [];
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 6);
    this.col = new Float32Array(max * 6);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo.setDrawRange(0, 0);
    this.head = new THREE.Color('#fff2b0');
    this.tail = new THREE.Color('#ff8a2a');
    this.lines = new THREE.LineSegments(this.geo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false,
    }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 7;
    scene.add(this.lines);
  }
  add(t) {
    if (this.tracers.length >= this.max) this.tracers.shift();
    this.tracers.push(t);
  }
  update(dt) {
    const arr = this.tracers;
    for (let i = arr.length - 1; i >= 0; i--) {
      const t = arr[i];
      t.px = t.x; t.py = t.y; t.pz = t.z;
      t.x += t.vx * dt; t.y += t.vy * dt; t.z += t.vz * dt;
      t.life -= dt;
      if (t.life <= 0) arr.splice(i, 1);
    }
    for (let i = 0; i < arr.length; i++) {
      const t = arr[i];
      const bx = t.x - t.vx * 0.036, by = t.y - t.vy * 0.036, bz = t.z - t.vz * 0.036;
      this.pos[i * 6] = t.x; this.pos[i * 6 + 1] = t.y; this.pos[i * 6 + 2] = t.z;
      this.pos[i * 6 + 3] = bx; this.pos[i * 6 + 4] = by; this.pos[i * 6 + 5] = bz;
      this.col[i * 6] = this.head.r; this.col[i * 6 + 1] = this.head.g; this.col[i * 6 + 2] = this.head.b;
      this.col[i * 6 + 3] = this.tail.r; this.col[i * 6 + 4] = this.tail.g; this.col[i * 6 + 5] = this.tail.b;
    }
    this.geo.setDrawRange(0, arr.length * 2);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
  clear() { this.tracers.length = 0; this.geo.setDrawRange(0, 0); }
}

// ---------------------------------------------------------------------------
// Enemy flak shells: glowing points with tracer tails
// ---------------------------------------------------------------------------
export class EnemyShotPool {
  constructor(scene, max = 170) {
    this.max = max;
    this.items = [];
    this.pGeo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(max * 3);
    this.pCol = new Float32Array(max * 3);
    this.pGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    this.pGeo.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    this.pGeo.setDrawRange(0, 0);
    this.points = new THREE.Points(this.pGeo, new THREE.PointsMaterial({
      size: 6.0, map: glowTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, vertexColors: true, sizeAttenuation: true, toneMapped: false, opacity: 0.95,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    scene.add(this.points);

    this.lGeo = new THREE.BufferGeometry();
    this.lPos = new Float32Array(max * 6);
    this.lCol = new Float32Array(max * 6);
    this.lGeo.setAttribute('position', new THREE.BufferAttribute(this.lPos, 3));
    this.lGeo.setAttribute('color', new THREE.BufferAttribute(this.lCol, 3));
    this.lGeo.setDrawRange(0, 0);
    this.lines = new THREE.LineSegments(this.lGeo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false,
    }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 7;
    scene.add(this.lines);

    this.cHead = new THREE.Color('#fff0c0');
    this.cHeadR = new THREE.Color('#ffd28a');
    this.cTail = new THREE.Color('#ff3b0a');
  }
  add(shot) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push(shot);
  }
  sync() {
    const n = this.items.length;
    for (let i = 0; i < n; i++) {
      const s = this.items[i];
      this.pPos[i * 3] = s.x; this.pPos[i * 3 + 1] = s.y; this.pPos[i * 3 + 2] = s.z;
      this.pCol[i * 3] = s.cr; this.pCol[i * 3 + 1] = s.cg; this.pCol[i * 3 + 2] = s.cb;
      const tailFactor = s.carrier ? 0.13 : 0.1;
      this.lPos[i * 6] = s.x; this.lPos[i * 6 + 1] = s.y; this.lPos[i * 6 + 2] = s.z;
      this.lPos[i * 6 + 3] = s.x - s.vx * tailFactor;
      this.lPos[i * 6 + 4] = s.y - s.vy * tailFactor;
      this.lPos[i * 6 + 5] = s.z - s.vz * tailFactor;
      const h = s.carrier ? this.cHeadR : this.cHead;
      this.lCol[i * 6] = h.r; this.lCol[i * 6 + 1] = h.g; this.lCol[i * 6 + 2] = h.b;
      this.lCol[i * 6 + 3] = this.cTail.r; this.lCol[i * 6 + 4] = this.cTail.g; this.lCol[i * 6 + 5] = this.cTail.b;
    }
    this.pGeo.setDrawRange(0, n);
    this.lGeo.setDrawRange(0, n * 2);
    this.pGeo.attributes.position.needsUpdate = true;
    this.pGeo.attributes.color.needsUpdate = true;
    this.lGeo.attributes.position.needsUpdate = true;
    this.lGeo.attributes.color.needsUpdate = true;
  }
  clear() { this.items.length = 0; this.pGeo.setDrawRange(0, 0); this.lGeo.setDrawRange(0, 0); }
}

// ---------------------------------------------------------------------------
// FX facade: explosions, sparks, smoke, flak, water splashes
// ---------------------------------------------------------------------------
export function createEffects(scene) {
  const fire = new ParticleSystem(scene, { max: 1400, additive: true, renderOrder: 9 });
  const smoke = new ParticleSystem(scene, { max: 750, additive: false, renderOrder: 8 });

  const C = {
    white: new THREE.Color('#fff6dd'),
    pale: new THREE.Color('#ffd27d'),
    yellow: new THREE.Color('#ffb13d'),
    orange: new THREE.Color('#ff6a1f'),
    red: new THREE.Color('#ff3412'),
    ember: new THREE.Color('#d42a10'),
    smokeA: new THREE.Color('#232830'),
    smokeB: new THREE.Color('#3a3f47'),
    smokeC: new THREE.Color('#14181e'),
    waterA: new THREE.Color('#c7ecff'),
    waterB: new THREE.Color('#6aa8c8'),
    waterC: new THREE.Color('#e9f7ff'),
    cyan: new THREE.Color('#72e9ff'),
  };
  const rnd = Math.random;
  const spread = (a, b) => a + rnd() * (b - a);

  function explosion(pos, scale = 1, opts = {}) {
    // Core flash
    fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.16, 36 * scale, 90 * scale, C.white, 0.95, 0, 0, 0.6);
    fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.24, 20 * scale, 62 * scale, C.yellow, 0.8, 0, 0, 0.8);
    // Sparks
    const nSpark = Math.round(46 * Math.min(scale, 2.2));
    for (let i = 0; i < nSpark; i++) {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(2 * rnd() - 1);
      const sp = spread(12, 54) * Math.sqrt(scale) * (rnd() < 0.3 ? 1.45 : 1);
      const ux = Math.sin(phi) * Math.cos(theta), uy = Math.cos(phi) * 0.85 + 0.25, uz = Math.sin(phi) * Math.sin(theta);
      const col = [C.white, C.pale, C.yellow, C.orange, C.red][Math.floor(rnd() * 5)];
      const ox = (rnd() - 0.5) * 8 * scale, oy = (rnd() - 0.5) * 5 * scale, oz = (rnd() - 0.5) * 10 * scale;
      fire.emit(pos.x + ox, pos.y + oy, pos.z + oz, ux * sp, uy * sp + 5, uz * sp,
        spread(0.35, 1.15), spread(3.0, 7.5) * Math.min(scale, 1.8), 0.6, col, 1.0, 7.5, 1.15, 1.1);
    }
    // Fireball clouds
    const nFire = Math.round(15 * Math.min(scale, 2.4));
    for (let i = 0; i < nFire; i++) {
      const theta = rnd() * Math.PI * 2;
      const sp = spread(2, 13) * scale;
      const col = rnd() < 0.35 ? C.yellow : rnd() < 0.7 ? C.orange : C.red;
      fire.emit(pos.x + (rnd() - 0.5) * 8 * scale, pos.y + rnd() * 6 * scale, pos.z + (rnd() - 0.5) * 12 * scale,
        Math.cos(theta) * sp, spread(1, 9) * scale, Math.sin(theta) * sp,
        spread(0.45, 1.0), spread(12, 24) * scale, spread(30, 48) * scale, col, 0.72, -1.5, 2.2, 0.9);
    }
    // Smoke column
    const nSmoke = Math.round(17 * Math.min(scale, 2.2));
    for (let i = 0; i < nSmoke; i++) {
      const theta = rnd() * Math.PI * 2;
      const sp = spread(1.5, 10) * scale;
      const col = [C.smokeA, C.smokeB, C.smokeC][Math.floor(rnd() * 3)];
      smoke.emit(pos.x + (rnd() - 0.5) * 12 * scale, pos.y + rnd() * 9 * scale, pos.z + (rnd() - 0.5) * 16 * scale,
        Math.cos(theta) * sp, spread(3, 14) * scale, Math.sin(theta) * sp,
        spread(1.5, 3.6), spread(12, 24) * scale, spread(34, 60) * scale, col, 0.62, -2.8, 1.25, 1.15);
    }
    if (opts.water) {
      for (let i = 0; i < 16 * Math.min(scale, 2); i++) {
        const theta = rnd() * Math.PI * 2, sp = spread(4, 24) * scale;
        smoke.emit(pos.x, 1, pos.z, Math.cos(theta) * sp, spread(8, 34) * scale, Math.sin(theta) * sp,
          spread(0.7, 1.8), spread(4, 9) * scale, spread(12, 22) * scale, rnd() < 0.55 ? C.waterA : C.waterC, 0.7, 16, 0.6, 1.0);
      }
    }
  }

  function hitSpark(pos) {
    fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.1, 4, 11, C.white, 0.9, 0, 0, 0.6);
    for (let i = 0; i < 6; i++) {
      const theta = rnd() * Math.PI * 2, phi = Math.acos(2 * rnd() - 1), sp = spread(8, 28);
      fire.emit(pos.x, pos.y, pos.z, Math.sin(phi) * Math.cos(theta) * sp, Math.cos(phi) * sp + 6, Math.sin(phi) * Math.sin(theta) * sp,
        spread(0.18, 0.42), spread(2.2, 4.8), 0.4, rnd() < 0.5 ? C.yellow : C.orange, 1, 10, 1.2, 1);
    }
    smoke.emit(pos.x, pos.y, pos.z, 0, 4, 0, 0.7, 4, 13, C.smokeB, 0.32, -1, 1.2, 1.1);
  }

  function flak(pos) {
    fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.12, 8, 24, C.pale, 0.85, 0, 0, 0.6);
    for (let i = 0; i < 9; i++) {
      const theta = rnd() * Math.PI * 2, sp = spread(7, 24);
      fire.emit(pos.x, pos.y, pos.z, Math.cos(theta) * sp, spread(-4, 10), Math.sin(theta) * sp,
        spread(0.22, 0.5), 3.4, 0.5, rnd() < 0.6 ? C.orange : C.red, 0.95, 6, 1.5, 1);
    }
    smoke.emit(pos.x, pos.y, pos.z, 0, 2.5, 0, 1.5, 7, 26, C.smokeB, 0.48, -0.8, 0.9, 1.2);
    smoke.emit(pos.x + 2, pos.y, pos.z - 1, 1, 2, 0, 1.7, 6, 22, C.smokeC, 0.4, -0.8, 0.9, 1.2);
  }

  function smokePuff(pos, vx = 0, vy = 2, vz = 0, scale = 1) {
    smoke.emit(pos.x, pos.y, pos.z, vx + spread(-1, 1), vy + spread(0, 2), vz + spread(-1, 1),
      spread(0.5, 1.0) * scale, 2.4 * scale, 8 * scale, C.smokeB, 0.42, -0.5, 1.4, 1.0);
  }

  function firePuff(pos, vx = 0, vy = 2, vz = 0, scale = 1) {
    fire.emit(pos.x, pos.y, pos.z, vx + spread(-3, 3), vy + spread(1, 5), vz + spread(-3, 3),
      spread(0.25, 0.5), 3.5 * scale, 8.5 * scale, rnd() < 0.5 ? C.orange : C.yellow, 0.85, -1.5, 1.8, 1.0);
  }

  function burnPuff(pos, scale = 1) {
    smoke.emit(pos.x + spread(-5, 5) * scale, pos.y, pos.z + spread(-9, 9) * scale,
      spread(-2, 2), spread(5, 12) * scale, spread(-2, 2),
      spread(1.8, 3.2), 9 * scale, 40 * scale, rnd() < 0.5 ? C.smokeA : C.smokeC, 0.6, -2.6, 0.7, 1.0);
    if (rnd() < 0.6) fire.emit(pos.x + spread(-5, 5) * scale, pos.y + 2, pos.z + spread(-9, 9) * scale,
      spread(-3, 3), spread(3, 9) * scale, spread(-3, 3), spread(0.3, 0.7), 4 * scale, 11 * scale,
      rnd() < 0.5 ? C.orange : C.yellow, 0.85, -1, 1.8, 0.9);
  }

  function missileTrail(pos, vx, vy, vz) {
    smoke.emit(pos.x, pos.y, pos.z, vx * 0.08 + spread(-1, 1), vy * 0.08 + spread(-1, 1), vz * 0.08 + spread(-1, 1),
      spread(0.55, 1.0), 2.0, 7.5, C.smokeB, 0.38, -0.5, 1.4, 1.0);
    if (rnd() < 0.5) fire.emit(pos.x, pos.y, pos.z, spread(-2, 2), spread(-2, 2), spread(-2, 2), 0.16, 2.4, 4.0, C.pale, 0.8, 0, 2, 1.0);
  }

  function clear() { fire.clear(); smoke.clear(); }

  function update(dt, camera, renderer) {
    const h = renderer.domElement.height;
    const scale = h * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
    fire.material.uniforms.uScale.value = scale;
    smoke.material.uniforms.uScale.value = scale;
    fire.update(dt);
    smoke.update(dt);
  }

  return { fire, smoke, explosion, hitSpark, flak, smokePuff, firePuff, burnPuff, missileTrail, clear, update };
}
