// Sculpts the two aliens as signed distance fields, posed huddled together in the corner, and bakes them to assets/aliens.bin.
// Naked, emaciated greys in the manner of the "alien autopsy" bodies: bulbous cranium, narrow jaw, sunken almond eyes under heavy lids,
// corded neck, clavicles and ribs showing through, a slack belly, bony elbows and knees, long fingers with frog-like pads.
//   node tools/sculpt-aliens.mjs [cell size in metres, default 0.004]
// Output: [u32 jsonLength][json][padding to 4][per alien: f32 pos*3, f32 nrm*3, f32 attr*4 (skin, head, breath, thin), f32 ao, u32 index]
// Frame: floor at y = 0, the drone's camera at CAM (+z), the burrow's end wall behind (-z).
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { add, sub, mul, dot, len, norm, cross, mix, clamp, sstep, euler, mv, mtv, frame, noise3, smin, smax, ellipsoid, roundCone, bboxOf, surfaceNets } from './sdf.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const H = +(process.argv[2] || 0.004);

const E = (c, r, M, k) => ({ d: p => { let q = sub(p, c); if (M) q = mtv(M, q); return ellipsoid(q, r); }, box: bboxOf([c], Math.max(...r)), k: k ?? 0.02 });
const CAP = (a, b, ra, rb, k) => ({ d: p => roundCone(p, a, b, ra, rb ?? ra), box: bboxOf([a, b], Math.max(ra, rb ?? ra)), k: k ?? 0.02 });
const basis = (x, y, z) => [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]]; // columns

// ---------------------------------------------------------------- the alien
// o: { pos, yaw, lean (back), roll (sideways), hunch (forward curl of the upper spine), scale, head:{yaw,pitch,roll}, knees, ankles, arms }
function makeAlien(o) {
  const s = o.scale, skin = [], cut = [], detail = [];
  const B = frame(o.pos, euler(o.yaw, 0, o.roll || 0));
  const L = p => B.to(mul(p, s));
  // spine: lean back from the pelvis, then the upper back curls forward
  const up0 = [0, Math.cos(o.lean), -Math.sin(o.lean)], up1 = norm(add(up0, [0, 0, (o.hunch || 0)]));
  const spine = t => L(add(add([0, 0.1, 0], mul(up0, Math.min(t, 0.2))), mul(up1, Math.max(0, t - 0.2))));
  const J = { pelvis: spine(0), belly: spine(0.12), chest: spine(0.27), sternum: spine(0.34), neckBase: spine(0.43) };
  const upW = norm(sub(J.neckBase, J.chest)), fwdW = norm(cross(B.dir([1, 0, 0]), upW)), sideW = norm(cross(upW, fwdW));
  const TM = basis(sideW, upW, fwdW);
  const T = p => add(J.chest, mv(TM, mul(p, s))); // torso frame
  J.shL = T([-0.118, 0.1, -0.02]); J.shR = T([0.118, 0.1, -0.02]);
  J.hipL = L([-0.07, 0.1, 0.02]); J.hipR = L([0.07, 0.1, 0.02]);
  J.kneeL = L(o.knees[0]); J.kneeR = L(o.knees[1]); J.ankleL = L(o.ankles[0]); J.ankleR = L(o.ankles[1]);
  // torso: a narrow ribcage, a slack belly below it, small hips
  skin.push({ ...E(J.chest, mul([0.1, 0.12, 0.078], s), TM, 0.05) });
  skin.push(E(T([0, -0.1, 0.008]), mul([0.082, 0.085, 0.074], s), TM, 0.06)); // belly
  skin.push(E(J.pelvis, mul([0.088, 0.06, 0.072], s), TM, 0.06));
  skin.push(E(T([0, 0.06, -0.04]), mul([0.09, 0.07, 0.05], s), TM, 0.05)); // upper back
  for (const sd of [-1, 1]) {
    const sh = sd < 0 ? J.shL : J.shR;
    skin.push(E(sh, mul([0.03, 0.026, 0.03], s), TM, 0.035)); // shoulder knob
    skin.push(CAP(T([sd * 0.012, 0.105, 0.05]), add(sh, mv(TM, mul([0, 0.008, 0.02], s))), 0.0085 * s, 0.009 * s, 0.012)); // clavicle
    skin.push(E(T([sd * 0.065, 0.05, -0.06]), mul([0.045, 0.06, 0.02], s), TM, 0.03)); // shoulder blade
  }
  // ribs: grooves on the flanks and front of the lower chest
  detail.push(p => {
    const q = mtv(TM, sub(p, J.chest)); const t = q[1] / s;
    if (t > 0.09 || t < -0.13) return 0;
    const flank = sstep(0.02, 0.07, Math.abs(q[0] / s)) * sstep(-0.05, 0.03, q[2] / s + 0.02);
    const rib = Math.pow(0.5 + 0.5 * Math.cos((t + Math.abs(q[0] / s) * 0.35) * 2 * Math.PI / 0.024), 3);
    return rib * flank * sstep(-0.13, -0.08, t) * sstep(0.09, 0.03, t) * 0.0024 * s;
  });
  // neck: thin, with the two cords standing out
  const HP = add(J.neckBase, mv(TM, mul([0, 0.035, 0.012], s)));
  const HM = euler(o.head.yaw, o.head.pitch, o.head.roll), HF = frame(HP, HM), hs = s * (o.headScale || 1);
  const hdP = c => HF.to(mul(c, hs));
  skin.push(CAP(J.neckBase, hdP([0, 0.05, -0.015]), 0.026 * s, 0.021 * hs, 0.03));
  for (const sd of [-1, 1]) skin.push(CAP(T([sd * 0.014, 0.11, 0.045]), hdP([sd * 0.04, 0.06, -0.02]), 0.0075 * s, 0.006 * hs, 0.01));
  // legs: stick-thin, knobbly knees, long feet with three toes
  for (const sd of ['L', 'R']) {
    const hip = J['hip' + sd], knee = J['knee' + sd], ank = J['ankle' + sd];
    skin.push(CAP(hip, knee, 0.04 * s, 0.025 * s, 0.03));
    skin.push(E(knee, mul([0.026, 0.024, 0.027], s), null, 0.02));
    skin.push(CAP(knee, ank, 0.024 * s, 0.015 * s, 0.015));
    skin.push(E(ank, mul([0.018, 0.016, 0.018], s), null, 0.01));
    const fwd = norm(sub(B.dir([0, 0, 1]), mul([0, 1, 0], 0))), sideV = B.dir([1, 0, 0]);
    const heel = add(ank, [0, -0.03 * s, -0.01 * s]);
    skin.push(CAP(heel, add(heel, add(mul(fwd, 0.075 * s), [0, -0.012 * s, 0])), 0.017 * s, 0.014 * s, 0.015));
    for (const lat of [-1, 0, 1]) {
      const b0 = add(heel, add(mul(fwd, 0.07 * s), mul(sideV, lat * 0.013 * s))), b1 = add(b0, add(mul(norm(add(fwd, mul(sideV, lat * 0.25))), 0.045 * s), [0, -0.008 * s, 0]));
      skin.push(CAP(b0, b1, 0.0065 * s, 0.0055 * s, 0.008), E(b1, mul([0.008, 0.0055, 0.008], s), null, 0.005));
    }
  }
  // arms: thin, bony elbows, long hands
  for (const arm of o.arms) {
    const sh = arm.side === 'L' ? J.shL : J.shR;
    skin.push(CAP(sh, arm.elbow, 0.024 * s, 0.018 * s, 0.025));
    skin.push(E(arm.elbow, mul([0.019, 0.019, 0.019], s), null, 0.012));
    skin.push(CAP(arm.elbow, arm.wrist, 0.018 * s, 0.012 * s, 0.012));
    const fd = norm(sub(arm.wrist, arm.elbow));
    skin.push(E(arm.wrist, mul([0.014, 0.011, 0.014], s), null, 0.008));
    skin.push(...makeHand(arm.wrist, fd, arm.palm, arm.curl, arm.spread ?? 0.25, s, arm.side));
  }
  // head: bulbous cranium swelling back and up, narrow face, a small chin
  const hd = (c, r, k) => { const C = mul(c, hs), R = mul(r, hs); return { d: p => ellipsoid(sub(HF.from(p), C), R), box: bboxOf([HF.to(C)], Math.max(...R)), k: k ?? 0.03 }; };
  skin.push(hd([0, 0.172, -0.02], [0.1, 0.112, 0.118], 0.06));
  skin.push(hd([0, 0.205, -0.065], [0.108, 0.098, 0.1], 0.06));
  skin.push(hd([0, 0.095, 0.03], [0.068, 0.078, 0.07], 0.055));
  skin.push(hd([0, 0.034, 0.05], [0.028, 0.03, 0.03], 0.04));
  for (const sd of [-1, 1]) skin.push(hd([sd * 0.05, 0.083, 0.066], [0.026, 0.02, 0.024], 0.03)); // cheekbones
  skin.push(hd([0, 0.082, 0.098], [0.01, 0.018, 0.011], 0.02)); // nasal ridge
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.098, 0.16, -0.01], hs)), mul([0.03, 0.045, 0.05], hs)), box: bboxOf([hdP([sd * 0.098, 0.16, -0.01])], 0.06 * hs), k: 0.03 }); // temple hollows
  const eyes = [];
  for (const sd of [-1, 1]) {
    // large almond eyes in deep sockets, tilted up at the outer corner, under a heavy upper lid
    const ec = [sd * 0.047, 0.112, 0.078], er = [0.055, 0.037, 0.031];
    const EM = euler(sd * 0.34, 0.1, sd * 0.5);
    cut.push({ d: p => ellipsoid(mtv(EM, sub(HF.from(p), mul(ec, hs))), mul([0.058, 0.04, 0.035], hs)), box: bboxOf([hdP(ec)], 0.08 * hs), k: 0.01 });
    const EF = p => mul(add(ec, mv(EM, p)), 1);
    skin.push({ ...CAP(hdP(EF([-0.05, 0.03, 0.018])), hdP(EF([0.052, 0.036, 0.014])), 0.006 * hs, 0.005 * hs, 0.016) }); // upper lid fold
    const W = hdP(add(ec, [0, 0, -0.005]));
    const R3 = [0, 1, 2].map(i => [0, 1, 2].map(j => HM[i][0] * EM[0][j] + HM[i][1] * EM[1][j] + HM[i][2] * EM[2][j]));
    eyes.push({ c: W, r: mul(er, hs), M: R3 });
  }
  // a small mouth, parted in fright; pinched nostrils; ear holes
  cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([0, 0.044, 0.08], hs)), mul([0.016, 0.0055 * (o.mouthOpen || 1), 0.014], hs)), box: bboxOf([hdP([0, 0.044, 0.08])], 0.03 * hs), k: 0.005 });
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.0065, 0.068, 0.104], hs)), mul([0.0026, 0.0045, 0.006], hs)), box: bboxOf([hdP([sd * 0.0065, 0.068, 0.104])], 0.02 * hs), k: 0.003 });
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.098, 0.1, -0.03], hs)), mul([0.006, 0.009, 0.007], hs)), box: bboxOf([hdP([sd * 0.098, 0.1, -0.03])], 0.02 * hs), k: 0.004 });
  return { skin, cut, detail, eyes, headPivot: HP, headM: HM, hs, J, chest: J.chest, name: o.name };
}
// a long hand: four fingers with knuckle bulges and frog-like pads; fwd: wrist->knuckles, palmN: palm normal, curl 0..1 per finger
function makeHand(wrist, fwd, palmN, curl, spread, s, side) {
  const out = [];
  const n = norm(sub(palmN, mul(fwd, dot(palmN, fwd)))), sideV = cross(fwd, n);
  const palmC = add(wrist, mul(fwd, 0.033 * s)), M = basis(sideV, n, fwd);
  out.push(E(palmC, mul([0.022, 0.0085, 0.03], s), M, 0.012));
  const curls = Array.isArray(curl) ? curl : [curl, curl, curl, curl];
  [[-1.2, 0.085, 0.85], [-0.4, 0.11, 1], [0.4, 0.115, 1], [1.2, 0.09, 0.88]].forEach(([lat, flen, rad], k) => {
    const c = curls[k];
    let dir = norm(add(fwd, mul(sideV, lat * spread * 0.35))), p = add(palmC, add(mul(fwd, 0.027 * s), mul(sideV, lat * 0.011 * s))), r = 0.0062 * s * rad;
    for (const seg of [0.42, 0.33, 0.25]) {
      dir = norm(add(mul(dir, Math.cos(c * 0.75)), mul(n, -Math.sin(c * 0.75))));
      const e = add(p, mul(dir, flen * seg * s));
      out.push(CAP(p, e, r, r * 0.9, 0.005), E(p, mul([r * 1.25, r * 1.15, r * 1.25], 1), null, 0.004));
      p = e; r *= 0.9;
    }
    out.push(E(add(p, mul(dir, 0.002 * s)), mul([0.0088, 0.0062, 0.0085], s), M, 0.005));
  });
  const sg = side === 'L' ? 1 : -1, tb = add(palmC, add(mul(fwd, -0.008 * s), mul(sideV, sg * 0.022 * s)));
  let dir = norm(add(add(fwd, mul(sideV, sg * 0.9)), mul(n, -0.3)));
  const e1 = add(tb, mul(dir, 0.03 * s)); dir = norm(add(dir, mul(fwd, 0.8))); const e2 = add(e1, mul(dir, 0.026 * s));
  out.push(CAP(tb, e1, 0.0075 * s, 0.0066 * s, 0.008), CAP(e1, e2, 0.0066 * s, 0.006 * s, 0.005), E(e2, mul([0.0082, 0.006, 0.008], s), M, 0.005));
  return out;
}

// ---------------------------------------------------------------- pose: huddled together in the corner, caught in the light
const CAM = [0.05, 0.5, 2.2];
const lookAngles = (from, to) => { const d = sub(to, from); return { yaw: Math.atan2(d[0], d[2]), pitch: -Math.atan2(d[1], Math.hypot(d[0], d[2])) }; };
function build() {
  // A, the larger, is pressed back into the corner, shielding its face with one hand and pulling B in with the other arm.
  // B curls into A's side, one hand clutching A's chest, the other pressed over its own mouth, head tucked against A's shoulder.
  const Apos = [-0.15, 0, -0.07], Bpos = [0.1, 0, 0.09];
  const aBase = { name: 'A', pos: Apos, yaw: 0.32, lean: 0.42, hunch: 0.2, scale: 1, headScale: 1.0, mouthOpen: 1.5,
    knees: [[-0.1, 0.36, 0.21], [0.05, 0.34, 0.22]], ankles: [[-0.09, 0.05, 0.29], [0.06, 0.05, 0.3]] };
  const bBase = { name: 'B', pos: Bpos, yaw: -0.6, lean: 0.0, hunch: 0.38, roll: -0.25, scale: 0.86, headScale: 1.05, mouthOpen: 1.2,
    knees: [[-0.03, 0.38, 0.17], [0.07, 0.37, 0.18]], ankles: [[-0.04, 0.04, 0.25], [0.07, 0.04, 0.26]] };
  const zero = { yaw: 0, pitch: 0, roll: 0 };
  const a0 = makeAlien({ ...aBase, head: zero, arms: [] }), b0 = makeAlien({ ...bBase, head: zero, arms: [] });
  const la = lookAngles(a0.headPivot, CAM), lb = lookAngles(b0.headPivot, CAM);
  const A = makeAlien({ ...aBase,
    // recoiling: head drawn back and down into the shoulders, eyes fixed on the drone
    head: { yaw: la.yaw + 0.03, pitch: la.pitch + 0.12, roll: 0.1 },
    arms: [
      // right arm across B's back, the hand cupped over B's far shoulder, holding it in
      { side: 'R', elbow: add(b0.J.shL, [-0.02, 0.09, -0.12]), wrist: add(b0.J.shR, [-0.03, 0.06, -0.04]), palm: [0.2, 1, -0.2], curl: [0.8, 0.85, 0.9, 0.95], spread: 0.3 },
      // left hand up in front of the face against the light, fingers splayed
      { side: 'L', elbow: add(a0.J.shL, [-0.01, -0.15, 0.17]), wrist: add(a0.headPivot, [-0.06, 0.02, 0.2]), palm: [0.3, 0.05, 1], curl: [0.25, 0.15, 0.2, 0.3], spread: 0.75 },
    ] });
  const B = makeAlien({ ...bBase,
    // face half turned into A's shoulder, one eye on the drone
    head: { yaw: lb.yaw - 0.32, pitch: lb.pitch + 0.16, roll: -0.32 },
    arms: [
      { side: 'L', elbow: add(b0.J.shL, [-0.04, -0.17, 0.1]), wrist: add(a0.J.chest, [0.07, 0.02, 0.1]), palm: [0.7, 0, -1], curl: [1.0, 1.05, 1.1, 1.1], spread: 0.15 },
      { side: 'R', elbow: add(b0.J.shR, [0.02, -0.2, 0.1]), wrist: add(b0.headPivot, [0.0, -0.04, 0.13]), palm: [-0.3, 0, -1], curl: [0.55, 0.5, 0.6, 0.7], spread: 0.25 },
    ] });
  return [A, B];
}

// ---------------------------------------------------------------- evaluation with bounding-box culling
function compile(al) {
  return p => {
    let d = 0.06;
    for (const sh of al.skin) { const b = sh.box, k = sh.k; if (p[0] < b[0][0] - k || p[0] > b[1][0] + k || p[1] < b[0][1] - k || p[1] > b[1][1] + k || p[2] < b[0][2] - k || p[2] > b[1][2] + k) continue; d = smin(d, sh.d(p), k); }
    for (const sh of al.cut) { const b = sh.box; if (p[0] < b[0][0] || p[0] > b[1][0] || p[1] < b[0][1] || p[1] > b[1][1] || p[2] < b[0][2] || p[2] > b[1][2]) continue; d = smax(d, -sh.d(p), sh.k); }
    if (d < 0.012) {
      for (const f of al.detail) d += f(p);
      // soft, slightly lumpy flesh with fine creases; no scales, this is frog skin
      d += 0.0009 * noise3(p[0] * 45, p[1] * 45, p[2] * 45) + 0.00018 * noise3(p[0] * 260, p[1] * 90, p[2] * 260);
    }
    return d;
  };
}
function bake(al) {
  const f = compile(al);
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const s of al.skin) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], s.box[0][i]); mx[i] = Math.max(mx[i], s.box[1][i]); }
  for (let i = 0; i < 3; i++) { mn[i] -= 0.02; mx[i] += 0.02; }
  const m = surfaceNets(f, mn, mx, H, (p, n) => {
    const hl = mtv(al.headM, sub(p, al.headPivot));
    const hw = sstep(-0.07 * al.hs, 0.012 * al.hs, hl[1]);
    const bw = Math.exp(-Math.pow(len(sub(p, al.chest)) / 0.13, 2));
    let th = 0.2; for (let t = 0.005; t < 0.2; t += 0.005) if (f(sub(p, mul(n, t))) > 0) { th = t; break; }
    return [1, hw, bw, Math.exp(-th / 0.03)];
  });
  const N = m.pos.length / 3, attr = new Float32Array(N * 4); m.extra.forEach((e, i) => attr.set(e, i * 4));
  console.log(al.name, 'grid', m.grid.join('x'), 'verts', N, 'tris', m.idx.length / 3);
  return { pos: m.pos, nrm: m.nrm, attr, ao: m.ao, idx: m.idx };
}

const aliens = build();
const parts = [], meta = { cell: H, camera: CAM, aliens: [] };
let off = 0;
for (const al of aliens) {
  const m = bake(al);
  meta.aliens.push({ name: al.name, verts: m.pos.length / 3, indices: m.idx.length, headPivot: al.headPivot, headM: al.headM, eyes: al.eyes.map(e => ({ c: e.c, r: e.r, M: e.M })), chest: al.chest, offset: off });
  for (const arr of [m.pos, m.nrm, m.attr, m.ao, m.idx]) { parts.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)); off += arr.byteLength; }
}
const js = Buffer.from(JSON.stringify(meta)), head = Buffer.alloc(4); head.writeUInt32LE(js.length);
const pad = Buffer.alloc((4 - ((4 + js.length) % 4)) % 4);
const out = path.join(here, '..', 'assets', 'aliens.bin');
fs.writeFileSync(out, Buffer.concat([head, js, pad, ...parts]));
console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
