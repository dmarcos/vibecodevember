// The score: minimal, electronic, a drone. One analog-style drone on D, low, its filter breathing slowly, runs under the whole
// film; it never resolves. The tension only grows: the drone opens and thickens, a fifth comes in, then a minor second
// grinding against the root, then the tritone; a soft synth pulse starts under the powered descent and keeps going, louder
// and brighter, through the flight and the tunnel, with a ticking above it near the end; thin glassy tones beat against
// each other high up. When the hall opens it all blooms once, wide, then hushes to almost nothing for the encounter: the
// drone, a single high tone. As the gun comes up a rising tension, cut dead by the shot. Then silence, one deep hit, gone.
// Driven only by the film's clock, so the live page and the offline render for the video are the same.
export function createScore({ AC, out, wet }) {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const env = (t, a, b, fi = 2, fo = 2) => sstep(a, a + fi, t) * (1 - sstep(b - fo, b, t));
  const lerp = (a, b, k) => a + (b - a) * k;
  const N = { D1: 36.71, A1: 55, D2: 73.42, Eb2: 77.78, Ab2: 103.83, A2: 110, D3: 146.83, A3: 220, D6: 1174.66, Eb6: 1244.51, A5: 880 };

  const bus = AC.createGain(); bus.gain.value = 0.85; bus.connect(out);
  const send = AC.createGain(); send.gain.value = 0.6; send.connect(wet); bus.connect(send);
  const white = (() => { const b = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })();

  // an analog drone voice: a saw and a pulse, slightly apart, through a resonant lowpass whose cutoff is set from outside
  const voice = (f, det = 6) => {
    const g = AC.createGain(); g.gain.value = 0; const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 5; lp.frequency.value = 200; lp.connect(g); g.connect(bus);
    const a = AC.createOscillator(); a.type = 'sawtooth'; a.frequency.value = f; a.detune.value = -det;
    const b = AC.createOscillator(); b.type = 'square'; b.frequency.value = f; b.detune.value = det;
    const ga = AC.createGain(); ga.gain.value = 0.5; const gb = AC.createGain(); gb.gain.value = 0.3; a.connect(ga); b.connect(gb); ga.connect(lp); gb.connect(lp); a.start(); b.start();
    return { g, lp };
  };
  const root = voice(N.D1, 4), root2 = voice(N.D2, 7), fifth = voice(N.A1, 5), second = voice(N.Eb2, 9), trit = voice(N.Ab2, 8);
  const sub = (() => { const o = AC.createOscillator(); o.frequency.value = N.D1; const g = AC.createGain(); g.gain.value = 0; o.connect(g); g.connect(bus); o.start(); return g; })();
  // glass: two high sines a semitone apart, beating, very faint
  const glass = [N.D6, N.Eb6].map(f => { const o = AC.createOscillator(); o.frequency.value = f; const g = AC.createGain(); g.gain.value = 0; o.connect(g); g.connect(bus); o.start(); return g; });
  const high = (() => { const o = AC.createOscillator(); o.frequency.value = N.A5; const g = AC.createGain(); g.gain.value = 0; o.connect(g); g.connect(bus); o.start(); return g; })();
  // a slow wash of filtered noise, the air of the drone
  const wash = (() => { const s = AC.createBufferSource(); s.buffer = white; s.loop = true; const bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8; const g = AC.createGain(); g.gain.value = 0; s.connect(bp); bp.connect(g); g.connect(bus); s.start(); return { g, bp }; })();

  // one-shots
  const pluck = (at, f, v, cut) => { // the pulse: a short synth note, filter envelope closing fast
    if (!(v > 0.001)) return;
    const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 6;
    lp.frequency.setValueAtTime(cut, at); lp.frequency.exponentialRampToValueAtTime(90, at + 0.25);
    const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    o.connect(lp); lp.connect(g); g.connect(bus); o.start(at); o.stop(at + 0.45);
  };
  const tick = (at, v) => { if (!(v > 0.001)) return; const s = AC.createBufferSource(); s.buffer = white; const hp = AC.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000; const g = AC.createGain();
    g.gain.setValueAtTime(v, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.03); s.connect(hp); hp.connect(g); g.connect(bus); s.start(at, Math.random()); s.stop(at + 0.04); };
  const hit = (at, v, f0 = 52, dur = 5) => {
    const o = AC.createOscillator(); o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f0 * 0.6, at + dur * 0.6);
    const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, at + dur); o.connect(g); g.connect(bus); o.start(at); o.stop(at + dur + 0.1);
    const s = AC.createBufferSource(); s.buffer = white; const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1800, at); lp.frequency.exponentialRampToValueAtTime(80, at + 1.2);
    const ng = AC.createGain(); ng.gain.setValueAtTime(v * 0.5, at); ng.gain.exponentialRampToValueAtTime(0.0001, at + 2); s.connect(lp); lp.connect(ng); ng.connect(bus); s.start(at); s.stop(at + 2.1);
  };
  const riser = (at, dur) => {
    const s = AC.createBufferSource(); s.buffer = white; s.loop = true; const bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
    bp.frequency.setValueAtTime(180, at); bp.frequency.exponentialRampToValueAtTime(4200, at + dur);
    const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.11, at + dur); g.gain.setValueAtTime(0, at + dur + 0.005);
    s.connect(bp); bp.connect(g); g.connect(bus); s.start(at); s.stop(at + dur + 0.02);
    [N.D3, N.Eb2 * 2, N.A3].forEach(f => { const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f * 1.5, at + dur);
      const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(300, at); lp.frequency.exponentialRampToValueAtTime(3000, at + dur);
      const og = AC.createGain(); og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(0.045, at + dur); og.gain.setValueAtTime(0, at + dur + 0.005);
      o.connect(lp); lp.connect(og); og.connect(bus); o.start(at); o.stop(at + dur + 0.02); });
  };

  // the pulse: from the powered descent to the hall, eighth notes at 96 bpm, the pattern root-root-fifth-root, thinning when
  // the scout's own feed starts and building again; ticks above it in the tunnel
  const STEP = 60 / 96 / 2, PAT = [N.D2, N.D2, N.A1, N.D2, N.D2, N.Eb2, N.A1, N.D2];
  let nextStep = 0, stepN = 0, lastT = -1;
  const fired = new Set(), once = (k, f) => { if (!fired.has(k)) { fired.add(k); f(); } };
  function reset() { fired.clear(); nextStep = 0; stepN = 0; lastT = -1; }

  function update(t, at, TL, P) {
    if (lastT >= 0 && Math.abs(t - lastT) > 0.2) nextStep = 0; // the clock jumped (a cut in an edit): pick the pulse up from here
    lastT = t;
    const lost = P + TL.lost, fire = lost - 0.35, reveal = P + TL.reveal - 6, live = t < fire ? 1 : 0, tc = live ? 0.5 : 0.006;
    // the tension, one curve for the whole film: rising by stages to the hall, a bloom there, the hush of the encounter
    const I = t < 130 ? lerp(0.18, 0.95, Math.pow(clamp(t / 130, 0, 1), 1.4)) + 0.12 * env(t, 9, 24, 2, 3) : t < 147 ? lerp(1, 0.45, sstep(136, 146, t)) : 0.35;
    const cut = 120 + 1500 * I * I + 120 * Math.sin(t * 0.21) + 80 * Math.sin(t * 0.077);
    const lv = (v, k) => { v.g.gain.setTargetAtTime(k * live, at, tc); v.lp.frequency.setTargetAtTime(cut, at, 0.6); };
    lv(root, 0.16 + 0.1 * I); lv(root2, 0.05 + 0.12 * I * I);
    lv(fifth, 0.1 * sstep(26, 34, t) * (1 - sstep(146, 148, t)));
    lv(second, 0.09 * sstep(99, 112, t) * (1 - sstep(146, 148, t)) + 0.1 * env(t, 146.5, fire + 0.05, 1, 0.05));
    lv(trit, 0.07 * sstep(118, 129, t) * (1 - sstep(140, 146, t)));
    sub.gain.setTargetAtTime(live * (0.05 + 0.08 * I + 0.1 * env(t, 129.5, 140, 1, 4)), at, tc);
    glass.forEach((g, k) => g.gain.setTargetAtTime(live * (0.006 * env(t, 0, 10, 3, 2) + 0.005 * env(t, 103, 130, 4, 1)) * (k ? 0.8 : 1), at, 0.8));
    high.gain.setTargetAtTime(live * 0.008 * env(t, 141, fire + 0.05, 3, 0.05), at, tc);
    wash.g.gain.setTargetAtTime(live * (0.012 + 0.03 * I * I) * (1 - 0.7 * sstep(140, 146, t)), at, 0.8); wash.bp.frequency.setTargetAtTime(500 + 1800 * I, at, 1);
    // the pulse
    const pulseOn = t > 45 && t < 140, pv = (t < 66 ? 0.05 : t < 70 ? 0.02 : 0.03 + 0.06 * sstep(70, 129, t)) * (1 - sstep(132, 139, t));
    if (!pulseOn) { nextStep = 0; }
    else {
      if (!nextStep) nextStep = Math.ceil(t / STEP) * STEP;
      while (nextStep <= t + 1 / 30) { const when = at + (nextStep - t); pluck(Math.max(at, when), PAT[stepN % 8], pv, 300 + 1700 * I);
        if (t > 100 && stepN % 2 === 1) tick(Math.max(at, when), 0.02 * sstep(100, 125, t));
        stepN++; nextStep += STEP; }
    }
    if (t > 129.6) once('bloom', () => hit(at, 0.35, 44, 6));            // the hall opens
    if (t > lost - 4.2) once('riser', () => riser(at, fire - (lost - 4.2)));
    if (t > lost + 1.3) once('end', () => hit(at, 0.6, 40, 7));            // in the silence after the shot
    void reveal;
  }
  return { update, reset };
}
