import * as THREE from '../vendor/three.module.min.js';
import { clamp, lerp, damp, smoothstep, wrapAngle, ModelKit, instantiate, glowTexture } from './utils.js';
import {
  buildWorld, COURSE_LENGTH, MOUNTAIN_END, CITY_START, CITY_END, FLEET_START,
} from './world.js';
import { createFleet, hitTestShip } from './fleet.js';
import { createEffects, TracerPool, EnemyShotPool } from './effects.js';
import { createJet } from './jet.js';
import { createAudio } from './audio.js';
import { createHud, LOCK_TIME } from './hud.js';

const canvas = document.getElementById('game-canvas');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
} catch (err) {
  const fallback = document.getElementById('webgl-error');
  if (fallback) fallback.classList.add('show');
  throw err;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.5, 6500);
camera.position.set(0, 101, 17);

const world = buildWorld(scene, renderer);
const fleet = createFleet(scene);
const effects = createEffects(scene);
const jet = createJet(scene);
scene.add(jet.group);
const audio = createAudio();
const hud = createHud();
const tracers = new TracerPool(scene, 100);
const enemyShotPool = new EnemyShotPool(scene, 180);

hud.setupFleet(fleet.ships);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const FLEET_TRIGGER = 1258;
const MAX_Y = 520;
const MAX_X = 480;
const MAX_S = 2230;
const MIN_S = -26;
const MSL_MAX = 18;
const MSL_REGEN = 4.2;
const LOCK_CONE = 0.45;
const AIM_ASSIST_CONE = 0.22;

const SECTORS = {
  1: { name: 'MOUNTAIN PASS', tag: 'EAGLE RANGE', short: 'MOUNTAINS' },
  2: { name: 'NEO HARBOR', tag: 'THE GLASS DISTRICT', short: 'CITY' },
  3: { name: 'IRON TIDE FLEET', tag: 'CORONA SEA', short: 'FLEET' },
};

const player = {
  pos: new THREE.Vector3(0, 96, 0),
  yaw: 0, pitch: 0, roll: 0,
  speed: 50, boost: 0, boostEnergy: 100, boosting: false,
  hp: 100, maxHp: 100, alive: true,
  missiles: 12, missileRegen: 0,
  forward: new THREE.Vector3(0, 0, -1),
  vel: new THREE.Vector3(),
  fireTimer: 0, firing: false, muzzleSide: 1, missileSide: 1,
  invuln: 0, lowSmokeT: 0,
};

const game = {
  mode: 'menu', time: 0, missionTime: 0,
  currentSector: 1, sectorReached: 1,
  fleetEngaged: false,
  target: null, lockProgress: 0, locked: false, lockBeepT: 0, wasLocked: false,
  flash: 0, shake: 0, boundaryT: 0, shotsNear: 0,
  winDelay: 0, dying: false, loseDelay: 0, loseReason: '',
  dyingWater: false,
  resultOrbit: 0, rank: 'B',
  flags: { msg420: false, msgCoast: false, lowHull: false, passed2k: false, msgHalf: false, msgThree: false, msgOne: false },
  stats: { shots: 0, hits: 0, missilesFired: 0, kills: 0, score: 0 },
  mouseFire: false,
};

const input = { keys: new Set(), joyX: 0, joyY: 0, boost: false, fire: false };
const menuState = { s: 24, speed: 52 };
let enemyShots = [];
let blasts = [];
let missiles = [];
let enemySfxT = 0;
let audioEngineOn = false;

// ---------------------------------------------------------------------------
// Missile pool
// ---------------------------------------------------------------------------
function buildMissiles() {
  const mats = {
    body: new THREE.MeshStandardMaterial({ color: 0xd7e0ea, roughness: 0.4, metalness: 0.5, flatShading: true }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.5, metalness: 0.6, flatShading: true }),
    accent: new THREE.MeshBasicMaterial({ color: 0xff7a35, toneMapped: false }),
  };
  const kit = new ModelKit();
  kit.cyl('body', 0.24, 0.24, 4.4, 0, 0, 0, Math.PI / 2, 0, 0, 8);
  kit.cone('accent', 0.24, 1.25, 0, 0, 2.82, Math.PI / 2, 0, 0, 8);
  kit.box('dark', 0.08, 1.25, 0.9, 0, 0, -1.85);
  kit.box('dark', 1.25, 0.08, 0.9, 0, 0, -1.85);
  kit.box('dark', 0.08, 0.95, 0.7, 0, 0, 1.35);
  kit.box('dark', 0.95, 0.08, 0.7, 0, 0, 1.35);
  kit.cyl('dark', 0.27, 0.27, 0.35, 0, 0, -2.15, Math.PI / 2, 0, 0, 8);
  const parts = kit.finalize();
  for (let i = 0; i < 8; i++) {
    const g = instantiate(parts, mats);
    g.visible = false;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffb35c, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    glow.scale.set(4.2, 4.2, 1);
    glow.position.z = -2.9;
    g.add(glow);
    scene.add(g);
    missiles.push({
      active: false, mesh: g, pos: g.position, target: null, speed: 0, age: 0,
      trailAcc: 0, fwd: new THREE.Vector3(),
    });
  }
}
buildMissiles();

// ---------------------------------------------------------------------------
// Audio helpers / mute
// ---------------------------------------------------------------------------
function updateAudioToggle() {
  document.querySelectorAll('.audio-toggle').forEach((b) => {
    b.classList.toggle('muted', audio.muted);
    const label = b.querySelector('.at-label');
    if (label) label.textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON';
    b.setAttribute('aria-pressed', String(audio.muted));
  });
}
function toggleMute() {
  audio.init();
  audio.toggleMute();
  updateAudioToggle();
}
document.querySelectorAll('.audio-toggle').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); toggleMute(); }));

// ---------------------------------------------------------------------------
// Flight + camera
// ---------------------------------------------------------------------------
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _camQ = new THREE.Quaternion();
const _camEuler = new THREE.Euler();
const _camDesired = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _p = new THREE.Vector3();
const CAM_OFFSET = new THREE.Vector3(0, 5.3, 17.4);

function updateChaseCamera(dt, snap = false, isMenu = false) {
  _camEuler.set(player.pitch, player.yaw, 0, 'YXZ');
  _camQ.setFromEuler(_camEuler);
  _camDesired.copy(CAM_OFFSET).applyQuaternion(_camQ).add(player.pos);
  if (snap) camera.position.copy(_camDesired);
  else camera.position.lerp(_camDesired, 1 - Math.exp(-17 * dt));
  if (game.shake > 0.002) {
    camera.position.x += (Math.random() - 0.5) * game.shake * 1.5;
    camera.position.y += (Math.random() - 0.5) * game.shake * 1.5;
    camera.position.z += (Math.random() - 0.5) * game.shake * 0.7;
  }
  _camLook.copy(player.pos).addScaledVector(player.forward, 260);
  _camUp.set(0, 1, 0).applyAxisAngle(player.forward, -player.roll * 0.36);
  camera.up.copy(_camUp);
  camera.lookAt(_camLook);
  const targetFov = isMenu ? 60 : 64 + player.boost * 12;
  camera.fov = snap || isMenu ? targetFov : damp(camera.fov, targetFov, 4, dt);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

function updateMenuFlight(dt, time, snap = false) {
  menuState.s += dt * menuState.speed;
  if (menuState.s > 2125) { menuState.s = 24; snap = true; }
  if (menuState.s < 18) menuState.s = 18;
  const s = menuState.s;
  const x = 9.5 * Math.sin(s * 0.0123) + 3.2 * Math.sin(s * 0.026 + 0.7);
  const y = 100 + 6.5 * Math.sin(s * 0.007 + 0.5) + smoothstep(640, 780, s) * 5;
  const dx = 9.5 * 0.0123 * Math.cos(s * 0.0123) + 3.2 * 0.026 * Math.cos(s * 0.026 + 0.7);
  const dy = 6.5 * 0.007 * Math.cos(s * 0.007 + 0.5);
  const ddx = -9.5 * 0.0123 * 0.0123 * Math.sin(s * 0.0123) - 3.2 * 0.026 * 0.026 * Math.sin(s * 0.026 + 0.7);
  player.pos.set(x, y, -s);
  player.yaw = -Math.atan(dx);
  player.pitch = Math.atan(dy);
  player.roll = clamp(-ddx * 38, -0.34, 0.34);
  _euler.set(player.pitch, player.yaw, player.roll, 'YXZ');
  player.forward.set(0, 0, -1).applyEuler(_euler);
  jet.group.position.copy(player.pos);
  jet.group.rotation.set(player.pitch, player.yaw, player.roll, 'YXZ');
  jet.group.updateMatrixWorld(true);
  jet.updateFlames(dt, time, 0.6, 0.1, true);
  game.shake = 0;
  updateChaseCamera(dt, snap, true);
}

function flightInputs() {
  const k = input.keys;
  let pitch = 0, yaw = 0, roll = 0;
  if (k.has('KeyW') || k.has('ArrowUp')) pitch += 1;
  if (k.has('KeyS') || k.has('ArrowDown')) pitch -= 1;
  if (k.has('KeyA') || k.has('ArrowLeft')) yaw += 1;
  if (k.has('KeyD') || k.has('ArrowRight')) yaw -= 1;
  if (k.has('KeyQ')) roll += 1;
  if (k.has('KeyE')) roll -= 1;
  pitch -= input.joyY;
  yaw -= input.joyX;
  return {
    pitch: clamp(pitch, -1, 1),
    yaw: clamp(yaw, -1, 1),
    roll: clamp(roll, -1, 1),
    brake: k.has('KeyC') || k.has('ControlLeft') || k.has('ControlRight'),
    boost: k.has('ShiftLeft') || k.has('ShiftRight') || input.boost,
    fire: k.has('Space') || input.fire || game.mouseFire,
  };
}

function crashCheck() {
  const s = -player.pos.z;
  // Boundary clamping (soft combat-zone walls)
  let atBoundary = false;
  if (player.pos.z > -MIN_S) { player.pos.z = -MIN_S; atBoundary = true; }
  if (s > MAX_S) { player.pos.z = -MAX_S; atBoundary = true; }
  if (player.pos.x > MAX_X) { player.pos.x = MAX_X; atBoundary = true; }
  if (player.pos.x < -MAX_X) { player.pos.x = -MAX_X; atBoundary = true; }
  if (player.pos.y > MAX_Y) { player.pos.y = MAX_Y; atBoundary = true; }
  if (atBoundary) game.boundaryT = 1.1;
  // Terrain / ocean
  const s2 = -player.pos.z;
  let ground = world.collisionHeightAt(player.pos.x, player.pos.z);
  if (s2 > 1235) ground = Math.max(ground, 0.25);
  if (player.pos.y < ground + 4.2) {
    triggerFailure(s2 > 1235 ? 'DITCHED INTO THE SEA' : 'TERRAIN IMPACT', { water: s2 > 1235 });
    return false;
  }
  // Buildings
  if (s2 > CITY_START && s2 < CITY_END) {
    const bx = player.pos.x, bz = player.pos.z, by = player.pos.y;
    for (const c of world.buildingColliders) {
      if (Math.abs(bx - c.x) < c.hw + 2.6 && Math.abs(bz - c.z) < c.hd + 2.6 && by < c.top + 2.6) {
        triggerFailure('COLLIDED WITH A SKYSCRAPER');
        return false;
      }
    }
  }
  // Warships
  for (const ship of fleet.ships) {
    if (!ship.alive) continue;
    if (Math.abs(player.pos.z - ship.baseZ) > 150) continue;
    if (hitTestShip(ship, player.pos, 3.5, 2, 6)) {
      triggerFailure('COLLIDED WITH A WARSHIP', { water: true });
      return false;
    }
  }
  return true;
}

function updatePlayerFlight(dt) {
  const inp = flightInputs();
  const boosting = inp.boost && !inp.brake && player.boostEnergy > 0.5;
  if (boosting) {
    player.boostEnergy = Math.max(0, player.boostEnergy - 26 * dt);
  } else {
    player.boostEnergy = Math.min(100, player.boostEnergy + 12.5 * dt);
  }
  player.boosting = boosting;
  player.boost = damp(player.boost, boosting ? 1 : 0, boosting ? 5.5 : 3.2, dt);
  const targetSpeed = boosting ? 83 : inp.brake ? 34 : 51;
  player.speed = damp(player.speed, targetSpeed, boosting ? 2.2 : 1.4, dt);
  const agility = boosting ? 0.82 : 1;
  player.yaw += inp.yaw * 0.92 * agility * dt;
  player.pitch += inp.pitch * 0.98 * agility * dt;
  player.pitch = clamp(player.pitch, -1.02, 1.02);
  if (Math.abs(inp.pitch) < 0.02) player.pitch = damp(player.pitch, 0, 0.4, dt);
  player.roll = damp(player.roll, clamp(inp.yaw * 0.55 + inp.roll * 0.95, -1, 1), 6.5, dt);
  player.yaw = wrapAngle(player.yaw);
  _euler.set(player.pitch, player.yaw, player.roll, 'YXZ');
  player.forward.set(0, 0, -1).applyEuler(_euler);
  player.vel.copy(player.forward).multiplyScalar(player.speed);
  player.pos.addScaledVector(player.vel, dt);

  // Missile recharge
  if (player.missiles < MSL_MAX) {
    player.missileRegen += dt;
    if (player.missileRegen >= MSL_REGEN) { player.missileRegen = 0; player.missiles++; }
  } else {
    player.missileRegen = 0;
  }
  if (player.invuln > 0) player.invuln -= dt;

  // Apply transform before weapons use muzzle positions.
  jet.group.position.copy(player.pos);
  jet.group.rotation.set(player.pitch, player.yaw, player.roll, 'YXZ');
  jet.group.updateMatrixWorld(true);
  jet.updateFlames(dt, game.time, 0.72 + (boosting ? 0.28 : 0), player.boost, true);

  crashCheck();
  return inp;
}

// ---------------------------------------------------------------------------
// Targeting
// ---------------------------------------------------------------------------
function updateTargeting(dt) {
  if (!player.alive) { game.target = null; game.locked = false; game.lockProgress = 0; return; }
  const fwd = player.forward;
  let best = null, bestScore = 99;
  for (const ship of fleet.ships) {
    if (!ship.alive) continue;
    _v1.copy(ship.targetPoint).sub(player.pos);
    const dist = _v1.length();
    if (dist > 1080) continue;
    _v1.multiplyScalar(1 / Math.max(dist, 0.001));
    const angle = Math.acos(clamp(fwd.dot(_v1), -1, 1));
    if (angle > 1.12) continue;
    let score = angle + dist * 0.00034;
    if (ship === game.target) score *= 0.68;
    if (score < bestScore) { bestScore = score; best = ship; }
  }
  if (best !== game.target) {
    game.target = best;
    game.lockProgress = 0;
    game.locked = false;
    game.wasLocked = false;
  }
  if (game.target) {
    _v1.copy(game.target.targetPoint).sub(player.pos);
    const dist = _v1.length();
    _v1.multiplyScalar(1 / Math.max(dist, 0.001));
    const angle = Math.acos(clamp(fwd.dot(_v1), -1, 1));
    if (angle < LOCK_CONE && dist < 960) game.lockProgress = Math.min(LOCK_TIME, game.lockProgress + dt);
    else game.lockProgress = Math.max(0, game.lockProgress - dt * 1.8);
    game.locked = game.lockProgress >= LOCK_TIME;
    if (game.locked && !game.wasLocked) {
      game.wasLocked = true;
      game.lockBeepT = 0.3;
      audio.lockBeep(true);
    }
    if (!game.locked) game.wasLocked = false;
    game.lockBeepT -= dt;
    if (game.lockProgress > 0 && !game.locked && game.lockBeepT <= 0) {
      audio.lockBeep(false);
      game.lockBeepT = 0.15;
    }
  } else {
    game.lockProgress = 0;
    game.locked = false;
  }
}

// ---------------------------------------------------------------------------
// Player weapons
// ---------------------------------------------------------------------------
function fireCannonRound() {
  const side = player.muzzleSide;
  player.muzzleSide *= -1;
  _v1.copy(side > 0 ? jet.muzzleR : jet.muzzleL).applyMatrix4(jet.group.matrixWorld);
  if (game.target && game.target.alive) {
    _v2.copy(game.target.targetPoint).sub(_v1);
    const dist = _v2.length();
    const aimAngle = Math.acos(clamp(player.forward.dot(_v2.normalize()), -1, 1));
    if (aimAngle < AIM_ASSIST_CONE && dist < 820) {
      _v2.copy(game.target.targetPoint).sub(_v1);
      _v2.x += (Math.random() - 0.5) * 0.9;
      _v2.y += (Math.random() - 0.5) * 0.9;
      _v2.z += (Math.random() - 0.5) * 0.9;
      _v2.normalize();
    } else {
      _v2.copy(player.forward);
      _v2.x += (Math.random() - 0.5) * 0.004;
      _v2.y += (Math.random() - 0.5) * 0.004;
      _v2.normalize();
    }
  } else {
    _v2.copy(player.forward);
    _v2.x += (Math.random() - 0.5) * 0.004;
    _v2.y += (Math.random() - 0.5) * 0.004;
    _v2.normalize();
  }
  const speed = 580;
  tracers.add({ x: _v1.x, y: _v1.y, z: _v1.z, px: _v1.x, py: _v1.y, pz: _v1.z, vx: _v2.x * speed, vy: _v2.y * speed, vz: _v2.z * speed, life: 1.05 });
  game.stats.shots++;
  // Muzzle flash (lightweight)
  effects.fire.emit(_v1.x, _v1.y, _v1.z, _v2.x * 25, _v2.y * 25, _v2.z * 25, 0.06, 1.6, 3.4, { r: 1, g: 0.63, b: 0.25 }, 0.8, 0, 2, 1);
  audio.shoot();
}

function updateCannons(dt, inp) {
  const wantFire = inp.fire && player.alive && !game.dying;
  player.firing = wantFire;
  if (!wantFire) {
    player.fireTimer = Math.max(0, player.fireTimer - dt);
    return;
  }
  player.fireTimer -= dt;
  let guard = 0;
  while (player.fireTimer <= 0 && guard++ < 4) {
    fireCannonRound();
    player.fireTimer += 0.068;
  }
}

function updatePlayerTracers(dt) {
  tracers.update(dt);
  const arr = tracers.tracers;
  for (let i = arr.length - 1; i >= 0; i--) {
    const t = arr[i];
    let hit = false;
    for (let k = 0; k < 4 && !hit; k++) {
      const f = k / 3;
      _p.set(lerp(t.px, t.x, f), lerp(t.py, t.y, f), lerp(t.pz, t.z, f));
      for (const ship of fleet.ships) {
        if (!ship.alive) continue;
        if (hitTestShip(ship, _p, 1.2, 2, 6)) {
          game.stats.hits++;
          effects.hitSpark(_p);
          damageShip(ship, 7, 'cannon');
          hit = true;
          break;
        }
      }
    }
    if (hit) arr.splice(i, 1);
  }
}

function fireMissile() {
  if (game.mode !== 'playing' || !player.alive || game.dying) return;
  if (!game.target || !game.target.alive) {
    audio.denied();
    hud.pushRadio('No target. Put a warship in your sights first.', { speaker: 'VECTOR', duration: 1.8, priority: false });
    return;
  }
  if (!game.locked) {
    audio.denied();
    return;
  }
  if (player.missiles <= 0) {
    audio.denied();
    hud.pushRadio('Missile tubes empty — switch to guns.', { speaker: 'VECTOR', duration: 1.8 });
    return;
  }
  const slot = missiles.find((m) => !m.active);
  if (!slot) return;
  player.missiles--;
  game.stats.missilesFired++;
  const side = player.missileSide;
  player.missileSide *= -1;
  _v1.copy(side > 0 ? jet.hardpointR : jet.hardpointL).applyMatrix4(jet.group.matrixWorld);
  slot.active = true;
  slot.mesh.visible = true;
  slot.pos.copy(_v1);
  slot.mesh.quaternion.copy(jet.group.quaternion);
  slot.target = game.target;
  slot.speed = 68;
  slot.age = 0;
  slot.trailAcc = 0;
  audio.missileLaunch();
  game.shake = Math.min(1, game.shake + 0.25);
  // Launch flash
  effects.fire.emit(_v1.x, _v1.y, _v1.z, 0, 0, 0, 0.14, 4, 10, { r: 1, g: 0.6, b: 0.3 }, 0.8, 0, 0, 1);
}

const _qTarget = new THREE.Quaternion();
const _fwdZ = new THREE.Vector3(0, 0, 1);
const _mDir = new THREE.Vector3();

function updateMissiles(dt) {
  for (const m of missiles) {
    if (!m.active) continue;
    m.age += dt;
    if (m.target && m.target.alive) {
      _v1.copy(m.target.targetPoint).sub(m.pos).normalize();
    } else {
      _v1.copy(_fwdZ).applyQuaternion(m.mesh.quaternion);
    }
    _qTarget.setFromUnitVectors(_fwdZ, _v1);
    m.mesh.quaternion.rotateTowards(_qTarget, 2.9 * dt);
    m.speed = Math.min(228, m.speed + 150 * dt);
    _mDir.copy(_fwdZ).applyQuaternion(m.mesh.quaternion);
    m.pos.addScaledVector(_mDir, m.speed * dt);
    m.trailAcc += dt;
    while (m.trailAcc > 0.028) {
      m.trailAcc -= 0.028;
      effects.missileTrail(m.pos, -_mDir.x * m.speed, -_mDir.y * m.speed, -_mDir.z * m.speed);
    }
    // Collision against every live ship (OBB)
    let hitShip = null;
    for (const ship of fleet.ships) {
      if (!ship.alive) continue;
      if (Math.abs(m.pos.z - ship.baseZ) > 155) continue;
      if (hitTestShip(ship, m.pos, 5, 4, 15)) { hitShip = ship; break; }
    }
    if (hitShip) {
      effects.explosion(_p.copy(m.pos), 1.35, { water: false });
      audio.explosion(1.0);
      damageShip(hitShip, 88, 'missile');
      m.active = false; m.mesh.visible = false;
      continue;
    }
    const s = -m.pos.z;
    if (m.age > 8.5 || m.pos.y < 0.5 || s > 2500 || s < -100 || Math.abs(m.pos.x) > 900) {
      if (m.age < 8.2) effects.flak(_p.copy(m.pos));
      m.active = false; m.mesh.visible = false;
    }
  }
}

function clearMissiles() {
  for (const m of missiles) { m.active = false; m.mesh.visible = false; m.target = null; }
}

// ---------------------------------------------------------------------------
// Damage & destruction
// ---------------------------------------------------------------------------
function damageShip(ship, amount, source) {
  if (!ship.alive) return;
  ship.hp = Math.max(0, ship.hp - amount);
  if (source === 'missile') hud.hitMarker(false);
  if (ship.hp <= 0) {
    killShip(ship, source);
  } else {
    hud.hitMarker(false);
  }
}

function killShip(ship, source) {
  ship.alive = false;
  ship.sinking = true;
  ship.sinkT = 0;
  ship.burnAcc = 0;
  ship.blastT = 0;
  ship.burstLeft = 0;
  if (ship.wakeMesh) ship.wakeMesh.visible = false;
  const isCarrier = ship.type === 'carrier';
  const c = _v1.set(ship.baseX, isCarrier ? 28 : 15, ship.baseZ).clone();
  effects.explosion(c, isCarrier ? 2.6 : 1.45, { water: false });
  audio.explosion(isCarrier ? 2.5 : 1.45);
  game.shake = Math.min(1.6, game.shake + (isCarrier ? 1.2 : 0.55) * clamp(1 - c.distanceTo(player.pos) / 900, 0.15, 1));
  if (isCarrier) {
    effects.explosion(c.clone().add(new THREE.Vector3(-34, 2, -64)), 1.9);
    effects.explosion(c.clone().add(new THREE.Vector3(28, 4, 54)), 1.8);
    blasts.push({ pos: c.clone().add(new THREE.Vector3(-22, 10, -30)), t: 0.35, count: 6, scale: 1.7 });
    blasts.push({ pos: c.clone().add(new THREE.Vector3(30, -2, 40)), t: 0.55, count: 4, scale: 1.5 });
  } else {
    blasts.push({ pos: c.clone(), t: 0.25, count: 4, scale: 1.05 });
  }
  const score = isCarrier ? 1500 : 500;
  game.stats.kills++;
  game.stats.score += score;
  hud.markKill(ship, score);
  if (ship === game.target) {
    game.target = null;
    game.locked = false;
    game.lockProgress = 0;
  }
  // Radio chatter for milestones.
  const k = game.stats.kills;
  if (k >= 9) {
    hud.pushRadio('TITAN is down — the strait is ours. Outstanding flying, Skybreaker.', { speaker: 'COMMAND', duration: 4.2, priority: true });
    game.winDelay = 1.85;
    player.invuln = 99;
  } else if (isCarrier) {
    hud.pushRadio('TITAN is going down! Clean up the remaining escorts.', { speaker: 'COMMAND', duration: 3.2, priority: true });
  } else if (k === 3 && !game.flags.msgThree) {
    game.flags.msgThree = true;
    hud.pushRadio('Three down. Keep pressing — watch for flak!', { speaker: 'COMMAND', duration: 2.6 });
  } else if (k === 6 && !game.flags.msgHalf) {
    game.flags.msgHalf = true;
    hud.pushRadio('Six ships burning. You are halfway through the fleet.', { speaker: 'COMMAND', duration: 2.8 });
  } else if (k === 8 && !game.flags.msgOne) {
    game.flags.msgOne = true;
    hud.pushRadio('One hostile left. Finish it and get out of there!', { speaker: 'COMMAND', duration: 2.6 });
  }
}

function damagePlayer(amount) {
  if (!player.alive || player.god || game.dying || game.invuln > 0 || game.winDelay > 0 || game.mode !== 'playing') return;
  player.hp = Math.max(0, player.hp - amount);
  player.invuln = 0.24;
  game.flash = Math.min(1.2, game.flash + 0.62);
  game.shake = Math.min(2.0, game.shake + 0.65);
  audio.hit();
  if (player.hp <= 0) {
    triggerFailure('SHOT DOWN OVER THE FLEET', { water: true });
    return;
  }
  if (player.hp <= 30 && !game.flags.lowHull) {
    game.flags.lowHull = true;
    hud.pushRadio('Hull critical! Break off and evade!', { speaker: 'VECTOR', duration: 2.6, priority: true });
    audio.alarm();
  }
}

function triggerFailure(reason, opts = {}) {
  if (!player.alive || game.mode !== 'playing') return;
  player.alive = false;
  player.hp = 0;
  player.firing = false;
  game.dying = true;
  game.loseDelay = 1.45;
  game.loseReason = reason;
  game.dyingWater = !!opts.water;
  game.shake = 2.0;
  game.flash = 1.2;
  game.target = null;
  game.locked = false;
  game.lockProgress = 0;
  jet.group.visible = false;
  _p.copy(player.pos);
  if (opts.water) _p.y = Math.max(_p.y, 3);
  effects.explosion(_p, 2.5, { water: !!opts.water });
  blasts.push({ pos: _p.clone(), t: 0.2, count: 4, scale: 1.6 });
  audio.explosion(2.4);
  audio.setEngine(false, 0, 0);
  hud.hideTargeting();
  hud.pushRadio('Skybreaker is down! All units—', { speaker: 'COMMAND', duration: 2, priority: true });
  updateAudioToggle();
}

function finishMission(success) {
  if (game.mode !== 'playing') return;
  input.keys.clear();
  game.mouseFire = false;
  input.fire = false;
  input.boost = false;
  player.firing = false;
  audio.setEngine(false, 0, 0);
  clearMissiles();
  enemyShots = [];
  enemyShotPool.clear();
  tracers.clear();
  game.shotsNear = 0;
  hud.hideTargeting();
  const hull = success ? player.hp : 0;
  const acc = game.stats.shots > 0 ? Math.round((game.stats.hits / game.stats.shots) * 100) : 0;
  if (success) {
    game.mode = 'won';
    game.resultOrbit = 0;
    const timeBonus = Math.max(0, Math.round((150 - game.missionTime) * 6));
    const hullBonus = Math.round(player.hp * 12);
    const total = game.stats.score + timeBonus + hullBonus;
    const rank = player.hp >= 65 && game.missionTime <= 95 ? 'S' : player.hp >= 40 ? 'A' : player.hp >= 20 ? 'B' : 'C';
    game.rank = rank;
    hud.fillResult(true, {
      reason: 'All nine warships destroyed. The strait is open.',
      time: formatTime(game.missionTime), kills: game.stats.kills, hull: player.hp,
      accuracy: acc, score: total, rank,
    });
    audio.ui();
  } else {
    game.mode = 'lost';
    hud.fillResult(false, {
      reason: `${game.loseReason} — ${game.stats.kills} of 9 warships destroyed.`,
      time: formatTime(game.missionTime), kills: game.stats.kills, hull: 0,
      accuracy: acc, score: game.stats.score, rank: '—',
    });
    audio.denied();
  }
  jet.group.visible = success;
  document.getElementById('hud').classList.remove('active');
  document.getElementById('btn-pause').classList.remove('show');
  document.body.classList.remove('in-mission');
  document.getElementById('result').classList.add('active');
}

function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Enemy fire
// ---------------------------------------------------------------------------
function gauss() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function spawnEnemyShot(ship, dist) {
  const carrier = ship.type === 'carrier';
  const lx = (Math.random() < 0.5 ? -1 : 1) * (carrier ? 18 : 5.6);
  const lz = (Math.random() < 0.5 ? -1 : 1) * (carrier ? 55 : 21);
  const ox = ship.baseX + lx * ship.cosH + lz * ship.sinH;
  const oz = ship.baseZ - lx * ship.sinH + lz * ship.cosH;
  const oy = ship.group.position.y + (carrier ? 32 : 17);
  const t = dist / ship.shotSpeed;
  const lead = carrier ? 0.58 : 0.64;
  const sigma = (carrier ? 7.8 : 8.2) + dist * 0.0135 + (player.boosting ? 13 : 0);
  let ax = player.pos.x + player.vel.x * t * lead + gauss() * sigma;
  let ay = player.pos.y + player.vel.y * t * lead + gauss() * sigma * 0.82;
  let az = player.pos.z + player.vel.z * t * lead + gauss() * sigma;
  _v1.set(ax - ox, ay - oy, az - oz);
  const len = _v1.length();
  _v1.multiplyScalar(1 / Math.max(len, 0.001));
  const sp = ship.shotSpeed;
  const shot = {
    x: ox, y: oy, z: oz, px: ox, py: oy, pz: oz,
    vx: _v1.x * sp, vy: _v1.y * sp, vz: _v1.z * sp,
    life: 7.0, damage: ship.shotDamage, radius: 11.5, carrier,
    cr: carrier ? 1.0 : 1.0, cg: carrier ? 0.42 : 0.58, cb: carrier ? 0.22 : 0.26,
    flak: false,
  };
  enemyShots.push(shot);
  enemyShotPool.add(shot);
  enemySfxT = 0;
}

function updateFleetFiring(dt) {
  if (!game.fleetEngaged || !player.alive || game.dying) return;
  enemySfxT -= dt;
  const s = -player.pos.z;
  for (const ship of fleet.ships) {
    if (!ship.alive) continue;
    ship.fireTimer -= dt;
    ship.shotDelay -= dt;
    const dist = ship.targetPoint.distanceTo(player.pos);
    const inRange = dist < 840 && s > FLEET_TRIGGER - 30;
    if (ship.burstLeft <= 0 && ship.fireTimer <= 0 && inRange) {
      ship.burstLeft = ship.burstCount;
      ship.shotDelay = 0;
      ship.fireTimer = ship.fireInterval * (0.85 + Math.random() * 0.3);
    }
    if (ship.burstLeft > 0 && ship.shotDelay <= 0) {
      // Fire the burst; slightly dampen burst speed when the player is very close.
      spawnEnemyShot(ship, Math.max(60, dist));
      ship.burstLeft--;
      ship.shotDelay = 0.085;
    }
    if (ship.fireTimer < -0.4) ship.fireTimer = -0.1 + Math.random() * 0.2;
  }
  if (enemySfxT <= 0) {
    enemySfxT = 0.17 + Math.random() * 0.08;
    const d = fleet.ships.find((sh) => sh.alive);
    audio.enemyFire(0.7);
  }
}

function updateEnemyShots(dt) {
  const canHit = player.alive && !game.dying && game.mode === 'playing' && game.winDelay <= 0;
  let near = 0;
  const arr = enemyShots;
  for (let i = arr.length - 1; i >= 0; i--) {
    const sh = arr[i];
    sh.px = sh.x; sh.py = sh.y; sh.pz = sh.z;
    sh.life -= dt;
    sh.x += sh.vx * dt; sh.y += sh.vy * dt; sh.z += sh.vz * dt;
    const dx = sh.x - player.pos.x, dy = sh.y - player.pos.y, dz = sh.z - player.pos.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 420) near++;
    // Swept hit check: closest approach along this frame's segment.
    if (canHit && d < 26) {
      let tBest = clamp(-((sh.px - player.pos.x) * sh.vx + (sh.py - player.pos.y) * sh.vy + (sh.pz - player.pos.z) * sh.vz) / (sh.vx * sh.vx + sh.vy * sh.vy + sh.vz * sh.vz), 0, dt);
      const cx = sh.px + sh.vx * tBest - player.pos.x;
      const cy = sh.py + sh.vy * tBest - player.pos.y;
      const cz = sh.pz + sh.vz * tBest - player.pos.z;
      const cd = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (cd < sh.radius) {
        _p.set(player.pos.x + cx, player.pos.y + cy, player.pos.z + cz);
        effects.flak(_p);
        damagePlayer(sh.damage);
        arr.splice(i, 1);
        continue;
      }
    }
    if (!sh.flak && d < 26) {
      sh.flak = true;
      effects.flak(_p.set(sh.x, sh.y, sh.z));
    }
    if (sh.life <= 0 || sh.y < 0.4) {
      if (d < 220 && sh.y >= 0.4) effects.flak(_p.set(sh.x, sh.y, sh.z));
      arr.splice(i, 1);
    }
  }
  game.shotsNear = near;
  enemyShotPool.sync();
}

// ---------------------------------------------------------------------------
// Blasts, burning wrecks, blasts scheduling
// ---------------------------------------------------------------------------
function updateBlastsAndBurning(dt) {
  for (let i = blasts.length - 1; i >= 0; i--) {
    const b = blasts[i];
    b.t -= dt;
    if (b.t > 0) continue;
    if (b.count > 0) {
      b.count--;
      const spread = b.scale > 1.3 ? 70 : 34;
      _p.set(b.pos.x + (Math.random() - 0.5) * spread, Math.max(3, b.pos.y + (Math.random() - 0.5) * 18), b.pos.z + (Math.random() - 0.5) * spread * 1.6);
      effects.explosion(_p, b.scale * (0.7 + Math.random() * 0.45), { water: false });
      b.t = 0.22 + Math.random() * 0.38;
    } else {
      blasts.splice(i, 1);
    }
  }
  // Sinking wrecks pour smoke and fire for a few seconds.
  for (const ship of fleet.ships) {
    if (!ship.sinking || ship.sinkT > 6.2) continue;
    ship.burnAcc -= dt;
    if (ship.burnAcc <= 0) {
      const carrier = ship.type === 'carrier';
      ship.burnAcc = carrier ? 0.035 : 0.065;
      _p.set(
        ship.baseX + (Math.random() - 0.5) * (carrier ? 90 : 40),
        ship.group.position.y + (carrier ? 30 : 14) + Math.random() * 8,
        ship.baseZ + (Math.random() - 0.5) * (carrier ? 150 : 65)
      );
      effects.burnPuff(_p, carrier ? 1.8 : 1.0);
    }
  }
}

// ---------------------------------------------------------------------------
// Fleet engagement & story beats
// ---------------------------------------------------------------------------
function engageFleet() {
  if (game.fleetEngaged) return;
  game.fleetEngaged = true;
  game.sectorReached = 3;
  game.currentSector = 3;
  hud.setSector(3, SECTORS[3].name, SECTORS[3].tag);
  hud.showBanner('SECTOR 03 // 1.30 – 2.00 KM', 'IRON TIDE FLEET', '9 HOSTILE WARSHIPS · WEAPONS FREE', true);
  hud.pushRadio('Contact! Nine hostile warships guarding the strait. Sink every one of them!', { speaker: 'COMMAND', duration: 4.2, priority: true });
  audio.alarm();
  for (const ship of fleet.ships) {
    ship.fireTimer = 0.75 + Math.random() * 1.9;
    ship.burstLeft = 0;
  }
}

function updateStory(dt) {
  const s = -player.pos.z;
  if (s >= 430 && !game.flags.msg420) {
    game.flags.msg420 = true;
    hud.pushRadio('Eagle Range behind you. Neo Harbor dead ahead — stay in the canyon.', { speaker: 'COMMAND', duration: 3.4 });
  }
  if (s >= 1085 && !game.flags.msgCoast) {
    game.flags.msgCoast = true;
    hud.pushRadio('Coastal defense zone ahead. Arm missiles and watch for flak.', { speaker: 'COMMAND', duration: 3.2 });
  }
  if (!game.fleetEngaged && s >= FLEET_TRIGGER) engageFleet();
  if (s >= 2000 && !game.flags.passed2k && fleet.ships.some((sh) => sh.alive)) {
    game.flags.passed2k = true;
    hud.pushRadio('You are past the 2 km mark. Turn back and finish the fleet!', { speaker: 'VECTOR', duration: 2.8, priority: true });
  }
  // Low hull trail smoke
  if (player.hp < 42 && player.alive) {
    player.lowSmokeT -= dt;
    if (player.lowSmokeT <= 0) {
      player.lowSmokeT = 0.065;
      _v1.set(0, 0.6, -11).applyMatrix4(jet.group.matrixWorld);
      effects.smokePuff(_v1, -player.vel.x * 0.12, -player.vel.y * 0.12 + 1.5, -player.vel.z * 0.12, player.hp < 22 ? 1.25 : 0.8);
    }
  }
}

// ---------------------------------------------------------------------------
// HUD glue
// ---------------------------------------------------------------------------
function currentSectorFor(s) {
  if (s < MOUNTAIN_END) return 1;
  if (s < FLEET_TRIGGER) return 2;
  return 3;
}

function updateSectorDisplay(s) {
  if (game.fleetEngaged) return;
  const sec = currentSectorFor(s);
  if (sec !== game.currentSector) {
    game.currentSector = sec;
    hud.setSector(sec, SECTORS[sec].name, SECTORS[sec].tag);
  }
  if (sec === 2 && game.sectorReached < 2) {
    game.sectorReached = 2;
    hud.showBanner('SECTOR 02 // 0.65 – 1.30 KM', 'NEO HARBOR', 'THE GLASS DISTRICT', false);
    hud.pushRadio('Neo Harbor control: stay in the corridor and mind the towers, Skybreaker.', { speaker: 'NEO HARBOR', duration: 3.4 });
    audio.ui();
  }
}

// ---------------------------------------------------------------------------
// Mission lifecycle
// ---------------------------------------------------------------------------
function resetFleet() {
  for (const ship of fleet.ships) {
    ship.alive = true;
    ship.hp = ship.maxHp;
    ship.sinking = false;
    ship.sinkT = 0;
    ship.burstLeft = 0;
    ship.shotDelay = 0;
    ship.fireTimer = 1 + Math.random() * 3;
    ship.burnAcc = 0;
    ship.group.visible = true;
    ship.group.position.set(ship.baseX, 0, ship.baseZ);
    ship.group.rotation.set(0, ship.heading, 0);
    if (ship.wakeMesh) ship.wakeMesh.visible = true;
    ship.group.updateMatrixWorld(true);
    ship.targetPoint.copy(ship.aimLocal).applyMatrix4(ship.group.matrixWorld);
  }
}

function clearTransientFx() {
  effects.clear();
  tracers.clear();
  enemyShotPool.clear();
  enemyShots = [];
  blasts = [];
  clearMissiles();
}

function resetInputs() {
  input.keys.clear();
  input.joyX = 0; input.joyY = 0; input.boost = false; input.fire = false;
  game.mouseFire = false;
  const knob = document.getElementById('joystick-knob');
  if (knob) knob.style.transform = 'translate(-50%, -50%)';
  document.querySelectorAll('.touch-btn.pressed').forEach((b) => b.classList.remove('pressed'));
}

function startMission() {
  audio.init();
  audio.ui();
  resetInputs();
  document.querySelectorAll('.overlay.active').forEach((o) => o.classList.remove('active'));
  hud.resetMission();
  clearTransientFx();
  resetFleet();
  // Player state
  player.pos.set(0, 96, 0);
  player.yaw = 0; player.pitch = 0; player.roll = 0;
  player.speed = 50; player.boost = 0; player.boostEnergy = 100; player.boosting = false;
  player.hp = player.maxHp; player.alive = true;
  player.missiles = 12; player.missileRegen = 0;
  player.forward.set(0, 0, -1); player.vel.set(0, 0, -51);
  player.fireTimer = 0; player.firing = false; player.muzzleSide = 1; player.missileSide = 1;
  player.invuln = 0.6; player.lowSmokeT = 0;
  jet.group.visible = true;
  jet.group.position.copy(player.pos);
  jet.group.rotation.set(0, 0, 0);
  jet.group.updateMatrixWorld(true);
  jet.updateFlames(0, 0, 0.7, 0, true);
  // Game state
  game.mode = 'playing';
  game.missionTime = 0;
  game.currentSector = 1; game.sectorReached = 1;
  game.fleetEngaged = false;
  game.target = null; game.lockProgress = 0; game.locked = false; game.lockBeepT = 0; game.wasLocked = false;
  game.flash = 0; game.shake = 0; game.boundaryT = 0; game.shotsNear = 0;
  game.winDelay = 0; game.dying = false; game.loseDelay = 0; game.loseReason = '';
  game.flags = { msg420: false, msgCoast: false, lowHull: false, passed2k: false, msgHalf: false, msgThree: false, msgOne: false };
  game.stats = { shots: 0, hits: 0, missilesFired: 0, kills: 0, score: 0 };
  game.mode = 'playing';
  hud.setSector(1, SECTORS[1].name, SECTORS[1].tag);
  hud.refs.fleetPanel.classList.remove('engaged');
  document.getElementById('hud').classList.add('active');
  document.body.classList.add('in-mission');
  camera.fov = 64; camera.updateProjectionMatrix();
  updateChaseCamera(0, true, false);
  hud.showBanner('SECTOR 01 // 0.00 – 0.65 KM', 'MOUNTAIN PASS', 'EAGLE RANGE · STAY LOW, FLY FAST', false);
  hud.pushRadio('Skybreaker, you are cleared for the 2 km run. Stay low through the pass.', { speaker: 'COMMAND', duration: 3.6, priority: true });
  audio.setEngine(true, 0.5, 0);
  audioEngineOn = true;
  document.getElementById('btn-pause').classList.add('show');
}

function toMenu() {
  resetInputs();
  audio.setEngine(false, 0, 0);
  audioEngineOn = false;
  hud.hideTargeting();
  hud.resetMission();
  clearTransientFx();
  resetFleet();
  player.alive = true; player.hp = player.maxHp;
  jet.group.visible = true;
  game.mode = 'menu';
  game.dying = false; game.winDelay = 0; game.fleetEngaged = false;
  game.target = null; game.locked = false; game.lockProgress = 0;
  game.flash = 0; game.shake = 0; game.boundaryT = 0;
  document.getElementById('hud').classList.remove('active');
  document.body.classList.remove('in-mission');
  document.getElementById('btn-pause').classList.remove('show');
  document.querySelectorAll('.overlay.active').forEach((o) => o.classList.remove('active'));
  document.getElementById('menu').classList.add('active');
  menuState.s = 24;
  updateMenuFlight(0, game.time, true);
}

function togglePause() {
  if (game.mode === 'playing') {
    if (game.dying) return;
    game.mode = 'paused';
    resetInputs();
    player.firing = false;
    audio.setEngine(false, 0, 0);
    document.getElementById('pause').classList.add('active');
    document.getElementById('btn-pause').classList.remove('show');
  } else if (game.mode === 'paused') {
    game.mode = 'playing';
    audio.setEngine(true, player.speed / 83, player.boost);
    document.getElementById('pause').classList.remove('active');
    document.getElementById('btn-pause').classList.add('show');
    lastFrame = performance.now();
  }
}

// ---------------------------------------------------------------------------
// Per-mode updates
// ---------------------------------------------------------------------------
function updateDeath(dt) {
  game.flash = Math.max(0, game.flash - dt * 2.2);
  game.shake = Math.max(0, game.shake - dt * 1.9);
  game.loseDelay -= dt;
  player.boost = damp(player.boost, 0, 3, dt);
  updateFleetFiring(dt);
  updateEnemyShots(dt);
  updateBlastsAndBurning(dt);
  updateChaseCamera(dt, false, false);
  hud.updateCombat({
    player, target: null, lockProgress: 0, locked: false, camera,
    width: window.innerWidth, height: window.innerHeight, dt, time: game.time,
    shotsNear: 0, boundary: 0, engaged: game.fleetEngaged, flash: game.flash,
  });
  if (game.loseDelay <= 0) finishMission(false);
}

function updatePlaying(dt) {
  if (game.dying) { updateDeath(dt); return; }
  game.missionTime += dt;
  game.flash = Math.max(0, game.flash - dt * 2.2);
  if (game.boundaryT > 0) game.boundaryT = Math.max(0, game.boundaryT - dt);
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 2.7);

  const inp = updatePlayerFlight(dt);
  if (!player.alive) {
    // crashCheck already triggered failure this frame — finish the visual frame.
    updateChaseCamera(dt, false, false);
    updateBlastsAndBurning(dt);
    updateEnemyShots(dt);
    updateFleetFiring(dt);
    hud.updateCombat({
      player, target: null, lockProgress: 0, locked: false, camera,
      width: window.innerWidth, height: window.innerHeight, dt, time: game.time,
      shotsNear: 0, boundary: 0, engaged: game.fleetEngaged, flash: game.flash,
    });
    return;
  }

  updateSectorDisplay(-player.pos.z);
  updateTargeting(dt);
  // Must update camera before weapons/hud projections so target boxes line up.
  updateChaseCamera(dt, false, false);
  jet.group.updateMatrixWorld(true);
  updateCannons(dt, inp);
  updatePlayerTracers(dt);
  updateMissiles(dt);
  updateFleetFiring(dt);
  updateEnemyShots(dt);
  updateBlastsAndBurning(dt);
  updateStory(dt);

  // Win countdown
  if (game.winDelay > 0) {
    game.winDelay -= dt;
    if (game.winDelay <= 0) {
      finishMission(true);
      return;
    }
  }

  hud.updateCombat({
    player, target: game.target, lockProgress: game.lockProgress, locked: game.locked, camera,
    width: window.innerWidth, height: window.innerHeight, dt, time: game.time,
    shotsNear: game.shotsNear, boundary: game.boundaryT, engaged: game.fleetEngaged, flash: game.flash,
  });

  // Engine audio follows throttle/boost.
  const throttle = clamp((player.speed - 32) / 52, 0, 1);
  audio.setEngine(true, throttle, player.boost);
  audioEngineOn = true;
}

function updateResult(dt) {
  game.flash = Math.max(0, game.flash - dt * 2.5);
  game.resultOrbit += dt * (game.mode === 'won' ? 0.24 : 0.03);
  updateBlastsAndBurning(dt);
  // Keep enemy flak visuals alive if any slipped through.
  updateEnemyShots(dt);
  if (game.mode === 'won') {
    const p = player.pos;
    const a = game.resultOrbit;
    const r = 36 + Math.sin(a * 0.6) * 5;
    camera.position.set(p.x + Math.sin(a) * r, p.y + 7.5 + Math.sin(a * 0.7) * 2.4, p.z + Math.cos(a) * r);
    camera.up.set(0, 1, 0);
    camera.lookAt(p.x, p.y + 0.2, p.z - 2);
    camera.fov = damp(camera.fov, 54, 2, dt);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    jet.group.visible = true;
    jet.updateFlames(dt, game.time, 0.55, 0.0, true);
  } else {
    if (game.shake > 0.002) {
      camera.position.x += (Math.random() - 0.5) * game.shake * 0.8;
      camera.position.y += (Math.random() - 0.5) * game.shake * 0.8;
      game.shake = Math.max(0, game.shake - dt * 1.6);
    }
  }
}

// ---------------------------------------------------------------------------
// Input wiring
// ---------------------------------------------------------------------------
function onKeyDown(e) {
  const code = e.code;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(code)) e.preventDefault();
  if (e.repeat) {
    if (game.mode === 'playing') input.keys.add(code);
    return;
  }
  if (code === 'KeyM') { toggleMute(); return; }
  if (code === 'Escape' || code === 'KeyP') {
    if (game.mode === 'playing' || game.mode === 'paused') togglePause();
    return;
  }
  if (game.mode === 'menu') {
    if (code === 'Enter') startMission();
    return;
  }
  if (game.mode === 'won' || game.mode === 'lost') {
    if (code === 'Enter') startMission();
    return;
  }
  if (game.mode === 'playing') {
    input.keys.add(code);
    if (code === 'KeyF' || code === 'KeyR') fireMissile();
  }
}
function onKeyUp(e) {
  input.keys.delete(e.code);
}
window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', () => { input.keys.clear(); game.mouseFire = false; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'playing' && !game.dying) togglePause();
});

// Mouse fire / right click missile on the canvas
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (game.mode !== 'playing') return;
  if (e.pointerType === 'mouse') {
    if (e.button === 0) game.mouseFire = true;
    if (e.button === 2) fireMissile();
  }
});
window.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'mouse' && e.button === 0) game.mouseFire = false;
});

// Touch joystick
(function setupJoystick() {
  const joy = document.getElementById('joystick');
  const knob = document.getElementById('joystick-knob');
  if (!joy || !knob) return;
  let pointerId = null;
  const radius = 46;
  function setFromEvent(e) {
    const rect = joy.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let dx = (e.clientX - cx) / (rect.width * 0.32);
    let dy = (e.clientY - cy) / (rect.height * 0.32);
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    input.joyX = dx; input.joyY = dy;
    knob.style.transform = `translate(calc(-50% + ${dx * radius}px), calc(-50% + ${dy * radius}px))`;
  }
  function reset(e) {
    if (pointerId !== null && e && e.pointerId !== pointerId) return;
    pointerId = null;
    input.joyX = 0; input.joyY = 0;
    knob.style.transform = 'translate(-50%, -50%)';
    joy.classList.remove('active');
  }
  joy.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (game.mode !== 'playing') return;
    pointerId = e.pointerId;
    try { joy.setPointerCapture(pointerId); } catch (err) { /* noop */ }
    joy.classList.add('active');
    setFromEvent(e);
  });
  joy.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    setFromEvent(e);
  });
  joy.addEventListener('pointerup', reset);
  joy.addEventListener('pointercancel', reset);
  joy.addEventListener('lostpointercapture', reset);
})();

function bindHoldButton(id, prop) {
  const b = document.getElementById(id);
  if (!b) return;
  const down = (e) => {
    e.preventDefault();
    if (game.mode !== 'playing') return;
    input[prop] = true;
    b.classList.add('pressed');
    try { b.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
  };
  const up = (e) => {
    if (e) e.preventDefault();
    input[prop] = false;
    b.classList.remove('pressed');
  };
  b.addEventListener('pointerdown', down);
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('lostpointercapture', up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindHoldButton('btn-fire', 'fire');
bindHoldButton('btn-boost', 'boost');
(function bindMissileButton() {
  const b = document.getElementById('btn-touch-missile');
  if (!b) return;
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fireMissile();
    b.classList.add('pressed');
    setTimeout(() => b.classList.remove('pressed'), 130);
  });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
})();

// Buttons
function bindClick(id, fn) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', (e) => { e.preventDefault(); el.blur(); fn(); });
}
bindClick('btn-launch', startMission);
bindClick('btn-resume', togglePause);
bindClick('btn-pause-restart', () => { document.getElementById('pause').classList.remove('active'); startMission(); });
bindClick('btn-pause-menu', () => { document.getElementById('pause').classList.remove('active'); toMenu(); });
bindClick('btn-retry', startMission);
bindClick('btn-menu', toMenu);
bindClick('btn-pause', () => { if (game.mode === 'playing') togglePause(); });

// Resize
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  const coarse = window.matchMedia('(pointer: coarse)').matches || w <= 820;
  const dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
resize();

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
let lastFrame = performance.now();
let fpsAcc = 0, fpsFrames = 0;

function frame(now) {
  const dt = Math.min(Math.max((now - lastFrame) / 1000, 0.001), 0.05);
  lastFrame = now;
  game.time += dt;
  const mode = game.mode;
  if (mode === 'paused') {
    renderer.render(scene, camera);
    return;
  }
  world.update(dt, game.time, camera);
  fleet.update(dt, game.time);

  if (mode === 'menu') {
    updateMenuFlight(dt, game.time, false);
    // Keep menu view clean of leftover FX.
    effects.update(dt, camera, renderer);
  } else if (mode === 'playing') {
    updatePlaying(dt);
    effects.update(dt, camera, renderer);
  } else {
    updateResult(dt);
    effects.update(dt, camera, renderer);
  }
  // FPS diagnostics available for testing.
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 1) {
    window.__skybreakerFps = Math.round(fpsFrames / fpsAcc);
    fpsAcc = 0; fpsFrames = 0;
  }
  renderer.render(scene, camera);
}

// Initial boot into the menu with a live scenic flyover.
resetFleet();
hud.resetMission();
document.getElementById('hud').classList.remove('active');
document.getElementById('btn-pause').classList.remove('show');
document.getElementById('menu').classList.add('active');
updateAudioToggle();
updateMenuFlight(0, 0, true);
lastFrame = performance.now();
renderer.setAnimationLoop(frame);

// Test / debugging hook (also useful for automated verification).
window.__SKYBREAKER__ = {
  game, player, fleet, world, camera, renderer, effects, hud, audio, jet,
  startMission, toMenu, togglePause, fireMissile, damageShip, killShip, triggerFailure,
  finishMission, updateTargeting, enemyShots: () => enemyShots, blasts: () => blasts, missiles: () => missiles,
  setGodMode(v) { player.god = !!v; },
};
