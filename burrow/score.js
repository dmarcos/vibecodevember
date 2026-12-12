// The score: restrained, sustained, mostly low. Bowed-string drones and slow chords that follow the phases of the film
// (deep space, the fire of entry, the parachute's relief, the tension of the powered descent, a brief opening of hope when
// the scout flies on its own); a few soft piano notes over the flight; a heartbeat in the tunnel; a wordless choir when the
// hall opens; then everything drains away but a rising tension as the leader turns and lifts the gun, cut dead by the shot.
// One low hit in the silence after. All of it synthesized here, driven only by the film's clock, so the offline render
// for the video and the live one are the same.
export function createScore({ AC, out, wet }) {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const env = (t, a, b, fi = 2, fo = 2) => sstep(a, a + fi, t) * (1 - sstep(b - fo, b, t));
  const N = { D1: 36.71, A1: 55, Bb1: 58.27, D2: 73.42, Eb2: 77.78, F2: 87.31, G1: 49, A2: 110, Bb2: 116.54, C3: 130.81, D3: 146.83, F3: 174.61, Fs3: 185, G3: 196, A3: 220, C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, A4: 440, D5: 587.33 };

  const bus = AC.createGain(); bus.gain.value = 0.9; bus.connect(out);
  const send = AC.createGain(); send.gain.value = 0.55; send.connect(wet); bus.connect(send);
  const noiseBuf = (() => { const b = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate), d = b.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } return b; })(); // brownish
  const whiteBuf = (() => { const b = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })();

  // a bowed voice: three detuned saws, a slow vibrato, through a soft lowpass; level and brightness set from outside
  const bowed = (f, cut = 700) => {
    const g = AC.createGain(); g.gain.value = 0; const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cut; lp.Q.value = 0.4; lp.connect(g); g.connect(bus);
    const lfo = AC.createOscillator(); lfo.frequency.value = 4.6 + Math.random() * 0.6; const lg = AC.createGain(); lg.gain.value = f * 0.0035; lfo.connect(lg); lfo.start();
    [-7, 0, 6].forEach(c => { const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = c + (Math.random() - 0.5) * 3; lg.connect(o.frequency); const og = AC.createGain(); og.gain.value = 0.33; o.connect(og); og.connect(lp); o.start(); });
    return { g, lp };
  };
  const CHORDS = {
    dm: [N.D2, N.A2, N.F3, N.A3, N.E4], bb: [N.Bb1, N.F2, N.D3, N.A3, N.E4], f: [N.A1, N.F2, N.C3, N.G3, N.A3],
    gm: [N.G1, N.D2, N.Bb2, N.A3, N.D4], dmaj: [N.D2, N.A2, N.Fs3, N.A3, N.E4], clu: [N.D2, N.Eb2, N.A2, N.Bb2, N.D3],
  };
  const pads = {}; for (const k in CHORDS) pads[k] = CHORDS[k].map((f, i) => bowed(f, 500 + i * 160));
  const sub = (() => { const o = AC.createOscillator(); o.frequency.value = N.D1; const g = AC.createGain(); g.gain.value = 0; o.connect(g); g.connect(bus); o.start(); return g; })();
  // a wordless choir: saws through the formants of an open "ah", slowly breathing
  const choir = (() => {
    const g = AC.createGain(); g.gain.value = 0; g.connect(bus);
    const forms = [[800, 1, 8], [1150, 0.5, 9], [2900, 0.18, 12]].map(([f, a, q]) => { const b = AC.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; const bg = AC.createGain(); bg.gain.value = a; b.connect(bg); bg.connect(g); return b; });
    [N.D3, N.F3, N.A3, N.D4, N.A2].forEach((f, i) => [-9, 4].forEach(c => { const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = c;
      const lfo = AC.createOscillator(); lfo.frequency.value = 0.15 + i * 0.04; const lg = AC.createGain(); lg.gain.value = 0.5; const og = AC.createGain(); og.gain.value = 0.5; lfo.connect(lg); lg.connect(og.gain); lfo.start();
      o.connect(og); forms.forEach(b => og.connect(b)); o.start(); }));
    return g;
  })();
  // high air: a faint hiss of strings far off, high and thin
  const air = (() => { const s = AC.createBufferSource(); s.buffer = whiteBuf; s.loop = true; const hp = AC.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 6500; hp.Q.value = 0.6; const g = AC.createGain(); g.gain.value = 0; s.connect(hp); hp.connect(g); g.connect(bus); s.start(); return g; })();

  // one-shots
  const piano = (at, f, v = 0.06) => { // a felt piano note: a few partials, a soft hammer, a long fall
    const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.012); g.gain.exponentialRampToValueAtTime(v * 0.35, at + 0.6); g.gain.exponentialRampToValueAtTime(0.0001, at + 6);
    const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(2600, at); lp.frequency.exponentialRampToValueAtTime(700, at + 3); lp.connect(g); g.connect(bus);
    [[1, 1], [2, 0.35], [3, 0.12], [4.02, 0.05]].forEach(([m, a]) => { const o = AC.createOscillator(); o.frequency.value = f * m; const og = AC.createGain(); og.gain.value = a; o.connect(og); og.connect(lp); o.start(at); o.stop(at + 6.2); });
  };
  const boom = (at, v = 0.3, f0 = 58, dur = 1.6) => { // a low drum, felt more than heard
    const o = AC.createOscillator(); o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f0 * 0.55, at + dur * 0.7);
    const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + dur); o.connect(g); g.connect(bus); o.start(at); o.stop(at + dur + 0.1);
    const s = AC.createBufferSource(); s.buffer = noiseBuf; const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180; const ng = AC.createGain(); ng.gain.setValueAtTime(v * 0.5, at); ng.gain.exponentialRampToValueAtTime(0.0001, at + 0.5); s.connect(lp); lp.connect(ng); ng.connect(bus); s.start(at); s.stop(at + 0.6);
  };
  const riser = (at, dur) => { // the tension as the gun comes up: filtered noise opening and a cluster bending upward
    const s = AC.createBufferSource(); s.buffer = whiteBuf; s.loop = true; const bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(220, at); bp.frequency.exponentialRampToValueAtTime(3400, at + dur);
    const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.09, at + dur); s.connect(bp); bp.connect(g); g.connect(bus); s.start(at); s.stop(at + dur + 0.02); g.gain.setValueAtTime(0, at + dur + 0.01);
    [N.D3, N.Eb2 * 2, N.A3].forEach(f => { const o = AC.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f * 1.12, at + dur);
      const og = AC.createGain(); og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(0.05, at + dur); o.connect(og); og.connect(bus); o.start(at); o.stop(at + dur + 0.02); og.gain.setValueAtTime(0, at + dur + 0.01); });
  };
  const ending = at => { // in the silence after the shot: one deep hit, a low D that hangs and dies
    boom(at, 0.55, 46, 6);
    [N.D1 * 2, N.A1, N.D2].forEach((f, i) => { const v = bowed(f, 380); v.g.gain.setValueAtTime(0, at); v.g.gain.linearRampToValueAtTime(0.11 - i * 0.025, at + 0.6); v.g.gain.setTargetAtTime(0, at + 1.4, 1.6); });
  };

  // the cues (film seconds), fired once as the clock passes them
  const PIANO = [[1.2, N.A4, 0.04], [4.6, N.D5, 0.035], [70, N.D4], [70, N.D3, 0.03], [73.6, N.A3], [77.2, N.F4], [80.8, N.E4], [84.4, N.D4], [84.4, N.D3, 0.03], [88, N.C4], [91.6, N.A3], [95.2, N.E4, 0.045]];
  const BOOMS = []; for (let t = 45.4; t < 54; t += 1.6) BOOMS.push([t, 0.22]); for (let t = 104; t < 129; t += 2.4) BOOMS.push([t, 0.08]); for (let t = 139; t < 147; t += 1.8) BOOMS.push([t, 0.2]);
  const fired = new Set(), once = (k, f) => { if (!fired.has(k)) { fired.add(k); f(); } };
  function reset() { fired.clear(); }

  function update(t, at, TL, P) {
    const lost = P + TL.lost, fire = lost - 0.35, cut = t > fire ? 0 : 1, tc = 0.6;
    const W = { dm: Math.max(env(t, 0, 9.5, 1.5, 2) * 0.38, env(t, 67, 101, 4, 4) * 0.32, env(t, 129.5, 148, 3, 2.5) * 0.62), bb: env(t, 8.5, 25, 1.5, 2.5) * 0.36, f: env(t, 26.5, 46, 2, 2.5) * 0.42,
      gm: env(t, 44.5, 56.5, 1.5, 1.5) * 0.42, dmaj: env(t, 56, 66.5, 1.5, 3) * 0.5, clu: Math.max(env(t, 99, 130.5, 3, 2) * 0.3, env(t, 146.5, fire + 0.05, 1.5, 0.05) * 0.58) };
    for (const k in pads) pads[k].forEach((v, i) => { v.g.gain.setTargetAtTime(W[k] * cut * (i === 0 ? 0.45 : 0.22), at, cut ? tc : 0.008);
      v.lp.frequency.setTargetAtTime(420 + i * 150 + 900 * (k === 'clu' ? sstep(147, fire, t) : sstep(130, 140, t) * (1 - sstep(146, 149, t)) * 0.8), at, 0.8); });
    sub.gain.setTargetAtTime(cut * (0.06 * env(t, 0, 66, 2, 3) + 0.09 * env(t, 99, fire + 0.05, 4, 0.05)), at, cut ? 0.8 : 0.008);
    choir.gain.setTargetAtTime(cut * env(t, 131, 147.5, 5, 2) * 0.09, at, cut ? 0.7 : 0.008);
    air.gain.setTargetAtTime(cut * (env(t, 0, 9, 2, 2) * 0.012 + env(t, 131, 147, 5, 3) * 0.01), at, 0.8);
    for (const [ct, f, v] of PIANO) if (t > ct) once('p' + ct + f, () => piano(at, f, v));
    for (const [ct, v] of BOOMS) if (t > ct && t < fire) once('b' + ct, () => boom(at, v));
    if (t > lost - 4.2) once('riser', () => riser(at, fire - (lost - 4.2)));
    if (t > lost + 1.3) once('end', () => ending(at));
  }
  return { update, reset };
}
