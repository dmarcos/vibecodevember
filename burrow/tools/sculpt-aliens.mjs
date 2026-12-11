// Sculpts the two aliens as signed distance fields, posed huddled together in the corner, and bakes them to assets/aliens.bin.
// Naked, emaciated greys in the manner of the "alien autopsy" bodies: bulbous cranium, narrow jaw, sunken almond eyes under heavy lids,
// corded neck, clavicles and ribs showing through, a slack belly, bony elbows and knees, long fingers with frog-like pads.
//   node tools/sculpt-aliens.mjs [cell size in metres, default 0.004]
// Output: [u32 jsonLength][json][padding to 4][per alien: f32 pos*3, f32 nrm*3, f32 attr*4 (skin, -, breath, thin), f32 ao, f32 skinIndex*4, f32 skinWeight*4, u32 index]
// Frame: floor at y = 0, the drone's camera at CAM (+z), the burrow's end wall behind (-z).
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { add, sub, mul, dot, len, norm, cross, mix, clamp, sstep, euler, mv, mtv, frame, noise3, smin, smax, ellipsoid, roundCone, bboxOf, surfaceNets } from './sdf.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const H = +(process.argv[2] || 0.004);

const E = (c, r, M, k) => ({ d: p => { let q = sub(p, c); if (M) q = mtv(M, q); return ellipsoid(q, r); }, box: bboxOf([c], Math.max(...r)), k: k ?? 0.02 });
const CAP = (a, b, ra, rb, k) => ({ d: p => roundCone(p, a, b, ra, rb ?? ra), box: bboxOf([a, b], Math.max(ra, rb ?? ra)), k: k ?? 0.02 });
const basis = (x, y, z) => [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]]; // columns

// ---------------------------------------------------------------- the alien
// Every primitive belongs to a bone; after meshing, each vertex is weighted to the bones whose primitives it lies nearest,
// so the runtime can pose the body and act the face (jaw, brows; the eyes are separate meshes on the head bone).
// o: { pos, yaw, lean (back), roll (sideways), hunch (forward curl of the upper spine), scale, head:{yaw,pitch,roll}, knees, ankles, arms }
const tag = (bone, ...ps) => { for (const p of ps) p.bone = bone; return ps; };
function makeAlien(o) {
  const s = o.scale, skin = [], cut = [], detail = [], bones = [];
  const bone = (name, parent, pos) => { bones.push({ name, parent, pos }); };
  const S = (b, ...ps) => skin.push(...tag(b, ...ps));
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
  bone('hips', null, J.pelvis); bone('spine', 'hips', J.belly); bone('chest', 'spine', J.chest); bone('neck', 'chest', J.neckBase);
  // torso: slight, but not starved: a narrow ribcage, a soft belly, small hips
  S('chest', E(J.chest, mul([0.1, 0.125, 0.08], s), TM, 0.04));
  S('spine', E(T([0, -0.11, 0.0]), mul([0.075, 0.085, 0.066], s), TM, 0.06)); // a sunken belly
  S('hips', E(J.pelvis, mul([0.094, 0.065, 0.078], s), TM, 0.06));
  S('chest', E(T([0, 0.06, -0.04]), mul([0.095, 0.072, 0.055], s), TM, 0.05)); // upper back
  for (const sd of [-1, 1]) {
    const sh = sd < 0 ? J.shL : J.shR;
    S('chest', CAP(T([sd * 0.012, 0.105, 0.05]), add(sh, mv(TM, mul([0, 0.008, 0.02], s))), 0.009 * s, 0.0095 * s, 0.014)); // clavicle
    S('chest', E(T([sd * 0.065, 0.05, -0.06]), mul([0.047, 0.062, 0.022], s), TM, 0.03)); // shoulder blade
  }
  // a hint of ribs on the flanks only
  detail.push(p => {
    const q = mtv(TM, sub(p, J.chest)); const t = q[1] / s;
    if (t > 0.09 || t < -0.13) return 0;
    const flank = sstep(0.015, 0.05, Math.abs(q[0] / s)) * sstep(-0.05, 0.03, q[2] / s + 0.02);
    const rib = Math.pow(0.5 + 0.5 * Math.cos((t + Math.abs(q[0] / s) * 0.35) * 2 * Math.PI / 0.026), 3);
    return rib * flank * sstep(-0.13, -0.08, t) * sstep(0.09, 0.03, t) * 0.0026 * s;
  });
  // sternum groove and the line down the belly; flat pectorals
  detail.push(p => { const q = mtv(TM, sub(p, J.chest)), x = q[0] / s, y = q[1] / s, z = q[2] / s; if (z < 0.03 || y > 0.12 || y < -0.2) return 0;
    return Math.exp(-Math.pow(x / 0.008, 2)) * 0.0018 * s * sstep(-0.2, -0.12, y); });
  for (const sd of [-1, 1]) S('chest', E(T([sd * 0.048, 0.055, 0.062]), mul([0.048, 0.034, 0.02], s), TM, 0.03));
  // neck
  const HP = add(J.neckBase, mv(TM, mul([0, 0.035, 0.012], s)));
  const HM = euler(o.head.yaw, o.head.pitch, o.head.roll), HF = frame(HP, HM), hs = s * (o.headScale || 1);
  const hdP = c => HF.to(mul(c, hs));
  bone('head', 'neck', HP);
  S('neck', CAP(J.neckBase, hdP([0, 0.05, -0.015]), 0.03 * s, 0.025 * hs, 0.03));
  for (const sd of [-1, 1]) S('neck', CAP(T([sd * 0.014, 0.11, 0.045]), hdP([sd * 0.04, 0.06, -0.02]), 0.008 * s, 0.0065 * hs, 0.012));
  // legs: slender, with knees and long three-toed feet
  for (const sd of ['L', 'R']) {
    const hip = J['hip' + sd], knee = J['knee' + sd], ank = J['ankle' + sd];
    bone('thigh' + sd, 'hips', hip); bone('shin' + sd, 'thigh' + sd, knee); bone('foot' + sd, 'shin' + sd, ank);
    S('thigh' + sd, CAP(hip, knee, 0.05 * s, 0.032 * s, 0.03));
    S('shin' + sd, E(knee, mul([0.031, 0.029, 0.032], s), null, 0.02), CAP(knee, ank, 0.03 * s, 0.019 * s, 0.015));
    S('foot' + sd, E(ank, mul([0.021, 0.019, 0.021], s), null, 0.01));
    const fwd = B.dir([0, 0, 1]), sideV = B.dir([1, 0, 0]);
    const heel = add(ank, [0, -0.03 * s, -0.01 * s]);
    S('foot' + sd, CAP(heel, add(heel, add(mul(fwd, 0.075 * s), [0, -0.012 * s, 0])), 0.019 * s, 0.016 * s, 0.015));
    for (const lat of [-1, 0, 1]) {
      const b0 = add(heel, add(mul(fwd, 0.07 * s), mul(sideV, lat * 0.014 * s))), b1 = add(b0, add(mul(norm(add(fwd, mul(sideV, lat * 0.25))), 0.045 * s), [0, -0.008 * s, 0]));
      S('foot' + sd, CAP(b0, b1, 0.0072 * s, 0.006 * s, 0.008), E(b1, mul([0.0088, 0.006, 0.0088], s), null, 0.005));
    }
  }
  // arms: slender, elbows, long hands
  for (const arm of o.arms) {
    const sd = arm.side, sh = sd === 'L' ? J.shL : J.shR;
    bone('upperArm' + sd, 'chest', sh); bone('forearm' + sd, 'upperArm' + sd, arm.elbow); bone('hand' + sd, 'forearm' + sd, arm.wrist);
    S('upperArm' + sd, E(sh, mul([0.034, 0.03, 0.034], s), TM, 0.035), CAP(sh, arm.elbow, 0.03 * s, 0.022 * s, 0.025));
    S('forearm' + sd, E(arm.elbow, mul([0.022, 0.022, 0.022], s), null, 0.012), CAP(arm.elbow, arm.wrist, 0.022 * s, 0.015 * s, 0.012));
    const fd = norm(sub(arm.wrist, arm.elbow));
    S('hand' + sd, E(arm.wrist, mul([0.016, 0.013, 0.016], s), null, 0.008));
    S('hand' + sd, ...makeHand(arm.wrist, fd, arm.palm, arm.curl, arm.spread ?? 0.25, s, arm.side));
  }
  // head: a big rounded cranium, a narrow face with a real mouth, a small nose, brow ridges that can lift and knit
  const hd = (c, r, k) => { const C = mul(c, hs), R = mul(r, hs); return { d: p => ellipsoid(sub(HF.from(p), C), R), box: bboxOf([HF.to(C)], Math.max(...R)), k: k ?? 0.03 }; };
  const hcap = (a, b, ra, rb, k) => CAP(hdP(a), hdP(b), ra * hs, rb * hs, k);
  bone('jaw', 'head', hdP([0, 0.07, 0.0])); bone('browL', 'head', hdP([-0.046, 0.148, 0.07])); bone('browR', 'head', hdP([0.046, 0.148, 0.07]));
  S('head', hd([0, 0.172, -0.02], [0.102, 0.112, 0.118], 0.06), hd([0, 0.205, -0.065], [0.108, 0.098, 0.1], 0.06), hd([0, 0.1, 0.03], [0.064, 0.07, 0.064], 0.05));
  for (const sd of [-1, 1]) S('head', hd([sd * 0.054, 0.09, 0.058], [0.022, 0.014, 0.028], 0.018)); // high, sharp cheekbones
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.045, 0.058, 0.055], hs)), mul([0.018, 0.022, 0.024], hs)), box: bboxOf([hdP([sd * 0.045, 0.058, 0.055])], 0.04 * hs), k: 0.02 }); // hollow cheeks
  S('head', hcap([0, 0.128, 0.094], [0, 0.074, 0.106], 0.0055, 0.0075, 0.012));               // the long nasal ridge
  S('head', hd([0, 0.068, 0.107], [0.012, 0.0075, 0.009], 0.01));                             // a small nose
  S('head', hcap([-0.011, 0.052, 0.099], [0.011, 0.052, 0.099], 0.0052, 0.0052, 0.008));      // small pursed lips
  S('jaw', hcap([-0.01, 0.041, 0.097], [0.01, 0.041, 0.097], 0.0058, 0.0058, 0.008), hd([0, 0.024, 0.07], [0.021, 0.022, 0.026], 0.03)); // lower lip, a small chin
  for (const sd of [-1, 1]) S('jaw', hd([sd * 0.03, 0.045, 0.04], [0.014, 0.024, 0.028], 0.025)); // jaw corners
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.098, 0.16, -0.01], hs)), mul([0.03, 0.045, 0.05], hs)), box: bboxOf([hdP([sd * 0.098, 0.16, -0.01])], 0.06 * hs), k: 0.03 }); // temple hollows
  const eyes = [];
  for (const sd of [-1, 1]) {
    // large almond eyes in their sockets, tilted up at the outer corner; brow ridge and upper lid ride on the brow bone
    // each eye its own almond, the nasal bridge between them, moderately slanted
    // big, rounder eyes, only a little slanted, each a glassy dome in a ring of lid
    const ec = [sd * 0.05, 0.112, 0.074], er = [0.043, 0.035, 0.032];
    const EM = euler(sd * 0.4, 0.08, sd * 0.24);
    cut.push({ d: p => ellipsoid(mtv(EM, sub(HF.from(p), mul(ec, hs))), mul([0.046, 0.038, 0.035], hs)), box: bboxOf([hdP(ec)], 0.07 * hs), k: 0.008 });
    const EF = p => add(ec, mv(EM, p)), br = sd < 0 ? 'browL' : 'browR';
    // the orbit: a heavy bony rim over the eye, a thinner one under it, fleshy lids inside both
    // the lid: a thick fleshy ring all the way round the eye, heavier on top, under a bony brow rim
    S(br, CAP(hdP(EF([-0.046, 0.04, 0.0])), hdP(EF([0.05, 0.046, -0.006])), 0.009 * hs, 0.0075 * hs, 0.018)); // brow rim
    for (let i = 0; i < 16; i++) {
      const a0 = i / 16 * Math.PI * 2, a1 = (i + 1) / 16 * Math.PI * 2, top = Math.sin(a0) + Math.sin(a1) > 0;
      const rp = a => [Math.cos(a) * 0.045, Math.sin(a) * 0.037, 0.01 - 0.004 * Math.abs(Math.cos(a))];
      const rr = (top ? 0.0068 : 0.0055) * hs;
      S(top ? br : 'head', CAP(hdP(EF(rp(a0))), hdP(EF(rp(a1))), rr, rr, 0.008));
    }
    S('head', CAP(hdP(EF([-0.042, -0.042, 0.004])), hdP(EF([0.046, -0.038, -0.002])), 0.006 * hs, 0.005 * hs, 0.014)); // a pouch under the eye
    const W = hdP(add(ec, [0, 0, -0.005]));
    const R3 = [0, 1, 2].map(i => [0, 1, 2].map(j => HM[i][0] * EM[0][j] + HM[i][1] * EM[1][j] + HM[i][2] * EM[2][j]));
    eyes.push({ c: W, r: mul(er, hs), M: R3 });
  }
  // the mouth: a slit between the lips into a shallow cavity (dark when the jaw drops), nostrils, ear holes
  cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([0, 0.0465, 0.09], hs)), mul([0.012, 0.0035 * (o.mouthOpen || 1), 0.016], hs)), box: bboxOf([hdP([0, 0.0465, 0.09])], 0.03 * hs), k: 0.003 });
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.0062, 0.064, 0.11], hs)), mul([0.0022, 0.004, 0.006], hs)), box: bboxOf([hdP([sd * 0.0062, 0.064, 0.11])], 0.02 * hs), k: 0.002 }); // slit nostrils
  for (const sd of [-1, 1]) cut.push({ d: p => ellipsoid(sub(HF.from(p), mul([sd * 0.098, 0.1, -0.03], hs)), mul([0.006, 0.009, 0.007], hs)), box: bboxOf([hdP([sd * 0.098, 0.1, -0.03])], 0.02 * hs), k: 0.004 });
  return { skin, cut, detail, eyes, bones, headPivot: HP, headM: HM, hs, J, chest: J.chest, name: o.name, B };
}
// a long hand: four fingers with knuckles and frog-like pads; fwd: wrist->knuckles, palmN: palm normal, curl 0..1 per finger
function makeHand(wrist, fwd, palmN, curl, spread, s, side) {
  const out = [];
  const n = norm(sub(palmN, mul(fwd, dot(palmN, fwd)))), sideV = cross(fwd, n);
  const palmC = add(wrist, mul(fwd, 0.033 * s)), M = basis(sideV, n, fwd);
  out.push(E(palmC, mul([0.024, 0.0095, 0.031], s), M, 0.012));
  const curls = Array.isArray(curl) ? curl : [curl, curl, curl, curl];
  [[-1.2, 0.085, 0.85], [-0.4, 0.11, 1], [0.4, 0.115, 1], [1.2, 0.09, 0.88]].forEach(([lat, flen, rad], k) => {
    const c = curls[k];
    let dir = norm(add(fwd, mul(sideV, lat * spread * 0.35))), p = add(palmC, add(mul(fwd, 0.027 * s), mul(sideV, lat * 0.011 * s))), r = 0.0068 * s * rad;
    for (const seg of [0.42, 0.33, 0.25]) {
      dir = norm(add(mul(dir, Math.cos(c * 0.75)), mul(n, -Math.sin(c * 0.75))));
      const e = add(p, mul(dir, flen * seg * s));
      out.push(CAP(p, e, r, r * 0.9, 0.005), E(p, mul([r * 1.2, r * 1.1, r * 1.2], 1), null, 0.004));
      p = e; r *= 0.9;
    }
    out.push(E(add(p, mul(dir, 0.002 * s)), mul([0.0092, 0.0066, 0.009], s), M, 0.005));
  });
  const sg = side === 'L' ? 1 : -1, tb = add(palmC, add(mul(fwd, -0.008 * s), mul(sideV, sg * 0.022 * s)));
  let dir = norm(add(add(fwd, mul(sideV, sg * 0.9)), mul(n, -0.3)));
  const e1 = add(tb, mul(dir, 0.03 * s)); dir = norm(add(dir, mul(fwd, 0.8))); const e2 = add(e1, mul(dir, 0.026 * s));
  out.push(CAP(tb, e1, 0.008 * s, 0.007 * s, 0.008), CAP(e1, e2, 0.007 * s, 0.0064 * s, 0.005), E(e2, mul([0.0086, 0.0064, 0.0084], s), M, 0.005));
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
      // smooth flesh; the fine skin detail is left to the shader
      d += 0.00025 * noise3(p[0] * 45, p[1] * 45, p[2] * 45) + 0.00006 * noise3(p[0] * 260, p[1] * 90, p[2] * 260);
    }
    return d;
  };
}
function bake(al) {
  const f = compile(al);
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const s of al.skin) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], s.box[0][i]); mx[i] = Math.max(mx[i], s.box[1][i]); }
  for (let i = 0; i < 3; i++) { mn[i] -= 0.02; mx[i] += 0.02; }
  const BI = new Map(al.bones.map((b, i) => [b.name, i]));
  const groups = al.bones.map(b => al.skin.filter(p => p.bone === b.name));
  const m = surfaceNets(f, mn, mx, H, (p, n) => {
    let th = 0.2; for (let t = 0.005; t < 0.2; t += 0.005) if (f(sub(p, mul(n, t))) > 0) { th = t; break; }
    // skin weights: each bone by how near its own primitives are, softly, the four strongest kept
    const ds = groups.map(g => { let d = 1e9; for (const pr of g) { const b = pr.box; if (p[0] < b[0][0] - 0.05 || p[0] > b[1][0] + 0.05 || p[1] < b[0][1] - 0.05 || p[1] > b[1][1] + 0.05 || p[2] < b[0][2] - 0.05 || p[2] > b[1][2] + 0.05) continue; d = Math.min(d, pr.d(p)); } return d; });
    const dm = Math.min(...ds);
    const w = ds.map((d, i) => [i, d - dm < 0.03 ? Math.exp(-(d - dm) / 0.007) : 0]).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sw = w.reduce((a, b) => a + b[1], 0) || 1;
    const breath = Math.exp(-Math.pow(len(sub(p, al.chest)) / 0.13, 2));
    // the mouth's inside: behind the lips, in the cavity; dark when the jaw drops
    const hl = mul(mtv(al.headM, sub(p, al.headPivot)), 1 / al.hs);
    const mouth = Math.abs(hl[0]) < 0.016 && Math.abs(hl[1] - 0.0465) < 0.01 && hl[2] < 0.098 && hl[2] > 0.07 ? sstep(0.098, 0.092, hl[2]) * sstep(0.016, 0.01, Math.abs(hl[0])) : 0;
    return [1, mouth, breath, Math.exp(-th / 0.03), ...w.map(x => x[0]), ...w.map(x => x[1] / sw)];
  });
  const N = m.pos.length / 3, attr = new Float32Array(N * 4), si = new Float32Array(N * 4), sw = new Float32Array(N * 4);
  m.extra.forEach((e, i) => { attr.set(e.slice(0, 4), i * 4); si.set(e.slice(4, 8), i * 4); sw.set(e.slice(8, 12), i * 4); });
  console.log(al.name, 'grid', m.grid.join('x'), 'verts', N, 'tris', m.idx.length / 3, 'bones', al.bones.length);
  return { pos: m.pos, nrm: m.nrm, attr, ao: m.ao, si, sw, idx: m.idx };
}

const aliens = build();
const parts = [], meta = { cell: H, camera: CAM, aliens: [] };
let off = 0;
for (const al of aliens) {
  const m = bake(al);
  meta.aliens.push({ name: al.name, verts: m.pos.length / 3, indices: m.idx.length, headPivot: al.headPivot, headM: al.headM, eyes: al.eyes.map(e => ({ c: e.c, r: e.r, M: e.M })), chest: al.chest, offset: off,
    bones: al.bones.map(b => ({ name: b.name, parent: b.parent, pos: b.pos })), frame: al.B.M });
  for (const arr of [m.pos, m.nrm, m.attr, m.ao, m.si, m.sw, m.idx]) { parts.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)); off += arr.byteLength; }
}
const js = Buffer.from(JSON.stringify(meta)), head = Buffer.alloc(4); head.writeUInt32LE(js.length);
const pad = Buffer.alloc((4 - ((4 + js.length) % 4)) % 4);
const out = path.join(here, '..', 'assets', 'aliens.bin');
fs.writeFileSync(out, Buffer.concat([head, js, pad, ...parts]));
console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
