import * as THREE from '../vendor/three.module.min.js';
import {
  canvasTex, glowTexture, cloudTexture, mulberry32, fbm, valueNoise, smoothstep, lerp, clamp,
  roundRect, circleTextTexture,
} from './utils.js';

export const COURSE_LENGTH = 2000;
export const MOUNTAIN_END = 650;
export const CITY_START = 652;
export const CITY_END = 1250;
export const FLEET_START = 1310;
export const FLEET_GATE = 2010;
export const CROSS_STREETS = Array.from({ length: 11 }, (_, i) => 680 + i * 52);

export function riverCenter(s) {
  return Math.sin(s * 0.0125) * 10 + Math.sin(s * 0.031 + 1.2) * 4;
}

// Height of the natural terrain (city sits on a flat coastal plain).
export function terrainHeightAt(x, z) {
  const s = -z;
  if (s >= 1250) {
    return lerp(0.12, -8.5, smoothstep(1250, 1345, s));
  }
  if (s >= 668) return 0.08;
  // City fades out between 545m and 668m.
  const fade = s > 545 ? smoothstep(545, 668, s) : 0;
  const river = riverCenter(s);
  const lateral = Math.abs(x - river * 0.55);
  const corridor = smoothstep(11, 165, lateral);
  const warpedX = x * 0.0059;
  const warpedZ = z * 0.0059;
  const ridge = fbm(warpedX + 4.7, warpedZ + 1.3, 4, 5);
  const ridge2 = fbm(warpedX * 2.1 + 13.0, warpedZ * 2.1 + 7.0, 3, 19);
  const sharp = Math.pow(clamp(ridge * 0.72 + ridge2 * 0.38, 0, 1), 1.65);
  const detail = fbm(x * 0.021 + 1.3, z * 0.021 + 4.2, 3, 11);
  const hills = corridor * (26 + sharp * 285 + detail * 36 * corridor);
  const mountain = -4.4 + hills;
  let h = lerp(mountain, 0.08, fade);
  // Gentle roll at the edge of the valley floor behind the start line.
  if (s < -40) h += smoothstep(-40, -190, s) * 26;
  return h;
}

export function collisionHeightAt(x, z) {
  const s = -z;
  if (s >= CITY_START && s <= CITY_END) return 0.45;
  return terrainHeightAt(x, z);
}

export function buildWorld(scene, renderer) {
  const fogColor = new THREE.Color('#d9a48d');
  scene.fog = new THREE.Fog(fogColor, 240, 1750);
  scene.background = fogColor;

  const sunDir = new THREE.Vector3(-0.30, 0.145, -0.943).normalize();
  const hemi = new THREE.HemisphereLight('#b8d4ff', '#253449', 1.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffd4ad', 2.35);
  sun.position.copy(sunDir).multiplyScalar(800);
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#6f9dff', 0.48);
  fill.position.set(300, 180, 260);
  scene.add(fill);

  // ------------------------------------------------------------------ SKY
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#112a5e') },
      uMid: { value: new THREE.Color('#4b7da9') },
      uHorizon: { value: new THREE.Color('#ffb581') },
      uSun: { value: new THREE.Color('#fff0cf') },
      uSunDir: { value: sunDir.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uSun; uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uMid, smoothstep(-0.01, 0.24, h));
        col = mix(col, uTop, smoothstep(0.16, 0.72, h));
        float s = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSun * (pow(s, 900.0) * 2.6 + pow(s, 46.0) * 0.55 + pow(s, 7.0) * 0.20);
        // A few thin high-altitude clouds tinted by the low sun.
        float band = sin(d.x * 19.0 + d.z * 7.0) * 0.5 + 0.5;
        float streak = smoothstep(0.72, 0.98, sin(d.x * 31.0 + d.y * 9.0) * 0.5 + 0.5) * smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.22, 0.5, h));
        col = mix(col, uSun * 1.15, streak * 0.16 * band);
        if (h < 0.0) col = mix(uHorizon, vec3(0.04, 0.07, 0.13), smoothstep(0.0, -0.22, h));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4200, 32, 18), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  // ------------------------------------------------------------------ OCEAN
  const oceanUniforms = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color('#062844') },
    uShallow: { value: new THREE.Color('#0f5d80') },
    uHorizon: { value: new THREE.Color('#e9a883') },
    uSun: { value: new THREE.Color('#ffd7a1') },
    uSunDir: { value: sunDir.clone() },
    uFog: { value: fogColor.clone() },
    uFogNear: { value: 240 },
    uFogFar: { value: 1750 },
  };
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uHorizon; uniform vec3 uSun; uniform vec3 uSunDir; uniform vec3 uFog;
      uniform float uFogNear; uniform float uFogFar;
      varying vec3 vW;
      void main() {
        vec3 toCam = cameraPosition - vW;
        float dist = length(toCam);
        vec3 V = toCam / max(dist, 0.001);
        float w1 = sin(vW.x * 0.061 + uTime * 1.05 + sin(vW.z * 0.043 + uTime * 0.45) * 1.9);
        float w2 = sin(vW.z * 0.115 - uTime * 0.72 + vW.x * 0.021);
        float w3 = sin((vW.x + vW.z) * 0.26 + uTime * 1.7);
        float wave = w1 * 0.46 + w2 * 0.36 + w3 * 0.18;
        float fade = 1.0 - smoothstep(120.0, 900.0, dist);
        float wv = wave * mix(0.45, 1.0, fade);
        vec3 col = mix(uDeep, uShallow, smoothstep(-0.65, 0.75, wv));
        vec3 N = normalize(vec3(w1 * 0.10, 1.0, w2 * 0.10));
        vec3 H = normalize(V + normalize(uSunDir));
        float spec = pow(max(dot(N, H), 0.0), 110.0);
        col += uSun * spec * 1.9;
        float glit = smoothstep(0.86, 1.0, sin(vW.x * 0.47 + sin(vW.z * 0.21 + uTime * 0.5) * 2.2)) * smoothstep(0.15, 0.8, wv);
        col += uSun * glit * 0.16 * fade;
        float crest = smoothstep(0.72, 0.95, wv) * 0.10;
        col += vec3(0.55, 0.75, 0.88) * crest;
        float fres = pow(1.0 - max(V.y, 0.0), 4.0);
        col = mix(col, uHorizon, clamp(fres * 0.62, 0.0, 0.62));
        float fog = smoothstep(uFogNear, uFogFar, dist);
        col = mix(col, uFog, fog);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(3200, 1950), oceanMat);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.set(0, 0, -2060);
  scene.add(ocean);

  // ------------------------------------------------------------------ TERRAIN
  const NX = 132, NS = 188;
  const xMin = -640, xMax = 640, sMin = -230, sMax = 1460;
  const cols = NX + 1, rows = NS + 1;
  const positions = new Float32Array(cols * rows * 3);
  const colors = new Float32Array(cols * rows * 3);
  const indices = [];
  const cSnowA = new THREE.Color('#eef4ff');
  const cSnowB = new THREE.Color('#c7d8ef');
  const cRockA = new THREE.Color('#6e7480');
  const cRockB = new THREE.Color('#4e5665');
  const cRockC = new THREE.Color('#8b857c');
  const cForestA = new THREE.Color('#24493b');
  const cForestB = new THREE.Color('#3b6147');
  const cForestC = new THREE.Color('#1a3a35');
  const cSand = new THREE.Color('#8a816c');
  const tmp = new THREE.Color();
  for (let iz = 0; iz < rows; iz++) {
    const s = lerp(sMin, sMax, iz / NS);
    const z = -s;
    for (let ix = 0; ix < cols; ix++) {
      const x = lerp(xMin, xMax, ix / NX);
      const h = terrainHeightAt(x, z);
      const idx = iz * cols + ix;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = z;
      const n1 = fbm(x * 0.017 + 2.1, z * 0.017 + 8.4, 2, 31);
      const n2 = valueNoise(x * 0.07, z * 0.07, 43);
      const snowLine = 102 + (n1 - 0.5) * 44;
      if (h > snowLine) {
        tmp.copy(cSnowB).lerp(cSnowA, clamp((h - snowLine) / 90 + n2 * 0.25, 0, 1));
      } else if (h > 54 + (n1 - 0.5) * 30) {
        tmp.copy(cRockA).lerp(cRockB, n1);
        if (n2 > 0.62) tmp.lerp(cRockC, (n2 - 0.62) * 1.8);
        // Light dusting near the snowline.
        tmp.lerp(cSnowA, smoothstep(snowLine - 16, snowLine, h) * 0.5);
      } else if (h > 0 && s < 665) {
        tmp.copy(cForestA).lerp(cForestB, n1 * 0.9).lerp(cForestC, n2 * 0.35);
        // Riverbank gravel.
        if (Math.abs(x - riverCenter(s) * 0.55) < 19 && h < 3) tmp.copy(cSand);
      } else {
        tmp.copy(cForestA).lerp(cSand, 0.45);
      }
      colors[idx * 3] = tmp.r;
      colors[idx * 3 + 1] = tmp.g;
      colors[idx * 3 + 2] = tmp.b;
    }
  }
  for (let iz = 0; iz < NS; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      const a = iz * cols + ix, b = a + 1, c = a + cols, d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.setIndex(indices);
  terrainGeo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, metalness: 0.0, flatShading: true,
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  scene.add(terrain);

  // ------------------------------------------------------------------ RIVER
  {
    const segs = 64;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const s = lerp(-140, 640, i / segs);
      const cx = riverCenter(s);
      const half = 7.5 + Math.sin(s * 0.03) * 2.2 + smoothstep(420, 640, s) * 9;
      pos.push(cx - half, -2.25, -s, cx + half, -2.25, -s);
      uv.push(0, i / 6, 1, i / 6);
      if (i < segs) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const riverGeo = new THREE.BufferGeometry();
    riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    riverGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    riverGeo.setIndex(idx);
    riverGeo.computeVertexNormals();
    const riverTex = canvasTex(128, 512, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, '#155d80'); g.addColorStop(0.5, '#2b97b8'); g.addColorStop(1, '#155d80');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(220,245,255,0.35)'; ctx.lineWidth = 2;
      for (let i = 0; i < 46; i++) {
        const y = (i * 47) % h; const x = (i * 31) % w;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 14, y + 5, x + 30, y + 1); ctx.stroke();
      }
    }, { repeat: [1, 1] });
    riverTex.wrapS = THREE.ClampToEdgeWrapping;
    riverTex.wrapT = THREE.RepeatWrapping;
    const riverMat = new THREE.MeshStandardMaterial({
      map: riverTex, color: 0x9fd8e8, roughness: 0.18, metalness: 0.35,
      transparent: true, opacity: 0.92, emissive: 0x0c3348, emissiveIntensity: 0.5,
    });
    const river = new THREE.Mesh(riverGeo, riverMat);
    scene.add(river);
    worldExtras.push({ riverTex });
  }

  // ------------------------------------------------------------------ TREES
  const rngTrees = mulberry32(7103);
  {
    const treeGeo = new THREE.ConeGeometry(1, 1, 6);
    treeGeo.translate(0, 0.5, 0);
    const treeMat = new THREE.MeshStandardMaterial({ color: 0x1e3f34, roughness: 1, flatShading: true });
    const count = 520;
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, count);
    const dummy = new THREE.Object3D();
    let placed = 0, guard = 0;
    while (placed < count && guard++ < 8000) {
      const s = -60 + rngTrees() * 650;
      const x = (rngTrees() * 2 - 1) * 240;
      if (Math.abs(x - riverCenter(s) * 0.55) < 18) continue;
      const h = terrainHeightAt(x, -s);
      if (h < 0.2 || h > 56) continue;
      const scale = 5 + rngTrees() * 6;
      dummy.position.set(x, h - 0.3, -s);
      dummy.rotation.set(0, rngTrees() * Math.PI, 0);
      dummy.scale.set(scale * 0.52, scale, scale * 0.52);
      dummy.updateMatrix();
      trees.setMatrixAt(placed++, dummy.matrix);
    }
    trees.count = placed;
    trees.instanceMatrix.needsUpdate = true;
    scene.add(trees);
  }

  // ------------------------------------------------------------------ CITY GROUND
  const cityTex = canvasTex(1024, 1024, (ctx, w, h) => {
    const rng = mulberry32(991);
    ctx.fillStyle = '#070d18';
    ctx.fillRect(0, 0, w, h);
    const toU = (x) => ((x + 380) / 760) * w;
    const toV = (s) => (1 - (s - CITY_START) / (CITY_END - CITY_START)) * h;
    // Blocks
    for (let i = 0; i < 11; i++) {
      for (let j = 0; j < 6; j++) {
        const x0 = toU(-380 + j * 127), x1 = toU(-380 + (j + 1) * 127);
        const y0 = toV(CROSS_STREETS[i] + 15), y1 = toV(CROSS_STREETS[i] - 15);
        const shade = 10 + Math.floor(rng() * 9);
        ctx.fillStyle = `rgb(${shade},${shade + 7},${shade + 18})`;
        ctx.fillRect(x0 + 3, y0 + 3, Math.max(0, x1 - x0 - 6), Math.max(0, y1 - y0 - 6));
        ctx.strokeStyle = 'rgba(60,210,255,0.18)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x0 + 3.5, y0 + 3.5, Math.max(0, x1 - x0 - 7), Math.max(0, y1 - y0 - 7));
      }
    }
    // Central boulevard
    const boulevard = (x, width, tint, glow) => {
      const u = toU(x), ww = (width / 760) * w;
      ctx.fillStyle = '#111a28';
      ctx.fillRect(u - ww / 2, 0, ww, h);
      ctx.strokeStyle = glow;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(u - ww / 2, 0); ctx.lineTo(u - ww / 2, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(u + ww / 2, 0); ctx.lineTo(u + ww / 2, h); ctx.stroke();
      ctx.strokeStyle = tint;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([12, 14]);
      ctx.beginPath(); ctx.moveTo(u, 0); ctx.lineTo(u, h); ctx.stroke();
      ctx.setLineDash([]);
    };
    for (const x of [-310, -228, -150, -84, 0, 84, 150, 228, 310]) {
      const main = Math.abs(x) < 10 || Math.abs(x) === 150;
      boulevard(x, main ? 26 : 12, main ? 'rgba(255,188,96,0.75)' : 'rgba(90,205,255,0.5)', main ? 'rgba(255,170,80,0.55)' : 'rgba(60,190,255,0.35)');
    }
    // Cross streets
    for (const s of CROSS_STREETS) {
      const v = toV(s);
      ctx.fillStyle = '#111a28';
      ctx.fillRect(0, v - 9, w, 18);
      ctx.strokeStyle = 'rgba(80,210,255,0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, v - 9); ctx.lineTo(w, v - 9); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, v + 9); ctx.lineTo(w, v + 9); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,190,100,0.55)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([10, 12]);
      ctx.beginPath(); ctx.moveTo(0, v); ctx.lineTo(w, v); ctx.stroke();
      ctx.setLineDash([]);
    }
    // Street lamps / sparkle
    for (let i = 0; i < 420; i++) {
      const x = rng() * w, y = rng() * h;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255,205,125,0.8)' : 'rgba(110,225,255,0.8)';
      ctx.fillRect(x, y, 1.6, 1.6);
    }
    // Coast promenade at the far (top) edge
    const gy = ctx.createLinearGradient(0, 0, 0, 30);
    gy.addColorStop(0, 'rgba(90,225,255,0.65)');
    gy.addColorStop(1, 'rgba(90,225,255,0)');
    ctx.fillStyle = gy;
    ctx.fillRect(0, 0, w, 30);
  });
  const cityGround = new THREE.Mesh(
    new THREE.PlaneGeometry(760, CITY_END - CITY_START),
    new THREE.MeshStandardMaterial({ map: cityTex, roughness: 0.62, metalness: 0.25, color: 0xb9c6d8 })
  );
  cityGround.rotation.x = -Math.PI / 2;
  cityGround.position.set(0, 0.45, -(CITY_START + CITY_END) / 2);
  scene.add(cityGround);

  // Seawall / shoreline light strip
  {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(760, 2.4, 6),
      new THREE.MeshStandardMaterial({ color: 0x4e5968, roughness: 0.8, metalness: 0.2 })
    );
    wall.position.set(0, 1.15, -CITY_END + 2);
    scene.add(wall);
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(758, 0.45, 0.45),
      new THREE.MeshBasicMaterial({ color: 0x52dcff, toneMapped: false })
    );
    strip.position.set(0, 2.55, -CITY_END + 4.5);
    scene.add(strip);
  }

  // ------------------------------------------------------------------ BUILDINGS
  const buildingColliders = [];
  const rng = mulberry32(20260214);
  const PALETTES = {
    azure: { base: '#132b44', lit: ['#7fe9ff', '#4fc3ff', '#b6f3ff', '#2c8fd6', '#ffe3a8'], prob: 0.5, seed: 11 },
    amber: { base: '#202636', lit: ['#ffd27a', '#ffb347', '#ffe9bd', '#ff9d4d', '#bfe4ff'], prob: 0.47, seed: 23 },
    pink: { base: '#21182f', lit: ['#ff4fd8', '#b28bff', '#ff8fe6', '#ffd0f5', '#6fe7ff'], prob: 0.46, seed: 37 },
    steel: { base: '#293445', lit: ['#e8f4ff', '#b9d8ff', '#ffd898', '#8fe0ff', '#ffffff'], prob: 0.38, seed: 41 },
    gold: { base: '#191b28', lit: ['#ffc45e', '#ff9f43', '#ffe2a3', '#ff6a4d', '#8cdcff'], prob: 0.4, seed: 53 },
    violet: { base: '#151b35', lit: ['#8f9cff', '#c2a4ff', '#6fd4ff', '#ff8ddb', '#f3f1ff'], prob: 0.43, seed: 67 },
  };

  function makeFacade(pal, seed) {
    const rngF = mulberry32(seed);
    const W = 256, H = 512, colsN = 8, rowsN = 32;
    const cw = W / colsN, ch = H / rowsN;
    const cColor = document.createElement('canvas'); cColor.width = W; cColor.height = H;
    const cEmis = document.createElement('canvas'); cEmis.width = W; cEmis.height = H;
    const g = cColor.getContext('2d'), e = cEmis.getContext('2d');
    g.fillStyle = pal.base; g.fillRect(0, 0, W, H);
    e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
    // subtle vertical wall panels
    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (let c = 0; c < colsN; c++) g.fillRect(c * cw, 0, 1.5, H);
    for (let r = 0; r < rowsN; r++) {
      for (let c = 0; c < colsN; c++) {
        const x = c * cw + 5, y = r * ch + 3.4, ww = cw - 10, hh = ch - 7;
        // Unlit glass
        g.fillStyle = (r + c) % 2 ? '#0c1a2a' : '#0a1624';
        g.fillRect(x, y, ww, hh);
        g.fillStyle = 'rgba(255,255,255,0.06)';
        g.fillRect(x, y, ww, 1.2);
        if (rngF() < pal.prob) {
          const col = pal.lit[Math.floor(rngF() * pal.lit.length)];
          g.fillStyle = col; g.globalAlpha = 0.78 + rngF() * 0.22; g.fillRect(x, y, ww, hh); g.globalAlpha = 1;
          e.fillStyle = col; e.globalAlpha = 0.72 + rngF() * 0.28; e.fillRect(x, y, ww, hh); e.globalAlpha = 1;
          // Blinds / interior silhouettes.
          if (rngF() < 0.35) {
            e.fillStyle = 'rgba(0,0,0,0.35)';
            e.fillRect(x, y + hh * (0.35 + rngF() * 0.3), ww, 1.2);
          }
        }
      }
    }
    const map = new THREE.CanvasTexture(cColor);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    const emissiveMap = new THREE.CanvasTexture(cEmis);
    emissiveMap.colorSpace = THREE.SRGBColorSpace; emissiveMap.anisotropy = 8;
    return new THREE.MeshStandardMaterial({
      map, emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.45,
      roughness: 0.36, metalness: 0.38,
    });
  }

  const paletteKeys = Object.keys(PALETTES);
  const facadeMats = {};
  const buckets = {};
  for (const key of paletteKeys) {
    facadeMats[key] = makeFacade(PALETTES[key], PALETTES[key].seed);
    buckets[key] = [];
  }

  const columns = [
    { x: 62, jitter: 6, wMin: 26, wMax: 38, hBase: 68, hVar: 142, skip: 0.05 },
    { x: 128, jitter: 10, wMin: 32, wMax: 48, hBase: 82, hVar: 168, skip: 0.06 },
    { x: 214, jitter: 14, wMin: 38, wMax: 56, hBase: 60, hVar: 140, skip: 0.1 },
    { x: 315, jitter: 18, wMin: 42, wMax: 64, hBase: 52, hVar: 120, skip: 0.12 },
  ];
  const innerColumns = columns.map((c) => ({ ...c }));
  for (let s = 693; s < 1236; s += 53) {
    for (const side of [-1, 1]) {
      for (let ci = 0; ci < columns.length; ci++) {
        const col = columns[ci];
        if (rng() < col.skip) continue;
        const x = side * (col.x + (rng() * 2 - 1) * col.jitter);
        const z = -(s + (rng() * 2 - 1) * 8 + (ci % 2 ? 2 : -2));
        const w = lerp(col.wMin, col.wMax, rng());
        const d = 25 + rng() * 15 + (ci === 3 ? 6 : 0);
        let h = col.hBase + Math.pow(rng(), 1.55) * col.hVar;
        if (ci <= 1 && rng() < 0.085) h += 55 + rng() * 35;
        h = Math.min(h, 268);
        // Pick a facade palette: inner towers trend azure/pink, outer ones amber/steel.
        let key;
        const r = rng();
        if (ci === 0) key = r < 0.32 ? 'azure' : r < 0.58 ? 'pink' : r < 0.8 ? 'violet' : 'gold';
        else if (ci === 1) key = r < 0.3 ? 'azure' : r < 0.52 ? 'amber' : r < 0.76 ? 'steel' : 'pink';
        else key = r < 0.3 ? 'amber' : r < 0.55 ? 'steel' : r < 0.8 ? 'gold' : 'azure';
        const b = { x, z, w, d, h, key, isInner: ci === 0, ci };
        buckets[key].push(b);
        buildings.push(b);
        buildingColliders.push({ x, z, hw: w / 2, hd: d / 2, h: h + 0.45, top: h + 0.45 });
      }
    }
  }

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();
  for (const key of paletteKeys) {
    const list = buckets[key];
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(boxGeo, facadeMats[key], list.length);
    list.forEach((b, i) => {
      dummy.position.set(b.x, b.h / 2 + 0.45, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  // Roof caps, crowns and neon accents.
  {
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1a2434, roughness: 0.55, metalness: 0.55 });
    const caps = new THREE.InstancedMesh(boxGeo, roofMat, buildings.length);
    const crowns = [], neon = [];
    const neonColors = ['#3fe6ff', '#ff4fd8', '#ffb347', '#72ffc1', '#9a8cff'];
    const neonRng = mulberry32(5150);
    buildings.forEach((b, i) => {
      dummy.position.set(b.x, b.h + 0.45 + 1.3, b.z);
      dummy.scale.set(b.w * 0.76, 2.6, b.d * 0.76);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      caps.setMatrixAt(i, dummy.matrix);
      if (b.h > 120 || neonRng() < 0.36) {
        const ch = 5 + neonRng() * 12;
        crowns.push({ x: b.x, y: b.h + 0.45 + 2.6 + ch / 2, z: b.z, sx: b.w * 0.46, sy: ch, sz: b.d * 0.46 });
      }
      // Vertical neon strips facing the flight corridor.
      if (neonRng() < 0.7) {
        const sideSign = Math.sign(b.x);
        const faceX = b.x - sideSign * (b.w / 2 + 0.35);
        const col = neonColors[Math.floor(neonRng() * neonColors.length)];
        const stripH = b.h * (0.5 + neonRng() * 0.34);
        neon.push({ x: faceX, y: 0.45 + stripH / 2 + b.h * 0.06, z: b.z + (neonRng() - 0.5) * b.d * 0.55, sx: 0.85, sy: stripH, sz: 0.85, col });
        if (neonRng() < 0.45) {
          const zOff = (b.d / 2 + 0.35) * (neonRng() < 0.5 ? -1 : 1);
          neon.push({ x: faceX + sideSign * 1.8, y: 0.45 + stripH / 2 + b.h * 0.06, z: b.z + zOff, sx: 0.85, sy: stripH * 0.82, sz: 0.85, col: neonColors[Math.floor(neonRng() * neonColors.length)] });
        }
      }
      // Roof-edge accent bar.
      if (neonRng() < 0.28) {
        const col = neonColors[Math.floor(neonRng() * neonColors.length)];
        neon.push({ x: b.x, y: b.h + 2.95, z: b.z - b.d / 2 + 0.6, sx: b.w * 0.72, sy: 0.55, sz: 0.55, col });
      }
      // Red aviation lights on tall towers.
      if (b.h > 150) {
        neon.push({ x: b.x, y: b.h + 7.8, z: b.z, sx: 1.5, sy: 1.5, sz: 1.5, col: '#ff3b4a' });
      }
    });
    caps.instanceMatrix.needsUpdate = true;
    caps.frustumCulled = false;
    scene.add(caps);

    const crownMesh = new THREE.InstancedMesh(boxGeo, roofMat.clone(), Math.max(crowns.length, 1));
    crowns.forEach((c, i) => {
      dummy.position.set(c.x, c.y, c.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(c.sx, c.sy, c.sz);
      dummy.updateMatrix(); crownMesh.setMatrixAt(i, dummy.matrix);
    });
    crownMesh.count = crowns.length;
    crownMesh.instanceMatrix.needsUpdate = true;
    crownMesh.frustumCulled = false;
    scene.add(crownMesh);

    const neonMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const neonMesh = new THREE.InstancedMesh(boxGeo, neonMat, Math.max(neon.length, 1));
    const cTmp = new THREE.Color();
    neon.forEach((n, i) => {
      dummy.position.set(n.x, n.y, n.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(n.sx, n.sy, n.sz);
      dummy.updateMatrix(); neonMesh.setMatrixAt(i, dummy.matrix);
      neonMesh.setColorAt(i, cTmp.set(n.col));
    });
    neonMesh.count = neon.length;
    neonMesh.instanceMatrix.needsUpdate = true;
    if (neonMesh.instanceColor) neonMesh.instanceColor.needsUpdate = true;
    neonMesh.frustumCulled = false;
    scene.add(neonMesh);
  }

  // ------------------------------------------------------------------ HOLO BILLBOARDS
  const billboards = [];
  function makeBillboard(title, sub, color, subColor = '#ffffff') {
    return canvasTex(512, 256, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, 'rgba(4,12,26,0.92)'); g.addColorStop(1, 'rgba(8,18,38,0.82)');
      ctx.fillStyle = g;
      roundRect(ctx, 8, 8, w - 16, h - 16, 18); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 5;
      roundRect(ctx, 8, 8, w - 16, h - 16, 18); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1.5;
      for (let y = 22; y < h - 20; y += 6) { ctx.beginPath(); ctx.moveTo(18, y); ctx.lineTo(w - 18, y); ctx.stroke(); }
      ctx.fillStyle = color;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = color; ctx.shadowBlur = 24;
      ctx.font = '800 104px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(title, w / 2, h * 0.43);
      ctx.shadowBlur = 0;
      ctx.fillStyle = subColor;
      ctx.font = '600 38px "Rajdhani", sans-serif';
      ctx.fillText(sub, w / 2, h * 0.75);
      ctx.fillStyle = color;
      ctx.fillRect(w * 0.24, h * 0.63, w * 0.52, 3);
    });
  }
  const billboardData = [
    { s: 742, side: -1, y: 86, w: 38, h: 19, title: 'NEO HARBOR', sub: 'DISTRICT 09 // WELCOME HOME', color: '#4fe7ff' },
    { s: 856, side: 1, y: 116, w: 36, h: 18, title: 'VECTOR 2K', sub: 'THE FASTEST WAY THROUGH', color: '#ff4fd8' },
    { s: 968, side: -1, y: 122, w: 34, h: 17, title: 'HYPERION', sub: 'ENERGY FOR TOMORROW', color: '#ffb347' },
    { s: 1082, side: 1, y: 82, w: 36, h: 18, title: 'SKYBREAKER', sub: 'FLIGHT ACADEMY // CLASS OF 2096', color: '#4fe7ff' },
    { s: 1172, side: -1, y: 72, w: 34, h: 17, title: 'DOCK 09', sub: 'COASTAL DEFENSE ZONE AHEAD', color: '#ff6a4d' },
  ];
  for (const b of billboardData) {
    const tex = makeBillboard(b.title, b.sub, b.color);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, toneMapped: false, depthWrite: false });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h), mat);
    const x = b.side * 37;
    panel.position.set(x, b.y, -b.s);
    panel.rotation.y = b.side < 0 ? Math.PI / 2 : -Math.PI / 2;
    scene.add(panel);
    // Backing frame so the hologram reads as a physical sign.
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.9, b.h + 2, b.w + 2), new THREE.MeshStandardMaterial({ color: 0x121b2a, roughness: 0.6, metalness: 0.6 }));
    back.position.set(x - b.side * 0.8, b.y, -b.s);
    scene.add(back);
    billboards.push({ panel, mat, phase: b.s * 0.013 });
  }

  // ------------------------------------------------------------------ TRAFFIC
  const TRAFFIC_N = 150;
  const cars = [];
  {
    const rngC = mulberry32(8812);
    for (let i = 0; i < TRAFFIC_N; i++) {
      const along = i < 72;
      const dir = rngC() < 0.5 ? 1 : -1;
      let obj;
      if (along) {
        const lanes = [-10, -5.5, 5.5, 10];
        const lane = lanes[i % lanes.length];
        obj = { along: true, x: lane, s: 660 + rngC() * 580, speed: dir * (16 + rngC() * 22), dir, color: dir > 0 ? '#ffe2ad' : '#ff4458' };
      } else {
        const st = CROSS_STREETS[i % CROSS_STREETS.length];
        obj = { along: false, x: -365 + rngC() * 730, s: st + (dir > 0 ? 5 : -5), speed: dir * (15 + rngC() * 20), dir, color: rngC() < 0.5 ? '#ffe2ad' : '#ff5a4a' };
      }
      cars.push(obj);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAFFIC_N * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAFFIC_N * 3), 3));
    const mat = new THREE.PointsMaterial({
      size: 3.4, map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexColors: true, sizeAttenuation: true, toneMapped: false, opacity: 0.95,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    scene.add(points);
    const col = new THREE.Color();
    cars.forEach((c, i) => {
      col.set(c.color);
      geo.attributes.color.setXYZ(i, col.r, col.g, col.b);
    });
    groundTraffic = { geo, points };
  }

  // ------------------------------------------------------------------ CLOUDS
  const clouds = [];
  {
    const rngCl = mulberry32(5511);
    const texs = [cloudTexture(1), cloudTexture(2), cloudTexture(3)];
    for (let i = 0; i < 22; i++) {
      const tex = texs[i % texs.length];
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.42 + rngCl() * 0.22, depthWrite: false, fog: true, color: new THREE.Color().setHSL(0.08, 0.28, 0.93) });
      const sp = new THREE.Sprite(mat);
      const s = -100 + rngCl() * 2250;
      const x = (rngCl() * 2 - 1) * 430;
      const y = 235 + rngCl() * 180;
      const sc = 170 + rngCl() * 230;
      sp.position.set(x, y, -s);
      sp.scale.set(sc, sc * 0.46, 1);
      sp.userData = { speed: 1.5 + rngCl() * 3.0, base: x };
      scene.add(sp);
      clouds.push(sp);
    }
  }

  // ------------------------------------------------------------------ FINISH GATE (2 KM)
  const gateGroup = new THREE.Group();
  gateGroup.position.set(0, 0, -FLEET_GATE);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xff5a36, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(62, 0.85, 8, 72), ringMat);
  ring.position.set(0, 88, 0);
  gateGroup.add(ring);
  const ringMat2 = ringMat.clone(); ringMat2.opacity = 0.45; ringMat2.color.set(0xffb347);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(75, 0.32, 6, 72), ringMat2);
  ring2.position.set(0, 88, 0);
  gateGroup.add(ring2);
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xff5a36, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  for (const sx of [-1, 1]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2, 180, 2), beamMat);
    beam.position.set(sx * 155, 90, 0);
    gateGroup.add(beam);
    const buoy = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 16), new THREE.MeshStandardMaterial({ color: 0x7a2b24, roughness: 0.6, metalness: 0.4, emissive: 0x55110c, emissiveIntensity: 0.8 }));
    buoy.position.set(sx * 155, 1.5, 0);
    gateGroup.add(buoy);
  }
  const gateTex = circleTextTexture({ line1: '2.0 KM', line2: 'END OF THE RUN // TURN & FIGHT', color: '#ff7a55' });
  const gateSign = new THREE.Mesh(new THREE.PlaneGeometry(78, 39), new THREE.MeshBasicMaterial({ map: gateTex, transparent: true, depthWrite: false, toneMapped: false }));
  gateSign.position.set(0, 192, 0);
  gateGroup.add(gateSign);
  scene.add(gateGroup);

  // Sector boundary pylons along the coast so the fleet zone reads clearly.
  const buoys = [];
  {
    const buoyMat = new THREE.MeshStandardMaterial({ color: 0x8a2f25, emissive: 0xff3c22, emissiveIntensity: 0.8, roughness: 0.6 });
    for (let i = 0; i < 6; i++) {
      const x = -375 + i * 150;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.2, 8, 6), buoyMat);
      b.position.set(x, 2, -FLEET_START - 12);
      scene.add(b);
      buoys.push(b);
    }
  }

  function update(dt, time, camera) {
    oceanUniforms.uTime.value = time;
    sky.position.copy(camera.position);
    // River flow
    const ex = worldExtras[0];
    if (ex && ex.riverTex) ex.riverTex.offset.y = -(time * 0.09) % 1;
    // Traffic
    const pos = groundTraffic.geo.attributes.position;
    for (let i = 0; i < TRAFFIC_N; i++) {
      const c = cars[i];
      if (c.along) {
        c.s += c.speed * dt;
        if (c.s > 1244) c.s = 660; if (c.s < 660) c.s = 1244;
        pos.setXYZ(i, c.x, 1.0, -c.s);
      } else {
        c.x += c.speed * dt;
        if (c.x > 372) c.x = -372; if (c.x < -372) c.x = 372;
        pos.setXYZ(i, c.x, 1.0, -c.s);
      }
    }
    pos.needsUpdate = true;
    // Clouds drift
    for (const c of clouds) {
      c.userData.base += c.userData.speed * dt;
      if (c.userData.base > 520) c.userData.base = -520;
      c.position.x = c.userData.base;
    }
    // Gate pulse
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
    ringMat.opacity = 0.62 + pulse * 0.3;
    ringMat2.opacity = 0.28 + (1 - pulse) * 0.26;
    ring.rotation.z = time * 0.08;
    ring2.rotation.z = -time * 0.05;
    gateSign.position.y = 192 + Math.sin(time * 1.1) * 2.5;
    beamMat.opacity = 0.18 + pulse * 0.2;
    mapPulse(buoys, time);
    for (const b of billboards) {
      b.mat.opacity = 0.94 + 0.06 * Math.sin(time * 2.4 + b.phase);
    }
  }

  function mapPulse(list, time) {
    // Buoy lamps ride gently on the swell.
    list.forEach((b, i) => { b.position.y = 2 + Math.sin(time * 1.2 + i) * 0.6; });
  }

  const buildingsList = buildings;

  return {
    update, terrainHeightAt, collisionHeightAt, buildingColliders, buildings: buildingsList,
    ocean, sky, gateGroup, sunDir, fogColor,
    worldExtras, groundTraffic,
    isCity(s) { return s >= CITY_START && s <= CITY_END; },
  };

  // hoisted declarations below (function declarations are hoisted, consts must exist before use)
  function noop() {}
}

// Module-scoped mutable references are fine because a single world is built per game.
let buildings = [];
let groundTraffic = null;
const worldExtras = [];
