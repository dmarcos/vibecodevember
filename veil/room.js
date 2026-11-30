// The ballroom's architecture, procedurally: walls as structured grids with arched openings, reveals, and mouldings
// swept along paths. Every surface is built from well-shaped quads of about 30 cm, because the light is baked into
// the vertices (bake.js) and long thin triangles would show their seams.
import * as THREE from 'three';

// a wall's frame: origin O, U along the wall, Y up, N out of the wall into the room (U × Y = N)
export class Frame {
  constructor(O, U, N) { this.O = O.clone(); this.U = U.clone().normalize(); this.N = N.clone().normalize(); this.Y = new THREE.Vector3().crossVectors(this.N, this.U); }
  at(u, y, n = 0, out = new THREE.Vector3()) { return out.copy(this.O).addScaledVector(this.U, u).addScaledVector(this.Y, y).addScaledVector(this.N, n); }
}

// geometry from a vertex list (positions + uv) and quads/triangles; normals computed (shared within the piece)
function build(P, UV, T) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(T); g.computeVertexNormals();
  return g;
}
const levels = (a, b, step) => { const n = Math.max(1, Math.ceil((b - a) / step - 1e-6)), o = []; for (let i = 0; i <= n; i++) o.push(a + (b - a) * i / n); return o; };

// a flat rectangle in a frame, gridded
export function panel(F, u0, u1, y0, y1, n = 0, step = 0.3, uvScale = 1) {
  const us = levels(u0, u1, step), ys = levels(y0, y1, step), P = [], UV = [], T = [], v = new THREE.Vector3();
  for (const y of ys) for (const u of us) { F.at(u, y, n, v); P.push(v.x, v.y, v.z); UV.push(u * uvScale, y * uvScale); }
  const W = us.length;
  for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i; T.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
  return build(P, UV, T);
}

// a wall with arched openings {uc, r, y0, yTop} (all sharing r, y0 and yTop): a tensor grid whose levels around each
// opening follow the arch, with the cells above each opening's spring line replaced by a radial patch round the arch
export function archWall(F, L, H, openings, step = 0.3, m = 4) {
  const r = openings.length ? openings[0].r : 0, y0 = openings.length ? openings[0].y0 : 0, yT = openings.length ? openings[0].yTop : 0;
  // u levels
  const ops = [...openings].sort((a, b) => a.uc - b.uc), U = [];
  let cur = 0;
  const thTop = []; for (let i = 0; i <= 2 * m; i++) thTop.push(Math.PI / 4 + i * (Math.PI / 2) / (2 * m));
  for (const o of ops) {
    for (const u of levels(cur, o.uc - r, step)) if (!U.length || u > U[U.length - 1] + 1e-6) U.push(u);
    for (let i = thTop.length - 1; i >= 0; i--) { const u = o.uc + r / Math.tan(thTop[i]); if (u > U[U.length - 1] + 1e-6) U.push(u); }
    cur = o.uc + r;
  }
  for (const u of levels(cur, L, step)) if (u > U[U.length - 1] + 1e-6) U.push(u);
  // y levels
  const Y = [];
  const pushY = (a) => { if (!Y.length || a > Y[Y.length - 1] + 1e-6) Y.push(a); };
  if (openings.length) {
    if (y0 > 0) levels(0, y0, step).forEach(pushY);
    levels(y0, yT, step).forEach(pushY);
    for (let j = 0; j <= m; j++) pushY(yT + r * Math.tan(j * (Math.PI / 4) / m));
    levels(yT + r, H, step).forEach(pushY);
  } else levels(0, H, step).forEach(pushY);
  const P = [], UV = [], T = [], key = new Map(), v = new THREE.Vector3();
  const vid = (u, y) => {
    const k = Math.round(u * 1e4) + ',' + Math.round(y * 1e4); let i = key.get(k);
    if (i === undefined) { i = P.length / 3; key.set(k, i); F.at(u, y, 0, v); P.push(v.x, v.y, v.z); UV.push(u, y); }
    return i;
  };
  const inOpen = (u, yy) => ops.find((o) => u > o.uc - r + 1e-6 && u < o.uc + r - 1e-6 && yy > y0 + 1e-6 && yy < yT + r - 1e-6);
  for (let j = 0; j < Y.length - 1; j++) for (let i = 0; i < U.length - 1; i++) {
    const um = (U[i] + U[i + 1]) / 2, ym = (Y[j] + Y[j + 1]) / 2;
    if (inOpen(um, ym)) continue;
    const a = vid(U[i], Y[j]), b = vid(U[i + 1], Y[j]), c = vid(U[i + 1], Y[j + 1]), d = vid(U[i], Y[j + 1]);
    T.push(a, b, c, a, c, d);
  }
  // radial patches: θ from 0 (right) to π (left); rings from the arch out to the square round it
  for (const o of ops) {
    const th = [];
    for (let j = 0; j <= m; j++) th.push(j * (Math.PI / 4) / m);
    for (let i = 1; i < thTop.length; i++) th.push(thTop[i]);
    for (let j = m - 1; j >= 0; j--) th.push(Math.PI - j * (Math.PI / 4) / m);
    const K = 3, rows = [];
    for (const t of th) {
      const c = Math.cos(t), s = Math.sin(t), far = Math.min(Math.abs(c) > 1e-6 ? r / Math.abs(c) : 1e9, s > 1e-6 ? r / s : 1e9);
      const row = []; for (let k = 0; k <= K; k++) { const d = r + (far - r) * k / K; row.push(vid(o.uc + c * d, yT + s * d)); }
      rows.push(row);
    }
    for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < K; k++) {
      const a = rows[i][k], b = rows[i + 1][k], c = rows[i + 1][k + 1], d = rows[i][k + 1];
      // arch rings run right→left, so this order faces the room
      if (a !== d && a !== b && b !== d) T.push(a, d, b);
      if (b !== d && b !== c && c !== d) T.push(b, d, c);
    }
  }
  return build(P, UV, T);
}

// the reveal of an arched opening: jambs, sill (if above the floor) and the soffit, `depth` into the wall
export function reveal(F, o, depth, step = 0.3) {
  const P = [], UV = [], T = [], v = new THREE.Vector3();
  // the opening's edge as a path, from the bottom of the right jamb up, over the arch, down the left jamb
  const path = [];
  for (const y of levels(o.y0, o.yTop, step)) path.push([o.uc + o.r, y, -1, 0]);
  const na = Math.max(8, Math.ceil(Math.PI * o.r / step));
  for (let i = 1; i < na; i++) { const t = i / na * Math.PI; path.push([o.uc + o.r * Math.cos(t), o.yTop + o.r * Math.sin(t), -Math.cos(t), -Math.sin(t)]); }
  for (const y of levels(o.y0, o.yTop, step).reverse()) path.push([o.uc - o.r, y, 1, 0]);
  const ds = levels(0, depth, step), W = ds.length;
  let len = 0;
  path.forEach((q, i) => { if (i) len += Math.hypot(q[0] - path[i - 1][0], q[1] - path[i - 1][1]); for (const d of ds) { F.at(q[0], q[1], -d, v); P.push(v.x, v.y, v.z); UV.push(len, d); } });
  for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < W - 1; k++) { const a = i * W + k; T.push(a, a + W, a + W + 1, a, a + W + 1, a + 1); }
  if (o.y0 > 0.01) {   // the sill
    const us = levels(o.uc - o.r, o.uc + o.r, step), b = P.length / 3;
    for (const d of ds) for (const u of us) { F.at(u, o.y0, -d, v); P.push(v.x, v.y, v.z); UV.push(u, d); }
    const Wu = us.length; for (let k = 0; k < W - 1; k++) for (let i = 0; i < Wu - 1; i++) { const a = b + k * Wu + i; T.push(a, a + Wu, a + Wu + 1, a, a + Wu + 1, a + 1); }
  }
  const g = build(P, UV, T);
  orient(g, (p, n) => { const q = p.clone().sub(F.O); const u = q.dot(F.U), y = q.dot(F.Y); const c = new THREE.Vector2(o.uc - u, Math.max(o.yTop, y) === y ? o.yTop - y : 0); if (y < o.y0 + 0.02 && o.y0 > 0.01) return n.dot(F.Y); return n.dot(F.U) * c.x + n.dot(F.Y) * c.y; });
  return g;
}

// flip the whole piece if most of its normals disagree with `expect(position, normal)` > 0
function orient(g, expect) {
  const p = g.attributes.position, n = g.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3(); let s = 0;
  for (let i = 0; i < p.count; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(n, i); s += Math.sign(expect(a, b)); }
  if (s < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
  return g;
}

// sweep a profile [[a, b], …] (a: across the path, b: out from the wall) along a path of
// { p: point, a: unit (or mitred) across-vector, b: out-vector }; `face(point)` gives the side the moulding shows
export function sweep(path, profile, closed = false, face = null) {
  const P = [], UV = [], T = [], v = new THREE.Vector3(), W = profile.length;
  const pl = [0]; for (let j = 1; j < W; j++) pl.push(pl[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]));
  let len = 0;
  path.forEach((q, i) => {
    if (i) len += q.p.distanceTo(path[i - 1].p);
    profile.forEach(([a, b], j) => { v.copy(q.p).addScaledVector(q.a, a).addScaledVector(q.b, b); P.push(v.x, v.y, v.z); UV.push(len, pl[j]); });
  });
  const n = path.length, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) for (let j = 0; j < W - 1; j++) { const a = i * W + j, b = ((i + 1) % n) * W + j; T.push(a, b, b + 1, a, b + 1, a + 1); }
  const g = build(P, UV, T);
  if (face) orient(g, face);
  return g;
}
// resample a polyline so no segment is longer than `step`
export function densify(pts, step = 0.35, closed = false) {
  const o = [], n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i], b = pts[(i + 1) % n], k = Math.max(1, Math.ceil(a.p.distanceTo(b.p) / step));
    for (let s = 0; s < k; s++) { const t = s / k; o.push({ p: a.p.clone().lerp(b.p, t), a: s === 0 ? a.a.clone() : a.aSeg ? a.aSeg.clone() : a.a.clone().lerp(b.a, t), b: a.b.clone().lerp(b.b, t).normalize() }); }
  }
  if (!closed) o.push({ p: pts[n - 1].p.clone(), a: pts[n - 1].a.clone(), b: pts[n - 1].b.clone() });
  return o;
}
// a horizontal run round the room's inside (a polyline of wall-face corners, xz), mitred at the corners:
// a points into the room, b up
export function perimeter(corners, y, closed) {
  const n = corners.length, out = [];
  const inward = (i) => { const a = corners[i], b = corners[(i + 1) % n]; const d = new THREE.Vector2(b[0] - a[0], b[1] - a[1]).normalize(); return new THREE.Vector3(-d.y, 0, d.x); };   // left of travel
  for (let i = 0; i < n; i++) {
    const nPrev = (i > 0 || closed) ? inward((i - 1 + n) % n) : null, nNext = (i < n - 1 || closed) ? inward(i) : null;
    const a = nPrev && nNext ? nPrev.clone().add(nNext).multiplyScalar(1 / (1 + nPrev.dot(nNext))) : (nPrev || nNext).clone();
    out.push({ p: new THREE.Vector3(corners[i][0], y, corners[i][1]), a, aSeg: nNext, b: new THREE.Vector3(0, 1, 0) });
  }
  // along a straight run the across-vector is the run's own inward normal (only the corner points are mitred)
  const res = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const A = out[i], B = out[(i + 1) % n], k = Math.max(1, Math.ceil(A.p.distanceTo(B.p) / 0.35)), nn = A.aSeg;
    for (let s = 0; s < k; s++) res.push({ p: A.p.clone().lerp(B.p, s / k), a: s === 0 ? A.a.clone() : nn.clone(), b: A.b.clone() });
  }
  if (!closed) res.push({ p: out[n - 1].p.clone(), a: out[n - 1].a.clone(), b: out[n - 1].b.clone() });
  return res;
}
// a path in a wall's plane round an arched opening (or a rectangle): a points away from the opening, b out of the wall
export function archPath(F, o, step = 0.3, withBottom = false) {
  const pts = [], v = new THREE.Vector3();
  const add = (u, y, eu, ey) => pts.push({ p: F.at(u, y, 0, v.clone()), a: F.U.clone().multiplyScalar(eu).addScaledVector(F.Y, ey), b: F.N.clone() });
  for (const y of levels(o.y0, o.yTop, step)) add(o.uc + o.r, y, 1, 0);
  const na = Math.max(12, Math.ceil(Math.PI * o.r / (step * 0.6)));
  for (let i = 1; i < na; i++) { const t = i / na * Math.PI; add(o.uc + o.r * Math.cos(t), o.yTop + o.r * Math.sin(t), Math.cos(t), Math.sin(t)); }
  for (const y of levels(o.y0, o.yTop, step).reverse()) add(o.uc - o.r, y, -1, 0);
  return pts;
}
// a rectangle in a wall's plane (a frame round a panel), mitred, a pointing inward (into the panel), b out of the wall
export function rectPath(F, u0, u1, y0, y1, step = 0.35) {
  const C = [[u0, y0], [u1, y0], [u1, y1], [u0, y1]], pts = [], v = new THREE.Vector3();
  const inA = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let i = 0; i < 4; i++) {
    const [ua, ya] = C[i], [ub, yb] = C[(i + 1) % 4], k = Math.max(1, Math.ceil(Math.hypot(ub - ua, yb - ya) / step));
    const side = i === 0 ? [0, 1] : i === 1 ? [-1, 0] : i === 2 ? [0, -1] : [1, 0];
    for (let s = 0; s < k; s++) {
      const t = s / k, a = s === 0 ? inA[i] : side;
      pts.push({ p: F.at(ua + (ub - ua) * t, ya + (yb - ya) * t, 0, v.clone()), a: F.U.clone().multiplyScalar(a[0]).addScaledVector(F.Y, a[1]), b: F.N.clone() });
    }
  }
  return pts;
}
// profiles: [a, b] = [across (m), out (m)], traversed so the show face is on the travel's left
export const PROFILES = {
  base: [[0, 0.26], [0.0, 0.245], [0.018, 0.235], [0.026, 0.215], [0.022, 0.2], [0.03, 0.19], [0.03, 0.02], [0.034, 0.0]].map(([b, a]) => [a, b]),
  // (for runs round the room: a = out from the wall, b = height; written here as [height, out] and swapped)
  rail: [[0.06, 0], [0.055, 0.02], [0.045, 0.035], [0.02, 0.045], [0, 0.045], [-0.02, 0.04], [-0.035, 0.025], [-0.04, 0.0]].map(([b, a]) => [a, b]),
  bead: [[0.04, 0], [0.035, 0.014], [0.022, 0.024], [0.008, 0.026], [-0.005, 0.02], [-0.012, 0.008], [-0.012, 0]],
  architrave: [[0.24, 0], [0.24, 0.03], [0.2, 0.035], [0.17, 0.05], [0.12, 0.052], [0.1, 0.07], [0.06, 0.075], [0.03, 0.06], [0.0, 0.06], [0.0, 0.0]],
  // the cornice: from 95 cm down the wall, out 68 cm along the ceiling ([height below the ceiling, out], swapped)
  crown: [[-0.95, 0], [-0.9, 0.04], [-0.86, 0.05], [-0.8, 0.07], [-0.74, 0.1], [-0.7, 0.1], [-0.66, 0.14], [-0.6, 0.22], [-0.52, 0.28], [-0.46, 0.3], [-0.42, 0.34], [-0.38, 0.36], [-0.3, 0.38], [-0.26, 0.44], [-0.2, 0.5], [-0.12, 0.56], [-0.06, 0.6], [-0.06, 0.66], [0, 0.68]].map(([b, a]) => [a, b]),
};
