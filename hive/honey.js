// Honey: viscous particles in flight (CPU), a thin-film flow on the canvas after impact (GPU).
// Canvas-local millimetres and seconds.
import * as THREE from 'three';
import { NOISE } from './glsl.js?v=43';

// ---------------------------------------------------------------- physical constants
export const RHO_G = 13.93;        // ρg of honey in Pa/mm (ρ = 1420 kg/m³)
export const MU = 5.5;               // dynamic viscosity, Pa·s (room-temperature clover honey)
export const SIGMA = 50;           // surface tension in Pa·mm (0.05 N/m)
const NU = MU / 1420 * 1e6;        // kinematic viscosity, mm²/s

// ---------------------------------------------------------------- in-flight particles
// Clavet-style double-density relaxation for incompressibility + cohesion, with XSPH velocity
// diffusion set from honey's kinematic viscosity so ligaments resist pinching off.
export const D0 = 3.0;             // particle spacing (mm) → 27 mm³ of honey each
const HK = 2.1 * D0;               // kernel radius
export const PDT = 1 / 1800;       // fixed step (s)
const MAXP = 6000;

export class HoneyParticles {
  constructor(gLocal) {
    this.g = gLocal.clone();      // mm/s² in canvas frame
    this.depR = D0 * .62;         // footprint of a landing parcel (paraboloid radius = 4.5×)
    this.n = 0;
    this.x = new Float32Array(MAXP * 3); this.v = new Float32Array(MAXP * 3); this.xp = new Float32Array(MAXP * 3);
    this.vol = new Float32Array(MAXP); this.stuck = new Uint8Array(MAXP);
    this.rho = new Float32Array(MAXP); this.rhoN = new Float32Array(MAXP);
    this.nb = new Int32Array(MAXP * 64); this.nbc = new Int32Array(MAXP);
    this.HS = 1 << 15; this.cellStart = new Int32Array(this.HS + 1); this.cellOf = new Int32Array(MAXP); this.sorted = new Int32Array(MAXP);
    // rest density of a cubic lattice, raised a little so the surface pulls together
    let r0 = 0; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) for (let k = -3; k <= 3; k++) {
      const q = Math.hypot(i, j, k) * D0 / HK; if (q > 0 && q < 1) r0 += (1 - q) ** 2;
    }
    this.rho0 = r0 * 1.02;
    this.k = .045 * D0 / PDT ** 2; this.kn = this.k * 2.2;
    this.visc = Math.min(.45, NU * PDT / (D0 * D0) * 4.0) * (globalThis.__VISC ?? 1);
  }
  get flying() { let c = 0; for (let i = 0; i < this.n; i++) if (!this.stuck[i]) c++; return c; }

  // one parcel of a squeezed jet, leaving the nozzle at P with velocity V (mm, mm/s)
  emit(P, V, vol = 1) {
    if (this.n >= MAXP) return;
    const i = this.n++, j = () => (Math.random() - .5) * .05;
    this.x[i * 3] = P.x + j(); this.x[i * 3 + 1] = P.y + j(); this.x[i * 3 + 2] = P.z + j();
    this.v[i * 3] = V.x; this.v[i * 3 + 1] = V.y; this.v[i * 3 + 2] = V.z;
    this.vol[i] = vol; this.stuck[i] = 0;
  }

  // A flick from a spoon: honey leaves the bowl along the swing arc, so the rope flies sideways (transverse to its
  // motion), stretches, and sweeps a streak across the canvas. Each part is aimed at its own landing point along
  // the streak; parts released later land a little later (sweep).
  throwFlick({ from, to, dir = [1, 0], L = 200, len = 60, rad = 7, tof = .18, sweep = .25, bend = .3, seed = 1 }) {
    let s = seed >>> 0; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const fl = to.clone().sub(from).normalize();
    const d = new THREE.Vector3(dir[0], dir[1], 0).normalize();
    const ax = d.clone().addScaledVector(fl, -d.dot(fl)).normalize();
    const bx = new THREE.Vector3().crossVectors(fl, ax).normalize();
    const ph = [rnd() * 6, rnd() * 6, rnd() * 6, rnd() * 6, rnd() * 6];
    const T = new THREE.Vector3(), P = new THREE.Vector3(), V = new THREE.Vector3();
    for (let a = -len / 2; a <= len / 2; a += D0) {
      const u = a / len;
      // lumpy along its length: the heavier end leaves the spoon first
      const r = rad * (.75 + .35 * (u + .5)) * (1 + .22 * Math.sin(a * .19 + ph[0]) + .12 * Math.sin(a * .53 + ph[1]));
      for (let b = -r; b <= r; b += D0) for (let c = -r; c <= r; c += D0) {
        if (b * b + c * c > r * r) continue;
        if (this.n >= MAXP) return;
        const i = this.n++;
        P.copy(from).addScaledVector(ax, a + (rnd() - .5) * .3 * D0).addScaledVector(bx, b + (rnd() - .5) * .3 * D0)
          .addScaledVector(fl, c + bend * len * (u * u - .08) + (rnd() - .5) * .3 * D0);
        T.copy(to).addScaledVector(d, u * L + Math.sin(u * 6 + ph[2]) * L * .03).addScaledVector(new THREE.Vector3(-d.y, d.x, 0), Math.sin(u * 4.3 + ph[3]) * L * .06 + b * .6);
        const tu = tof * (1 + sweep * u);
        V.copy(T).sub(P).divideScalar(tu).addScaledVector(this.g, -.5 * tu);
        V.addScaledVector(fl, Math.sin(a * .3 + ph[4]) * 40);
        this.x[i * 3] = P.x; this.x[i * 3 + 1] = P.y; this.x[i * 3 + 2] = P.z;
        this.v[i * 3] = V.x; this.v[i * 3 + 1] = V.y; this.v[i * 3 + 2] = V.z;
        this.vol[i] = 1; this.stuck[i] = 0;
      }
    }
  }

  buildGrid() {
    const { n, x, HS, cellStart, cellOf, sorted } = this, inv = 1 / HK;
    cellStart.fill(0);
    for (let i = 0; i < n; i++) {
      const h = (((Math.floor(x[i * 3] * inv) * 73856093) ^ (Math.floor(x[i * 3 + 1] * inv) * 19349663) ^ (Math.floor(x[i * 3 + 2] * inv) * 83492791)) >>> 0) & (HS - 1);
      cellOf[i] = h; cellStart[h + 1]++;
    }
    for (let h = 0; h < HS; h++) cellStart[h + 1] += cellStart[h];
    const fillp = cellStart.slice(0, HS);
    for (let i = 0; i < n; i++) sorted[fillp[cellOf[i]]++] = i;
    // neighbour lists
    const { nb, nbc } = this, h2 = HK * HK;
    for (let i = 0; i < n; i++) {
      const xi = x[i * 3], yi = x[i * 3 + 1], zi = x[i * 3 + 2];
      const cx = Math.floor(xi * inv), cy = Math.floor(yi * inv), cz = Math.floor(zi * inv);
      let c = 0;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const h = ((((cx + dx) * 73856093) ^ ((cy + dy) * 19349663) ^ ((cz + dz) * 83492791)) >>> 0) & (HS - 1);
        for (let s = cellStart[h], e = cellStart[h + 1]; s < e; s++) {
          const j = sorted[s]; if (j <= i) continue;
          const ddx = x[j * 3] - xi, ddy = x[j * 3 + 1] - yi, ddz = x[j * 3 + 2] - zi;
          if (ddx * ddx + ddy * ddy + ddz * ddz < h2 && c < 64) nb[i * 64 + c++] = j;
        }
      }
      nbc[i] = c;
    }
  }

  // one fixed step; pushes deposits [x, y, volume(mm³), radius]
  step(deposits) {
    const { n, x, v, xp, nb, nbc, stuck, vol, g } = this, dt = PDT;
    if (!n) return;
    for (let i = 0; i < n; i++) if (!stuck[i]) { v[i * 3] += g.x * dt; v[i * 3 + 1] += g.y * dt; v[i * 3 + 2] += g.z * dt; }
    this.buildGrid();
    // viscosity: XSPH towards the neighbourhood's mean velocity
    const dv = this._dv || (this._dv = new Float32Array(MAXP * 3)), ws = this._ws || (this._ws = new Float32Array(MAXP));
    dv.fill(0, 0, n * 3); ws.fill(0, 0, n);
    for (let i = 0; i < n; i++) for (let c = 0; c < nbc[i]; c++) {
      const j = nb[i * 64 + c];
      const r = Math.hypot(x[j * 3] - x[i * 3], x[j * 3 + 1] - x[i * 3 + 1], x[j * 3 + 2] - x[i * 3 + 2]);
      const w = 1 - r / HK;
      for (let k = 0; k < 3; k++) { const d = v[j * 3 + k] - v[i * 3 + k]; dv[i * 3 + k] += w * d; dv[j * 3 + k] -= w * d; }
      ws[i] += w; ws[j] += w;
    }
    for (let i = 0; i < n; i++) if (!stuck[i] && ws[i] > 0) { const f = this.visc / Math.max(ws[i], 1); v[i * 3] += dv[i * 3] * f; v[i * 3 + 1] += dv[i * 3 + 1] * f; v[i * 3 + 2] += dv[i * 3 + 2] * f; }
    xp.set(x.subarray(0, n * 3));
    for (let i = 0; i < n * 3; i++) x[i] += v[i] * dt;
    // double density relaxation
    const { rho, rhoN } = this; rho.fill(0, 0, n); rhoN.fill(0, 0, n);
    for (let i = 0; i < n; i++) for (let c = 0; c < nbc[i]; c++) {
      const j = nb[i * 64 + c];
      const r = Math.hypot(x[j * 3] - x[i * 3], x[j * 3 + 1] - x[i * 3 + 1], x[j * 3 + 2] - x[i * 3 + 2]);
      if (r >= HK) continue; const q = 1 - r / HK, q2 = q * q;
      const wj = vol[j], wi = vol[i];
      rho[i] += q2 * wj; rho[j] += q2 * wi; rhoN[i] += q2 * q * wj; rhoN[j] += q2 * q * wi;
    }
    const dt2 = dt * dt;
    for (let i = 0; i < n; i++) {
      // no tensile pull in flight: a viscous jet this short does not neck into beads (Rayleigh–Plateau is far too slow)
      const P = Math.max(0, this.k * (rho[i] - this.rho0)), Pn = this.kn * rhoN[i];
      for (let c = 0; c < nbc[i]; c++) {
        const j = nb[i * 64 + c];
        let dx = x[j * 3] - x[i * 3], dy = x[j * 3 + 1] - x[i * 3 + 1], dz = x[j * 3 + 2] - x[i * 3 + 2];
        const r = Math.hypot(dx, dy, dz); if (r >= HK || r < 1e-6) continue;
        const q = 1 - r / HK, Pj = Math.max(0, this.k * (rho[j] - this.rho0));
        const D = dt2 * (.5 * (P + Pj) * q + Pn * q * q) * .5 / r;
        dx *= D; dy *= D; dz *= D;
        const si = stuck[i] ? .15 : 1, sj = stuck[j] ? .15 : 1;
        x[j * 3] += dx * sj; x[j * 3 + 1] += dy * sj; x[j * 3 + 2] += dz * sj;
        x[i * 3] -= dx * si; x[i * 3 + 1] -= dy * si; x[i * 3 + 2] -= dz * si;
      }
    }
    // canvas contact: stick, slide a little, and drain into the film
    let w = 0;
    for (let i = 0; i < n; i++) {
      let px = x[i * 3], py = x[i * 3 + 1], pz = x[i * 3 + 2];
      const onCanvas = Math.abs(px) < 250 && Math.abs(py) < 250;
      const rr = D0 * .62 * Math.cbrt(vol[i]);
      // honey wets honey: touching the canvas or the layer already lying on it is enough to stick
      if (!stuck[i] && onCanvas && xp[i * 3 + 2] >= -2 && (pz < rr || (pz < rr + 2.2 * D0 && (pz - xp[i * 3 + 2]) / dt > -400))) stuck[i] = 1;
      let vx = (px - xp[i * 3]) / dt, vy = (py - xp[i * 3 + 1]) / dt, vz = (pz - xp[i * 3 + 2]) / dt;
      if (stuck[i]) {
        const sl = Math.exp(-dt / .012);
        vx *= sl; vy *= sl; vz = 0;
        const dVol = vol[i] * (1 - Math.exp(-dt / .012));
        vol[i] -= dVol;
        deposits.push(px, py, dVol * D0 * D0 * D0, this.depR);
        x[i * 3 + 2] = Math.min(pz, D0 * .55 * Math.cbrt(vol[i]));
        if (!onCanvas || vol[i] < .04) { if (onCanvas) deposits.push(px, py, vol[i] * D0 ** 3, this.depR); continue; }
      } else if (pz < -400 || Math.abs(px) > 900 || py < -900) continue;
      v[i * 3] = vx; v[i * 3 + 1] = vy; v[i * 3 + 2] = vz;
      if (w !== i) {
        x[w * 3] = x[i * 3]; x[w * 3 + 1] = x[i * 3 + 1]; x[w * 3 + 2] = x[i * 3 + 2];
        v[w * 3] = v[i * 3]; v[w * 3 + 1] = v[i * 3 + 1]; v[w * 3 + 2] = v[i * 3 + 2];
        vol[w] = vol[i]; stuck[w] = stuck[i];
      }
      w++;
    }
    this.n = w;
  }
}

// ---------------------------------------------------------------- film on the canvas (GPU)
const QUAD_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export class HoneyFilm {
  constructor(renderer, N, paintTex) {
    this.r = renderer; this.N = N; this.dx = 500 / N;
    const opt = (type) => ({ type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
    const fl = renderer.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType;
    this.hA = new THREE.WebGLRenderTarget(N, N, opt(fl)); this.hB = new THREE.WebGLRenderTarget(N, N, opt(fl));
    this.cur = new THREE.WebGLRenderTarget(N, N, opt(fl));
    this.bRT = new THREE.WebGLRenderTarget(N, N, opt(THREE.HalfFloatType));
    this.src = new THREE.WebGLRenderTarget(N, N, opt(fl));
    this.out = new THREE.WebGLRenderTarget(N, N, { ...opt(THREE.HalfFloatType), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.max = new THREE.WebGLRenderTarget(64, 64, { ...opt(THREE.HalfFloatType), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.active = false;
    const texel = 1 / N;
    const common = /* glsl */`
      uniform float uTexel; varying vec2 vUv;
      float inside(vec2 uv){ return step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.); }`;
    const mk = (fs, u) => new THREE.ShaderMaterial({ uniforms: { uTexel: { value: texel }, ...u }, vertexShader: QUAD_VS, fragmentShader: common + fs, depthTest: false, depthWrite: false });
    // substrate: paint thickness box-filtered down to the film grid
    this.bMat = mk(/* glsl */`
      uniform sampler2D tPaint;
      void main(){ float s = 0.; for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) s += texture2D(tPaint, vUv + (vec2(i, j) - 1.5) * uTexel * .25).r;
        gl_FragColor = vec4(s / 16., 0., 0., 1.); }`, { tPaint: { value: paintTex } });
    // capillary pressure term: c = -∇²(h + b)
    this.curMat = mk(/* glsl */`
      uniform sampler2D tH; uniform sampler2D tB; uniform float uDx;
      float S(vec2 uv){ return inside(uv) * (texture2D(tH, uv).r + texture2D(tB, uv).r); }
      void main(){ vec2 e = vec2(uTexel, 0.);
        float c = -(S(vUv + e) + S(vUv - e) + S(vUv + e.yx) + S(vUv - e.yx) - 4. * S(vUv)) / (uDx * uDx);
        gl_FragColor = vec4(c, 0., 0., 1.); }`, { tH: { value: null }, tB: { value: this.bRT.texture }, uDx: { value: this.dx } });
    // lubrication flow: q = -M(h) [∇(ρg⊥ S + σ c) - ρg∥], M = h³/3μ, upwinded, with contact-line pinning
    this.flowMat = mk(NOISE + /* glsl */`
      uniform sampler2D tH; uniform sampler2D tB; uniform sampler2D tC; uniform sampler2D tSrc;
      uniform float uDx, uDt, uMu, uGpar, uGperp, uSigma, uPinGain, uRelax;
      void cell(vec2 uv, out float h, out float b, out float c){
        float m = inside(uv); h = m * texture2D(tH, uv).r; b = m * texture2D(tB, uv).r; c = m * texture2D(tC, uv).r; }
      float flux(float hA, float bA, float cA, float hB, float bB, float cB, float gE, vec2 face){
        float hm = max(hA, hB);
        if (hm < 1e-4) return 0.;
        // mobility h³/3μ, capped at 6 mm so the explicit step stays inside its CFL limit
        float Mmax = pow(min(hm, 6.) + .004, 3.) / (3. * uMu);
        float sig = min(uSigma, 1.3 * pow(uDx, 4.) / (64. * uDt * Mmax));
        float drive = -(uGperp * ((hB + bB) - (hA + bA)) + sig * (cB - cA)) / uDx + gE;
        float hu = drive > 0. ? hA : hB, hd = drive > 0. ? hB : hA;
        float M = pow(min(hu, 6.) + .004, 3.) / (3. * uMu);
        // a dry front only advances if the liquid behind it is thick enough to overcome contact-angle hysteresis
        float pin = uPinGain * (.8 + .9 * vnoise(face * .085) + .45 * vnoise(face * .3));
        if (hd < .05) M *= smoothstep(pin, pin + .45, hu);
        // surface tension below the grid's resolvable scale: beads and seams merge (wet-to-wet only, mass-conserving)
        float wetAB = smoothstep(.05, .3, min(hA, hB));
        float relax = uRelax * wetAB * min(min(hA, hB), 1.5) * ((hA + bA) - (hB + bB)) / uDx;
        return M * drive + relax;
      }
      void main(){
        vec2 ex = vec2(uTexel, 0.), ey = vec2(0., uTexel);
        float h, b, c, hr, br, cr, hl, bl, cl, hu, bu, cu, hd, bd, cd;
        cell(vUv, h, b, c); cell(vUv + ex, hr, br, cr); cell(vUv - ex, hl, bl, cl); cell(vUv + ey, hu, bu, cu); cell(vUv - ey, hd, bd, cd);
        vec2 P = (vUv - .5) * 500.;
        float out_ = flux(h, b, c, hr, br, cr, 0., P + vec2(uDx * .5, 0.))
                   + flux(h, b, c, hl, bl, cl, 0., P - vec2(uDx * .5, 0.))
                   + flux(h, b, c, hu, bu, cu, -uGpar, P + vec2(0., uDx * .5))
                   + flux(h, b, c, hd, bd, cd, uGpar, P - vec2(0., uDx * .5));
        float hn = h - uDt / uDx * out_ + texture2D(tSrc, vUv).r;
        hn = (hn > 0. && hn < 40.) ? hn : (hn >= 40. ? 40. : 0.);
        gl_FragColor = vec4(hn, 0., 0., 1.);
      }`, { tH: { value: null }, tB: { value: this.bRT.texture }, tC: { value: this.cur.texture }, tSrc: { value: this.src.texture },
      uDx: { value: this.dx }, uDt: { value: 0 }, uMu: { value: MU }, uGpar: { value: 0 }, uGperp: { value: 0 }, uSigma: { value: SIGMA }, uPinGain: { value: .9 }, uRelax: { value: 40 } });
    // render data: h, ∇(h+b), ∇²(h+b)
    this.outMat = mk(/* glsl */`
      uniform sampler2D tH; uniform sampler2D tB; uniform float uDx;
      // the rendered surface: h softened over ~1.5 mm so edges round over like a real meniscus
      float Hs(vec2 uv){
        float s = 0., w = 0.;
        for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
          vec2 q = uv + vec2(i, j) * uTexel; float g = exp(-float(i * i + j * j) / 3.8);
          s += g * inside(q) * texture2D(tH, q).r; w += g;
        }
        return s / w;
      }
      float S(vec2 uv){ return Hs(uv) + inside(uv) * texture2D(tB, uv).r; }
      void main(){ vec2 e = vec2(uTexel, 0.);
        float c = S(vUv), r = S(vUv + e), l = S(vUv - e), u = S(vUv + e.yx), d = S(vUv - e.yx);
        float h = Hs(vUv);
        // keep thin contact lines where the raw film is, so blurring does not bleed honey onto dry canvas
        h = max(h - .012, 0.);                             // smooth contour where the softened film ends
        gl_FragColor = vec4(h, (r - l) / (2. * uDx), (u - d) / (2. * uDx), (r + l + u + d - 4. * c) / (uDx * uDx)); }`, { tH: { value: null }, tB: { value: this.bRT.texture }, uDx: { value: this.dx } });
    // coarse max (64²), dilated by one coarse cell, to skip ray-marching where there is no honey
    this.maxMat = mk(/* glsl */`
      uniform sampler2D tO;
      void main(){ float m = 0.; vec2 c = vUv;
        for (int j = -6; j < 6; j++) for (int i = -6; i < 6; i++) m = max(m, texture2D(tO, c + (vec2(i, j) * 2. + 1.) / ${N}.).r);
        gl_FragColor = vec4(m, 0., 0., 1.); }`, { tO: { value: this.out.texture } });

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad); this.cam = new THREE.Camera();

    // deposit splats
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.depAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 2 * 4), 4); this.depAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aD', this.depAttr); g.instanceCount = 0;
    this.depMesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      // impact pancake: a compact paraboloid cap (no thin Gaussian tails smearing a stain around it)
      vertexShader: /* glsl */`attribute vec4 aD; varying vec2 vL; varying float vA;
        void main(){ float R = aD.w * 4.5; vL = position.xy; vec2 p = aD.xy + position.xy * R;
          vA = 2. * aD.z / (3.14159 * R * R); gl_Position = vec4(p / 250., 0., 1.); }`,
      fragmentShader: 'varying vec2 vL; varying float vA; void main(){ gl_FragColor = vec4(vA * max(1. - dot(vL, vL), 0.), 0., 0., 1.); }',
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false }));
    this.depMesh.frustumCulled = false;
    this.depScene = new THREE.Scene(); this.depScene.add(this.depMesh);
    this.clearAll();
  }
  pass(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }
  clearAll() {
    const r = this.r, cc = new THREE.Color(); const a = r.getClearAlpha(); r.getClearColor(cc); r.setClearColor(0, 0);
    for (const t of [this.hA, this.hB, this.cur, this.src, this.out, this.max, this.bRT]) { r.setRenderTarget(t); r.clear(); }
    r.setClearColor(cc, a); r.setRenderTarget(null); this.active = false;
  }
  updateSubstrate() { this.pass(this.bMat, this.bRT); }
  // deposits: flat array [x, y, vol, radius]
  addDeposits(dep) {
    if (!this.maxBuf) { this.maxBuf = new Uint16Array(64 * 64 * 4); this.sinceRead = 0; this.hmax = 6; }
    if (dep.length) this.fresh = .2;   // just-landed honey: its lattice of droplets coalesces within a few frames
    const n = dep.length / 4; if (!n) return false;
    const a = this.depAttr.array;
    for (let i = 0; i < Math.min(n, MAXP * 2); i++) { a[i * 4] = dep[i * 4]; a[i * 4 + 1] = dep[i * 4 + 1]; a[i * 4 + 2] = dep[i * 4 + 2]; a[i * 4 + 3] = dep[i * 4 + 3]; }
    this.depAttr.needsUpdate = true; this.depMesh.geometry.instanceCount = Math.min(n, MAXP * 2);
    this.r.setRenderTarget(this.src); this.r.render(this.depScene, this.cam);
    this.active = true; this.pendingSrc = true;
    return true;
  }
  step(dt, gPar, gPerp) {
    if (!this.active || dt <= 0) return;
    const fm = this.flowMat.uniforms;
    this.fresh = Math.max(0, (this.fresh || 0) - dt); fm.uRelax.value = 45 * Math.min(1, this.fresh / .1);
    // substep from the thickest honey present (read back from the coarse max map now and then): explicit
    // diffusion and advection limits, never longer than 4 ms
    // a squeezed jet lays honey gradually, so even while it is landing the measured peak (with a margin for what
    // arrives before the next read) is a safe bound; read more often then
    if (++this.sinceRead > (this.fresh > 0 ? 4 : 20)) { this.sinceRead = 0;
      try { this.r.readRenderTargetPixels(this.max, 0, 0, 64, 64, this.maxBuf);
        let m = 0; for (let i = 0; i < this.maxBuf.length; i += 4) m = Math.max(m, THREE.DataUtils.fromHalfFloat(this.maxBuf[i])); this.hmax = m + (this.fresh > 0 ? .8 : .25);
      } catch (e) { this.hmax = 6; } }
    // measured: the explicit scheme holds at 1.1 ms for 6 mm of honey and the limit scales with 1/h³ (mobility)
    const hc = Math.min(this.hmax * 1.3 + .3, 6);
    const hs = Math.min(globalThis.__HS ?? .004, .0011 * (6 / hc) ** 3);
    const n = Math.min(30, Math.max(1, Math.ceil(dt / hs))), h = dt / n;
    fm.uDt.value = h; fm.uGpar.value = RHO_G * gPar; fm.uGperp.value = RHO_G * gPerp;
    for (let i = 0; i < n; i++) {
      this.curMat.uniforms.tH.value = this.hA.texture; this.pass(this.curMat, this.cur);
      fm.tH.value = this.hA.texture;
      this.pass(this.flowMat, this.hB);
      [this.hA, this.hB] = [this.hB, this.hA];
      if (this.pendingSrc) { const r = this.r; r.setRenderTarget(this.src); const cc = new THREE.Color(); const a = r.getClearAlpha(); r.getClearColor(cc); r.setClearColor(0, 0); r.clear(); r.setClearColor(cc, a); this.pendingSrc = false; }
    }
    this.outMat.uniforms.tH.value = this.hA.texture; this.pass(this.outMat, this.out);
    this.pass(this.maxMat, this.max);
  }
}

// ---------------------------------------------------------------- screen-space fluid for the flying honey
export function makeParticleMeshes() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4); attr.setUsage(THREE.DynamicDrawUsage);
  const vel = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 3), 3); vel.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aP', attr); g.setAttribute('aV', vel); g.instanceCount = 0;
  // each particle is drawn as a short capsule stretched along its velocity, so a stretching rope stays a continuous thread
  const vs = /* glsl */`attribute vec4 aP; attribute vec3 aV; varying vec3 vA; varying vec3 vB; varying vec3 vQ; varying float vR;
    void main(){
      vec3 c = (modelViewMatrix * vec4(aP.xyz, 1.)).xyz;
      vec3 d = mat3(modelViewMatrix) * aV;                    // half-segment, view space (m)
      float r = aP.w * .001;
      vA = c - d; vB = c + d; vR = r;
      vec2 ax = length(d.xy) > 1e-7 ? normalize(d.xy) : vec2(1., 0.), pp = vec2(-ax.y, ax.x);
      vec3 q = c; q.xy += ax * position.x * (length(d.xy) + r) * 1.25 + pp * position.y * r * 1.25;
      vQ = q; gl_Position = projectionMatrix * vec4(q, 1.);
    }`;
  const isect = /* glsl */`
    varying vec3 vA; varying vec3 vB; varying vec3 vQ; varying float vR;
    // ray (from the eye) against a capsule: returns entry distance, and the chord length through it
    vec2 capsule(vec3 rd){
      vec3 ba = vB - vA, oa = -vA;
      float baba = max(dot(ba, ba), 1e-12), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa);
      float a = baba - bard * bard, b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - vR * vR * baba;
      float h = b * b - a * c;
      float t = -1.;
      if (h >= 0. && a > 1e-12) { t = (-b - sqrt(h)) / a; float y = baoa + t * bard; if (y <= 0. || y >= baba) t = -1.; }
      if (t < 0.) {
        float y = baoa + ((-b) / max(a, 1e-12)) * bard;
        vec3 oc = y <= baba * .5 ? oa : -vB; float b2 = dot(rd, oc), c2 = dot(oc, oc) - vR * vR, h2 = b2 * b2 - c2;
        if (h2 > 0.) t = -b2 - sqrt(h2);
      }
      if (t < 0.) return vec2(-1.);
      // chord: distance of the ray from the axis
      vec3 w = rd * t; float k = clamp(dot(w - vA, ba) / baba, 0., 1.); vec3 cp = vA + ba * k;
      vec3 m = cp - rd * dot(cp, rd); float dd = length(m);
      return vec2(t, 2. * sqrt(max(vR * vR - dd * dd, 0.)));
    }`;
  const depth = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: /* glsl */`
    uniform mat4 projectionMatrix;` + isect + `
    void main(){ vec3 rd = normalize(vQ); vec2 hit = capsule(rd); if (hit.x < 0.) discard;
      vec3 p = rd * hit.x;
      vec4 cl = projectionMatrix * vec4(p, 1.); gl_FragDepth = cl.z / cl.w * .5 + .5;
      gl_FragColor = vec4(-p.z, 0., 0., 1.); }` });
  const thick = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: isect + `
    void main(){ vec2 hit = capsule(normalize(vQ)); if (hit.x < 0.) discard; gl_FragColor = vec4(hit.y * 1000., 0., 0., 1.); }`,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false });
  // light-space thickness (projected along the key onto the canvas plane) for amber shadows
  const shadow = new THREE.ShaderMaterial({ uniforms: { uLs: { value: new THREE.Vector3() }, uExt: { value: 330 } },
    vertexShader: /* glsl */`attribute vec4 aP; uniform vec3 uLs; uniform float uExt; varying vec2 vC; varying float vR;
      void main(){ vC = position.xy; vR = aP.w; vec3 Q = aP.xyz; vec2 p = Q.xy - uLs.xy * (Q.z / uLs.z) + position.xy * aP.w * 1.2;
        gl_Position = vec4(p / uExt, 0., 1.); }`,
    fragmentShader: 'varying vec2 vC; varying float vR; void main(){ float r2 = dot(vC, vC) * 1.44; if (r2 > 1.) discard; gl_FragColor = vec4(0., 2. * sqrt(1. - r2) * vR, 0., 0.); }',
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false });
  const mDepth = new THREE.Mesh(g, depth), mThick = new THREE.Mesh(g, thick), mShadow = new THREE.Mesh(g, shadow);
  for (const m of [mDepth, mThick, mShadow]) m.frustumCulled = false;
  return {
    mDepth, mThick, mShadow, shadowMat: shadow,
    fill(P, caps = []) {
      const a = attr.array, va = vel.array; let k = 0;
      for (let i = 0; i < P.n; i++) {
        const sx = P.v[i * 3], sy = P.v[i * 3 + 1], sz = P.v[i * 3 + 2], sp = Math.hypot(sx, sy, sz);
        const hl = P.stuck[i] ? 0 : Math.min(D0 * .75, sp * .00055) / Math.max(sp, 1e-6) * .001;   // half-length in m per (mm/s)
        va[i * 3] = sx * hl; va[i * 3 + 1] = sy * hl; va[i * 3 + 2] = sz * hl;
        // stuck particles have handed most of their volume to the film: shrink them away fast
        const r = P.stuck[i] ? 0 : D0 * .95 * Math.cbrt(P.vol[i]);     // landed honey is drawn by the film
        a[k++] = P.x[i * 3]; a[k++] = P.x[i * 3 + 1]; a[k++] = P.x[i * 3 + 2]; a[k++] = r;
      }
      // extra capsules (the extruded rope): [ax, ay, az, bx, by, bz, r] in mm
      let n = P.n;
      for (const c of caps) { if (n >= MAXP) break;
        a[k++] = (c[0] + c[3]) / 2; a[k++] = (c[1] + c[4]) / 2; a[k++] = (c[2] + c[5]) / 2; a[k++] = c[6];
        va[n * 3] = (c[3] - c[0]) / 2; va[n * 3 + 1] = (c[4] - c[1]) / 2; va[n * 3 + 2] = (c[5] - c[2]) / 2; n++; }
      attr.needsUpdate = true; attr.clearUpdateRanges(); attr.addUpdateRange(0, k);
      vel.needsUpdate = true; vel.clearUpdateRanges(); vel.addUpdateRange(0, n * 3); g.instanceCount = n;
    },
  };
}
