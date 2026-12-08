// Shared signed-distance-field toolkit for the offline sculpts (cave mouth, aliens): vector math, noise, primitives, surface nets.
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const norm = a => mul(a, 1 / (len(a) || 1));
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const mix = (a, b, t) => add(a, mul(sub(b, a), t));
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// rotation matrix from yaw (y), pitch (x), roll (z); columns are the local axes in world space
export function euler(yaw, pitch, roll) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const Y = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], X = [[1, 0, 0], [0, cp, -sp], [0, sp, cp]], Z = [[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]];
  const m = (A, B) => A.map((r, i) => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  return m(m(Y, X), Z);
}
export const mv = (M, p) => [M[0][0] * p[0] + M[0][1] * p[1] + M[0][2] * p[2], M[1][0] * p[0] + M[1][1] * p[1] + M[1][2] * p[2], M[2][0] * p[0] + M[2][1] * p[1] + M[2][2] * p[2]];
export const mtv = (M, p) => [M[0][0] * p[0] + M[1][0] * p[1] + M[2][0] * p[2], M[0][1] * p[0] + M[1][1] * p[1] + M[2][1] * p[2], M[0][2] * p[0] + M[1][2] * p[1] + M[2][2] * p[2]];
export const frame = (origin, M) => ({ o: origin, M, to: p => add(origin, mv(M, p)), from: p => mtv(M, sub(p, origin)), dir: d => mv(M, d) });

const perm = new Uint8Array(512); { let s = 1234567; const p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { s = (s * 16807) % 2147483647; const j = s % (i + 1); [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) perm[i] = p[i & 255]; }
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
const grad = (h, x, y, z) => { const u = h < 8 ? x : y, w = h < 4 ? y : h === 12 || h === 14 ? x : z; return ((h & 1) ? -u : u) + ((h & 2) ? -w : w); };
export function noise3(x, y, z) {
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255; x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
  const u = fade(x), v = fade(y), w = fade(z), A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z, B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(grad(perm[AA] & 15, x, y, z), grad(perm[BA] & 15, x - 1, y, z), u), l(grad(perm[AB] & 15, x, y - 1, z), grad(perm[BB] & 15, x - 1, y - 1, z), u), v),
    l(l(grad(perm[AA + 1] & 15, x, y, z - 1), grad(perm[BA + 1] & 15, x - 1, y, z - 1), u), l(grad(perm[AB + 1] & 15, x, y - 1, z - 1), grad(perm[BB + 1] & 15, x - 1, y - 1, z - 1), u), v), w);
}
export const fbm = (p, oct = 4) => { let s = 0, a = 0.5, n = 0, x = p[0], y = p[1], z = p[2]; for (let k = 0; k < oct; k++) { s += noise3(x, y, z) * a; n += a; x = x * 2.03 + 1.7; y = y * 2.03 + 3.1; z = z * 2.03 + 5.3; a *= 0.5; } return s / n; };

export const smin = (a, b, k) => { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
// ellipsoid (approximate, good near the surface)
export function ellipsoid(p, r) { const k0 = Math.hypot(p[0] / r[0], p[1] / r[1], p[2] / r[2]), k1 = Math.hypot(p[0] / (r[0] * r[0]), p[1] / (r[1] * r[1]), p[2] / (r[2] * r[2])); return k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1; }
// cone-capsule between a (radius ra) and b (radius rb)
export function roundCone(p, a, b, ra, rb) {
  const ba = sub(b, a), l2 = dot(ba, ba), rr = ra - rb, a2 = l2 - rr * rr, il2 = 1 / l2;
  const pa = sub(p, a), y = dot(pa, ba), z = y - l2, xv = sub(mul(pa, l2), mul(ba, y)), x2 = dot(xv, xv), y2 = y * y * l2, z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
}
export function roundBox(p, b, r) { const q = [Math.abs(p[0]) - b[0] + r, Math.abs(p[1]) - b[1] + r, Math.abs(p[2]) - b[2] + r]; return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(q[0], q[1], q[2]), 0) - r; }
export function bboxOf(points, pad) { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (const p of points) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i] - pad); mx[i] = Math.max(mx[i], p[i] + pad); } return [mn, mx]; }

// Surface nets over [mn, mx] at cell size H. f(p) is the field; returns positions projected onto the surface, normals,
// field-based ambient occlusion, and per-vertex extras from extra(p, n, f) (an array of numbers).
export function surfaceNets(f, mn, mx, H, extra, aoScale = [0.006, 0.015, 0.035, 0.07]) {
  const nx = Math.ceil((mx[0] - mn[0]) / H) + 1, ny = Math.ceil((mx[1] - mn[1]) / H) + 1, nz = Math.ceil((mx[2] - mn[2]) / H) + 1;
  const F = new Float32Array(nx * ny * nz), idx = (i, j, k) => (k * ny + j) * nx + i;
  const C = 6, cnx = Math.ceil(nx / C) + 1, cny = Math.ceil(ny / C) + 1, cnz = Math.ceil(nz / C) + 1, CF = new Float32Array(cnx * cny * cnz);
  for (let k = 0; k < cnz; k++) for (let j = 0; j < cny; j++) for (let i = 0; i < cnx; i++) CF[(k * cny + j) * cnx + i] = f([mn[0] + i * C * H, mn[1] + j * C * H, mn[2] + k * C * H]);
  const band = C * H * 1.8;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const cd = CF[(Math.min(Math.round(k / C), cnz - 1) * cny + Math.min(Math.round(j / C), cny - 1)) * cnx + Math.min(Math.round(i / C), cnx - 1)];
    F[idx(i, j, k)] = Math.abs(cd) > band ? cd : f([mn[0] + i * H, mn[1] + j * H, mn[2] + k * H]);
  }
  const vid = new Int32Array(nx * ny * nz).fill(-1), P = [];
  const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edgesC = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const d = new Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { d[c] = F[idx(i + corners[c][0], j + corners[c][1], k + corners[c][2])]; if (d[c] < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edgesC) {
      if ((d[a] < 0) === (d[b] < 0)) continue;
      const t = d[a] / (d[a] - d[b]);
      sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t; sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t; sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t; n++;
    }
    vid[idx(i, j, k)] = P.length;
    P.push([mn[0] + (i + sx / n) * H, mn[1] + (j + sy / n) * H, mn[2] + (k + sz / n) * H]);
  }
  const I = [];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const d0 = F[idx(i, j, k)];
    const quads = [
      [idx(i + 1, j, k), [idx(i, j - 1, k - 1), idx(i, j, k - 1), idx(i, j, k), idx(i, j - 1, k)]],
      [idx(i, j + 1, k), [idx(i - 1, j, k - 1), idx(i - 1, j, k), idx(i, j, k), idx(i, j, k - 1)]],
      [idx(i, j, k + 1), [idx(i - 1, j - 1, k), idx(i, j - 1, k), idx(i, j, k), idx(i - 1, j, k)]],
    ];
    for (const [nb, q] of quads) {
      const d1 = F[nb];
      if ((d0 < 0) === (d1 < 0)) continue;
      const vs = q.map(c => vid[c]); if (vs.some(x => x < 0)) continue;
      if (d0 < 0) I.push(vs[0], vs[1], vs[2], vs[0], vs[2], vs[3]); else I.push(vs[0], vs[2], vs[1], vs[0], vs[3], vs[2]);
    }
  }
  const g = (p, e) => norm([f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]), f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]), f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e])]);
  const N = P.length, pos = new Float32Array(N * 3), nrm = new Float32Array(N * 3), ao = new Float32Array(N), ex = [];
  for (let q = 0; q < N; q++) {
    let p = P[q];
    for (let it = 0; it < 2; it++) { const dd = f(p), n0 = g(p, H * 0.5); p = sub(p, mul(n0, dd)); }
    const n = g(p, H * 0.6);
    let o2 = 0; const wts = [0.5, 0.3, 0.15, 0.05];
    aoScale.forEach((dd, i) => { o2 += wts[i] * Math.max(0, dd - f(add(p, mul(n, dd)))) / dd; });
    pos.set(p, q * 3); nrm.set(n, q * 3); ao[q] = clamp(1 - o2 * 1.1, 0.15, 1);
    if (extra) ex.push(extra(p, n, f));
  }
  return { pos, nrm, ao, extra: ex, idx: new Uint32Array(I), grid: [nx, ny, nz] };
}
