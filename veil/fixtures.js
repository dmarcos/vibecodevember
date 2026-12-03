// The lamps: chandeliers, wall sconces, the candelabras' pedestals. Turned brass, cast scrolls and leaves, drip pans,
// candles that have been burning (and dripping) for a long time, faceted crystal, cobwebs; all procedural.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- materials
export function fixtureMaterials(NOISE, rep) {
  const worldVaryings = (sh) => {
    sh.vertexShader = 'varying vec3 vWPx, vNx;\n' + rep(sh.vertexShader, '#include <project_vertex>', `#include <project_vertex>
      { vec4 w = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          w = instanceMatrix * w;
        #endif
        vWPx = (modelMatrix * w).xyz; vNx = normalize(mat3(modelMatrix) * objectNormal); }`);
    sh.fragmentShader = 'varying vec3 vWPx, vNx;\n' + NOISE + sh.fragmentShader;
  };
  // old brass: bright where it was handled and polished, brown-black tarnish elsewhere, verdigris in spots, dust on top
  const brass = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.7, 0.5, 0.25), metalness: 1, roughness: 0.3 });
  brass.onBeforeCompile = (sh) => {
    worldVaryings(sh);
    sh.fragmentShader = rep(rep(sh.fragmentShader, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      float tn = vn3(vWPx * 14.) * 0.6 + vn3(vWPx * 55.) * 0.4, tarnish = smoothstep(0.35, 0.75, tn);
      float verd = smoothstep(0.78, 0.86, vn3(vWPx * 31. + 7.)) * 0.7;
      float dust = smoothstep(0.35, 0.95, vNx.y) * (0.6 + 0.4 * vn3(vWPx * 90.));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.14, 0.07), tarnish * 0.75);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.32, 0.26), verd);
      roughnessFactor = mix(roughnessFactor, 0.55, tarnish * 0.7 + verd);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.29, 0.27), dust * 0.85);
      roughnessFactor = mix(roughnessFactor, 0.95, dust);`), '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      metalnessFactor *= 1. - max(verd, dust * 0.9);`);
  };
  brass.customProgramCacheKey = () => 'agedbrass';
  // wax: ivory, waxy, the top lit from within by its own flame (vertex colour r: how near the flame)
  const wax = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.86, 0.8, 0.68), roughness: 0.5, vertexColors: true });
  wax.onBeforeCompile = (sh) => {
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', '').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(1.6, 0.75, 0.25) * pow(vColor.r, 2.) + diffuseColor.rgb * 0.015;   // light through the wax near the flame`);
  };
  wax.customProgramCacheKey = () => 'dripwax';
  const wick = new THREE.MeshStandardMaterial({ color: 0x0b0806, roughness: 0.9 });
  // cut crystal: facets catch the probe and the candles; a little dispersion
  const crystal = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.03, ior: 1.7, envMapIntensity: 3.2, specularIntensity: 1,
    iridescence: 0.45, iridescenceIOR: 1.35, transparent: true, opacity: 0.5, flatShading: true });
  // verde antico: green-black marble, white veins, polish dulled by dust
  const marble = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.025, 0.04, 0.032), roughness: 0.2 });
  marble.userData.grime = 1;
  marble.onBeforeCompile = (sh) => {
    worldVaryings(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      { vec3 q = vWPx * vec3(6., 2.2, 6.);
        float w = vn3(q) * 0.5 + vn3(q * 2.3) * 0.3 + vn3(q * 5.1) * 0.2;
        float v1 = smoothstep(0.03, 0.0, abs(sin(q.x * 1.7 + q.z * 1.1 + w * 9.)) * 0.6 + 0.02 * vn3(q * 9.));
        float v2 = smoothstep(0.02, 0.0, abs(sin(q.z * 3.1 - q.y * 0.7 + w * 14.)) * 0.5 + 0.02 * vn3(q * 13.)) * 0.6;
        float clouds = smoothstep(0.35, 0.85, vn3(vWPx * 3.) * 0.7 + vn3(vWPx * 11.) * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.09, 0.07), clouds * 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.64, 0.6), max(v1 * 0.7, v2 * 0.5));
        float dust = smoothstep(0.4, 0.95, vNx.y);
        roughnessFactor = mix(roughnessFactor, 0.8, dust * 0.8 + 0.2 * vn3(vWPx * 25.));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.19, 0.18), dust * 0.45); }`);
  };
  marble.customProgramCacheKey = () => 'verdeantico';
  const web = new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 0.9, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, alphaMap: cobwebTexture() });
  return { brass, wax, wick, crystal, marble, web };
}

// a cobweb: spokes and a sagging spiral, with torn gaps
function cobwebTexture() {
  const N = 512, cv = document.createElement('canvas'); cv.width = cv.height = N; const x = cv.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, N, N); x.strokeStyle = '#fff'; x.lineCap = 'round';
  let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const cx = N * 0.42, cy = N * 0.4, spokes = 17, ang = [];
  for (let i = 0; i < spokes; i++) ang.push(i / spokes * TAU + (r() - 0.5) * 0.25);
  x.lineWidth = 1.6;
  for (const a of ang) { x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * N * (0.5 + r() * 0.2), cy + Math.sin(a) * N * (0.5 + r() * 0.2)); x.stroke(); }
  x.lineWidth = 1.1;
  for (let ring = 0; ring < 22; ring++) {
    const rad = 10 + ring * 9.5 + r() * 4;
    for (let i = 0; i < spokes; i++) {
      if (r() < 0.12) continue;   // torn
      const a0 = ang[i], a1 = ang[(i + 1) % spokes] + (i === spokes - 1 ? TAU : 0), sag = 0.82 + r() * 0.1;
      x.beginPath(); x.moveTo(cx + Math.cos(a0) * rad, cy + Math.sin(a0) * rad);
      const am = (a0 + a1) / 2; x.quadraticCurveTo(cx + Math.cos(am) * rad * sag, cy + Math.sin(am) * rad * sag, cx + Math.cos(a1) * rad, cy + Math.sin(a1) * rad); x.stroke();
    }
  }
  x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 14; i++) { x.beginPath(); x.arc(r() * N, r() * N, 10 + r() * 50, 0, TAU); x.fill(); }   // holes
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.NoColorSpace; return t;
}

// ---------------------------------------------------------------- geometry helpers
const lathe = (pts, seg = 48) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), seg);
// a tube along a curve whose radius varies along it (knops, tapers)
function tubeVar(curve, n, radial, radiusAt) {
  const fr = curve.computeFrenetFrames(n, false), P = [], N = [], I = [], UV = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, c = curve.getPointAt(t), r = radiusAt(t);
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU, nx = fr.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(fr.binormals[i], Math.sin(a));
      P.push(c.x + nx.x * r, c.y + nx.y * r, c.z + nx.z * r); N.push(nx.x, nx.y, nx.z); UV.push(t, j / radial);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I);
  return g;
}
const knops = (base, list) => (t) => base(t) * (1 + list.reduce((s, [c, w, h]) => s + h * Math.exp(-(((t - c) / w) ** 2)), 0));
// a cast acanthus leaf: lobed outline, a midrib, curled back at the tip; built along +x, curling up in +y
function leaf(len = 0.07, wid = 0.03, curl = 1.2) {
  const nu = 14, nv = 6, P = [], I = [], UV = [];
  for (let i = 0; i <= nu; i++) {
    const u = i / nu, w = wid * Math.sin(Math.PI * Math.pow(u, 0.8)) * (0.65 + 0.35 * Math.abs(Math.cos(u * Math.PI * 3.5)));
    const ang = curl * u * u, x = Math.sin(ang) / Math.max(curl, 1e-3) * len, y = (1 - Math.cos(ang)) / Math.max(curl, 1e-3) * len;
    for (let j = 0; j <= nv; j++) { const v = j / nv * 2 - 1, cup = 0.25 * w * v * v; P.push(x - Math.sin(ang) * cup, y + Math.cos(ang) * cup - 0.004 * (1 - Math.abs(v)), v * w); UV.push(u, j / nv); }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I); g.computeVertexNormals();
  return g;
}
// a candle that has been burning: drips down its side, a melted crater, a burnt wick. Base at y = 0.
// returns { wax, wick, top } (top: where the flame sits)
export function dripCandle(h, r, rnd) {
  const g = new THREE.CylinderGeometry(r, r * 1.03, h, 28, 16, false); g.translate(0, h / 2, 0);
  const drips = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => ({ a: rnd() * TAU, len: (0.2 + rnd() * 0.65) * h, w: 0.18 + rnd() * 0.25, t: 0.25 + rnd() * 0.4 }));
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3), lip = 0.004 + rnd() * 0.004;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const rr = Math.hypot(x, z), a = Math.atan2(z, x);
    if (y > h - 1e-5) {   // the top: a crater, a slightly uneven rim
      const f = rr / r; y = h - lip * (1 - f * f) * 1.6 - 0.002 * (1 - f) - 0.0015 * Math.sin(a * 3 + h * 50) * f;
    } else if (rr > r * 0.5) {
      let bump = 0;
      for (const d of drips) {
        let da = Math.abs(((a - d.a + Math.PI * 3) % TAU) - Math.PI);
        const along = clamp01((h - y) / d.len);
        const on = Math.exp(-((da / d.w) ** 2)) * (y > h - d.len ? 1 : 0);
        bump += on * d.t * (0.55 + 0.45 * along) + Math.exp(-((da / (d.w * 1.3)) ** 2)) * Math.exp(-(((y - (h - d.len)) / 0.006) ** 2)) * d.t * 0.9;   // thickening, a bead at the end
      }
      const k = 1 + bump * 0.22 + 0.012 * Math.sin(y * 300 + a * 5);
      x *= k; z *= k;
    }
    pos.setXYZ(i, x, y, z);
    const glow = Math.exp(-(h - y) / 0.028); col[i * 3] = glow; col[i * 3 + 1] = glow; col[i * 3 + 2] = glow;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const top = h - lip * 1.6 - 0.002;
  const wk = new THREE.CylinderGeometry(0.0011, 0.0013, 0.013, 6, 3); wk.translate(0, top + 0.006, 0);
  { const p = wk.attributes.position; for (let i = 0; i < p.count; i++) { const yy = p.getY(i) - top; p.setX(i, p.getX(i) + yy * yy * 8); } }   // a bent, burnt wick
  return { wax: g, wick: wk, top: top + 0.012 };
}
const clamp01 = (x) => Math.min(1, Math.max(0, x));
// drip pan and candle nozzle, scalloped
function bobeche(R = 0.05) {
  const g = lathe([[0, 0], [R * 0.35, 0.002], [R * 0.8, 0.006], [R, 0.014], [R * 1.03, 0.018], [R * 0.98, 0.019], [R * 0.78, 0.01], [R * 0.4, 0.006], [R * 0.33, 0.012]], 48);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), rr = Math.hypot(x, z); if (rr > R * 0.85) { const a = Math.atan2(z, x); p.setY(i, p.getY(i) + 0.004 * Math.cos(a * 8)); } }   // scalloped edge
  g.computeVertexNormals();
  const n = lathe([[0, 0.008], [R * 0.42, 0.008], [R * 0.36, 0.018], [R * 0.4, 0.03], [R * 0.48, 0.042], [R * 0.44, 0.045], [R * 0.34, 0.045]], 32);   // tulip nozzle
  return mergeGeometries([g, n]);
}
// faceted crystal: a pear drop (point down), an octagonal button, a long prism
const pearDrop = (s = 1) => { const g = lathe([[0, 0], [0.004, -0.004], [0.011, -0.017], [0.012, -0.026], [0.008, -0.038], [0.003, -0.046], [0, -0.05]].map(([r, y]) => [r * s, y * s]), 8); return g.toNonIndexed(); };
const button = () => { const g = new THREE.CylinderGeometry(0.0085, 0.0085, 0.004, 8, 1); g.rotateX(Math.PI / 2); return g.toNonIndexed(); };
const prism = (len = 0.12) => { const g = lathe([[0, 0], [0.006, -0.008], [0.006, -len + 0.012], [0, -len]], 6); return g.toNonIndexed(); };
// a cobweb quad between three points (sagging a little)
function webQuad(a, b, c, d) {
  const g = new THREE.BufferGeometry(), P = [], UV = [], I = [], n = 6;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const u = i / n, v = j / n, p = a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), v); p.y -= 0.04 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v); P.push(p.x, p.y, p.z); UV.push(u, v);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * (n + 1) + i; I.push(k, k + 1, k + n + 2, k, k + n + 2, k + n + 1); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I); g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------- a chandelier: centred at the origin, the bowl's rim at y = 0
export function chandelier(M, rnd, drop) {
  const B = [], W = [], K = [], CR = { pear: [], button: [], prism: [] }, webs = [], flames = [];
  // chain from the ceiling canopy: oval links, alternately turned
  const linkG = new THREE.TorusGeometry(0.022, 0.0045, 8, 16); linkG.scale(1, 1.6, 1);
  for (let y = 0.65, k = 0; y < drop; y += 0.052, k++) { const l = linkG.clone(); if (k & 1) l.rotateY(Math.PI / 2); l.translate(0, y, 0); B.push(l); }
  B.push(lathe([[0, drop], [0.16, drop], [0.15, drop - 0.03], [0.09, drop - 0.08], [0.04, drop - 0.12], [0.02, drop - 0.14], [0, drop - 0.14]], 48));   // canopy
  // the turned column: acorn finial, bowl, knops, baluster, crown
  B.push(lathe([[0, -0.78], [0.012, -0.76], [0.03, -0.72], [0.034, -0.68], [0.022, -0.65], [0.045, -0.6], [0.05, -0.56], [0.03, -0.53], [0.05, -0.5], [0.13, -0.44], [0.2, -0.36], [0.24, -0.28], [0.25, -0.22], [0.24, -0.19], [0.21, -0.17],
    [0.07, -0.15], [0.06, -0.12], [0.085, -0.08], [0.09, -0.04], [0.06, -0.01], [0.045, 0.05], [0.07, 0.1], [0.09, 0.14], [0.07, 0.18], [0.035, 0.22], [0.03, 0.3], [0.05, 0.34], [0.09, 0.38], [0.11, 0.41], [0.1, 0.43], [0.05, 0.45],
    [0.03, 0.5], [0.05, 0.56], [0.03, 0.6], [0.025, 0.66], [0, 0.66]], 64));
  // a crown of upright leaves round the top
  for (let i = 0; i < 10; i++) { const l = leaf(0.06, 0.022, 1.5); l.rotateZ(Math.PI / 2 - 0.25); l.translate(0.06, 0.44, 0); l.rotateY(i / 10 * TAU); B.push(l); }
  const tiers = [{ n: 8, R: 0.82, y: -0.08, drop: 0.24 }, { n: 6, R: 0.48, y: 0.3, drop: 0.16 }];
  const tips = [];
  for (const T of tiers) {
    for (let i = 0; i < T.n; i++) {
      const a = (i + (T.R < 0.6 ? 0.5 : 0)) / T.n * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const P = (r, y) => V3(r * ca, y, r * sa);
      // the S-scroll arm: out from the column, down, round and up to the candle
      const arm = new THREE.CatmullRomCurve3([P(0.07, T.y + 0.02), P(T.R * 0.25, T.y - T.drop * 0.6), P(T.R * 0.55, T.y - T.drop), P(T.R * 0.82, T.y - T.drop * 0.7), P(T.R * 0.97, T.y - 0.02), P(T.R, T.y + 0.06)], false, 'catmullrom', 0.5);
      B.push(tubeVar(arm, 64, 12, knops((t) => 0.014 * (1.15 - 0.35 * t), [[0.08, 0.04, 0.6], [0.5, 0.03, 0.45], [0.93, 0.04, 0.5]])));
      // a C-scroll volute under it
      const vol = []; for (let k = 0; k <= 24; k++) { const t = k / 24, th = t * 4.2, rr = 0.06 * (1 - t * 0.8); vol.push(P(T.R * 0.28 + Math.cos(th) * rr * 0.6, T.y - T.drop * 0.35 - Math.sin(th) * rr)); }
      B.push(tubeVar(new THREE.CatmullRomCurve3(vol), 48, 8, (t) => 0.007 * (1 - 0.6 * t) + 0.004 * Math.exp(-(((t - 1) / 0.05) ** 2))));
      // a leaf at the elbow
      { const l = leaf(0.085, 0.032, 1.1); l.rotateZ(-0.6); l.translate(T.R * 0.5, T.y - T.drop * 1.05, 0); l.rotateY(-a); B.push(l); }
      // drip pan, candle
      const top = P(T.R, T.y + 0.06);
      { const b = bobeche(0.052); b.translate(top.x, top.y, top.z); B.push(b); }
      const c = dripCandle(0.07 + rnd() * 0.12, 0.0135, rnd); c.wax.translate(top.x, top.y + 0.02, top.z); c.wick.translate(top.x, top.y + 0.02, top.z); W.push(c.wax); K.push(c.wick);
      flames.push([top.x, top.y + 0.02 + c.top, top.z, rnd() * 100]);
      tips.push(top);
      // crystal under each pan: a button and a pear drop
      CR.button.push([top.x, top.y - 0.012, top.z, a]); CR.pear.push([top.x, top.y - 0.022, top.z, 1.3]);
    }
  }
  // festoons of octagonal buttons from tip to tip, and swags to the column; a ring of prisms round the bowl
  const low = tips.slice(0, 8);
  for (let i = 0; i < 8; i++) {
    const a = low[i], b = low[(i + 1) % 8];
    for (let k = 1; k < 16; k++) { const t = k / 16, p = a.clone().lerp(b, t); p.y -= 0.2 * Math.sin(Math.PI * t) + 0.015; CR.button.push([p.x, p.y, p.z, Math.atan2(b.z - a.z, b.x - a.x) + Math.PI / 2 * (k & 1)]); }
    for (let k = 1; k < 12; k++) { const t = k / 12, p = a.clone().lerp(V3(0, -0.2, 0), t); p.y -= 0.14 * Math.sin(Math.PI * t); CR.button.push([p.x, p.y, p.z, i + k]); }
    CR.pear.push([a.x * 0.5 + b.x * 0.5, a.y - 0.23, a.z * 0.5 + b.z * 0.5, 1.6]);
  }
  for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; CR.prism.push([0.235 * Math.cos(a), -0.2, 0.235 * Math.sin(a), 0.1 + 0.05 * (i & 1)]); }
  for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; for (let k = 0; k < 5; k++) CR.button.push([0.12 * Math.cos(a), -0.48 - k * 0.018, 0.12 * Math.sin(a), a + k * 1.57]); CR.pear.push([0.12 * Math.cos(a), -0.58, 0.12 * Math.sin(a), 1.1]); }
  CR.pear.push([0, -0.8, 0, 2.6]);
  // cobwebs: between a few arms and the column, and one hanging below
  for (let i = 0; i < 3; i++) {
    const t0 = low[(i * 3) % 8], t1 = low[(i * 3 + 1) % 8];
    webs.push(webQuad(V3(0.08 * t0.x / 0.82, 0.2, 0.08 * t0.z / 0.82), t0.clone().setY(t0.y + 0.03), t1.clone().setY(t1.y + 0.03), V3(0.06 * t1.x / 0.82, 0.1, 0.06 * t1.z / 0.82)));
  }
  return { brass: mergeGeometries(B.map(g => (g.index ? g.toNonIndexed() : g)).map(dropAttrs)), wax: mergeGeometries(W), wick: mergeGeometries(K), crystals: CR, webs: mergeGeometries(webs), flames };
}
const dropAttrs = (g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); if (!g.attributes.normal) g.computeVertexNormals(); return g; };

// crystal instances → instanced meshes
export function crystalMeshes(CR, mat, rnd) {
  const out = [], o = new THREE.Object3D();
  for (const [kind, geo] of [['pear', pearDrop()], ['button', button()], ['prism', prism()]]) {
    const L = CR[kind]; if (!L.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, L.length);
    L.forEach(([x, y, z, s], i) => {
      o.position.set(x, y, z); o.rotation.set(0, 0, 0); o.scale.setScalar(1);
      if (kind === 'button') o.rotation.set(0, s, 0);
      else if (kind === 'prism') { o.scale.set(1, s / 0.12, 1); o.rotation.y = rnd() * 6; }
      else { o.scale.setScalar(s); o.rotation.y = rnd() * 6; }
      o.updateMatrix(); im.setMatrixAt(i, o.matrix);
    });
    out.push(im);
  }
  return out;
}

// ---------------------------------------------------------------- a wall sconce: backplate on the wall (−x face), two arms
export function sconce(rnd) {
  const B = [], W = [], K = [], CR = { pear: [], button: [], prism: [] }, flames = [];
  // an oval cartouche with a moulded rim, a cast shell at the top, a finial below
  { const p = lathe([[0, 0], [0.09, 0], [0.1, 0.006], [0.095, 0.014], [0.085, 0.016], [0.06, 0.02], [0.03, 0.026], [0, 0.03]], 48); p.rotateZ(Math.PI / 2); p.scale(1, 1.6, 1); B.push(p); }
  for (let i = 0; i < 7; i++) { const l = leaf(0.05, 0.016, 0.8); l.rotateZ(Math.PI / 2 + (i - 3) * 0.32); l.translate(-0.012, 0.13, 0); B.push(l); }
  B.push(lathe([[0, -0.2], [0.012, -0.19], [0.022, -0.17], [0.015, -0.15], [0.02, -0.13], [0.012, -0.11], [0.0001, -0.1]], 24).translate(-0.02, 0, 0));
  for (const s of [-1, 1]) {
    const arm = new THREE.CatmullRomCurve3([V3(-0.02, -0.04, 0), V3(-0.1, -0.11, s * 0.08), V3(-0.19, -0.08, s * 0.18), V3(-0.23, 0.02, s * 0.22), V3(-0.23, 0.08, s * 0.22)]);
    B.push(tubeVar(arm, 48, 10, knops((t) => 0.011 * (1.1 - 0.3 * t), [[0.1, 0.05, 0.5], [0.55, 0.04, 0.45]])));
    const vol = []; for (let k = 0; k <= 20; k++) { const t = k / 20, th = t * 4, rr = 0.04 * (1 - 0.75 * t); vol.push(V3(-0.08 - Math.cos(th) * rr * 0.4, -0.13 - Math.sin(th) * rr, s * (0.06 + Math.cos(th) * rr * 0.5))); }
    B.push(tubeVar(new THREE.CatmullRomCurve3(vol), 32, 8, (t) => 0.006 * (1 - 0.5 * t)));
    const top = V3(-0.23, 0.08, s * 0.22);
    { const b = bobeche(0.045); b.translate(top.x, top.y, top.z); B.push(b); }
    const c = dripCandle(0.08 + rnd() * 0.08, 0.013, rnd); c.wax.translate(top.x, top.y + 0.02, top.z); c.wick.translate(top.x, top.y + 0.02, top.z); W.push(c.wax); K.push(c.wick);
    flames.push([top.x, top.y + 0.02 + c.top, top.z, rnd() * 100]);
    CR.pear.push([top.x, top.y - 0.02, top.z, 1.1]); CR.button.push([top.x, top.y - 0.009, top.z, s]);
  }
  return { brass: mergeGeometries(B.map(g => (g.index ? g.toNonIndexed() : g)).map(dropAttrs)), wax: mergeGeometries(W), wick: mergeGeometries(K), crystals: CR, flames };
}

// ---------------------------------------------------------------- a turned marble pedestal for a candelabrum (top at y = h)
export function pedestal(h = 1.0) {
  const s = (y) => y * h;
  return lathe([[0, 0], [0.23, 0], [0.23, s(0.06)], [0.21, s(0.07)], [0.215, s(0.09)], [0.19, s(0.1)], [0.17, s(0.13)], [0.18, s(0.15)], [0.15, s(0.17)],
    [0.13, s(0.22)], [0.12, s(0.5)], [0.112, s(0.78)], [0.125, s(0.8)], [0.12, s(0.82)], [0.14, s(0.86)], [0.17, s(0.9)], [0.2, s(0.95)], [0.22, s(0.97)], [0.22, h], [0.0001, h]], 64);
}
