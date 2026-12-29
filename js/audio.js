// Tiny procedural WebAudio soundscape: no assets, no dependencies.
export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let engine = null;
  let muted = false;
  let ready = false;

  function makeNoise() {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = white * 0.62 + last * 2.4;
    }
    return buf;
  }

  function init() {
    if (ready) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ctx.destination);
      noiseBuf = makeNoise();

      // Jet engine: two detuned oscillators through a low-pass filter.
      const osc1 = ctx.createOscillator(); osc1.type = 'sawtooth'; osc1.frequency.value = 54;
      const osc2 = ctx.createOscillator(); osc2.type = 'triangle'; osc2.frequency.value = 81;
      const osc2g = ctx.createGain(); osc2g.gain.value = 0.3;
      const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 360; filter.Q.value = 0.8;
      const gain = ctx.createGain(); gain.gain.value = 0;
      osc1.connect(filter); osc2.connect(osc2g); osc2g.connect(filter); filter.connect(gain); gain.connect(master);
      // A quiet airy hiss layer.
      const hiss = ctx.createBufferSource(); hiss.buffer = noiseBuf; hiss.loop = true;
      const hissFilter = ctx.createBiquadFilter(); hissFilter.type = 'bandpass'; hissFilter.frequency.value = 900; hissFilter.Q.value = 0.5;
      const hissGain = ctx.createGain(); hissGain.gain.value = 0.028;
      hiss.connect(hissFilter); hissFilter.connect(hissGain); hissGain.connect(master);
      osc1.start(); osc2.start(); hiss.start();
      engine = { osc1, osc2, filter, gain };
      ready = true;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) {
      ready = false;
    }
  }

  function noiseBurst(dur, freq, gainVal, freqEnd, type = 'lowpass') {
    if (!ready || muted) return;
    try {
      const now = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type;
      f.frequency.setValueAtTime(Math.max(30, freq), now);
      f.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gainVal, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(f); f.connect(g); g.connect(master);
      src.start(now, Math.random() * 1.5);
      src.stop(now + dur + 0.05);
    } catch (e) { /* audio is best-effort */ }
  }

  function tone(f0, f1, dur, gainVal, type = 'sine') {
    if (!ready || muted) return;
    try {
      const now = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, now);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(gainVal, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      o.connect(g); g.connect(master);
      o.start(now); o.stop(now + dur + 0.03);
    } catch (e) { /* ignore */ }
  }

  return {
    init,
    get ready() { return ready; },
    get muted() { return muted; },
    setEngine(on, speedRatio = 0.5, boost = 0) {
      if (!ready) return;
      const now = ctx.currentTime;
      engine.gain.gain.setTargetAtTime(on ? 0.075 + boost * 0.045 : 0, now, 0.16);
      engine.osc1.frequency.setTargetAtTime(46 + speedRatio * 34 + boost * 34, now, 0.14);
      engine.osc2.frequency.setTargetAtTime(69 + speedRatio * 52 + boost * 48, now, 0.14);
      engine.filter.frequency.setTargetAtTime(260 + speedRatio * 460 + boost * 650, now, 0.14);
    },
    shoot() {
      noiseBurst(0.055, 1700, 0.11, 520);
      tone(150, 62, 0.06, 0.09, 'square');
    },
    enemyFire(dist = 0.5) {
      noiseBurst(0.16, 520, 0.05 + 0.04 * (1 - dist), 120, 'bandpass');
      tone(95, 46, 0.17, 0.04, 'sawtooth');
    },
    explosion(size = 1) {
      noiseBurst(0.9 + size * 0.5, 520, 0.34, 38);
      noiseBurst(0.25, 2200, 0.16, 300, 'bandpass');
      tone(74, 26, 0.65 + size * 0.3, 0.2 * Math.min(size, 2), 'sine');
    },
    hit() {
      noiseBurst(0.28, 950, 0.4, 90);
      tone(130, 42, 0.28, 0.16, 'sawtooth');
    },
    lockBeep(high = false) {
      tone(high ? 1180 : 840, high ? 1180 : 840, 0.055, 0.055, 'square');
    },
    missileLaunch() {
      noiseBurst(1.1, 2300, 0.2, 160, 'bandpass');
      tone(210, 520, 0.4, 0.06, 'sawtooth');
    },
    alarm() {
      tone(620, 500, 0.18, 0.08, 'square');
    },
    ui() { tone(440, 760, 0.12, 0.08, 'sine'); tone(760, 1100, 0.2, 0.05, 'sine'); },
    denied() { tone(180, 120, 0.16, 0.08, 'square'); },
    toggleMute() {
      muted = !muted;
      if (ready) master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.05);
      return muted;
    },
  };
}
