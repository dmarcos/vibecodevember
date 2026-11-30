// Authoring tool, loaded only with ?bake: ray-traces the light of the static ballroom into its vertices.
//
//   records   every baked vertex, welded where vertices share a position and a normal (so the triangles of a wall
//             meet without a seam); each gets the irradiance E arriving at it (W/m² in three's units).
//   direct    candles, chandeliers, sconces and the runway spots, each a small sphere sampled with a few shadow
//             rays through a BVH of the room (three-mesh-bvh), so their shadows are soft. The moon is NOT stored:
//             it is lit live (with its own shadow map) so the ghosts can cut its light; but its bounce is.
//   bounces   cosine-distributed rays from each record; a ray that hits a surface takes that surface's outgoing
//             light, albedo × E / π, interpolated from the last pass's records at the hit; a ray that leaves
//             through a window takes the night sky. Two bounce passes, the second with more rays, then a light
//             smoothing over the welded neighbours to settle the noise.
//   instanced chairs and curtains share one geometry: each vertex stores its own occlusion (AO, from its own
//             shape), each instance the light arriving at it facing up and facing sideways.
// The result is written as log-encoded 16-bit values (see index.html, loadBake()).
import * as THREE from 'three';
import { MeshBVH } from 'https://cdn.jsdelivr.net/npm/three-mesh-bvh@0.9.18/src/index.js';

const PI = Math.PI;
const tick = () => new Promise((r) => setTimeout(r, 0));

function albedoOf(mat) {
  const c = new THREE.Color(1, 1, 1);
  if (mat.color) c.copy(mat.color);
  const img = mat.map && mat.map.image;
  if (img && img.width) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 16;
    const x = cv.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data; let r = 0, g = 0, b = 0;
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    for (let i = 0; i < d.length; i += 4) { r += lin(d[i]); g += lin(d[i + 1]); b += lin(d[i + 2]); }
    c.r *= r / 256; c.g *= g / 256; c.b *= b / 256;
  }
  if (mat.metalness > 0.5) c.multiplyScalar(0.15);
  if (mat.userData.grime) c.multiplyScalar(mat.userData.grime);
  return [Math.min(c.r, 0.9), Math.min(c.g, 0.9), Math.min(c.b, 0.9)];
}

// cosine-weighted direction around n from two uniforms
function cosDir(n, u1, u2, out) {
  const r = Math.sqrt(u1), phi = 2 * PI * u2, x = r * Math.cos(phi), y = r * Math.sin(phi), z = Math.sqrt(Math.max(0, 1 - u1));
  const t = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const b1 = t.cross(n).normalize(), b2 = n.clone().cross(b1);
  return out.copy(b1).multiplyScalar(x).addScaledVector(b2, y).addScaledVector(n, z).normalize();
}

export async function bake({ world, vertexMeshes, instanced, occluders, lights, moon, sky, say, rays = [48, 112] }) {
  world.updateMatrixWorld(true);
  const t0 = performance.now();
  // ------------------------------------------------------------ records
  const recKey = new Map(), recP = [], recN = [], meshRec = [];
  const vp = new THREE.Vector3(), vn = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const m of vertexMeshes) {
    const pos = m.geometry.attributes.position, nor = m.geometry.attributes.normal, ids = new Uint32Array(pos.count);
    nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      vp.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); vn.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      if (m.material.side === THREE.BackSide) vn.negate();
      const key = `${Math.round(vp.x * 500)},${Math.round(vp.y * 500)},${Math.round(vp.z * 500)},${Math.round(vn.x * 8)},${Math.round(vn.y * 8)},${Math.round(vn.z * 8)}`;
      let r = recKey.get(key);
      if (r === undefined) { r = recP.length / 3; recKey.set(key, r); recP.push(vp.x, vp.y, vp.z); recN.push(vn.x, vn.y, vn.z); }
      ids[i] = r;
    }
    meshRec.push(ids);
  }
  const NR = recP.length / 3;
  say(`baking: ${NR.toLocaleString()} points`);
  // neighbours, for the smoothing pass
  const nbr = Array.from({ length: NR }, () => new Set());
  vertexMeshes.forEach((m, mi) => {
    const ids = meshRec[mi], idx = m.geometry.index ? m.geometry.index.array : null, n = idx ? idx.length : ids.length;
    for (let t = 0; t < n; t += 3) {
      const a = ids[idx ? idx[t] : t], b = ids[idx ? idx[t + 1] : t + 1], c = ids[idx ? idx[t + 2] : t + 2];
      nbr[a].add(b); nbr[a].add(c); nbr[b].add(a); nbr[b].add(c); nbr[c].add(a); nbr[c].add(b);
    }
  });
  // ------------------------------------------------------------ the BVH: every triangle in world space, with its record and albedo per corner
  const P = [], REC = [], ALB = [];
  const pushTri = (a, b, c, ra, rb, rc, al) => { P.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); REC.push(ra, rb, rc); for (let k = 0; k < 3; k++) ALB.push(al[0], al[1], al[2]); };
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const addMesh = (geo, matrix, ids, al) => {
    const pos = geo.attributes.position, idx = geo.index ? geo.index.array : null, n = idx ? idx.length : pos.count;
    for (let t = 0; t < n; t += 3) {
      const i = idx ? idx[t] : t, j = idx ? idx[t + 1] : t + 1, k = idx ? idx[t + 2] : t + 2;
      A.fromBufferAttribute(pos, i).applyMatrix4(matrix); B.fromBufferAttribute(pos, j).applyMatrix4(matrix); C.fromBufferAttribute(pos, k).applyMatrix4(matrix);
      pushTri(A, B, C, ids ? ids[i] : -1, ids ? ids[j] : -1, ids ? ids[k] : -1, al);
    }
  };
  vertexMeshes.forEach((m, mi) => addMesh(m.geometry, m.matrixWorld, meshRec[mi], albedoOf(m.material)));
  const im4 = new THREE.Matrix4(), mw = new THREE.Matrix4();
  for (const it of instanced) {
    const al = albedoOf(it.mesh.material);
    for (let i = 0; i < it.mesh.count; i++) { it.mesh.getMatrixAt(i, im4); mw.multiplyMatrices(it.mesh.matrixWorld, im4); addMesh(it.proxy || it.mesh.geometry, mw, null, al); }
  }
  for (const o of occluders) addMesh(o.geometry, o.matrixWorld, null, [0.02, 0.02, 0.02]);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  say(`baking: BVH of ${(P.length / 9).toLocaleString()} triangles`); await tick();
  const bvh = new MeshBVH(geo, { targetLeafSize: 4 });
  const idx = geo.index.array, PA = geo.attributes.position.array;
  // ------------------------------------------------------------ tracing helpers
  const ray = new THREE.Ray(), dir = new THREE.Vector3(), o = new THREE.Vector3(), tmp = new THREE.Vector3();
  const occluded = (p, d, far) => { ray.origin.copy(p); ray.direction.copy(d); const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, far); return !!h; };
  const skyL = (d) => { const up = Math.max(0, d.y); return [sky[0] * (0.6 + 0.6 * up), sky[1] * (0.6 + 0.6 * up), sky[2] * (0.6 + 0.6 * up)]; };
  // light leaving the surface hit by a ray, from the records' current total irradiance
  const fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  function radianceAlong(p, d, Etot, out) {
    ray.origin.copy(p); ray.direction.copy(d);
    const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, 200);
    if (!h) { const s = skyL(d); out[0] = s[0]; out[1] = s[1]; out[2] = s[2]; return; }
    const f = h.faceIndex, ia = idx[3 * f], ib = idx[3 * f + 1], ic = idx[3 * f + 2];
    A.fromArray(PA, ia * 3); B.fromArray(PA, ib * 3); C.fromArray(PA, ic * 3);
    e1.subVectors(B, A); e2.subVectors(C, A); fn.crossVectors(e1, e2);
    const ra = REC[ia], rb = REC[ib], rc = REC[ic];
    if (ra < 0) { out[0] = out[1] = out[2] = 0; return; }
    // a back face: the ray went inside something, or saw a surface from behind
    if (fn.dot(d) > 0 && !(geo.userData.twoSided && geo.userData.twoSided[f])) { out[0] = out[1] = out[2] = 0; return; }
    // barycentrics
    const area = fn.length() || 1e-9;
    tmp.subVectors(h.point, A);
    const v = e2.clone().cross(tmp).length() / area, w = tmp.clone().cross(e1).length() / area;
    const bu = Math.max(0, 1 - v - w), bv = v, bw = w;
    for (let k = 0; k < 3; k++) {
      const E = Etot[ra * 3 + k] * bu + Etot[rb * 3 + k] * bv + Etot[rc * 3 + k] * bw;
      out[k] = ALB[ia * 3 + k] * E / PI;
    }
  }
  // direct light from the baked lamps (soft: a few points on each lamp's sphere)
  const L = lights.map((l) => ({
    p: l.position.clone(), c: [l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity], r: l.userData.radius ?? 0.1,
    spot: l.isSpotLight ? { d: l.target.position.clone().sub(l.position).normalize(), co: Math.cos(l.angle), ci: Math.cos(l.angle * (1 - l.penumbra)) } : null,
  }));
  const moonDir = moon.dir.clone().negate(), moonC = moon.c;
  const rnd = (() => { let s = 12345; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
  function directAt(p, n, out, withMoon) {
    out[0] = out[1] = out[2] = 0;
    for (const l of L) {
      const S = 3; let acc = 0;
      for (let s = 0; s < S; s++) {
        // a point on the lamp
        const u = rnd() * 2 - 1, th = rnd() * 2 * PI, q = Math.sqrt(1 - u * u);
        tmp.set(l.p.x + l.r * q * Math.cos(th), l.p.y + l.r * u, l.p.z + l.r * q * Math.sin(th));
        dir.subVectors(tmp, p); const d2 = dir.lengthSq(), d = Math.sqrt(d2); dir.divideScalar(d);
        const cos = dir.dot(n); if (cos <= 0) continue;
        let k = cos / Math.max(d2, 0.04);
        if (l.spot) { const c = -dir.dot(l.spot.d); const t = Math.min(1, Math.max(0, (c - l.spot.co) / (l.spot.ci - l.spot.co))); k *= t * t * (3 - 2 * t); if (k === 0) continue; }
        o.copy(p).addScaledVector(n, 0.004);
        if (!occluded(o, dir, d - l.r - 0.01)) acc += k;
      }
      acc /= S; out[0] += l.c[0] * acc; out[1] += l.c[1] * acc; out[2] += l.c[2] * acc;
    }
    if (withMoon) {
      const cos = moonDir.dot(n);
      if (cos > 0) { o.copy(p).addScaledVector(n, 0.004); if (!occluded(o, moonDir, 120)) { out[0] += moonC[0] * cos; out[1] += moonC[1] * cos; out[2] += moonC[2] * cos; } }
    }
  }
  const pv = new THREE.Vector3(), nv = new THREE.Vector3(), Lr = [0, 0, 0];
  function gather(p, n, Etot, N, out) {
    out[0] = out[1] = out[2] = 0;
    o.copy(p).addScaledVector(n, 0.004);
    const j1 = rnd(), j2 = rnd(), g = Math.ceil(Math.sqrt(N));
    for (let s = 0; s < N; s++) {
      const u1 = ((s % g) + ((s * 0.618 + j1) % 1)) / g, u2 = ((Math.floor(s / g) + ((s * 0.382 + j2) % 1)) / g) % 1;
      cosDir(n, Math.min(u1, 0.999), u2, dir);
      radianceAlong(o, dir, Etot, Lr);
      out[0] += Lr[0]; out[1] += Lr[1]; out[2] += Lr[2];
    }
    out[0] *= PI / N; out[1] *= PI / N; out[2] *= PI / N;
  }
  // ------------------------------------------------------------ passes
  const Ed = new Float32Array(NR * 3), Em = new Float32Array(NR * 3), Ei = new Float32Array(NR * 3), Et = new Float32Array(NR * 3);
  const out = [0, 0, 0];
  for (let r = 0; r < NR; r++) {
    pv.fromArray(recP, r * 3); nv.fromArray(recN, r * 3);
    directAt(pv, nv, out, false); Ed[r * 3] = out[0]; Ed[r * 3 + 1] = out[1]; Ed[r * 3 + 2] = out[2];
    const cos = moonDir.dot(nv);
    if (cos > 0) { o.copy(pv).addScaledVector(nv, 0.004); if (!occluded(o, moonDir, 120)) for (let k = 0; k < 3; k++) Em[r * 3 + k] = moonC[k] * cos; }
    if (r % 2000 === 0) { say(`baking: direct light ${Math.round(r / NR * 100)}%`); await tick(); }
  }
  const smoothPass = (E) => {
    const S = new Float32Array(E.length);
    for (let r = 0; r < NR; r++) {
      let w = 2, a = E[r * 3] * 2, b = E[r * 3 + 1] * 2, c = E[r * 3 + 2] * 2;
      for (const q of nbr[r]) { const dx = recP[q * 3] - recP[r * 3], dy = recP[q * 3 + 1] - recP[r * 3 + 1], dz = recP[q * 3 + 2] - recP[r * 3 + 2]; if (dx * dx + dy * dy + dz * dz > 0.25) continue; a += E[q * 3]; b += E[q * 3 + 1]; c += E[q * 3 + 2]; w++; }
      S[r * 3] = a / w; S[r * 3 + 1] = b / w; S[r * 3 + 2] = c / w;
    }
    return S;
  };
  let EiS = Ei;
  for (let pass = 0; pass < rays.length; pass++) {
    for (let i = 0; i < Et.length; i++) Et[i] = Ed[i] + Em[i] + EiS[i];
    const N = rays[pass];
    for (let r = 0; r < NR; r++) {
      pv.fromArray(recP, r * 3); nv.fromArray(recN, r * 3);
      gather(pv, nv, Et, N, out); Ei[r * 3] = out[0]; Ei[r * 3 + 1] = out[1]; Ei[r * 3 + 2] = out[2];
      if (r % 1000 === 0) { say(`baking: bounce ${pass + 1}/${rays.length} ${Math.round(r / NR * 100)}%`); await tick(); }
    }
    EiS = smoothPass(smoothPass(smoothPass(Ei)));
  }
  const Efinal = new Float32Array(NR * 3); for (let i = 0; i < Efinal.length; i++) Efinal[i] = Ed[i] + EiS[i];
  for (let i = 0; i < Et.length; i++) Et[i] = Ed[i] + Em[i] + EiS[i];
  // ------------------------------------------------------------ instanced: per-vertex AO of the shared shape, per-instance light up and sideways
  const inst = [];
  for (const it of instanced) {
    say(`baking: ${it.name}`); await tick();
    const g = it.mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal;
    const local = new THREE.BufferGeometry(); local.setAttribute('position', pos.clone()); if (g.index) local.setIndex(g.index.clone());
    // the shape alone (plus a floor under chairs) for its own occlusion
    const lb = new MeshBVH(local), ao = new Float32Array(pos.count), lr = new THREE.Ray();
    for (let i = 0; i < pos.count; i++) {
      pv.fromBufferAttribute(pos, i); nv.fromBufferAttribute(nor, i).normalize();
      let free = 0; const N = 24;
      for (let s = 0; s < N; s++) {
        cosDir(nv, rnd(), rnd(), dir); lr.origin.copy(pv).addScaledVector(nv, 0.003); lr.direction.copy(dir);
        const h = lb.raycastFirst(lr, THREE.DoubleSide, 0, it.aoRange);
        let blocked = !!h;
        if (!blocked && it.floor && dir.y < 0) { const t = -(pv.y) / dir.y; if (t < it.aoRange) blocked = true; }
        if (!blocked) free++;
      }
      ao[i] = 0.25 + 0.75 * free / N;
    }
    const up = new Float32Array(it.mesh.count * 3), side = new Float32Array(it.mesh.count * 3), q = new THREE.Vector3(), sd = new THREE.Vector3();
    for (let i = 0; i < it.mesh.count; i++) {
      it.mesh.getMatrixAt(i, im4); mw.multiplyMatrices(it.mesh.matrixWorld, im4);
      q.copy(it.probe).applyMatrix4(mw); sd.copy(it.side).transformDirection(mw);
      for (const [n, arr] of [[new THREE.Vector3(0, 1, 0), up], [sd, side]]) {
        directAt(q, n, out, false); const d0 = out.slice();
        gather(q, n, Et, 96, out);
        arr[i * 3] = d0[0] + out[0]; arr[i * 3 + 1] = d0[1] + out[1]; arr[i * 3 + 2] = d0[2] + out[2];
      }
    }
    inst.push({ ao, up, side });
  }
  // ------------------------------------------------------------ encode: header JSON, then log2-encoded uint16
  const enc = (v) => Math.max(0, Math.min(65535, Math.round((Math.log2(Math.max(v, 0) + 1e-5) + 17) * 2048)));
  const parts = [];
  const header = { version: 1, meshes: vertexMeshes.map((m) => m.geometry.attributes.position.count), inst: instanced.map((it, i) => ({ nv: inst[i].ao.length, count: it.mesh.count })) };
  for (let mi = 0; mi < vertexMeshes.length; mi++) { const ids = meshRec[mi], a = new Uint16Array(ids.length * 3); for (let i = 0; i < ids.length; i++) for (let k = 0; k < 3; k++) a[i * 3 + k] = enc(Efinal[ids[i] * 3 + k]); parts.push(a); }
  for (const r of inst) { parts.push(Uint16Array.from(r.ao, (v) => Math.round(v * 65535))); parts.push(Uint16Array.from(r.up, enc)); parts.push(Uint16Array.from(r.side, enc)); }
  const hj = new TextEncoder().encode(JSON.stringify(header)), pad = (4 - (hj.length % 4)) % 4;
  const total = 4 + hj.length + pad + parts.reduce((s, a) => s + a.byteLength, 0);
  const buf = new Uint8Array(total); new DataView(buf.buffer).setUint32(0, hj.length + pad, true); buf.set(hj, 4); buf.fill(32, 4 + hj.length, 4 + hj.length + pad);
  let off = 4 + hj.length + pad; for (const a of parts) { buf.set(new Uint8Array(a.buffer), off); off += a.byteLength; }
  say(`baked in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  return { buffer: buf.buffer, records: NR, seconds: (performance.now() - t0) / 1000 };
}
