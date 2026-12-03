// the dead audience's poses. The scan comes as one seated skeleton (bones as separate pieces of one mesh), so each
// bone is classified by where it sits and moved rigidly: the spine bends in two stages (lumbar, then the thorax as a
// block), the arms hang from the shoulders under their own weight, the legs stay sat. Chair space: x right, y up, z forward.
import * as THREE from 'three';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// connected pieces, with their bounds and centroids
function pieces(P, I) {
  const n = P.length / 3, par = new Int32Array(n).map((_, i) => i);
  const f = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  for (let t = 0; t < I.length; t += 3) { const a = f(I[t]), b = f(I[t + 1]), c = f(I[t + 2]); par[b] = a; par[f(c)] = a; }
  const map = new Map(), id = new Int32Array(n), L = [];
  for (let i = 0; i < n; i++) {
    const r = f(i); let k = map.get(r);
    if (k === undefined) { map.set(r, k = L.length); L.push({ v: [], c: V(0, 0, 0), mn: V(9, 9, 9), mx: V(-9, -9, -9) }); }
    id[i] = k; const p = L[k], v = V(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    p.v.push(i); p.c.add(v); p.mn.min(v); p.mx.max(v);
  }
  for (const p of L) p.c.multiplyScalar(1 / p.v.length);
  return { id, L };
}

export function classify(P, I) {
  const { id, L } = pieces(P, I);
  for (const p of L) {
    const sy = p.mx.y - p.mn.y, sz = p.mx.z - p.mn.z;
    if (p.mn.y > 0.74 && sy > 0.25 && Math.abs(p.c.x) > 0.1) p.k = p.c.x < 0 ? 'humL' : 'humR';
    else if (p.mn.y > 0.18 && p.mx.y < 0.62 && sz < 0.25 && p.c.z > 0.15 && !(p.c.y > 0.44 && p.c.z > 0.3)) p.k = p.c.x < 0 ? 'armL' : 'armR';
    else if (p.c.y >= 0.6) p.k = 'torso';
    else if (p.c.z > 0.08) p.k = p.c.x < 0 ? 'legL' : 'legR';
    else p.k = 'pelvis';
  }
  return { id, L };
}

// a rotation by Euler angles (pitch forward +, yaw, roll toward -x +) about a point
const about = (p, e) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
  .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(e[0], e[1], e[2], 'YXZ')))
  .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
const ends = (P, idx) => {   // the two ends of a bone (or chain of bones) hanging roughly along y: mean of its top / bottom
  let mn = 9, mx = -9; for (const i of idx) { mn = Math.min(mn, P[i * 3 + 1]); mx = Math.max(mx, P[i * 3 + 1]); }
  const top = V(0, 0, 0), bot = V(0, 0, 0); let nt = 0, nb = 0;
  for (const i of idx) { const y = P[i * 3 + 1]; if (y > mx - 0.03) { top.add(V(P[i * 3], y, P[i * 3 + 2])); nt++; } if (y < mn + 0.04) { bot.add(V(P[i * 3], y, P[i * 3 + 2])); nb++; } }
  return [top.multiplyScalar(1 / nt), bot.multiplyScalar(1 / nb)];
};

// pose: { lumbar: [pitch, yaw, roll], thorax: [...], humL/humR/armL/armR: direction each hangs in, head: [pitch, yaw, roll] }
// returns new positions and normals, the neck's matrix (for the separate skull), and capsules for draping rags
export function pose(P, N, cls, Q) {
  const SH = new THREE.Matrix4().makeTranslation(...(Q.shift || [0, 0, 0]));
  const P1 = V(0, 0.6, -0.05), P2 = V(0, 0.76, -0.04);
  const R1 = (w) => about(P1, Q.lumbar.map((a) => a * w));
  const thorax = (w1, w2) => { const r1 = R1(w1); return SH.clone().multiply(about(P2.clone().applyMatrix4(R1(1)), Q.thorax.map((a) => a * w2)).multiply(r1)); };
  const M = thorax(1, 1);
  const mats = new Map();
  for (const p of cls.L) if (p.k === 'torso') mats.set(p, thorax(smooth(0.6, 0.76, p.c.y), smooth(0.7, 0.78, p.c.y)));
    else if (p.k === 'pelvis') mats.set(p, SH);
    else if (p.k === 'legL' || p.k === 'legR') { const s = p.k === 'legL' ? -1 : 1, l = (Q.legs || [[0, 0], [0, 0]])[s < 0 ? 0 : 1]; mats.set(p, SH.clone().multiply(about(V(s * 0.09, 0.5, 0), [0, l[0], l[1]]))); }
  const joints = {};
  for (const s of ['L', 'R']) {
    const hum = cls.L.filter((p) => p.k === 'hum' + s), arm = cls.L.filter((p) => p.k === 'arm' + s);
    const hv = hum.flatMap((p) => p.v), av = arm.flatMap((p) => p.v);
    const [S, E] = ends(P, hv), S1 = S.clone().applyMatrix4(M), E1 = E.clone().applyMatrix4(M);
    const q = new THREE.Quaternion().setFromUnitVectors(E1.clone().sub(S1).normalize(), V(...Q['hum' + s]).normalize());
    const H = new THREE.Matrix4().makeTranslation(S1.x, S1.y, S1.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-S1.x, -S1.y, -S1.z)).multiply(M);
    const E2 = E.clone().applyMatrix4(H);
    const [F0, F1] = ends(P, av);
    const q2 = new THREE.Quaternion().setFromUnitVectors(F1.clone().sub(F0).normalize(), V(...Q['arm' + s]).normalize());
    const A = new THREE.Matrix4().makeTranslation(E2.x, E2.y, E2.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q2)).multiply(new THREE.Matrix4().makeTranslation(-F0.x, -F0.y, -F0.z));
    for (const p of hum) mats.set(p, H); for (const p of arm) mats.set(p, A);
    joints[s] = { S: S1, E: E2, W: F1.clone().sub(F0).multiplyScalar(0.62).add(F0).applyMatrix4(A), F: F1.clone().applyMatrix4(A) };
  }
  const OP = new Float32Array(P.length), ON = new Float32Array(N.length), v = V(0, 0, 0), nm = new THREE.Matrix3();
  for (const p of cls.L) {
    const m = mats.get(p); nm.getNormalMatrix(m);
    for (const i of p.v) {
      v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(m); OP[i * 3] = v.x; OP[i * 3 + 1] = v.y; OP[i * 3 + 2] = v.z;
      v.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]).applyMatrix3(nm).normalize(); ON[i * 3] = v.x; ON[i * 3 + 1] = v.y; ON[i * 3 + 2] = v.z;
    }
  }
  // colliders for the rags: torso, shoulders, skull, pelvis, thighs, shins, arms, the seat's edges
  const t = (x, y, z) => V(x, y, z).applyMatrix4(M), cap = (a, b, r) => [a.x, a.y, a.z, b.x, b.y, b.z, r];
  const caps = [
    cap(t(0, 0.74, 0.03), t(0, 0.98, 0.08), 0.14), cap(t(-0.15, 1.07, 0.08), t(0.15, 1.07, 0.08), 0.06), cap(t(0, 1.17, 0.21), t(0, 1.17, 0.21), 0.11),
    cap(V(-0.1, 0.6, 0).applyMatrix4(SH), V(0.1, 0.6, 0).applyMatrix4(SH), 0.095),
    cap(V(-0.22, 0.45, -0.2), V(0.22, 0.45, -0.2), 0.03), cap(V(-0.22, 0.45, 0.2), V(0.22, 0.45, 0.2), 0.03),
    cap(V(-0.2, 0.62, -0.27), V(0.2, 0.62, -0.27), 0.03), cap(V(-0.2, 0.8, -0.29), V(0.2, 0.8, -0.29), 0.03), cap(V(-0.2, 0.97, -0.3), V(0.2, 0.97, -0.3), 0.03),   // the chair's back
  ];
  for (const s of ['L', 'R']) { const lm = mats.get(cls.L.find((p) => p.k === 'leg' + s)), x = s === 'L' ? -0.09 : 0.09, lv = (a, b, c) => V(a, b, c).applyMatrix4(lm); caps.push(cap(lv(x, 0.53, 0), lv(x, 0.52, 0.42), 0.065), cap(lv(x, 0.48, 0.47), lv(x, 0.08, 0.45), 0.05)); }
  for (const s of ['L', 'R']) { const j = joints[s]; caps.push(cap(j.S, j.E, 0.04), cap(j.E, j.W, 0.035)); }
  // a point riding on the bent trunk (for clothes made round the seated scan)
  const bend = (x, y, z) => V(x, y, z).applyMatrix4(y < 0.6 ? SH : thorax(smooth(0.6, 0.76, y), smooth(0.7, 0.78, y)));
  return { P: OP, N: ON, neck: M, caps, joints, bend, shift: Q.shift || [0, 0, 0] };
}

// three ways of being dead in a chair
export const POSES = [
  // folded forward over the knees, arms hanging to the floor, the skull hanging
  { lumbar: [0.62, 0, 0.04], thorax: [0.5, 0.05, 0], humL: [-0.22, -1, 0.15], humR: [0.25, -1, 0.1], armL: [-0.06, -1, 0.1], armR: [0.1, -1, 0.04], head: [0.8, 0.1, 0.15], legs: [[-0.1, 0], [0.06, 0]] },
  // slid down and fallen back against the chair, knees apart, arms dropped either side, the skull thrown back
  { shift: [0, -0.03, 0.15], lumbar: [-0.42, 0, 0.06], thorax: [-0.22, 0.08, 0.05], humL: [-0.4, -1, -0.15], humR: [0.42, -1, -0.08], armL: [-0.22, -1, 0.12], armR: [0.25, -1, 0.18], head: [-0.8, 0.15, 0.3], legs: [[-0.3, 0], [0.25, 0]] },
  // slumped sideways, one arm hanging, the other dropped in the lap
  { lumbar: [0.15, 0.1, 0.25], thorax: [0.22, 0.15, 0.22], humL: [-0.3, -1, 0.05], humR: [-0.05, -1, 0.35], armL: [-0.1, -1, 0.1], armR: [-0.4, -0.6, 0.7], head: [0.35, 0.2, 0.75], legs: [[-0.05, 0], [0.18, 0]] },
];
