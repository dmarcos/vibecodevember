import * as THREE from 'three';
import { CAPTURE_VERT, CAPTURE_FRAG, NSEG } from './sdf.js';
import { makeAtlas } from './textures.js';

const Q = new URLSearchParams(location.search);
const CAPTURE = Q.has('capture');
const SPACING = +(Q.get('q') || 0.015);      // facade capture spacing (m)
const W_SPACING = +(Q.get('wq') || 0.0025);
const FINE_SPACING = +(Q.get('fq') || 0.005);  // woman capture spacing (m)
const LEVELS = +(Q.get('levels') || 10);
const TARGET_H = +(Q.get('h') || 460);       // internal pixel-art height
const loading = document.getElementById('loading');
const say = (t) => { loading.textContent = t; };

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAPTURE });
renderer.setPixelRatio(1);
renderer.autoClear = false;
const gl = renderer.getContext();

// ---------------------------------------------------------------- scene constants
const SUN = new THREE.Vector3(0.6, 0.5, 0.62).normalize();
const W_POS = new THREE.Vector3(-1.8, 0, 0.172);
const W_YAW = -0.2;
const W_M = new THREE.Matrix4().makeRotationY(W_YAW).setPosition(W_POS);
const W_INV = W_M.clone().invert();
const HEAD_R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.05, -0.32, 0.07, 'YXZ'));
const HEAD_R3 = new THREE.Matrix3().setFromMatrix4(HEAD_R);
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const L = { SHO_R: v3(-0.165, 1.42, -0.11), ELB_R: v3(-0.13, 1.17, 0.06), WRI_R: v3(-0.185, 1.40, 0.19), HEAD: v3(0, 1.615, -0.055), NECK: v3(0, 1.5, -0.085), CIG_F: v3(-0.2054, 1.4967, 0.2125), CIG_D: v3(-0.7467, -0.5177, 0.4177), FDIR: v3(-0.3147, 0.8282, 0.4638) };

// woman world bbox
const wLo = v3(1e9, 1e9, 1e9), wHi = v3(-1e9, -1e9, -1e9);
for (let i = 0; i < 8; i++) { const c = v3(i & 1 ? -0.34 : 0.34, i & 2 ? -0.02 : 1.82, i & 4 ? -0.2 : 0.42).applyMatrix4(W_M); wLo.min(c); wHi.max(c); }

// ---------------------------------------------------------------- tree (segments for the SDF)
function makeTree() {
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const segs = [];
  const add = (a, ra, b, rb) => segs.push([a.x, a.y, a.z, ra, b.x, b.y, b.z, rb]);
  let p = v3(2.55, -0.05, 2.3), r = 0.048;
  const up = v3(0, 1, 0);
  // trunk + leader
  let dir = v3(0.02, 1, 0.01).normalize();
  const nodes = [];
  for (let i = 0; i < 11; i++) {
    const len = i < 4 ? 0.75 : 0.5;
    const q = p.clone().addScaledVector(dir, len);
    const r2 = Math.max(r * (i < 3 ? 0.95 : 0.86), 0.013);
    add(p, r, q, r2); nodes.push([q.clone(), r2]);
    p = q; r = r2; dir.add(v3((rnd() - 0.5) * 0.12, 0, (rnd() - 0.5) * 0.08)).normalize();
  }
  function branch(a, d, len, ra, depth) {
    const b = a.clone().addScaledVector(d, len);
    const rb = Math.max(ra * 0.62, 0.012);
    add(a, ra, b, rb);
    if (depth <= 0 || segs.length > NSEG - 4) return;
    const kids = 2;
    for (let k = 0; k < kids; k++) {
      const nd = d.clone().add(v3((rnd() - 0.5) * 0.9, 0.35 + rnd() * 0.3, (rnd() - 0.5) * 0.6)).normalize();
      branch(b, nd, len * (0.55 + rnd() * 0.2), rb, depth - 1);
    }
  }
  for (let i = 3; i < nodes.length - 1; i++) {
    const [a, ra] = nodes[i];
    const ang = i * 2.4 + rnd();
    const d = v3(Math.cos(ang) * 0.8, 1.0 + rnd() * 0.4, Math.sin(ang) * 0.45).normalize();
    branch(a, d, 0.7 + rnd() * 0.5, Math.min(ra * 0.8, 0.024), i > 7 ? 1 : 2);
  }
  const lo = v3(1e9, 1e9, 1e9), hi = v3(-1e9, -1e9, -1e9);
  for (const g of segs) { lo.min(v3(g[0] - g[3], g[1] - g[3], g[2] - g[3])); hi.max(v3(g[4] + g[3], g[5] + g[3], g[6] + g[3])); lo.min(v3(g[4] - g[3], g[5] - g[3], g[6] - g[3])); hi.max(v3(g[0] + g[3], g[1] + g[3], g[2] + g[3])); }
  return { segs: segs.slice(0, NSEG), lo, hi };
}

// ---------------------------------------------------------------- capture
const atlasTex = new THREE.CanvasTexture(makeAtlas());
atlasTex.flipY = false; atlasTex.colorSpace = THREE.NoColorSpace; atlasTex.generateMipmaps = false;
atlasTex.minFilter = THREE.LinearFilter; atlasTex.magFilter = THREE.LinearFilter;
const tree = makeTree();
const segA = [], segB = [];
for (let i = 0; i < NSEG; i++) { const g = tree.segs[i] || [0, -9, 0, 0, 0, -9, 0, 0]; segA.push(new THREE.Vector4(g[0], g[1], g[2], g[3])); segB.push(new THREE.Vector4(g[4], g[5], g[6], g[7])); }

const capMat = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, vertexShader: CAPTURE_VERT, fragmentShader: CAPTURE_FRAG,
  uniforms: {
    uOrigin: { value: v3() }, uRight: { value: v3() }, uUp: { value: v3() }, uFwd: { value: v3() }, uSun: { value: SUN },
    uHalf: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2() }, uFar: { value: 1 }, uMode: { value: 0 },
    uSegA: { value: segA }, uSegB: { value: segB }, uSegN: { value: tree.segs.length }, uTreeLo: { value: tree.lo }, uTreeHi: { value: tree.hi },
    uWInv: { value: W_INV }, uWPart: { value: 0 }, uWLo: { value: wLo }, uWHi: { value: wHi }, uHR: { value: HEAD_R3 }, uAtlas: { value: atlasTex },
  },
  depthTest: false, depthWrite: false,
});
const quadScene = new THREE.Scene();
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), capMat); quad.frustumCulled = false; quadScene.add(quad);
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

function viewBasis(yawDeg, pitchDeg) {
  const y = yawDeg * Math.PI / 180, p = pitchDeg * Math.PI / 180;
  const D = v3(-Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)); // toward camera
  const F = D.clone().negate();
  const R = new THREE.Vector3().crossVectors(F, v3(0, 1, 0)).normalize();
  const U = new THREE.Vector3().crossVectors(R, F).normalize();
  return { F, R, U, D };
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

async function captureView(mode, basis, lo, hi, spacing, label) {
  const C = lo.clone().add(hi).multiplyScalar(0.5);
  let hw = 0, hh = 0, hf = 0;
  for (let i = 0; i < 8; i++) {
    const c = v3(i & 1 ? lo.x : hi.x, i & 2 ? lo.y : hi.y, i & 4 ? lo.z : hi.z).sub(C);
    hw = Math.max(hw, Math.abs(c.dot(basis.R))); hh = Math.max(hh, Math.abs(c.dot(basis.U))); hf = Math.max(hf, Math.abs(c.dot(basis.F)));
  }
  hw += 0.02; hh += 0.02; hf += 0.3;
  const nx = Math.ceil(2 * hw / spacing), ny = Math.ceil(2 * hh / spacing);
  const rt = new THREE.WebGLRenderTarget(nx, ny, { count: 4, type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const u = capMat.uniforms;
  u.uOrigin.value.copy(C); u.uRight.value.copy(basis.R); u.uUp.value.copy(basis.U); u.uFwd.value.copy(basis.F);
  u.uHalf.value.set(hw, hh); u.uRes.value.set(nx, ny); u.uFar.value = hf; u.uMode.value = mode;
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
  const rows = Math.max(8, Math.floor(60000 / nx));
  for (let y = 0; y < ny; y += rows) {
    rt.viewport.set(0, y, nx, Math.min(rows, ny - y));
    renderer.setRenderTarget(rt);
    renderer.render(quadScene, quadCam);
    gl.finish();
    say(`${label} ${Math.round(100 * Math.min(1, (y + rows) / ny))}%`);
    await nextFrame();
  }
  const fb = renderer.properties.get(rt).__webglFramebuffer;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const out = [];
  for (let i = 0; i < 4; i++) { const b = new Float32Array(nx * ny * 4); gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.readPixels(0, 0, nx, ny, gl.RGBA, gl.FLOAT, b); out.push(b); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  renderer.resetState(); renderer.setRenderTarget(null);
  rt.dispose();
  return { n: nx * ny, bufs: out, F: basis.F };
}

class Cloud {
  constructor(skin) { this.skin = skin; this.n = 0; this.cap = 1 << 18; this.alloc(); }
  alloc() {
    const c = this.cap, o = this;
    const grow = (A, k) => { const b = new A(c * k); if (o[k + 'x']) {} return b; };
    const nb = { pos: new Float32Array(c * 3), rad: new Float32Array(c), nrm: new Int8Array(c * 4), alb: new Uint8Array(c * 4), lit: new Uint8Array(c * 4), bone: this.skin ? new Float32Array(c * 3) : null };
    if (this.pos) { nb.pos.set(this.pos); nb.rad.set(this.rad); nb.nrm.set(this.nrm); nb.alb.set(this.alb); nb.lit.set(this.lit); if (this.skin) nb.bone.set(this.bone); }
    Object.assign(this, nb); void grow;
  }
  push(b, i, r) {
    if (this.n >= this.cap) { this.cap *= 2; this.alloc(); }
    const k = this.n++;
    const [o0, o1, o2, o3] = b;
    this.pos[k * 3] = o0[i * 4]; this.pos[k * 3 + 1] = o0[i * 4 + 1]; this.pos[k * 3 + 2] = o0[i * 4 + 2];
    this.rad[k] = r;
    this.nrm[k * 4] = Math.round(o1[i * 4] * 127); this.nrm[k * 4 + 1] = Math.round(o1[i * 4 + 1] * 127); this.nrm[k * 4 + 2] = Math.round(o1[i * 4 + 2] * 127);
    const q = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    this.alb[k * 4] = q(o2[i * 4]); this.alb[k * 4 + 1] = q(o2[i * 4 + 1]); this.alb[k * 4 + 2] = q(o2[i * 4 + 2]); this.alb[k * 4 + 3] = q(o0[i * 4 + 3] - 1);
    this.lit[k * 4] = q(o1[i * 4 + 3]); this.lit[k * 4 + 1] = q(o2[i * 4 + 3]); this.lit[k * 4 + 2] = q(o3[i * 4]);
    if (this.skin) { this.bone[k * 3] = o3[i * 4 + 1]; this.bone[k * 3 + 1] = o3[i * 4 + 2]; this.bone[k * 3 + 2] = o3[i * 4 + 3]; }
  }
  geometry() {
    const g = new THREE.BufferGeometry(), n = this.n;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.subarray(0, n * 3), 3));
    g.setAttribute('aRad', new THREE.BufferAttribute(this.rad.subarray(0, n), 1));
    g.setAttribute('aNrm', new THREE.BufferAttribute(this.nrm.subarray(0, n * 4), 4, true));
    g.setAttribute('aAlb', new THREE.BufferAttribute(this.alb.subarray(0, n * 4), 4, true));
    g.setAttribute('aLit', new THREE.BufferAttribute(this.lit.subarray(0, n * 4), 4, true));
    if (this.skin) g.setAttribute('aBone', new THREE.BufferAttribute(this.bone.subarray(0, n * 3), 3));
    g.computeBoundingSphere();
    return g;
  }
}

// keep a sample from view k where that view sees the surface (nearly) best; then fill voxels that
// no best view reached (self-occlusion, e.g. behind her arm) from the next-best views
function collect(cloud, caps, spacing, margin, box) {
  const inBox = (o0, i) => !box || (o0[i * 4] > box[0].x && o0[i * 4] < box[1].x && o0[i * 4 + 1] > box[0].y && o0[i * 4 + 1] < box[1].y && o0[i * 4 + 2] > box[0].z && o0[i * 4 + 2] < box[1].z);
  const cell = spacing * 1.6, K = 8192, occ = new Set();
  const key = (o0, i) => Math.floor(o0[i * 4] / cell) + K * (Math.floor(o0[i * 4 + 1] / cell) + K * Math.floor(o0[i * 4 + 2] / cell));
  const later = [];
  for (let k = 0; k < caps.length; k++) {
    const { n, bufs, F } = caps[k];
    const [o0, o1] = bufs;
    for (let i = 0; i < n; i++) {
      if (o0[i * 4 + 3] < 0.5 || !inBox(o0, i)) continue;
      const nx = o1[i * 4], ny = o1[i * 4 + 1], nz = o1[i * 4 + 2];
      const sk = -(nx * F.x + ny * F.y + nz * F.z);
      if (sk < 0.1) continue;
      let best = sk, bestIdx = k;
      for (let j = 0; j < caps.length; j++) { if (j === k) continue; const G = caps[j].F; const sj = -(nx * G.x + ny * G.y + nz * G.z); if (sj > best + 1e-6) { best = sj; bestIdx = j; } }
      const keep = !(sk < best - margin) && !(bestIdx !== k && sk < best - margin * 0.5 && k > bestIdx);
      if (keep) { cloud.push(bufs, i, spacing * 0.7 / Math.max(sk, 0.3)); occ.add(key(o0, i)); }
      else if (sk > 0.3) later.push(k, i, sk);
    }
  }
  for (let m = 0; m < later.length; m += 3) {
    const k = later[m], i = later[m + 1], sk = later[m + 2], o0 = caps[k].bufs[0];
    const kk = key(o0, i);
    if (occ.has(kk)) continue;
    occ.add(kk); cloud.push(caps[k].bufs, i, spacing * 0.9 / Math.max(sk, 0.3));
  }
}

// ---------------------------------------------------------------- splat rendering
// variants: DEPTH_ONLY (visibility), SHADOW (light-space distance), default (lit, weighted accumulation)
const SPLAT_VERT = /* glsl */ `
in float aRad; in vec4 aNrm; in vec4 aAlb; in vec4 aLit;
#ifdef SKIN
in vec3 aBone; uniform mat4 uBone[5];
#endif
#ifdef HIDEBOX
uniform float uHideOn; uniform vec3 uHideLo, uHideHi;
#endif
uniform float uPxPerM, uShH, uShFar; uniform int uThin, uThinF, uThinH; uniform ivec2 uRng;
out vec3 vNv; out float vDepth; out float vRpx; out vec3 vCol; out float vLin;
#if !defined(DEPTH_ONLY) && !defined(SHADOW)
uniform vec3 uKey, uKeyCol, uSky, uGround, uV, uEmberPos, uEmberCol, uLampPos, uLampCol; uniform float uEmber, uLampOn, uNight;
uniform sampler2D uSunS, uSunD, uLampMap; uniform mat4 uSunVP, uSunV, uLampVP; uniform float uSunFar, uLampFar;
const vec2 PD[8]=vec2[8](vec2(-0.613,0.617),vec2(0.17,-0.04),vec2(-0.299,-0.791),vec2(0.645,0.493),vec2(-0.651,-0.24),vec2(0.421,-0.68),vec2(-0.09,0.34),vec2(0.98,-0.1));
float taps(sampler2D m, vec2 uv, float d, float rad){ float s=0.; for(int i=0;i<8;i++) s+= d<=textureLod(m,uv+PD[i]*rad,0.).r ? 1. : 0.; return s*0.125; }
float keyShadow(vec3 p, vec3 n){
  vec3 pp=p+n*0.018+uKey*0.012;
  vec4 c=uSunVP*vec4(pp,1.); vec2 uv=c.xy/c.w*0.5+0.5;
  if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.) return 1.;
  float d=(-(uSunV*vec4(pp,1.)).z-0.015)/uSunFar;
  float s=taps(uSunS,uv,d,1.8/2048.);
  if(s>0. && textureLod(uSunD,uv,0.).r<0.999 || textureLod(uSunD,uv+vec2(4./2048.),0.).r<0.999) s=min(s,taps(uSunD,uv,d,1.2/2048.));
  return s; }
float lampShadow(vec3 p, vec3 n){
  vec3 pp=p+n*0.02;
  vec4 c=uLampVP*vec4(pp,1.); if(c.w<=0.) return 1.;
  vec2 uv=c.xy/c.w*0.5+0.5; if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.) return 1.;
  float d=(length(pp-uLampPos)-0.03)/uLampFar;
  return taps(uLampMap,uv,d,2.2/1024.); }
#endif
void main(){
  vec3 p=position; vec3 n=normalize(aNrm.xyz+1e-5);
  float thinK=1.;
#ifdef SKIN
  // level of detail: the fine face/hand scans and the hair scan are thinned harder when far away
  int tk=gl_VertexID<uRng.x?uThin:(gl_VertexID<uRng.y?uThinF:uThinH);
  if(tk>1){ bool drop=gl_VertexID<uRng.x ? gl_VertexID%tk!=0 : ((uint(gl_VertexID)*2654435761u)>>11)%uint(tk)!=0u;
    if(drop){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; } thinK=sqrt(float(tk)); }
  mat4 M1=uBone[int(aBone.x+0.5)], M2=uBone[int(aBone.y+0.5)];
  p=mix((M1*vec4(position,1.)).xyz,(M2*vec4(position,1.)).xyz,aBone.z);
  n=normalize(mix(mat3(M1)*n,mat3(M2)*n,aBone.z));
#endif
  vec4 mv=modelViewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*mv;
  vNv=normalize(mat3(viewMatrix)*n);
  vDepth=-mv.z;
#ifdef SHADOW
  bool persp=projectionMatrix[3][3]<0.5;
  float sc=projectionMatrix[1][1]*uShH*0.5; if(persp) sc/=max(-mv.z,0.05);
  vRpx=max(aRad*thinK*sc*1.2,0.6); gl_PointSize=2.*vRpx+1.;
  vLin=(persp?length(mv.xyz):-mv.z)/uShFar;
#else
  if(vNv.z<-0.2){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; }
#ifdef HIDEBOX
  if(uHideOn>0.5 && all(greaterThan(p,uHideLo)) && all(lessThan(p,uHideHi))){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; }
#endif
  vRpx=max(aRad*thinK*uPxPerM,0.8);
  gl_PointSize=2.*vRpx+1.;
#endif
#if !defined(DEPTH_ONLY) && !defined(SHADOW)
  vec3 alb=pow(aAlb.rgb,vec3(2.2)); float gloss=aAlb.a; float ao=aLit.x; float emis=aLit.z;
  float skin=step(0.75,aLit.y), hair=step(0.375,aLit.y)*(1.-skin), fab=step(0.125,aLit.y)*(1.-step(0.375,aLit.y));
  float nk=dot(n,uKey);
  float ndl=max(nk,0.);
  float wrap=max((nk+0.3)/1.3,0.);
  float sh=(skin>0.5?wrap:ndl)>0.&&dot(uKeyCol,vec3(1.))>0.001 ? keyShadow(p,n) : 0.;
  vec3 amb=uSky*(0.6+0.4*n.y)+uGround*(0.5-0.5*n.y);
  // skin: wrapped diffuse with a warm red scatter band at the terminator
  vec3 kd=mix(vec3(ndl),vec3(ndl)*0.85+vec3(1.,0.42,0.3)*(wrap-ndl*0.85),skin);
  vec3 c=alb*(amb*ao*(0.35+0.65*ao)*(1.+skin*vec3(0.08,-0.02,-0.04))+uKeyCol*kd*sh);
  vec3 h=normalize(uKey+uV);
  if(hair>0.5){
    // strand highlights (Kajiya-Kay, strands run down the head) instead of a plastic blob
    vec3 T=normalize(vec3(0.,1.,0.)-n*n.y+1e-4);
    float th=dot(T,h), sp=pow(sqrt(max(1.-th*th,0.)),80.);
    float th2=dot(T,normalize(h+n*0.25)), sp2=pow(sqrt(max(1.-th2*th2,0.)),18.);
    c+=uKeyCol*sh*ndl*(sp*0.1+sp2*alb*1.0);
  } else c+=uKeyCol*pow(max(dot(n,h),0.),mix(10.,140.,gloss))*gloss*sh*0.5*(1.-0.4*skin);
  c+=uSky*pow(1.-max(dot(n,uV),0.),4.)*gloss*0.6*ao*(1.-hair);
  // cloth: soft sheen at grazing angles instead of a specular hotspot
  float gr=pow(1.-max(dot(n,uV),0.),2.5);
  c+=fab*alb*gr*(uSky*1.4*ao+uKeyCol*sh*wrap*0.9);
  // wall lantern (shadowed point light)
  if(uLampOn>0.001){
    vec3 lv=uLampPos-p; float ld=length(lv); vec3 l=lv/ld; float lnd=max(dot(n,l),0.);
    if(lnd>0.){ float ls=lampShadow(p,n); vec3 li=uLampCol*uLampOn*ls/(ld*ld+0.2);
      c+=alb*li*lnd*(0.4+0.6*ao); c+=li*pow(max(dot(n,normalize(l+uV)),0.),mix(10.,140.,gloss))*gloss*0.6; }
    // warm spill from the lit hallway through the door glass
    vec3 dp=vec3(0.,2.3,-1.2); vec3 dv=p-dp;
    if(dv.z>0.05){ vec2 hit=dp.xy+dv.xy*(1.2/dv.z); float win=step(abs(hit.x),1.0)*smoothstep(0.9,1.2,hit.y)*step(hit.y,4.4);
      float dd=length(dv); c+=alb*vec3(1.,0.7,0.4)*uNight*1.6*win*max(dot(n,-dv/dd),0.)/(dd*dd+0.5); }
  }
  vec3 dl=uEmberPos-p; float dd=length(dl);
  c+=alb*uEmberCol*uEmber*max(dot(n,dl/max(dd,1e-3)),0.)*0.0022/(dd*dd+0.004);
  if(emis>0.9) c=uEmberCol*(0.5+uEmber*1.8);
  else if(emis>0.4) c+=uLampCol*uLampOn*0.32+alb*0.05;
  else if(emis>0.1) c+=vec3(1.,0.68,0.38)*uNight*(emis>0.21?0.55:0.22)*(0.5+alb);
  vCol=c;
#if defined(SKIN) && defined(DBG)
  vec3 bc[5]=vec3[5](vec3(0.5),vec3(0,1,0),vec3(1,0,0),vec3(0,0,1),vec3(1,1,0));
  vCol=mix(bc[int(aBone.x+0.5)],bc[int(aBone.y+0.5)],aBone.z);
#endif
#endif
}`;
const SPLAT_FRAG = /* glsl */ `
precision highp float;
in vec3 vNv; in float vDepth; in float vRpx; in vec3 vCol; in float vLin;
uniform float uPxPerM, uNear, uFar, uEps; uniform sampler2D uDepthTex;
layout(location=0) out vec4 outC;
void main(){
  vec2 o=(gl_PointCoord-0.5)*vec2(1.,-1.)*(2.*vRpx+1.);
#ifdef SHADOW
  if(dot(o,o)>vRpx*vRpx) discard;
  outC=vec4(vLin,0.,0.,1.);
#else
  vec3 nv=normalize(vNv); float nz=max(nv.z,0.25);
  float dz=-(nv.x*o.x+nv.y*o.y)/nz;
  float r2=dot(o,o)+dz*dz;
  if(r2>vRpx*vRpx) discard;
  float d=(vDepth-dz/uPxPerM-uNear)/(uFar-uNear);
#ifdef DEPTH_ONLY
  gl_FragDepth=d;
  outC=vec4(d,0.,0.,1.);
#else
  float sd=texelFetch(uDepthTex,ivec2(gl_FragCoord.xy),0).r;
  if(d>sd+uEps) discard;
  float w=exp(-2.5*r2/(vRpx*vRpx));
  outC=vec4(vCol*w,w);
#endif
#endif
}`;

const shared = {
  uPxPerM: { value: 1 }, uNear: { value: 0.1 }, uFar: { value: 100 }, uEps: { value: 0.001 }, uShH: { value: 2048 }, uShFar: { value: 70 },
  uKey: { value: SUN.clone() }, uKeyCol: { value: new THREE.Color(3.1, 2.35, 1.55) }, uSky: { value: new THREE.Color(0.27, 0.35, 0.54) }, uGround: { value: new THREE.Color(0.3, 0.25, 0.2) },
  uV: { value: v3(0, 0, 1) }, uEmberPos: { value: v3() }, uEmberCol: { value: new THREE.Color(1.0, 0.36, 0.08) }, uEmber: { value: 0.3 },
  uLampPos: { value: v3(-2.95, 5.1, 0.52) }, uLampCol: { value: new THREE.Color(6.2, 4.0, 2.1) }, uLampOn: { value: 0 }, uNight: { value: 0 },
  uSunS: { value: null }, uSunD: { value: null }, uLampMap: { value: null }, uSunVP: { value: new THREE.Matrix4() }, uSunV: { value: new THREE.Matrix4() }, uLampVP: { value: new THREE.Matrix4() },
  uSunFar: { value: 70 }, uLampFar: { value: 14 }, uThin: { value: 1 }, uThinF: { value: 1 }, uThinH: { value: 1 }, uRng: { value: [1e9, 1e9] },
  uDepthTex: { value: null },
};
const FINE_LO = v3(-3.3, -0.35, -0.45), FINE_HI = v3(1.3, 3.3, 1.4);
const hideUniforms = { uHideOn: { value: 0 }, uHideLo: { value: FINE_LO }, uHideHi: { value: FINE_HI } };
const bones = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
function splatMat(mode, skin, hide) {
  const defines = {}; if (Q.has('dbg')) defines.DBG = 1; if (mode === 'depth') defines.DEPTH_ONLY = 1; if (mode === 'shadow') defines.SHADOW = 1; if (skin) defines.SKIN = 1; if (hide) defines.HIDEBOX = 1;
  const uniforms = { ...shared, ...(hide ? hideUniforms : {}) }; if (skin) uniforms.uBone = { value: bones };
  const opaque = mode !== 'accum';
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, defines, uniforms, vertexShader: SPLAT_VERT, fragmentShader: SPLAT_FRAG, depthTest: opaque, depthWrite: opaque });
  if (!opaque) { m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneFactor; m.transparent = true; }
  return m;
}

// ---------------------------------------------------------------- time of day
const MOON = v3(0.3, 0.75, 0.55).normalize();
const lerpC = (stops, x) => { // stops: [[x, r,g,b], ...] ascending
  if (x <= stops[0][0]) return new THREE.Color(...stops[0].slice(1));
  for (let i = 1; i < stops.length; i++) if (x <= stops[i][0]) { const a = stops[i - 1], b = stops[i], f = (x - a[0]) / (b[0] - a[0]); return new THREE.Color(a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f); }
  return new THREE.Color(...stops[stops.length - 1].slice(1));
};
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const tod = { hour: +(Q.get('time') || 9.25), exposure: 1, bgA: new THREE.Color(), bgB: new THREE.Color() };
function applyTime(h) {
  // Madrid-ish summer day, facade facing south: sunrise 7:00 in the east (+x), sunset 21:00 in the west (-x)
  const f = (h - 7) / 14, phi = Math.PI * f;
  const s = Math.max(-1, Math.min(1, Math.sin(phi) * Math.sin(65 * Math.PI / 180) + (h < 7 || h > 21 ? -0.02 : 0)));
  const ce = Math.sqrt(1 - s * s);
  const sun = v3(Math.cos(phi) * ce, s, Math.sin(phi) * ce + 0.15).normalize();
  const sunCol = lerpC([[0, 1.0, 0.36, 0.14], [0.12, 1.0, 0.6, 0.32], [0.45, 1.0, 0.9, 0.78], [1, 1.0, 0.95, 0.88]], s).multiplyScalar(3.2 * sstep(-0.015, 0.08, s));
  const moon = new THREE.Color(0.1, 0.13, 0.21).multiplyScalar(sstep(-0.03, -0.16, s));
  const dayKey = s > -0.03;
  shared.uKey.value.copy(dayKey ? sun : MOON);
  shared.uKeyCol.value.copy(dayKey ? sunCol : moon);
  shared.uSky.value.copy(lerpC([[-0.3, 0.03, 0.04, 0.08], [-0.08, 0.06, 0.07, 0.15], [0.0, 0.18, 0.15, 0.24], [0.12, 0.3, 0.29, 0.4], [0.4, 0.27, 0.35, 0.54]], s));
  shared.uGround.value.copy(sunCol).multiplyScalar(0.06).add(shared.uSky.value.clone().multiplyScalar(0.45));
  const night = sstep(0.07, -0.08, s);
  shared.uNight.value = night; shared.uLampOn.value = night;
  tod.exposure = 1 + 1.4 * night;
  tod.bgA.copy(lerpC([[-0.2, 0.02, 0.025, 0.05], [0.0, 0.08, 0.06, 0.09], [0.3, 0.075, 0.085, 0.1]], s));
  tod.bgB.copy(lerpC([[-0.2, 0.05, 0.06, 0.11], [0.0, 0.28, 0.16, 0.14], [0.15, 0.2, 0.18, 0.18], [0.3, 0.16, 0.17, 0.19]], s));
}

// ---------------------------------------------------------------- shadow maps
const shRT = (n) => new THREE.WebGLRenderTarget(n, n, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
const rtSunS = shRT(2048), rtSunD = shRT(2048), rtLamp = shRT(1024);
shared.uSunS.value = rtSunS.texture; shared.uSunD.value = rtSunD.texture; shared.uLampMap.value = rtLamp.texture;
const sunCam = new THREE.OrthographicCamera(-7.6, 7.6, 7.6, -7.6, 1, 70);
const lampCam = new THREE.PerspectiveCamera(135, 1, 0.18, 14);
lampCam.position.copy(shared.uLampPos.value); lampCam.up.set(0, 0, -1); lampCam.lookAt(-1.4, 0.0, 1.3); lampCam.updateMatrixWorld();
const SC = v3(0.05, 4.7, 1.8);
let lastKey = null;
function renderShadows(scS, scD, scL) {
  const key = shared.uKey.value;
  sunCam.position.copy(SC).addScaledVector(key, 35);
  sunCam.up.set(0, 1, 0); if (Math.abs(key.y) > 0.97) sunCam.up.set(0, 0, -1);
  sunCam.lookAt(SC); sunCam.updateMatrixWorld();
  shared.uSunV.value.copy(sunCam.matrixWorldInverse);
  shared.uSunVP.value.multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse);
  renderer.setClearColor(new THREE.Color(1, 1, 1), 1);
  shared.uShH.value = 2048; shared.uShFar.value = 70;
  if (!lastKey || lastKey.distanceToSquared(key) > 1e-10) {
    renderer.setRenderTarget(rtSunS); renderer.clear(true, true, false); renderer.render(scS, sunCam);
    lastKey = key.clone();
  }
  renderer.setRenderTarget(rtSunD); renderer.clear(true, true, false); renderer.render(scD, sunCam);
  if (shared.uLampOn.value > 0.001) {
    shared.uShH.value = 1024; shared.uShFar.value = 14;
    shared.uLampVP.value.multiplyMatrices(lampCam.projectionMatrix, lampCam.matrixWorldInverse);
    renderer.setRenderTarget(rtLamp); renderer.clear(true, true, false); renderer.render(scL, lampCam);
  }
}

// ---------------------------------------------------------------- smoke
const MAXP = 700;
const smokeGeo = new THREE.BufferGeometry();
const sPos = new Float32Array(MAXP * 3), sAttr = new Float32Array(MAXP * 2);
smokeGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
smokeGeo.setAttribute('aS', new THREE.BufferAttribute(sAttr, 2));
const parts = [];
const smokeMat = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false,
  uniforms: { uPxPerM: shared.uPxPerM, uNear: shared.uNear, uFar: shared.uFar, uDepthTex: shared.uDepthTex },
  vertexShader: `in vec2 aS; uniform float uPxPerM; out float vA; out float vD; out float vR;
    void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; vD=-mv.z; vR=max(aS.x*uPxPerM,1.); gl_PointSize=2.*vR; vA=aS.y; }`,
  fragmentShader: `precision highp float; in float vA; in float vD; in float vR; uniform float uNear,uFar; uniform sampler2D uDepthTex; layout(location=0) out vec4 o;
    void main(){ vec2 c=gl_PointCoord-0.5; float r=length(c)*2.; if(r>1.) discard;
      float d=(vD-uNear)/(uFar-uNear); float sd=texelFetch(uDepthTex,ivec2(gl_FragCoord.xy),0).r; if(d>sd+0.0005) discard;
      float a=vA*exp(-3.*r*r); o=vec4(vec3(0.86,0.87,0.9)*a,a); }`,
});
smokeMat.blending = THREE.CustomBlending; smokeMat.blendSrc = THREE.OneFactor; smokeMat.blendDst = THREE.OneMinusSrcAlphaFactor;
const smoke = new THREE.Points(smokeGeo, smokeMat); smoke.frustumCulled = false;

function emit(p, v, size, life, alpha) { if (parts.length < MAXP) parts.push({ p: p.clone(), v: v.clone(), s: size, age: 0, life, a: alpha, seed: Math.random() * 100 }); }
function stepSmoke(dt, t) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const q = parts[i]; q.age += dt;
    if (q.age > q.life) { parts.splice(i, 1); continue; }
    const k = q.seed + t * 0.7;
    q.v.x += (Math.sin(k * 1.7 + q.p.y * 6) * 0.05 + 0.02) * dt; q.v.z += Math.cos(k * 1.3 + q.p.y * 5) * 0.05 * dt;
    q.v.y += 0.05 * dt; q.v.multiplyScalar(1 - 0.6 * dt);
    q.p.addScaledVector(q.v, dt);
  }
  for (let i = 0; i < MAXP; i++) {
    const q = parts[i];
    if (!q) { sAttr[i * 2 + 1] = 0; sPos[i * 3 + 1] = -99; continue; }
    const f = q.age / q.life;
    sPos[i * 3] = q.p.x; sPos[i * 3 + 1] = q.p.y; sPos[i * 3 + 2] = q.p.z;
    sAttr[i * 2] = q.s * (1 + f * 7); sAttr[i * 2 + 1] = q.a * Math.min(1, f * 4) * (1 - f) * (1 - f);
  }
  smokeGeo.attributes.position.needsUpdate = true; smokeGeo.attributes.aS.needsUpdate = true;
}

// ---------------------------------------------------------------- post
const fsVert = `out vec2 vUv; void main(){ vUv=position.xy*0.5+0.5; gl_Position=vec4(position.xy,0.,1.); }`;
const resolveMat = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
  uniforms: { uAcc: { value: null }, uDepth: { value: null }, uFarN: { value: 1 }, uInk: { value: 0.25 }, uExp: { value: 1 }, uBgA: { value: tod.bgA }, uBgB: { value: tod.bgB } },
  vertexShader: fsVert,
  fragmentShader: `precision highp float; in vec2 vUv; uniform sampler2D uAcc, uDepth; uniform float uFarN, uExp, uInk; uniform vec3 uBgA, uBgB; layout(location=0) out vec4 o;
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.); }
    void main(){
      ivec2 ip=ivec2(gl_FragCoord.xy);
      vec4 a=texelFetch(uAcc,ip,0);
      vec2 q=vUv-0.5;
      vec3 bg=mix(uBgA,uBgB,vUv.y)*(1.-0.6*dot(q,q));
      float d=texelFetch(uDepth,ip,0).r;
      if(a.a<1e-4||d>0.9999){ o=vec4(pow(bg,vec3(1.)),1.); return; }
      vec3 c=a.rgb/a.a;
      // silhouette ink: darker where a neighbour is much farther away
      float dm=0.;
      for(int i=0;i<4;i++){ ivec2 off=ivec2(i==0?1:(i==1?-1:0), i==2?1:(i==3?-1:0)); dm=max(dm, texelFetch(uDepth,ip+off,0).r-d); }
      c*=1.-0.38*smoothstep(uInk,uInk*2.4,dm*uFarN);
      c=aces(c*0.95*uExp);
      c=pow(c,vec3(1./2.2));
      // gentle grade: cool shadows, warm highs
      float l=dot(c,vec3(0.299,0.587,0.114));
      c+=vec3(-0.02,0.0,0.03)*(1.-l)+vec3(0.03,0.01,-0.03)*l;
      c=mix(vec3(l),c,1.12);
      o=vec4(clamp(c,0.,1.),1.);
    }`,
});
const finalMat = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
  uniforms: { uCol: { value: null }, uRes: { value: new THREE.Vector2() }, uLevels: { value: LEVELS }, uDith: { value: 0.85 } },
  vertexShader: fsVert,
  fragmentShader: `precision highp float; in vec2 vUv; uniform sampler2D uCol; uniform vec2 uRes; uniform float uLevels, uDith; layout(location=0) out vec4 o;
    float bayer(ivec2 p){ int m[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(m[(p.y&3)*4+(p.x&3)])+0.5)/16.; }
    void main(){
      ivec2 ip=ivec2(vUv*uRes);
      vec3 c=texelFetch(uCol,ip,0).rgb;
      float b=bayer(ip)-0.5;
      vec3 q=floor(c*(uLevels-1.)+0.5+b*uDith)/(uLevels-1.);
      o=vec4(clamp(q,0.,1.),1.);
    }`,
});
const fsScene = new THREE.Scene(); const fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), resolveMat); fsQuad.frustumCulled = false; fsScene.add(fsQuad);

// ---------------------------------------------------------------- camera
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 80);
const camState = { yaw: 27, pitch: 13, zoom: 1, tx: -0.35, ty: 4.75, tz: 0.6, userYaw: 0, userPitch: 0 };
if (Q.get('view') === 'woman') Object.assign(camState, { zoom: 5.2, tx: -1.86, ty: 1.0, tz: 0.3, yaw: 24, pitch: 8 });
if (Q.get('view') === 'face') Object.assign(camState, { zoom: 26, tx: -1.86, ty: 1.54, tz: 0.3, yaw: 20, pitch: 4 });
if (Q.get('view') === 'hand') Object.assign(camState, { zoom: 40, tx: -2.05, ty: 1.47, tz: 0.35, yaw: 20, pitch: 4 });
if (Q.get('view') === 'lhand') Object.assign(camState, { zoom: 34, tx: -1.93, ty: 1.14, tz: 0.25, yaw: 20, pitch: 4 });
if (Q.get('view') === 'door') Object.assign(camState, { zoom: 2.2, tx: -0.6, ty: 2.6, tz: 0.3 });
if (Q.get('tx')) camState.tx = +Q.get('tx');
if (Q.get('ty')) camState.ty = +Q.get('ty');
if (Q.get('yaw')) camState.yaw = +Q.get('yaw');
if (Q.get('pitch')) camState.pitch = +Q.get('pitch');
if (Q.get('zoom')) camState.zoom = +Q.get('zoom');
const VIEW_H = 12.4;
const FACE_Q = +(Q.get('faceq') || 0.0007), HAIR_Q = W_SPACING * 0.5;

let W = 2, H = 2, PX = 0, CW = 2, CH = 2, rtDepth, rtAcc, rtCol;
// pixel art keeps a minimum world-space pixel size: zooming in makes the pixels chunkier instead of
// turning the close-up into a smooth hi-res render (the face stays ~70 art pixels tall at full zoom)
const MIN_PIX = +(Q.get('minpix') || 0.0026);
function pxFor(zoom) { return Math.max(Math.max(1, Math.round(CH / TARGET_H)), Math.ceil(MIN_PIX * zoom * CH / VIEW_H - 0.15)); }
function resize() {
  const dpr = window.devicePixelRatio || 1;
  CW = Math.floor(window.innerWidth * dpr); CH = Math.floor(window.innerHeight * dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, true);
  renderer.setPixelRatio(dpr); renderer.setSize(window.innerWidth, window.innerHeight);
  setPX(pxFor(zoomNow), true);
}
function setPX(px, force) {
  if (px === PX && !force) return;
  PX = px; const cw = CW, ch = CH;
  W = Math.ceil(cw / PX); H = Math.ceil(ch / PX);
  // big art pixels: dither less and allow a few more tones, so skin reads as clean clusters, not a checkerboard
  const big = Math.min(1, Math.max(0, PX / Math.max(1, Math.round(ch / TARGET_H)) - 1) / 2);
  finalMat.uniforms.uDith.value = 0.85 - 0.6 * big; finalMat.uniforms.uLevels.value = LEVELS + 4 * big;
  [rtDepth, rtAcc, rtCol].forEach((r) => r && r.dispose());
  const nn = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  rtDepth = new THREE.WebGLRenderTarget(W, H, { ...nn, type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: true });
  rtAcc = new THREE.WebGLRenderTarget(W, H, { ...nn, type: THREE.HalfFloatType, depthBuffer: false });
  rtCol = new THREE.WebGLRenderTarget(W, H, { ...nn, type: THREE.HalfFloatType, depthBuffer: false });
  finalMat.uniforms.uRes.value.set(W, H);
  shared.uDepthTex.value = rtDepth.texture;
}
window.addEventListener('resize', resize);

// pointer orbit / zoom
let drag = null, lastInput = -1e9;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: camState.userYaw, pitch: camState.userPitch }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => { if (!drag) return; camState.userYaw = drag.yaw - (e.clientX - drag.x) * 0.15; camState.userPitch = Math.max(-12, Math.min(35, drag.pitch + (e.clientY - drag.y) * 0.12)); lastInput = performance.now(); });
canvas.addEventListener('pointerup', () => { drag = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); camState.zoom = Math.max(0.8, Math.min(40, camState.zoom * Math.exp(-e.deltaY * 0.0015))); lastInput = performance.now(); }, { passive: false });
canvas.addEventListener('dblclick', () => { camState.userYaw = 0; camState.userPitch = 0; camState.zoom = 1; });

let zoomNow = 1;
function placeCamera(t) {
  const idle = (performance.now() - lastInput) > 6000;
  const yaw = camState.yaw + camState.userYaw + Math.sin(t * 0.11) * 4;
  const pitch = camState.pitch + camState.userPitch + Math.sin(t * 0.07) * 1.2;
  const { D } = viewBasis(yaw, pitch);
  // as we zoom in, drift the target toward the woman
  const push = (CAPTURE || !idle || Q.get('view') || Q.get('zoom')) ? 0 : 0.5 - 0.5 * Math.cos(t * 2 * Math.PI / 50);
  const z = camState.zoom * (1 + 3.2 * push * push), k = Q.get('view') ? 0 : Math.min(1, (z - 1) / 3);
  const k2 = Q.get('view') ? 0 : Math.min(1, Math.max(0, (z - 5) / 8));
  const tgt = v3(camState.tx + (-1.8 - camState.tx) * k, camState.ty + (1.1 - camState.ty) * k + 0.35 * k2, camState.tz);
  zoomNow = z;
  if (CH > 2) setPX(pxFor(z));
  cam.position.copy(tgt).addScaledVector(D, 40);
  cam.up.set(0, 1, 0); cam.lookAt(tgt);
  const hh = VIEW_H / 2 / z, hw = hh * W / H;
  cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh; cam.near = 20; cam.far = 62;
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  shared.uPxPerM.value = H / (2 * hh);
  shared.uNear.value = cam.near; shared.uFar.value = cam.far;
  shared.uEps.value = (2.2 / shared.uPxPerM.value) / (cam.far - cam.near);
  shared.uV.value.copy(D);
  resolveMat.uniforms.uFarN.value = cam.far - cam.near;
  resolveMat.uniforms.uInk.value = Math.min(0.25, Math.max(0.035, 12 / shared.uPxPerM.value));
}

// ---------------------------------------------------------------- woman animation
const ease = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const IK = (() => {
  // the drag pose is a joint-space solution (found offline by minimising: filter on the lips, cigarette out and down,
  // elbow low in front of the chest, small wrist bend, fingers clear of the face). Animating the joint angles from
  // rest keeps the elbow hinge and wrist natural through the whole raise.
  const mouth = L.HEAD.clone().add(v3(0, -0.0507, 0.087).applyMatrix3(HEAD_R3));
  const S = L.SHO_R, E = L.ELB_R, Wr = L.WRI_R;
  const axE = new THREE.Vector3().crossVectors(E.clone().sub(S), Wr.clone().sub(E)).normalize(); // elbow hinge
  const axF = Wr.clone().sub(E).normalize();                                                    // forearm twist
  const HX = v3(0.5860, -0.2149, 0.7813), HZ = L.CIG_D.clone();                                 // wrist flex / deviation
  const P = [-0.4197, 0.7353, -0.5436, 0.2311, -0.5728, 0.7263, 0.2895];
  return { mouth, S, E, Wr, axE, axF, HX, HZ, P };
})();
const qAx = (ax, a) => new THREE.Quaternion().setFromAxisAngle(ax, a);
const rotAbout = (q, pivot) => new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
const toWorld = (m) => W_M.clone().multiply(m).multiply(W_INV);

const CYCLE = 13;
function animate(t, dt) {
  const c = t % CYCLE;
  // raise (0.4-1.9), inhale (1.9-3.3), lower (3.3-4.8), exhale (4.6-7.2), idle; ash tap at 9.4
  const s = ease((c - 0.4) / 1.5) * (1 - ease((c - 3.3) / 1.5));
  const inhale = c > 1.9 && c < 3.4 ? Math.sin(Math.PI * (c - 1.9) / 1.5) : 0;
  const tap = c > 9.3 && c < 9.9 ? Math.sin(Math.PI * (c - 9.3) / 0.3) * (c < 9.6 ? 1 : 0.4) : 0;
  const P = IK.P;
  const r1 = v3(P[0], P[1], P[2]).multiplyScalar(s), a1 = r1.length();
  const tapQ = new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0.3).normalize(), -0.3 * tap);
  const upper = rotAbout(a1 > 1e-9 ? qAx(r1.normalize(), a1) : new THREE.Quaternion(), IK.S);
  const fore = upper.clone().multiply(rotAbout(qAx(IK.axE, P[3] * s).multiply(qAx(IK.axF, P[4] * s)), IK.E));
  const hand = fore.clone().multiply(rotAbout(qAx(IK.HX, P[5] * s).multiply(qAx(IK.HZ, P[6] * s)).multiply(tapQ), IK.Wr));
  // head: lean into the drag, tilt up on the exhale, slow glances otherwise
  const ex = ease((c - 4.4) / 0.6) * (1 - ease((c - 7.0) / 1.2));
  const glance = Math.sin(t * 0.23) * 0.12 + Math.sin(t * 0.61) * 0.04;
  const head = rotAbout(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.22 * ex + 0.06 * s, glance * (1 - s) + 0.1 * ex, 0.04 * Math.sin(t * 0.3), 'YXZ')), L.NECK);
  bones[0].identity(); bones[1].copy(toWorld(head)); bones[2].copy(toWorld(upper)); bones[3].copy(toWorld(fore)); bones[4].copy(toWorld(hand));
  // ember
  const tipL = L.CIG_F.clone().addScaledVector(L.CIG_D, 0.084);
  const tipW = tipL.applyMatrix4(hand).applyMatrix4(W_M);
  shared.uEmberPos.value.copy(tipW);
  shared.uEmber.value = 0.28 + 0.1 * Math.sin(t * 9) * Math.sin(t * 3.7) + 1.5 * inhale;
  // smoke: thin stream from the tip, puffs from the mouth on the exhale
  if (dt > 0) {
    const rate = 22 * (1 - 0.7 * s);
    for (let i = 0; i < rate * dt + Math.random() * 0.5 - 0.25; i++) emit(tipW, v3((Math.random() - 0.5) * 0.02, 0.09 + Math.random() * 0.05, (Math.random() - 0.5) * 0.02), 0.006, 3 + Math.random() * 2, 0.32);
    if (c > 4.6 && c < 6.6) {
      const mouthW = IK.mouth.clone().applyMatrix4(head).applyMatrix4(W_M);
      const dir = v3(-0.25, 0.55, 0.8).applyMatrix4(new THREE.Matrix4().extractRotation(W_M)).normalize();
      const strength = Math.sin(Math.PI * (c - 4.6) / 2.0);
      for (let i = 0; i < 55 * dt * strength + Math.random() * 0.4; i++) emit(mouthW.clone().addScaledVector(dir, 0.035), dir.clone().multiplyScalar(0.28 + 0.22 * strength).add(v3((Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.08)), 0.01, 2.6 + Math.random() * 1.6, 0.2);
    }
    stepSmoke(dt, t);
  }
}

// ---------------------------------------------------------------- build + loop
let sceneA, sceneD, scS, scW, scL, fineA, fineD;
async function build() {
  const t0 = performance.now();
  const lo = v3(-4.31, -0.91, -0.71), hi = v3(4.41, 10.37, 4.31);
  const fViews = [[0, 0], [50, 18], [-50, 18], [0, 66]];
  const caps = [];
  for (const [y, p] of fViews) caps.push(await captureView(0, viewBasis(y, p), lo, hi, SPACING, `scanning facade ${caps.length + 1}/${fViews.length}`));
  const fc = new Cloud(false); collect(fc, caps, SPACING, 0.2); caps.length = 0;
  for (const [y, p] of fViews) caps.push(await captureView(0, viewBasis(y, p), FINE_LO, FINE_HI, FINE_SPACING, `scanning street detail ${caps.length + 1}/${fViews.length}`));
  const ff = new Cloud(false); collect(ff, caps, FINE_SPACING, 0.2, [FINE_LO, FINE_HI]); caps.length = 0;
  const wyaw = -W_YAW * 180 / Math.PI;
  const wViews = [[0, 8], [60, 8], [-60, 8], [120, 5], [-120, 5], [180, 0], [0, 62], [0, -40]];
  const wcl = new Cloud(true);
  // the figure is scanned in parts: each part's surface stays complete when the others move, and the face, hands
  // and hair get their own (much finer) sample spacing inside a small box around them
  const lbox = (c, h) => { const lo = v3(1e9, 1e9, 1e9), hi = v3(-1e9, -1e9, -1e9); for (let i = 0; i < 8; i++) { const p = v3(i & 1 ? -h.x : h.x, i & 2 ? -h.y : h.y, i & 4 ? -h.z : h.z).add(c).applyMatrix4(W_M); lo.min(p); hi.max(p); } return [lo, hi]; };
  const parts = [
    [1, W_SPACING, [wLo, wHi]], [2, W_SPACING, [wLo, wHi]],
    [3, FACE_Q, lbox(L.HEAD.clone().add(v3(0, -0.01, 0.01)), v3(0.11, 0.11, 0.12))],
    [4, FACE_Q, lbox(v3(-0.21, 1.47, 0.22), v3(0.075, 0.075, 0.075))],
    [5, FACE_Q, lbox(v3(0.21, 1.03, 0.16), v3(0.07, 0.085, 0.09))],
    [6, HAIR_Q, lbox(L.HEAD.clone().add(v3(0, -0.09, -0.02)), v3(0.13, 0.22, 0.14))],
  ];
  for (const [part, sp, [lo, hi]] of parts) {
    capMat.uniforms.uWPart.value = part;
    if (part === 3) shared.uRng.value[0] = wcl.n;
    if (part === 6) shared.uRng.value[1] = wcl.n;
    const wc = [];
    for (const [y, p] of wViews) wc.push(await captureView(1, viewBasis(y + wyaw, p), lo, hi, sp, `scanning figure ${part}/${parts.length} · ${wc.length + 1}/${wViews.length}`));
    collect(wcl, wc, sp, 0.25);
  }
  console.log('splats facade', fc.n, 'detail', ff.n, 'woman', wcl.n, 'build', ((performance.now() - t0) / 1000).toFixed(1) + 's');
  const fg = fc.geometry(), dg = ff.geometry(), wg = wcl.geometry();
  const P = (g, m) => { const o = new THREE.Points(g, m); o.frustumCulled = false; return o; };
  fineA = P(dg, splatMat('accum', false, false)); fineD = P(dg, splatMat('depth', false, false));
  sceneA = new THREE.Scene(); sceneA.add(P(fg, splatMat('accum', false, true)), fineA, P(wg, splatMat('accum', true, false)));
  sceneD = new THREE.Scene(); sceneD.add(P(fg, splatMat('depth', false, true)), fineD, P(wg, splatMat('depth', true, false)));
  const fS = splatMat('shadow', false, false), wS = splatMat('shadow', true, false);
  scS = new THREE.Scene(); scS.add(P(fg, fS));
  scW = new THREE.Scene(); scW.add(P(wg, wS));
  scL = new THREE.Scene(); scL.add(P(fg, fS), P(wg, wS));
  window.__stats = { facade: fc.n, detail: ff.n, woman: wcl.n, build: (performance.now() - t0) / 1000 };
}

const smokeScene = new THREE.Scene(); smokeScene.add(smoke);
// time-of-day slider
const ui = document.getElementById('ui'), slider = document.getElementById('tod'), clock = document.getElementById('clock'), playBtn = document.getElementById('play');
let playing = false;
const showClock = () => { const h = Math.floor(tod.hour) % 24, m = Math.floor((tod.hour % 1) * 60); clock.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
slider.value = tod.hour; showClock();
slider.addEventListener('input', () => { tod.hour = +slider.value; showClock(); });
playBtn.addEventListener('click', () => { playing = !playing; playBtn.textContent = playing ? '❚❚' : '▶'; });
if (CAPTURE && !Q.has('ui')) ui.style.display = 'none';
function renderFrame(t, dt) {
  animate(t, dt);
  placeCamera(t);
  applyTime(tod.hour);
  const fine = zoomNow > 1.8;
  fineA.visible = fineD.visible = fine; hideUniforms.uHideOn.value = fine ? 1 : 0;
  shared.uThin.value = zoomNow < 1.8 ? 4 : (zoomNow < 4 ? 2 : 1);
  const pix = VIEW_H / (zoomNow * H); // world size of one internal pixel
  const thinFor = (sp) => Math.max(shared.uThin.value, Math.min(64, Math.floor((0.7 * pix / sp) ** 2)));
  shared.uThinF.value = thinFor(FACE_Q); shared.uThinH.value = thinFor(HAIR_Q);
  renderShadows(scS, scW, scL);
  resolveMat.uniforms.uExp.value = tod.exposure;
  renderer.setRenderTarget(rtDepth); renderer.setClearColor(new THREE.Color(1, 1, 1), 1); renderer.clear(true, true, false);
  renderer.render(sceneD, cam);
  renderer.setRenderTarget(rtAcc); renderer.setClearColor(0x000000, 0); renderer.clear();
  renderer.render(sceneA, cam);
  fsQuad.material = resolveMat; resolveMat.uniforms.uAcc.value = rtAcc.texture; resolveMat.uniforms.uDepth.value = rtDepth.texture;
  renderer.setRenderTarget(rtCol); renderer.render(fsScene, quadCam);
  renderer.render(smokeScene, cam);
  fsQuad.material = finalMat; finalMat.uniforms.uCol.value = rtCol.texture;
  renderer.setRenderTarget(null); renderer.setClearColor(0x000000, 1); renderer.clear();
  renderer.render(fsScene, quadCam);
}

resize();
await build();
loading.style.display = 'none'; ui.style.opacity = CAPTURE && !Q.has('ui') ? 0 : 1;
let simT = 0;
if (CAPTURE) {
  // deterministic stepping for tools/shot.mjs
  window.__frame = (t) => { const dt = 1 / 30; while (simT < t - 1e-6) { animate(simT, dt); simT += dt; } renderFrame(t, 0); return true; };
  window.__bench = (n = 30) => { gl.finish(); const t0 = performance.now(); const px = new Uint8Array(4); for (let i = 0; i < n; i++) { renderFrame(i * 0.033, 0.033); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - t0) / n; };
  window.__ready = true;
} else {
  let last = performance.now();
  const loop = (now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; simT += dt;
    if (playing) { tod.hour = (tod.hour + dt * 0.4) % 24; slider.value = tod.hour; showClock(); }
    renderFrame(simT, dt); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
