import * as THREE from '../vendor/three.module.min.js';
import { clamp, smoothstep } from './utils.js';

export const LOCK_TIME = 0.55;

export function createHud() {
  const $ = (id) => document.getElementById(id);
  const refs = {
    hud: $('hud'),
    courseMarker: $('course-marker'),
    courseDist: $('course-dist'),
    sectorNum: $('sector-num'),
    sectorName: $('sector-name'),
    sectorTag: $('sector-tag'),
    sectorChip: $('sector-chip'),
    hullPanel: $('hull-panel'),
    hullFill: $('hull-fill'),
    hullText: $('hull-text'),
    speedPanel: $('speed-panel'),
    speedValue: $('speed-value'),
    boostFill: $('boost-fill'),
    missileCount: $('missile-count'),
    missilePanel: $('missile-panel'),
    touchMissileCount: $('touch-msl-count'),
    fleetCount: $('fleet-count'),
    fleetPips: $('fleet-pips'),
    fleetPanel: $('fleet-panel'),
    targetLayer: $('target-layer'),
    tags: $('enemy-tags'),
    targetBox: $('target-box'),
    tbId: $('tb-id'),
    tbName: $('tb-name'),
    tbClass: $('tb-class'),
    tbDist: $('tb-dist'),
    tbHpFill: $('tb-hp-fill'),
    tbLockFill: $('tb-lock-fill'),
    tbState: $('tb-state'),
    tbLock: $('tb-lock'),
    reticle: $('reticle'),
    hitMarker: $('hit-marker'),
    vignette: $('damage-vignette'),
    incoming: $('incoming-warning'),
    boundary: $('boundary-warning'),
    banner: $('sector-banner'),
    sbKicker: $('sb-kicker'),
    sbTitle: $('sb-title'),
    sbSub: $('sb-sub'),
    radio: $('radio'),
    radioSpeaker: $('radio-speaker'),
    radioText: $('radio-text'),
    killFeed: $('kill-feed'),
    radar: $('radar'),
    lowHullWarn: $('low-hull-warning'),
  };
  const ctx = refs.radar.getContext('2d');
  refs.radar.width = 220; refs.radar.height = 220;

  const proj = new THREE.Vector3();
  let tags = [];
  let pips = [];
  let shipsRef = [];
  let bannerTimer = 0;
  let hitTimer = 0;
  let currentTarget = null;
  let totalShips = 9;
  let aliveShips = 9;
  let radioCur = null, radioQueue = [], radioGap = 0;
  let lastHullText = '', lastDistText = '', lastSpeedText = '', lastMslText = '';
  let incomingOn = false, boundaryOn = false;

  function setupFleet(ships) {
    shipsRef = ships;
    totalShips = ships.length;
    aliveShips = ships.length;
    refs.tags.innerHTML = '';
    refs.fleetPips.innerHTML = '';
    tags = [];
    pips = [];
    ships.forEach((ship, i) => {
      const tag = document.createElement('div');
      tag.className = 'enemy-tag' + (ship.type === 'carrier' ? ' carrier' : '');
      tag.innerHTML = `<span class="et-dot"></span><span class="et-id">${ship.id}</span><span class="et-dist">0m</span>`;
      refs.tags.appendChild(tag);
      tags.push({ el: tag, distEl: tag.querySelector('.et-dist'), ship, last: '' });
      const pip = document.createElement('span');
      pip.className = 'fleet-pip' + (ship.type === 'carrier' ? ' carrier' : '');
      pip.title = `${ship.id} ${ship.name}`;
      refs.fleetPips.appendChild(pip);
      pips.push(pip);
    });
  }

  function resetMission() {
    clearTimeout(bannerTimer);
    clearTimeout(hitTimer);
    refs.banner.classList.remove('show', 'danger');
    refs.hitMarker.classList.remove('show', 'kill');
    refs.killFeed.innerHTML = '';
    refs.radio.classList.remove('show');
    refs.vignette.style.opacity = '0';
    refs.targetBox.classList.remove('visible', 'locked', 'locking');
    currentTarget = null;
    radioCur = null; radioQueue = []; radioGap = 0;
    incomingOn = false; boundaryOn = false;
    refs.incoming.classList.remove('show');
    refs.boundary.classList.remove('show');
    refs.lowHullWarn.classList.remove('show');
    refs.hullPanel.classList.remove('low', 'critical');
    refs.speedPanel.classList.remove('boosting');
    refs.fleetPanel.classList.remove('engaged', 'clear');
    tags.forEach((t) => { t.el.classList.remove('show'); t.last = ''; t.distEl.textContent = '0m'; });
    pips.forEach((p) => p.classList.remove('down', 'burning'));
    aliveShips = totalShips;
    refs.fleetCount.textContent = `${aliveShips} / ${totalShips}`;
    lastHullText = lastDistText = lastSpeedText = lastMslText = '';
    refs.speedValue.textContent = '---';
    refs.hullText.textContent = '100%';
    refs.hullFill.style.width = '100%';
    refs.boostFill.style.width = '100%';
    refs.courseMarker.style.left = '0%';
    refs.courseDist.textContent = '0000';
    refs.missileCount.textContent = '12/18';
    refs.touchMissileCount.textContent = '12';
  }

  function setSector(num, name, tag) {
    refs.sectorNum.textContent = `0${num}`;
    refs.sectorName.textContent = name;
    refs.sectorTag.textContent = tag;
    refs.sectorChip.dataset.sector = String(num);
  }

  function setTargetText(ship) {
    if (ship === currentTarget) return;
    currentTarget = ship;
    if (!ship) {
      refs.targetBox.classList.remove('visible', 'locked', 'locking');
      return;
    }
    refs.tbId.textContent = ship.id;
    refs.tbName.textContent = ship.name;
    refs.tbClass.textContent = ship.cls;
    refs.targetBox.classList.toggle('carrier', ship.type === 'carrier');
  }

  function markKill(ship, score) {
    const idx = shipsRef.indexOf(ship);
    if (idx >= 0) {
      pips[idx].classList.add('down');
      tags[idx].el.classList.remove('show');
    }
    aliveShips = Math.max(0, aliveShips - 1);
    refs.fleetCount.textContent = `${aliveShips} / ${totalShips}`;
    const row = document.createElement('div');
    row.className = 'feed-row' + (ship.type === 'carrier' ? ' carrier' : '');
    row.innerHTML = `<span class="feed-icon">✕</span><span class="feed-name">${ship.id} ${ship.name}</span><span class="feed-score">+${score}</span>`;
    refs.killFeed.prepend(row);
    while (refs.killFeed.children.length > 4) refs.killFeed.lastChild.remove();
    setTimeout(() => row.classList.add('out'), 2600);
    setTimeout(() => row.remove(), 3300);
  }

  function showBanner(kicker, title, sub, danger = false) {
    refs.sbKicker.textContent = kicker;
    refs.sbTitle.textContent = title;
    refs.sbSub.textContent = sub;
    refs.banner.classList.toggle('danger', danger);
    refs.banner.classList.remove('show');
    // Force reflow so the animation restarts.
    void refs.banner.offsetWidth;
    refs.banner.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => refs.banner.classList.remove('show'), 3300);
  }

  function pushRadio(text, opts = {}) {
    const { speaker = 'COMMAND', duration = 3.2, priority = false } = opts;
    const msg = { speaker, text, duration };
    if (priority) { radioQueue.length = 0; if (radioCur) { radioCur.t = radioCur.duration; radioGap = 0.25; } }
    if (radioQueue.length >= 4) radioQueue.shift();
    radioQueue.push(msg);
  }

  function updateRadio(dt) {
    if (radioCur) {
      radioCur.t -= dt;
      if (radioCur.t <= 0) {
        refs.radio.classList.remove('show');
        radioCur = null;
        radioGap = 0.3;
      }
    } else if (radioQueue.length) {
      radioGap -= dt;
      if (radioGap <= 0) {
        const m = radioQueue.shift();
        radioCur = { ...m, t: m.duration };
        refs.radioSpeaker.textContent = m.speaker;
        refs.radioText.textContent = m.text;
        refs.radio.classList.remove('show');
        void refs.radio.offsetWidth;
        refs.radio.classList.add('show');
      }
    }
  }

  function hitMarker(kill = false) {
    refs.hitMarker.classList.remove('show', 'kill');
    void refs.hitMarker.offsetWidth;
    refs.hitMarker.classList.toggle('kill', kill);
    refs.hitMarker.classList.add('show');
    clearTimeout(hitTimer);
    hitTimer = setTimeout(() => refs.hitMarker.classList.remove('show'), kill ? 220 : 90);
  }

  function setIncoming(on) {
    if (on === incomingOn) return;
    incomingOn = on;
    refs.incoming.classList.toggle('show', on);
  }
  function setBoundary(on) {
    if (on === boundaryOn) return;
    boundaryOn = on;
    refs.boundary.classList.toggle('show', on);
  }

  function project(world, camera, width, height) {
    proj.copy(world).project(camera);
    return {
      x: (proj.x * 0.5 + 0.5) * width,
      y: (-proj.y * 0.5 + 0.5) * height,
      visible: proj.z > -1 && proj.z < 1,
    };
  }

  function updateCombat(data) {
    const { player, target, lockProgress, locked, camera, width, height, dt, time, shotsNear, boundary, engaged, hp } = data;
    const s = -player.pos.z;
    const shownS = clamp(s, 0, 2000);
    refs.courseMarker.style.left = `${(shownS / 2000) * 100}%`;
    const distText = String(Math.min(2000, Math.max(0, Math.round(s)))).padStart(4, '0');
    if (distText !== lastDistText) { lastDistText = distText; refs.courseDist.textContent = distText; }

    // Hull
    const hpPct = clamp(hp / player.maxHp, 0, 1) * 100;
    const hTxt = `${Math.ceil(hpPct)}%`;
    if (hTxt !== lastHullText) {
      lastHullText = hTxt;
      refs.hullText.textContent = hTxt;
      refs.hullFill.style.width = `${hpPct}%`;
      refs.hullPanel.classList.toggle('low', hpPct <= 55 && hpPct > 28);
      refs.hullPanel.classList.toggle('critical', hpPct <= 28);
    }
    // Speed / boost
    const spTxt = String(Math.round(player.speed)).padStart(3, '0');
    if (spTxt !== lastSpeedText) { lastSpeedText = spTxt; refs.speedValue.textContent = spTxt; }
    refs.boostFill.style.width = `${clamp(player.boostEnergy, 0, 100)}%`;
    refs.speedPanel.classList.toggle('boosting', player.boosting);

    // Missiles
    const mTxt = `${player.missiles}/18`;
    if (mTxt !== lastMslText) {
      lastMslText = mTxt;
      refs.missileCount.textContent = mTxt;
      refs.touchMissileCount.textContent = String(player.missiles);
      refs.missilePanel.classList.toggle('empty', player.missiles <= 0);
    }

    // Reticle
    refs.reticle.classList.toggle('locked', !!target && locked);
    refs.reticle.classList.toggle('tracking', !!target);
    refs.reticle.classList.toggle('firing', !!player.firing);

    // Fleet panel emphasis
    if (engaged) refs.fleetPanel.classList.add('engaged');

    // Primary target box
    setTargetText(target);
    if (target) {
      const p = project(target.targetPoint, camera, width, height);
      const dist = target.targetPoint.distanceTo(player.pos);
      const onScreen = p.visible && p.x > 30 && p.x < width - 30 && p.y > 50 && p.y < height - 50;
      if (onScreen) {
        const size = clamp((target.type === 'carrier' ? 98000 : 38000) / Math.max(dist, 40), 58, target.type === 'carrier' ? 230 : 160);
        refs.targetBox.style.width = `${size}px`;
        refs.targetBox.style.height = `${size}px`;
        refs.targetBox.style.left = `${p.x}px`;
        refs.targetBox.style.top = `${p.y}px`;
        refs.targetBox.classList.add('visible');
        refs.targetBox.classList.toggle('locked', locked);
        refs.targetBox.classList.toggle('locking', !locked);
        refs.tbDist.textContent = `${Math.round(dist)} M`;
        refs.tbHpFill.style.width = `${clamp(target.hp / target.maxHp, 0, 1) * 100}%`;
        refs.tbLockFill.style.width = `${clamp(lockProgress / 0.55, 0, 1) * 100}%`;
        refs.tbState.textContent = locked ? 'LOCKED' : 'LOCKING';
      } else {
        refs.targetBox.classList.remove('visible');
      }
    }

    // Secondary contact tags
    for (const t of tags) {
      const ship = t.ship;
      if (!ship.alive || ship === target) { t.el.classList.remove('show'); continue; }
      proj.set(ship.baseX, ship.topY + 12, ship.baseZ).project(camera);
      const dist = Math.hypot(ship.baseX - player.pos.x, ship.baseZ - player.pos.z);
      const vis = proj.z > -1 && proj.z < 1 && proj.x > -1.05 && proj.x < 1.05 && proj.y > -1.05 && proj.y < 1.05 && dist < 1150;
      if (!vis) { t.el.classList.remove('show'); continue; }
      t.el.classList.add('show');
      const x = (proj.x * 0.5 + 0.5) * width;
      const y = (-proj.y * 0.5 + 0.5) * height;
      t.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      const dtxt = `${Math.round(dist / 5) * 5}m`;
      if (dtxt !== t.last) { t.last = dtxt; t.distEl.textContent = dtxt; }
    }

    // Warnings
    setIncoming(shotsNear >= 2);
    setBoundary(boundary > 0);
    if (refs.lowHullWarn) refs.lowHullWarn.classList.toggle('show', hpPct <= 28 && hpPct > 0);

    // Damage vignette: persistent pulse at low hull + transient hit flash
    const low = smoothstep(45, 5, hpPct) * 0.38 + (hpPct <= 28 && hpPct > 0 ? (0.12 + 0.1 * Math.sin(time * 6.5)) : 0);
    const flash = clamp(data.flash, 0, 1) * 0.75;
    refs.vignette.style.opacity = clamp(low + flash, 0, 1).toFixed(3);

    updateRadio(dt);
    drawRadar(player, target, time);
  }

  function drawRadar(player, target, time) {
    const c = ctx, W = 220, H = 220, cx = 110, cy = 110, R = 94;
    c.clearRect(0, 0, W, H);
    c.save();
    // Background disc
    c.beginPath(); c.arc(cx, cy, R + 8, 0, Math.PI * 2);
    c.fillStyle = 'rgba(4,12,25,0.72)'; c.fill();
    c.strokeStyle = 'rgba(102,224,255,0.34)'; c.lineWidth = 1.5; c.stroke();
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.strokeStyle = 'rgba(102,224,255,0.25)'; c.lineWidth = 1; c.stroke();
    c.beginPath(); c.arc(cx, cy, R * 0.66, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(cx, cy, R * 0.33, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R);
    c.strokeStyle = 'rgba(102,224,255,0.16)'; c.stroke();
    // Sweep
    const ang = (time * 1.2) % (Math.PI * 2);
    const grad = c.createConicGradient ? c.createConicGradient(ang - 0.7, cx, cy) : null;
    if (grad) {
      grad.addColorStop(0, 'rgba(90,220,255,0)');
      grad.addColorStop(0.09, 'rgba(90,220,255,0.23)');
      grad.addColorStop(0.11, 'rgba(90,220,255,0)');
      grad.addColorStop(1, 'rgba(90,220,255,0)');
      c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fillStyle = grad; c.fill();
    } else {
      c.save(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.clip();
      c.translate(cx, cy); c.rotate(ang);
      const lg = c.createLinearGradient(0, 0, -R, 0); lg.addColorStop(0, 'rgba(90,220,255,0)'); lg.addColorStop(1, 'rgba(90,220,255,0.22)');
      c.fillStyle = lg; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, -0.5, 0); c.closePath(); c.fill();
      c.restore();
    }
    const yaw = player.yaw;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const range = 1050, sc = R / range;
    const blink = 0.65 + 0.35 * Math.sin(time * 7);
    for (const ship of shipsRef) {
      if (!ship.alive) continue;
      const dx = ship.baseX - player.pos.x, dz = ship.baseZ - player.pos.z;
      let rx = dx * cyw - dz * syw;
      let fy = -dx * syw - dz * cyw;
      let px = rx * sc, py = -fy * sc;
      const len = Math.hypot(px, py);
      if (len > R - 5) { px *= (R - 5) / len; py *= (R - 5) / len; }
      const isT = ship === target;
      const sz = ship.type === 'carrier' ? 7.5 : 5.2;
      c.save();
      c.translate(cx + px, cy + py);
      c.rotate(Math.PI / 4);
      if (isT) {
        c.shadowColor = '#ffd166'; c.shadowBlur = 12;
        c.fillStyle = `rgba(255,209,102,${0.7 + 0.3 * blink})`;
        c.fillRect(-sz - 1.5, -sz - 1.5, (sz + 1.5) * 2, (sz + 1.5) * 2);
        c.strokeStyle = '#fff3cf'; c.lineWidth = 1.5;
        c.strokeRect(-sz - 4, -sz - 4, (sz + 4) * 2, (sz + 4) * 2);
      } else {
        c.fillStyle = ship.type === 'carrier' ? '#ff7a4d' : 'rgba(255,88,96,0.92)';
        c.fillRect(-sz, -sz, sz * 2, sz * 2);
      }
      c.restore();
    }
    // Player icon
    c.save();
    c.translate(cx, cy);
    c.fillStyle = '#6fe9ff';
    c.shadowColor = '#6fe9ff'; c.shadowBlur = 8;
    c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 6); c.lineTo(0, 3); c.lineTo(-6, 6); c.closePath(); c.fill();
    c.restore();
    c.fillStyle = 'rgba(160,225,255,0.62)';
    c.font = '600 14px "Share Tech Mono", monospace';
    c.textAlign = 'left'; c.fillText('R 1.0KM', 17, 204);
    c.textAlign = 'right'; c.fillText('N', 204, 25);
    c.restore();
  }

  function hideTargeting() {
    refs.targetBox.classList.remove('visible', 'locked', 'locking');
    refs.incoming.classList.remove('show');
    refs.boundary.classList.remove('show');
    tags.forEach((t) => t.el.classList.remove('show'));
    incomingOn = false; boundaryOn = false;
    currentTarget = null;
  }

  function fillResult(success, data) {
    const el = $('result');
    el.classList.toggle('win', success);
    el.classList.toggle('lose', !success);
    $('result-kicker').textContent = success ? 'MISSION COMPLETE // ALL HOSTILES NEUTRALISED' : 'MISSION FAILED // SKYBREAKER DOWN';
    $('result-title').textContent = success ? 'IRON TIDE BROKEN' : 'RUN TERMINATED';
    $('result-sub').textContent = data.reason;
    $('stat-time').textContent = data.time;
    $('stat-ships').textContent = `${data.kills} / 9`;
    $('stat-hull').textContent = `${Math.max(0, Math.round(data.hull))}%`;
    $('stat-acc').textContent = `${data.accuracy}%`;
    $('stat-score').textContent = data.score.toLocaleString('en-US');
    const rankEl = $('result-rank');
    rankEl.textContent = success ? data.rank : '—';
    rankEl.dataset.rank = success ? data.rank : 'X';
  }

  return {
    refs, setupFleet, resetMission, setSector, markKill, showBanner, pushRadio,
    hitMarker, updateCombat, fillResult, hideTargeting,
    get aliveShips() { return aliveShips; },
    get totalShips() { return totalShips; },
  };
}
