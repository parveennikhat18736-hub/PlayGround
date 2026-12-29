import * as THREE from '../vendor/three.module.min.js';
import {
  ModelKit, UNIT, mat4, instantiate, canvasTex, mulberry32, clamp, lerp, smoothstep, roundRect,
} from './utils.js';

// ---------------------------------------------------------------------------
// Fleet roster. Eight destroyers screen the carrier TITAN.
// Coordinates use s = distance along the course (world z = -s).
// ---------------------------------------------------------------------------
export const FLEET_SPECS = [
  { id: 'D-01', name: 'RIPTIDE', cls: 'DESTROYER', type: 'destroyer', x: -150, s: 1398, heading: 0.22, hp: 130 },
  { id: 'D-02', name: 'HALBERD', cls: 'DESTROYER', type: 'destroyer', x: 137, s: 1432, heading: -0.2, hp: 130 },
  { id: 'D-03', name: 'VANGUARD', cls: 'DESTROYER', type: 'destroyer', x: -268, s: 1540, heading: 0.32, hp: 130 },
  { id: 'D-04', name: 'KESTREL', cls: 'DESTROYER', type: 'destroyer', x: 252, s: 1578, heading: -0.28, hp: 130 },
  { id: 'D-05', name: 'ORISON', cls: 'DESTROYER', type: 'destroyer', x: -92, s: 1622, heading: 0.1, hp: 130 },
  { id: 'D-06', name: 'TEMPEST', cls: 'DESTROYER', type: 'destroyer', x: 98, s: 1688, heading: -0.12, hp: 130 },
  { id: 'D-07', name: 'SENTINEL', cls: 'DESTROYER', type: 'destroyer', x: -202, s: 1708, heading: 0.24, hp: 130 },
  { id: 'D-08', name: 'AEGIS', cls: 'DESTROYER', type: 'destroyer', x: 188, s: 1762, heading: -0.22, hp: 130 },
  { id: 'CVN-09', name: 'TITAN', cls: 'AIRCRAFT CARRIER', type: 'carrier', x: 0, s: 1812, heading: 0.04, hp: 330 },
];

// ---------------------------------------------------------------------------
// Hull geometry builder: pointed bow (+Z), transom stern (-Z).
// stations: [t, widthFactor, topY, bottomY], t ascending 0..1
// ---------------------------------------------------------------------------
function createHullGeometry({ length, beam, stations, bottomFactor = 0.55, includeDeck = true }) {
  const sidePos = [], sideUv = [], sideIdx = [];
  const deckPos = [], deckUv = [], deckIdx = [];
  const n = stations.length;
  const point = (st) => {
    const [t, wf, top, bottom] = st;
    const z = -length / 2 + t * length;
    const halfTop = (beam / 2) * wf;
    const halfBot = halfTop * bottomFactor;
    return { z, top, bottom, halfTop, halfBot };
  };
  const pts = stations.map(point);

  // Left side (-X)
  {
    const base = sidePos.length / 3;
    for (const p of pts) {
      sidePos.push(-p.halfTop, p.top, p.z, -p.halfBot, p.bottom, p.z);
      sideUv.push(0, 0, 0, 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 2, c = a + 3, d = a + 1;
      sideIdx.push(a, c, b, a, d, c);
    }
  }
  // Right side (+X)
  {
    const base = sidePos.length / 3;
    for (const p of pts) {
      sidePos.push(p.halfTop, p.top, p.z, p.halfBot, p.bottom, p.z);
      sideUv.push(0, 0, 0, 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 2, c = a + 3, d = a + 1;
      sideIdx.push(a, b, c, a, c, d);
    }
  }
  // Bottom
  {
    const base = sidePos.length / 3;
    for (const p of pts) {
      sidePos.push(-p.halfBot, p.bottom, p.z, p.halfBot, p.bottom, p.z);
      sideUv.push(0, 0, 1, 0);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 3, d = a + 2;
      sideIdx.push(a, b, c, a, c, d);
    }
  }
  // Transom (stern)
  {
    const p = pts[0];
    const base = sidePos.length / 3;
    const tl = [-p.halfTop, p.top, p.z], tr = [p.halfTop, p.top, p.z];
    const br = [p.halfBot, p.bottom, p.z], bl = [-p.halfBot, p.bottom, p.z];
    sidePos.push(...tr, ...br, ...bl, ...tl);
    sideUv.push(0, 0, 1, 0, 1, 1, 0, 1);
    sideIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const make = (p, uv, idx) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const hull = make(sidePos, sideUv, sideIdx);
  let deck = null;
  if (includeDeck) {
    for (const p of pts) {
      deckPos.push(-p.halfTop, p.top, p.z, p.halfTop, p.top, p.z);
      deckUv.push(0, 0, 1, 0);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2, b = a + 2, c = a + 3, d = a + 1;
      deckIdx.push(a, b, c, a, c, d);
    }
    deck = make(deckPos, deckUv, deckIdx);
  }
  return { hull, deck };
}

// ---------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------
function makeWakeTexture(seed = 1) {
  const rng = mulberry32(seed);
  return canvasTex(256, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // Wedge of disturbed water widening toward the top of the canvas (far end).
    const g = ctx.createLinearGradient(0, h, 0, 0);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.25, 'rgba(225,245,255,0.38)');
    g.addColorStop(1, 'rgba(210,240,255,0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - 5, h);
    ctx.quadraticCurveTo(w * 0.18, h * 0.6, w * 0.03, 0);
    ctx.lineTo(w * 0.97, 0);
    ctx.quadraticCurveTo(w * 0.82, h * 0.6, w * 0.5 + 5, h);
    ctx.closePath();
    ctx.fill();
    // Bright Kelvin wake arms.
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 26; i++) {
        const t = i / 25;
        const x = side ? w * (0.5 + 0.045 + t * 0.43) : w * (0.5 - 0.045 - t * 0.43);
        const y = h * (1 - t);
        const r = 5 + (1 - t) * 18;
        const rad = ctx.createRadialGradient(x, y, 0, x, y, r);
        rad.addColorStop(0, 'rgba(255,255,255,0.46)');
        rad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.ellipse(x, y, r * 1.2, r * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Foamy turbulence streaks down the center.
    for (let i = 0; i < 54; i++) {
      const t = rng();
      const y = h * (1 - t);
      const x = w * 0.5 + (rng() - 0.5) * w * (0.08 + t * 0.5);
      ctx.strokeStyle = `rgba(255,255,255,${0.1 + (1 - t) * 0.28})`;
      ctx.lineWidth = 1 + rng() * 2.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rng() - 0.5) * 9, y - 10 - rng() * 28);
      ctx.stroke();
    }
  });
}

function makeCarrierDeckTexture() {
  return canvasTex(512, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#292e37';
    ctx.fillRect(0, 0, w, h);
    // Subtle panel variation.
    const rng = mulberry32(9001);
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(${rng() > 0.5 ? '255,255,255' : '0,0,0'},${0.018 + rng() * 0.025})`;
      const pw = 30 + rng() * 130, ph = 20 + rng() * 100;
      ctx.fillRect(rng() * (w - pw), rng() * (h - ph), pw, ph);
    }
    // Deck plate seams.
    ctx.strokeStyle = 'rgba(0,0,0,0.26)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y < h; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    // Safety edge lines.
    ctx.strokeStyle = 'rgba(235,240,246,0.62)';
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 14, w - 32, h - 28);
    ctx.strokeStyle = 'rgba(255,186,70,0.7)';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(22, 28); ctx.lineTo(22, h - 28); ctx.stroke();
    // Bow centerline runway.
    ctx.setLineDash([26, 20]);
    ctx.strokeStyle = 'rgba(240,244,250,0.88)';
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(w * 0.56, h * 0.88); ctx.lineTo(w * 0.56, h * 0.28); ctx.stroke();
    ctx.setLineDash([]);
    // Angled landing strip (from stern port quarter toward waist).
    ctx.strokeStyle = 'rgba(255,196,78,0.92)';
    ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(w * 0.2, h * 0.03); ctx.lineTo(w * 0.6, h * 0.47); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w * 0.37, h * 0.03); ctx.lineTo(w * 0.76, h * 0.47); ctx.stroke();
    ctx.setLineDash([18, 14]);
    ctx.strokeStyle = 'rgba(245,248,252,0.85)';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(w * 0.285, h * 0.03); ctx.lineTo(w * 0.68, h * 0.47); ctx.stroke();
    ctx.setLineDash([]);
    // Threshold bars at the stern.
    ctx.fillStyle = 'rgba(240,245,252,0.85)';
    for (let i = 0; i < 6; i++) ctx.fillRect(w * 0.23 + i * 22, h * 0.035, 11, 52);
    // Catapult tracks toward the bow.
    ctx.strokeStyle = 'rgba(20,22,26,0.8)';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(w * 0.44, h * 0.92); ctx.lineTo(w * 0.44, h * 0.52); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w * 0.7, h * 0.92); ctx.lineTo(w * 0.7, h * 0.58); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,190,80,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(w * 0.44, h * 0.92); ctx.lineTo(w * 0.44, h * 0.52); ctx.stroke();
    // Jet blast deflectors.
    for (const [bx, by] of [[0.47, 0.55], [0.73, 0.6]]) {
      ctx.save();
      ctx.translate(w * bx, h * by);
      ctx.rotate(-0.16);
      ctx.fillStyle = 'rgba(60,64,72,0.95)';
      ctx.fillRect(-24, -12, 48, 24);
      ctx.strokeStyle = 'rgba(255,198,72,0.85)';
      ctx.lineWidth = 3;
      ctx.strokeRect(-24, -12, 48, 24);
      ctx.beginPath(); ctx.moveTo(-24, -12); ctx.lineTo(24, 12); ctx.moveTo(-24, 12); ctx.lineTo(24, -12); ctx.stroke();
      ctx.restore();
    }
    // Elevators on the port edge (four rectangles).
    for (const [ex, ey] of [[0.08, 0.62], [0.08, 0.76], [0.08, 0.9]]) {
      ctx.fillStyle = 'rgba(48,54,63,0.9)';
      ctx.fillRect(w * ex - 22, h * ey - 44, 44, 88);
      ctx.strokeStyle = 'rgba(255,190,80,0.75)';
      ctx.lineWidth = 3;
      ctx.strokeRect(w * ex - 22, h * ey - 44, 44, 88);
    }
    // Island keep-clear marking.
    ctx.fillStyle = 'rgba(160,32,36,0.5)';
    ctx.fillRect(w * 0.74, h * 0.39, w * 0.16, h * 0.2);
    ctx.strokeStyle = 'rgba(255,235,235,0.6)';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.strokeRect(w * 0.74, h * 0.39, w * 0.16, h * 0.2);
    ctx.setLineDash([]);
    // Bow number 09.
    ctx.save();
    ctx.translate(w * 0.57, h * 0.72);
    ctx.fillStyle = 'rgba(240,244,250,0.9)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '400 164px Anton, "Arial Narrow", sans-serif';
    ctx.fillText('09', 0, 0);
    ctx.restore();
    // Helipad ring near stern starboard.
    ctx.strokeStyle = 'rgba(245,248,252,0.7)';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(w * 0.82, h * 0.12, 36, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(245,248,252,0.75)';
    ctx.font = '700 44px Anton, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('H', w * 0.82, h * 0.125);
  });
}

function makeDeckWarningTexture() {
  return canvasTex(128, 64, (ctx, w, h) => {
    ctx.fillStyle = '#e8edf4';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c1272d';
    ctx.fillRect(0, 0, w, 8);
    ctx.fillRect(0, h - 8, w, 8);
    ctx.fillStyle = '#1a222e';
    ctx.font = '700 34px Anton, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('09', w / 2, h / 2 + 2);
  });
}

// ---------------------------------------------------------------------------
// Ship model kits
// ---------------------------------------------------------------------------
function addTurret(kit, x, y, z, dir, bodyKey = 'hull') {
  kit.cyl(bodyKey, 2.7, 3.0, 1.2, x, y + 0.6, z, 0, 0, 0, 8);
  kit.box(bodyKey, 4.4, 2.0, 4.6, x, y + 2.0, z);
  kit.box('glowRed', 2.2, 0.35, 0.4, x, y + 3.0, z + dir * 1.6);
  kit.cyl('dark', 0.26, 0.32, 6.8, x, y + 2.25, z + dir * 4.3, Math.PI / 2, 0, 0, 6);
  kit.cyl('dark', 0.42, 0.42, 1.1, x, y + 2.25, z + dir * 7.5, Math.PI / 2, 0, 0, 6);
}

function buildDestroyerKit(wakeTex) {
  const kit = new ModelKit();
  const L = 92;
  const beam = 12.4;
  const stations = [
    [0.0, 0.72, 6.4, -3.8], [0.1, 0.9, 6.7, -3.9], [0.34, 1.0, 7.2, -4.0],
    [0.62, 0.97, 7.6, -3.9], [0.8, 0.74, 8.4, -3.2], [0.92, 0.4, 9.2, -2.2], [1.0, 0.035, 9.8, -1.0],
  ];
  const { hull, deck } = createHullGeometry({ length: L, beam, stations, bottomFactor: 0.5 });
  kit.add('hull', hull);
  kit.add('deck', deck);

  // Deckhouses / superstructure.
  kit.box('hull', 8.4, 5.6, 18.5, 0, 10.0, 2.5);
  kit.box('hull', 6.8, 4.4, 11.2, 0, 14.9, 1.2);
  kit.box('deck', 5.2, 0.9, 7.6, 0, 17.55, 1.0);
  kit.box('hull', 7.0, 1.0, 1.0, 0, 21.4, -2.5);      // bridge wing / radar platform
  // Mast and radars.
  kit.box('hull', 1.25, 11.5, 1.25, 0, 23.3, -1.0);
  kit.box('hull', 5.2, 0.45, 0.6, 0, 23.5, -1.0);
  kit.box('hull', 4.8, 2.1, 1.1, 0, 25.7, -0.2);
  kit.box('hull', 2.2, 1.0, 2.6, 0, 28.9, -1.0);
  kit.box('light', 0.75, 0.75, 0.75, 0, 29.9, -1.0);
  kit.box('glowRed', 1.15, 0.4, 1.15, 0, 30.35, -1.0);
  // Funnel.
  kit.box('hull', 3.3, 5.7, 6.6, 0, 16.0, -8.4);
  kit.box('dark', 3.5, 0.8, 6.8, 0, 19.1, -8.4);
  kit.box('glowRed', 0.35, 0.45, 5.2, 1.75, 16.2, -8.4);
  kit.box('glowRed', 0.35, 0.45, 5.2, -1.75, 16.2, -8.4);
  // Aft hangar / mission deck.
  kit.box('hull', 8.8, 4.8, 15.5, 0, 11.2, -19.5);
  kit.box('deck', 9.2, 0.55, 16.2, 0, 13.85, -19.5);
  // Bridge red ID bands.
  kit.box('glowRed', 0.28, 0.52, 8.2, 3.5, 15.8, 1.2);
  kit.box('glowRed', 0.28, 0.52, 8.2, -3.5, 15.8, 1.2);
  kit.box('glowRed', 3.8, 0.42, 0.28, 0, 15.6, 6.9);
  // VLS farm forward of the bridge.
  kit.box('dark', 5.0, 0.85, 6.4, 0, 8.0, 20.4);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    kit.box('light', 1.0, 0.22, 1.0, -1.45 + c * 1.45, 8.5, 18.4 + r * 1.35);
  }
  // Aft VLS block.
  kit.box('dark', 4.6, 0.8, 4.6, 0, 8.3, -31.5);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    kit.box('light', 0.95, 0.2, 0.95, -1.2 + c * 1.2, 8.78, -32.5 + r * 1.1);
  }
  // Gun turrets.
  kit.box('hull', 5.8, 1.2, 7.6, 0, 9.0, 34.0);
  addTurret(kit, 0, 9.5, 35.0, 1);
  kit.box('hull', 5.6, 1.3, 7.2, 0, 7.9, -37.0);
  addTurret(kit, 0, 8.5, -37.5, -1);
  // CIWS domes.
  kit.cyl('light', 1.15, 1.35, 1.0, 0, 18.3, 5.0, 0, 0, 0, 8);
  kit.sphere('light', 1.15, 0, 18.75, 5.0, 1, 0.8, 1.15);
  kit.cyl('dark', 0.16, 0.16, 2.9, 0, 19.4, 6.5, Math.PI / 2, 0, 0, 6);
  kit.cyl('light', 1.25, 1.45, 1.1, 0, 14.75, -25.5, 0, 0, 0, 8);
  kit.sphere('light', 1.25, 0, 15.3, -25.5, 1, 0.8, 1.25);
  kit.cyl('dark', 0.16, 0.16, 3.1, 0, 16.0, -24.0, Math.PI / 2, 0, 0, 6);
  // Angled missile canisters amidships.
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      kit.cyl('light', 0.62, 0.62, 7.4, sx * (5.0 + i * 0.4), 10.4 + i * 0.2, -8.5, 1.05, 0, sx * 0.2, 6);
    }
  }
  // Ship's boats.
  kit.box('dark', 1.6, 1.2, 5.6, 6.1, 9.2, -2.0);
  kit.box('dark', 1.6, 1.2, 5.6, -6.1, 9.2, -2.0);
  kit.box('light', 1.7, 0.35, 4.4, 6.1, 9.9, -2.0);
  kit.box('light', 1.7, 0.35, 4.4, -6.1, 9.9, -2.0);
  // Bow and stern red marker lights.
  kit.box('glowRed', 1.3, 0.45, 1.3, 0, 10.1, 44.0);
  kit.box('glowRed', 1.2, 0.45, 1.2, 4.2, 7.0, -45.2);
  kit.box('glowRed', 1.2, 0.45, 1.2, -4.2, 7.0, -45.2);
  // Aft deck safety line.
  kit.box('glowRed', 6.0, 0.16, 0.35, 0, 7.0, -42.0);
  // Bow anchor / breakwater.
  kit.box('deck', 3.2, 0.9, 2.0, 0, 9.9, 41.5);

  // Wake planes (transparent additive).
  kit.add('wake', UNIT.plane, mat4(0, 0.2, -L / 2 - 66, -Math.PI / 2, 0, 0, 25, 150, 1));
  kit.add('wake', UNIT.plane, mat4(0, 0.22, L / 2 - 17, -Math.PI / 2, 0, 0, 17, 36, 1));
  return kit.finalize();
}

function buildCarrierKit(wakeTex) {
  const kit = new ModelKit();
  const L = 270;
  const beamHull = 40;
  // Lower hull.
  const hullStations = [
    [0.0, 0.78, 17.2, -6.5], [0.08, 0.95, 17.2, -6.8], [0.4, 1.0, 17.2, -6.8],
    [0.78, 1.0, 17.2, -6.5], [0.9, 0.78, 17.2, -5.0], [0.97, 0.42, 17.2, -3.0], [1.0, 0.05, 17.2, -1.0],
  ];
  const lower = createHullGeometry({ length: L, beam: beamHull, stations: hullStations, bottomFactor: 0.5, includeDeck: false });
  kit.add('hull', lower.hull);
  // Flight deck slab overhanging the hull.
  const slabStations = [
    [0.0, 0.82, 21.55, 19.0], [0.06, 0.96, 21.6, 19.0], [0.55, 1.0, 21.65, 19.0],
    [0.82, 1.0, 21.65, 19.0], [0.93, 0.84, 21.6, 18.8], [0.985, 0.38, 21.5, 18.2], [1.0, 0.05, 21.3, 17.8],
  ];
  const slab = createHullGeometry({ length: 276, beam: 53, stations: slabStations, bottomFactor: 0.985, includeDeck: true });
  kit.add('hull', slab.hull);
  kit.add('deck', slab.deck);
  // Under-deck gallery lip / shadow line.
  kit.box('dark', 50.4, 0.7, 252, 0, 18.9, -10.5);

  // Island superstructure (starboard = +X).
  const ix = 15.5;
  kit.box('hull', 10.4, 10.2, 37, ix, 26.7, -8);
  kit.box('hull', 8.8, 7.2, 25, ix, 35.4, -5.5);
  kit.box('hull', 9.8, 4.3, 11.5, ix, 41.15, 1.8);
  kit.box('deck', 10.6, 0.55, 12.6, ix, 43.55, 1.8);
  // Bridge windows (dark strip).
  kit.box('dark', 9.9, 1.25, 0.4, ix, 41.6, 7.7);
  kit.box('dark', 0.4, 1.25, 10.6, ix - 5.0, 41.6, 2.2);
  kit.box('dark', 0.4, 1.25, 10.6, ix + 5.0, 41.6, 2.2);
  // Mast and radar arrays.
  kit.box('hull', 1.35, 15.5, 1.8, ix, 51.4, -3.0);
  kit.box('hull', 9.0, 0.55, 0.75, ix, 53.0, -3.0);
  kit.box('hull', 7.2, 2.3, 1.0, ix, 47.5, -1.8);
  kit.cyl('light', 0.55, 0.55, 4.2, ix, 48.5, -5.2, 0, 0, 0, 6);
  kit.box('hull', 3.2, 1.0, 2.8, ix, 59.4, -3.0);
  kit.box('glowRed', 1.3, 0.5, 1.3, ix, 60.15, -3.0);
  // Radome and funnel.
  kit.sphere('light', 1.9, ix, 45.4, 3.8, 1, 1, 1);
  kit.cyl('light', 0.6, 0.6, 2.4, ix, 46.6, 3.8, 0, 0, 0, 8);
  kit.box('hull', 4.0, 5.4, 9.5, ix + 1.2, 40.0, -16.5);
  kit.box('dark', 4.2, 0.9, 9.7, ix + 1.2, 43.1, -16.5);
  // Red hostile stripes on the island.
  kit.box('glowRed', 9.0, 0.55, 0.35, ix, 34.4, 11.1);
  kit.box('glowRed', 0.35, 0.55, 22.0, ix + 5.25, 34.4, -5.0);
  kit.box('glowRed', 0.35, 0.55, 22.0, ix - 5.25, 34.4, -5.0);
  kit.box('glowRed', 6.0, 0.5, 0.35, ix, 30.2, -25.6);

  // Parked aircraft on the port / aft deck.
  function addParkedJet(x, z, rot) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const put = (key, sx, sy, sz, lx, ly, lz) => {
      const [px, pz] = P(lx, lz);
      kit.box(key, sx, sy, sz, px, ly, pz, 0, rot, 0);
    };
    put('light', 1.9, 1.15, 10.5, 0, 22.75, 0);
    put('dark', 1.5, 0.5, 3.2, 0, 23.35, 0.8);          // canopy
    put('light', 8.6, 0.24, 2.5, 0, 22.55, -0.7);        // wings
    put('light', 3.0, 0.22, 1.3, 0, 22.55, -4.4);        // tailplane
    put('dark', 0.25, 2.1, 1.9, -1.25, 23.65, -4.5);     // tail fins
    put('dark', 0.25, 2.1, 1.9, 1.25, 23.65, -4.5);
    put('glowRed', 0.45, 0.35, 0.45, 0, 23.45, -5.2);
    // Wings folded hint: dark tips
    put('dark', 0.14, 0.75, 2.6, -3.4, 23.05, -0.7);
    put('dark', 0.14, 0.75, 2.6, 3.4, 23.05, -0.7);
  }
  addParkedJet(-17.5, -104, 0.12);
  addParkedJet(-16.0, -84, 0.1);
  addParkedJet(-18.0, -62, 0.14);
  addParkedJet(-14.5, -40, 0.08);
  addParkedJet(-10.5, -104, 0.18);
  addParkedJet(14.0, 72, -0.06);
  // Deck tractors / equipment.
  for (const [x, z] of [[-6, -18], [-4, -24], [4, 58], [-11, -112]]) {
    kit.box('light', 3.2, 1.2, 5.4, x, 22.3, z);
    kit.box('glowAmber', 0.5, 0.4, 0.5, x, 23.1, z + 2.4);
  }
  // Weapon sponsons / launchers along the deck edges.
  for (const [x, z] of [[18, 86], [-21, 72], [-22, -113], [19, -122]]) {
    kit.box('dark', 5.0, 1.1, 7.0, x, 21.9, z);
    kit.box('hull', 4.2, 2.0, 4.6, x, 23.3, z);
    kit.cyl('light', 0.95, 1.05, 0.8, x, 24.6, z, 0, 0, 0, 8);
    kit.sphere('light', 0.95, x, 24.95, z, 1, 0.75, 1);
    kit.cyl('dark', 0.16, 0.16, 3.4, x + (x > 0 ? 0.55 : -0.55), 25.35, z + 0.9, Math.PI / 2.4, 0, 0, 6);
    kit.box('glowRed', 1.0, 0.32, 1.0, x, 22.65, z + 3.2);
  }
  // Bow and stern navigation / hostile lights.
  kit.box('glowRed', 2.0, 0.5, 2.0, -14, 22.25, 118);
  kit.box('glowRed', 2.0, 0.5, 2.0, -19, 22.25, 110);
  kit.box('glowRed', 1.5, 0.5, 1.5, 22, 22.2, -132);
  kit.box('glowRed', 1.5, 0.5, 1.5, -22, 22.2, -132);
  // Hangar bay openings (dark recesses).
  kit.box('dark', 20, 5.2, 0.6, -13, 19.6, -134.0);
  kit.box('glowAmber', 16, 0.4, 0.35, -13, 21.8, -134.35);

  // Wake.
  kit.add('wake', UNIT.plane, mat4(0, 0.22, -L / 2 - 132, -Math.PI / 2, 0, 0, 62, 300, 1));
  kit.add('wake', UNIT.plane, mat4(0, 0.24, L / 2 - 42, -Math.PI / 2, 0, 0, 44, 86, 1));
  return kit.finalize();
}

// ---------------------------------------------------------------------------
// Fleet factory
// ---------------------------------------------------------------------------
export function createFleet(scene) {
  const wakeTex = makeWakeTexture(7);
  wakeTex.wrapS = wakeTex.wrapT = THREE.RepeatWrapping;
  wakeTex.repeat.set(1, 1.4);

  const deckOverlayTex = makeCarrierDeckTexture();
  const warningTex = makeDeckWarningTexture();
  const materials = {
    hull: new THREE.MeshStandardMaterial({ color: 0x7f8b99, roughness: 0.52, metalness: 0.5, flatShading: true }),
    deck: new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.82, metalness: 0.25, flatShading: true }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b222d, roughness: 0.7, metalness: 0.35, flatShading: true }),
    light: new THREE.MeshStandardMaterial({ color: 0xb6c2cf, roughness: 0.45, metalness: 0.35, flatShading: true }),
    glowRed: new THREE.MeshBasicMaterial({ color: 0xff3046, toneMapped: false }),
    glowAmber: new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false }),
    wake: new THREE.MeshBasicMaterial({
      map: wakeTex, transparent: true, opacity: 0.85, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, color: 0xcfe7ff, toneMapped: false,
    }),
  };

  const destroyerParts = buildDestroyerKit(wakeTex);
  const carrierParts = buildCarrierKit(wakeTex);

  const deckOverlayMat = new THREE.MeshStandardMaterial({
    map: deckOverlayTex, roughness: 0.78, metalness: 0.3, color: 0xffffff,
  });
  // The overlay is a plane in the XZ plane with bow toward +Z. Canvas top = stern.
  const deckOverlayGeo = new THREE.PlaneGeometry(50.5, 250);
  deckOverlayGeo.rotateX(-Math.PI / 2);

  const ships = [];
  for (const spec of FLEET_SPECS) {
    const isCarrier = spec.type === 'carrier';
    const group = instantiate(isCarrier ? carrierParts : destroyerParts, materials);
    group.position.set(spec.x, 0, -spec.s);
    group.rotation.y = spec.heading;
    group.name = `ship-${spec.id}`;
    if (isCarrier) {
      const overlay = new THREE.Mesh(deckOverlayGeo, deckOverlayMat);
      overlay.position.set(0, 21.7, -8);
      overlay.renderOrder = 1;
      // Clip anything that spills over the slab silhouette.
      overlay.material.polygonOffset = true;
      overlay.material.polygonOffsetFactor = -1;
      group.add(overlay);
      const warnMat = new THREE.MeshBasicMaterial({ map: warningTex, toneMapped: false });
      for (const sx of [-1, 1]) {
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(16, 8), warnMat);
        flag.position.set(sx * 15.7, 26.2, 10.52);
        if (sx < 0) flag.rotation.y = Math.PI;
        // Place on the island wall facing forward.
        flag.position.set(15.5 + sx * 5.25, 30.0, 4.0);
        flag.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
        const flag2 = flag.clone();
        flag2.scale.set(1.3, 1.3, 1.3);
        group.add(flag2);
      }
    }
    const ship = {
      ...spec,
      baseX: spec.x,
      baseZ: -spec.s,
      baseS: spec.s,
      group,
      alive: true,
      maxHp: spec.hp,
      hp: spec.hp,
      halfLen: isCarrier ? 138 : 46,
      halfBeam: isCarrier ? 26.5 : 6.2,
      topY: isCarrier ? 61 : 31,
      hitRadius: isCarrier ? 64 : 25,
      aimLocal: new THREE.Vector3(0, isCarrier ? 17 : 10.5, isCarrier ? 0 : 0),
      targetPoint: new THREE.Vector3(),
      labelY: isCarrier ? 66 : 34,
      bobPhase: Math.random() * Math.PI * 2,
      sinkT: 0,
      sinking: false,
      destroyDelay: 0,
      fireTimer: 0.8 + Math.random() * 2.2,
      burstLeft: 0,
      shotDelay: 0,
      fireInterval: isCarrier ? 2.25 : 2.75,
      burstCount: isCarrier ? 4 : 3,
      shotDamage: isCarrier ? 6 : 4.5,
      shotSpeed: isCarrier ? 150 : 135,
      wakeMesh: group.getObjectByName('wake') || null,
      burnTimer: 0,
      hitFlash: 0,
    };
    if (ship.wakeMesh) ship.wakeMesh.renderOrder = 2;
    // Cache orientation math for OBB tests.
    ship.cosH = Math.cos(spec.heading);
    ship.sinH = Math.sin(spec.heading);
    scene.add(group);
    group.updateMatrixWorld(true);
    ship.targetPoint.copy(ship.aimLocal).applyMatrix4(group.matrixWorld);
    ships.push(ship);
  }

  let timeAcc = 0;
  function update(dt, time) {
    timeAcc = time;
    wakeTex.offset.y = (wakeTex.offset.y + dt * 0.16) % 1;
    for (const ship of ships) {
      const g = ship.group;
      if (ship.alive) {
        const bob = Math.sin(time * 0.85 + ship.bobPhase) * 0.32;
        g.position.y = bob;
        g.rotation.z = Math.sin(time * 0.62 + ship.bobPhase * 1.7) * 0.014;
        g.rotation.x = Math.sin(time * 0.5 + ship.bobPhase * 0.6) * 0.007;
        g.updateMatrixWorld(true);
        ship.targetPoint.copy(ship.aimLocal).applyMatrix4(g.matrixWorld);
      } else if (ship.sinking) {
        ship.sinkT += dt;
        // List to one side and slide beneath the waves.
        const t = ship.sinkT;
        g.position.y = Math.sin(time * 0.85 + ship.bobPhase) * 0.32 - t * 1.15 - t * t * 0.1;
        g.rotation.x = Math.sin(time * 0.5 + ship.bobPhase) * 0.007 + Math.min(t * 0.028, 0.28);
        g.rotation.z = Math.min(t * 0.045, 0.5) * (ship.bobPhase > Math.PI ? -1 : 1);
        g.updateMatrixWorld(true);
        if (ship.sinkT > 11) {
          g.visible = false;
          ship.sinking = false;
        }
      }
    }
  }

  return { ships, update, materials, deckOverlayGeo, deckOverlayMat, wakeTex };
}

// Oriented box hit test against a ship (used for shells and missiles).
export function hitTestShip(ship, point, padXZ = 0, padY = 0, extraHeight = 0) {
  if (!ship.alive) return false;
  const dx = point.x - ship.baseX;
  const dz = point.z - ship.baseZ;
  const lx = dx * ship.cosH - dz * ship.sinH;
  const lz = dx * ship.sinH + dz * ship.cosH;
  if (Math.abs(lx) > ship.halfBeam + padXZ) return false;
  if (Math.abs(lz) > ship.halfLen + padXZ) return false;
  const y = point.y - ship.group.position.y;
  if (y < -3 - padY || y > ship.topY + extraHeight + padY) return false;
  return true;
}
