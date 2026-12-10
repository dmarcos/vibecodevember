// A #12 hog-bristle flat: bristle dynamics, paint transfer to the canvas, and the brush itself.
// All in canvas-local millimetres (x right, y up, z out of the canvas face).
import * as THREE from 'three';
import { NOISE, WEAVE } from './glsl.js?v=13';

export const BC = 16, BR = 2, BN = 5;            // columns across the flat, rows through its thickness, nodes per bristle
export const LB = 17, WB = 13, TB = 3.4;         // free bristle length, tuft width and thickness at the ferrule (mm)
const SEG = LB / (BN - 1);
const COLW = WB / BC;
export const SUB_DT = 1 / 600;                   // fixed sim step (s of action time)
const STIFF = [1, .5, .3, .19, .12];
const MU = .4;                                   // bristle–canvas friction (wet paint lubricates)
const KD = 1 / 300;                              // fraction of load released per mm of travel at unit pressure
export const LOAD_FULL = 70;                     // mm³ of paint per bristle group when freshly loaded

export class BrushSim {
  constructor() {
    const n = BC * BR * BN * 3;
    this.x = new Float32Array(n); this.p = new Float32Array(n); this.rest = new Float32Array(n);
    this.load = new Float32Array(BC * BR);
    this.cPrev = new Float32Array(BC * BR * 2); this.inC = new Uint8Array(BC * BR);
    this.pen = new Float32Array(BC * BR);
    this.F = new THREE.Vector3(); this.a = new THREE.Vector3(0, 0, 1); this.w = new THREE.Vector3(1, 0, 0); this.t = new THREE.Vector3(0, 1, 0);
    this.seed = new Float32Array(BC * BR).map((_, i) => (Math.sin(i * 91.7) * 43758.5) % 1);
  }
  setFrame(F, a, w) {
    this.F.copy(F); this.a.copy(a).normalize();
    this.w.copy(w).addScaledVector(this.a, -w.dot(this.a)).normalize();
    this.t.crossVectors(this.w, this.a);
    const { rest } = this;
    for (let c = 0; c < BC; c++) for (let r = 0; r < BR; r++) {
      const u = c / (BC - 1) * 2 - 1, v = r / (BR - 1) * 2 - 1;
      for (let k = 0; k < BN; k++) {
        const f = k / (BN - 1);
        const ow = u * WB * .5 * (1 + .02 * f), ot = v * TB * .5 * .62 * (1 - .65 * f), oa = -k * SEG;
        const o = ((c * BR + r) * BN + k) * 3;
        rest[o] = F.x + this.w.x * ow + this.t.x * ot + this.a.x * oa;
        rest[o + 1] = F.y + this.w.y * ow + this.t.y * ot + this.a.y * oa;
        rest[o + 2] = F.z + this.w.z * ow + this.t.z * ot + this.a.z * oa;
      }
    }
  }
  snap() { this.x.set(this.rest); this.p.set(this.rest); this.inC.fill(0); }
  reload(f = 1) {
    for (let c = 0; c < BC; c++) for (let r = 0; r < BR; r++) {
      const edge = c === 0 || c === BC - 1 ? 1.4 : c === 1 || c === BC - 2 ? 1.12 : 1;
      this.load[c * BR + r] = LOAD_FULL * 12 / BC * f * edge * (.92 + .16 * this.seed[c * BR + r]);
    }
  }
  loadFrac() { let s = 0; for (let i = 0; i < this.load.length; i++) s += this.load[i]; return s / (LOAD_FULL * BC * BR * 1.06); }

  // one fixed step; appends paint stamps [x0,y0,x1,y1, halfW,thick,seed,edge]
  step(stamps) {
    const { x, p, rest, pen } = this;
    pen.fill(0);
    for (let b = 0; b < BC * BR; b++) {
      const base = b * BN * 3;
      x[base] = p[base] = rest[base]; x[base + 1] = p[base + 1] = rest[base + 1]; x[base + 2] = p[base + 2] = rest[base + 2];
      for (let k = 1; k < BN; k++) {
        const o = base + k * 3;
        for (let j = 0; j < 3; j++) {
          const xi = x[o + j], v = (xi - p[o + j]) * .9;
          p[o + j] = xi;
          x[o + j] = xi + v + (rest[o + j] - xi - v) * STIFF[k];
        }
      }
      for (let it = 0; it < 3; it++) {
        for (let k = 1; k < BN; k++) {
          const o = base + k * 3, q = o - 3;
          const dx = x[o] - x[q], dy = x[o + 1] - x[q + 1], dz = x[o + 2] - x[q + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6, e = (d - SEG) / d;
          const wq = k === 1 ? 0 : .5, wo = 1 - wq;
          x[o] -= dx * e * wo; x[o + 1] -= dy * e * wo; x[o + 2] -= dz * e * wo;
          x[q] += dx * e * wq; x[q + 1] += dy * e * wq; x[q + 2] += dz * e * wq;
        }
        for (let k = 1; k < BN; k++) {
          const o = base + k * 3;
          if (Math.abs(x[o]) < 251 && Math.abs(x[o + 1]) < 251 && x[o + 2] < .12) {
            pen[b] += .12 - x[o + 2]; x[o + 2] = .12;
            if (it === 2) { x[o] = p[o] + (x[o] - p[o]) * (1 - MU); x[o + 1] = p[o + 1] + (x[o + 1] - p[o + 1]) * (1 - MU); }
          }
        }
      }
      // paint transfer from the trailing contact point of this bristle group
      let kc = -1;
      for (let k = BN - 1; k >= 1; k--) if (x[base + k * 3 + 2] < .2 && Math.abs(x[base + k * 3]) < 250 && Math.abs(x[base + k * 3 + 1]) < 250) { kc = k; break; }
      if (kc < 0) { this.inC[b] = 0; continue; }
      const cx = x[base + kc * 3], cy = x[base + kc * 3 + 1];
      const c = Math.floor(b / BR);
      const pf = Math.min(1.3, Math.max(.5, pen[b] / .25));
      if (!this.inC[b]) {
        this.inC[b] = 1; this.cPrev[b * 2] = cx; this.cPrev[b * 2 + 1] = cy;
        continue;
      }
      const px = this.cPrev[b * 2], py = this.cPrev[b * 2 + 1];
      const ds = Math.hypot(cx - px, cy - py);
      if (ds < .05) continue;
      const dV = this.load[b] * Math.min(.4, KD * pf * ds); this.load[b] -= dV;
      const thick = dV / (ds * COLW);
      let edge = 0;
      if (c === 0 || c === BC - 1) {
        const lx = -(cy - py) / ds, ly = (cx - px) / ds;
        edge = Math.sign(this.w.x * lx + this.w.y * ly) * (c === 0 ? -1 : 1) || 1;
      }
      stamps.push(px, py, cx, cy, COLW, thick, this.seed[b], edge);
      this.cPrev[b * 2] = cx; this.cPrev[b * 2 + 1] = cy;
    }
  }
}

// ---------------------------------------------------------------- paint stamps (GPU)
export function makeStampMesh(maxN) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seg = new THREE.InstancedBufferAttribute(new Float32Array(maxN * 4), 4); seg.setUsage(THREE.DynamicDrawUsage);
  const par = new THREE.InstancedBufferAttribute(new Float32Array(maxN * 4), 4); par.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aSeg', seg); g.setAttribute('aPar', par); g.instanceCount = 0;
  const m = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      attribute vec4 aSeg; attribute vec4 aPar;
      varying vec2 vP; varying vec2 vLoc; varying vec4 vPar; varying float vLen; varying vec4 vSeg;
      void main(){
        vSeg = aSeg;
        vec2 a = aSeg.xy, b = aSeg.zw, d = b - a; float len = length(d);
        vec2 dir = len > 1e-4 ? d / len : vec2(1, 0), nrm = vec2(-dir.y, dir.x);
        float hw = aPar.x * 1.6;
        float along = len < 1e-3 ? position.x * aPar.x * 1.1 : (position.x * .5 + .5) * len;
        vec2 p = a + dir * along + nrm * position.y * hw;
        vP = p; vLoc = vec2(along, position.y * hw); vPar = aPar; vLen = len;
        gl_Position = vec4(p / 250., 0., 1.);
      }`,
    fragmentShader: NOISE + WEAVE + /* glsl */`
      varying vec2 vP; varying vec2 vLoc; varying vec4 vPar; varying float vLen; varying vec4 vSeg;
      void main(){
        if (abs(vP.x) > 250. || abs(vP.y) > 250.) discard;
        float hw = vPar.x, uN = vLoc.y / hw, seed = vPar.z;
        // raised-cosine lanes: neighbouring bristle groups sum to an even film
        float body = vLen < 1e-3 ? smoothstep(1.1, .3, length(vLoc) / hw) : (abs(uN) < 1. ? .5 + .5 * cos(3.14159 * uN) : 0.);
        // individual bristles leave fine grooves that wander slightly along the stroke
        // bristle grooves: a fine pattern across the whole stroke, shared by all lanes, wandering a little
        vec2 a2 = vSeg.zw - vSeg.xy; vec2 dir = length(a2) > 1e-4 ? normalize(a2) : vec2(1, 0);
        float across = dot(vP, vec2(-dir.y, dir.x)), along = dot(vP, dir);
        float wander = 1.2 * vnoise(vec2(along * .02, seed));
        float str = .78 + .3 * vnoise(vec2((across + wander) * 2.3, along * .012))
                        + .22 * vnoise(vec2((across + wander * 1.7) * 7.5, along * .04))
                        - .12 * smoothstep(.6, .95, vnoise(vec2((across + wander) * 1.1 + 9., along * .006)));
        str *= .85 + .3 * hash11(seed * 7.1);
        float ridge = vPar.w != 0. ? .75 * exp(-pow((uN * sign(vPar.w) - .95) / .32, 2.)) : 0.;
        float t = vPar.y * (body * str + ridge);
        float wv = weave(vP);
        float cov = clamp(t / .06 + (wv - .62 + .25 * (vnoise(vP * .9 + seed) - .5)) * 2.8, 0., 1.);
        gl_FragColor = vec4(t * cov, 0., 0., 1.);
      }`,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false;
  return {
    mesh,
    fill(stamps) {
      const n = Math.min(maxN, stamps.length / 8);
      const s = seg.array, q = par.array;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < n; i++) {
        const o = i * 8;
        s[i * 4] = stamps[o]; s[i * 4 + 1] = stamps[o + 1]; s[i * 4 + 2] = stamps[o + 2]; s[i * 4 + 3] = stamps[o + 3];
        q[i * 4] = stamps[o + 4]; q[i * 4 + 1] = stamps[o + 5]; q[i * 4 + 2] = stamps[o + 6]; q[i * 4 + 3] = stamps[o + 7];
        x0 = Math.min(x0, stamps[o], stamps[o + 2]); x1 = Math.max(x1, stamps[o], stamps[o + 2]);
        y0 = Math.min(y0, stamps[o + 1], stamps[o + 3]); y1 = Math.max(y1, stamps[o + 1], stamps[o + 3]);
      }
      seg.needsUpdate = par.needsUpdate = true; seg.clearUpdateRanges(); par.clearUpdateRanges();
      seg.addUpdateRange(0, n * 4); par.addUpdateRange(0, n * 4);
      g.instanceCount = n;
      return [x0 - 4, y0 - 4, x1 + 4, y1 + 4];
    },
  };
}

// ---------------------------------------------------------------- the brush, drawn
function woodTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#b07a4a'; g.fillRect(0, 0, 64, 1024);
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 64, w = .6 + Math.random() * 2.4, a = .05 + Math.random() * .16;
    g.fillStyle = Math.random() < .6 ? `rgba(90,48,22,${a})` : `rgba(230,180,120,${a * .7})`;
    g.beginPath(); g.moveTo(x, 0);
    for (let y = 0; y <= 1024; y += 32) g.lineTo(x + Math.sin(y * .01 + i) * 1.5, y);
    g.lineTo(x + w, 1024); for (let y = 1024; y >= 0; y -= 32) g.lineTo(x + w + Math.sin(y * .01 + i) * 1.5, y);
    g.fill();
  }
  // paint smudges near the ferrule end (bottom of texture)
  for (let i = 0; i < 9; i++) {
    g.fillStyle = `rgba(22,17,13,${.25 + Math.random() * .5})`;
    g.beginPath(); g.ellipse(Math.random() * 64, 990 - Math.random() * 120, 2 + Math.random() * 6, 3 + Math.random() * 14, 0, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

function ferruleGeometry() {
  // y from 0 (bristle mouth, flat) to 27 (round, crimped onto the handle)
  const NS = 40, NA = 48, pos = [], idx = [];
  for (let i = 0; i <= NS; i++) {
    const y = i / NS * 27;
    const k = THREE.MathUtils.smoothstep(y, 4, 21);
    let ax = THREE.MathUtils.lerp(7.3, 4.55, k), az = THREE.MathUtils.lerp(2.35, 4.55, k);
    const ex = THREE.MathUtils.lerp(6, 2, k);
    const crimp = Math.exp(-((y - 22.3) ** 2) / .35) + Math.exp(-((y - 24.2) ** 2) / .35);
    ax -= .28 * crimp; az -= .28 * crimp;
    if (y < .5) { ax -= (.5 - y) * .3; az -= (.5 - y) * .3; }
    for (let j = 0; j <= NA; j++) {
      const a = j / NA * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      pos.push(ax * Math.sign(c) * Math.abs(c) ** (2 / ex), y, az * Math.sign(s) * Math.abs(s) ** (2 / ex));
    }
  }
  for (let i = 0; i < NS; i++) for (let j = 0; j < NA; j++) {
    const a = i * (NA + 1) + j, b = a + NA + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function handleGeometry() {
  const prof = [[4.25, 0], [4.5, 3], [5.1, 25], [5.55, 60], [5.6, 85], [5.1, 125], [4.2, 165], [3.4, 195], [3.0, 207], [2.7, 211], [1.6, 213.4], [0, 214]];
  const pts = [];
  for (let i = 0; i < prof.length - 1; i++) {
    const [r0, y0] = prof[i], [r1, y1] = prof[i + 1];
    const n = Math.max(1, Math.round((y1 - y0) / 3));
    for (let k = 0; k < n; k++) { const f = k / n; pts.push(new THREE.Vector2(r0 + (r1 - r0) * f, y0 + (y1 - y0) * f)); }
  }
  pts.push(new THREE.Vector2(0, 214));
  const g = new THREE.LatheGeometry(pts, 40);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - g.attributes.position.getY(i) / 214);
  return g;
}

// bristle strands, deformed on the GPU from the simulated nodes
const STRAND_VS = /* glsl */`
uniform vec3 uNodes[${BC * BR * BN}];
uniform vec3 uCamL; uniform float uWet; uniform float uWidth;
attribute float aS; attribute float aSide;
attribute vec4 aRoot;   // across width 0..1, through thickness 0..1, length jitter, clump centre 0..1
attribute vec3 aJit;
varying float vS; varying vec3 vT; varying vec3 vPos; varying float vCoat; varying vec3 vJit;
vec3 nodeAt(int c, int r, int k){ return uNodes[(c * ${BR} + r) * ${BN} + k]; }
vec3 nodeI(float a, float b, int k){
  float cf = a * ${BC - 1}.; int c0 = int(min(floor(cf), ${BC - 2}.)); float fc = cf - float(c0);
  float rf = b * ${BR - 1}.; int r0 = int(min(floor(rf), ${BR - 2}.)); float fr = rf - float(r0);
  vec3 p0 = mix(nodeAt(c0, r0, k), nodeAt(c0 + 1, r0, k), fc);
  vec3 p1 = mix(nodeAt(c0, r0 + 1, k), nodeAt(c0 + 1, r0 + 1, k), fc);
  return mix(p0, p1, fr);
}
void strand(out vec3 P, out vec3 T, out float coat){
  float s = aS * aRoot.z;
  coat = smoothstep(.12, .0, (1. - s) - (.3 + .4 * uWet) - .08 * aJit.y);
  float a = mix(aRoot.x, aRoot.w, coat * .55 * uWet);
  float kf = s * ${BN - 1}.; int k1 = int(min(floor(kf), ${BN - 2}.)); float f = kf - float(k1);
  int k0 = max(k1 - 1, 0), k2 = k1 + 1, k3 = min(k1 + 2, ${BN - 1});
  vec3 p0 = nodeI(a, aRoot.y, k0), p1 = nodeI(a, aRoot.y, k1), p2 = nodeI(a, aRoot.y, k2), p3 = nodeI(a, aRoot.y, k3);
  if (k1 == 0) p0 = 2. * p1 - p2;
  if (k1 + 2 > ${BN - 1}) p3 = 2. * p2 - p1;
  float f2 = f * f, f3 = f2 * f;
  P = .5 * ((2. * p1) + (-p0 + p2) * f + (2. * p0 - 5. * p1 + 4. * p2 - p3) * f2 + (-p0 + 3. * p1 - 3. * p2 + p3) * f3);
  T = normalize(.5 * ((-p0 + p2) + 2. * (2. * p0 - 5. * p1 + 4. * p2 - p3) * f + 3. * (-p0 + 3. * p1 - 3. * p2 + p3) * f2) + 1e-5);
  P += aJit * .09 * (1. - s);
}`;

export function makeBrushMeshes(envMap) {
  const rig = new THREE.Group();          // brush frame: x = flat width, y = handle axis, z = thickness
  const ferrule = new THREE.Mesh(ferruleGeometry(), new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setRGB(.80, .78, .74, THREE.SRGBColorSpace), metalness: 1, roughness: .2, envMap, envMapIntensity: 1 }));
  const wood = woodTexture();
  const handle = new THREE.Mesh(handleGeometry(), new THREE.MeshPhysicalMaterial({ map: wood, roughness: .45, clearcoat: 1, clearcoatRoughness: .06, envMap, envMapIntensity: 1 }));
  handle.position.y = 26.5;
  rig.add(ferrule, handle);

  // strands
  const NSTR = 900, SEGS = 10;
  const g = new THREE.InstancedBufferGeometry();
  const aS = [], aSide = [], idx = [];
  for (let i = 0; i <= SEGS; i++) { aS.push(i / SEGS, i / SEGS); aSide.push(-1, 1); if (i < SEGS) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((SEGS + 1) * 2 * 3), 3));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(aS, 1)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(aSide, 1)); g.setIndex(idx);
  const root = new Float32Array(NSTR * 4), jit = new Float32Array(NSTR * 3);
  const NCL = 22;
  for (let i = 0; i < NSTR; i++) {
    let u, v; do { u = Math.random() * 2 - 1; v = Math.random() * 2 - 1; } while (Math.abs(u) ** 6 + Math.abs(v) ** 2 > 1);
    root[i * 4] = u * .5 + .5; root[i * 4 + 1] = v * .5 + .5;
    root[i * 4 + 2] = .93 + .07 * Math.random() - (Math.random() < .08 ? .1 : 0);
    const cl = Math.min(NCL - 1, Math.floor(root[i * 4] * NCL));
    root[i * 4 + 3] = (cl + .5) / NCL + (Math.random() - .5) * .012;
    jit[i * 3] = Math.random() * 2 - 1; jit[i * 3 + 1] = Math.random() * 2 - 1; jit[i * 3 + 2] = Math.random();
  }
  g.setAttribute('aRoot', new THREE.InstancedBufferAttribute(root, 4)); g.setAttribute('aJit', new THREE.InstancedBufferAttribute(jit, 3));
  g.instanceCount = NSTR;
  const nodes = Array.from({ length: BC * BR * BN }, () => new THREE.Vector3());
  const su = { uNodes: { value: nodes }, uCamL: { value: new THREE.Vector3() }, uWet: { value: 1 }, uWidth: { value: .3 },
    uL: { value: new THREE.Vector3() }, uKey: { value: new THREE.Vector3() }, uAmb: { value: new THREE.Vector3() }, uPaint: { value: new THREE.Vector3() } };
  const strandMat = new THREE.ShaderMaterial({
    uniforms: su, side: THREE.DoubleSide,
    vertexShader: STRAND_VS + /* glsl */`
      void main(){
        vec3 P, T; float coat; strand(P, T, coat);
        vec3 V = normalize(uCamL - P);
        vec3 side = normalize(cross(T, V));
        float w = uWidth * (.8 + .4 * aJit.z) * mix(1., .45, smoothstep(.75, 1., aS)) * (1. + coat * uWet * .5);
        P += side * aSide * w * .5;
        vS = aS; vT = T; vPos = P; vCoat = coat; vJit = aJit;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(P, 1.);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uCamL, uL, uKey, uAmb, uPaint; uniform float uWet;
      varying float vS; varying vec3 vT; varying vec3 vPos; varying float vCoat; varying vec3 vJit;
      void main(){
        vec3 T = normalize(vT), V = normalize(uCamL - vPos), H = normalize(uL + V);
        float TL = dot(T, uL), TH = dot(T, H);
        float diff = sqrt(max(0., 1. - TL * TL));
        vec3 hog = mix(vec3(.50, .36, .20), vec3(.72, .58, .38), vJit.z * vJit.z) * mix(.55, 1., vS) * (.7 + .3 * abs(vJit.x));
        float coat = vCoat;
        vec3 alb = mix(hog, uPaint, coat);
        float sp = pow(sqrt(max(0., 1. - TH * TH)), mix(40., 160., coat)) * mix(.06, .55, coat);
        vec3 c = alb * (uAmb * .9 + uKey * diff * .35) / 3.14159 + uKey * sp * .12;
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  const strands = new THREE.Mesh(g, strandMat); strands.frustumCulled = false;

  // shadow-casting versions (projected along the key light onto the canvas plane)
  const shadowVS = (inner) => /* glsl */`
    uniform vec3 uLs; uniform float uExt; uniform mat4 uToLocal;
    varying float vZ;
    ${inner}
    vec4 projL(vec3 Q){ vZ = max(Q.z, 0.); vec2 p = Q.xy - uLs.xy * (Q.z / uLs.z); return vec4(p / uExt, 0., 1.); }`;
  const shadowFS = /* glsl */`varying float vZ; void main(){ gl_FragColor = vec4(1., 0., 1. / (vZ + .5), 1.); }`;
  const maxBlend = { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide };
  const shU = { uLs: { value: new THREE.Vector3() }, uExt: { value: 330 }, uToLocal: { value: new THREE.Matrix4() } };
  const rigShadowMat = new THREE.ShaderMaterial({ uniforms: shU, ...maxBlend,
    vertexShader: shadowVS('') + 'void main(){ gl_Position = projL((uToLocal * modelMatrix * vec4(position, 1.)).xyz); }', fragmentShader: shadowFS });
  const strandShadowMat = new THREE.ShaderMaterial({ uniforms: { ...su, ...shU }, ...maxBlend,
    vertexShader: shadowVS(STRAND_VS) + /* glsl */`
      void main(){ vec3 P, T; float coat; strand(P, T, coat);
        vec3 side = normalize(cross(T, vec3(0, 0, 1)) + 1e-4); P += side * aSide * .8;
        gl_Position = projL(P); }`, fragmentShader: shadowFS });

  return { rig, ferrule, handle, strands, strandMat, nodes, rigShadowMat, strandShadowMat, shadowUniforms: shU };
}
