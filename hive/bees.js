// Honeybees (Apis mellifera workers) arriving at the honey. One rigged, PBR-textured bee ("Animated Bee Flying Landing
// Loop", LasquetiSpice, CC-BY) is drawn as a GPU-skinned instanced crowd:
//   * the clip (take-off / hover / landing / idle) is baked once into a float texture of bone matrices (24 fps);
//   * every bee picks its own frame pair; flight is driven here (the clip's own body motion is cancelled), the last
//     ~20 mm of the landing and everything after touchdown play the clip as authored, so legs reach and plant;
//   * four levels of detail chosen per bee from its size on screen;
//   * flying wings are drawn as a fan of faint copies swept through the stroke (230 Hz strokes blur at any shutter).
// Canvas-local units are millimetres (z = 0 is the canvas, +z toward the room).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptSimplifier } from 'https://cdn.jsdelivr.net/npm/meshoptimizer@0.22.0/meshopt_simplifier.module.js';
import { ENV, HONEY } from './glsl.js?v=43';

const FPS = 24;
const T_HOVER0 = 2.5, T_HOVER1 = 5.0;      // clip: steady hover (looped while flying)
const T_LAND = 5.25, T_TOUCH = 7.1, T_SET = 7.25;   // clip: final descent begins / feet down / settled
const LAND_SPEED = 2.2;                    // the clip's descent is slow; real bees close the last 2 cm in under a second
const IDLE = [[7.3, 19.1], [27.1, 42.2]];  // clip: standing idle stretches
const T_TO0 = 19.75, T_TO1 = 21.9, TO_SPEED = 1.4;   // clip: take-off from standing, to hover
const T_REF = 10;                          // a standing frame: model y up, head +z, feet on y = 0
const K_BLUR = 9;                          // wing copies across the stroke
const BEE_MM = 2.1;                        // mm per model unit (worker ~12.5 mm head to sting)

const ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ------------------------------------------------------------------ shaders
const SKIN_VS = /* glsl */`
uniform sampler2D tBones;
attribute vec4 aJ, aW;
attribute vec4 aI0, aI1, aI2;     // instance placement (rows of an affine matrix), model units -> canvas mm
attribute vec4 aA;                // frame 0, frame 1, mix, flying
mat4 boneM(float b, float f){
  int x = int(b) * 3, y = int(f);
  vec4 r0 = texelFetch(tBones, ivec2(x, y), 0), r1 = texelFetch(tBones, ivec2(x + 1, y), 0), r2 = texelFetch(tBones, ivec2(x + 2, y), 0);
  return mat4(r0.x, r1.x, r2.x, 0., r0.y, r1.y, r2.y, 0., r0.z, r1.z, r2.z, 0., r0.w, r1.w, r2.w, 1.);
}
mat4 skinAt(float f){ return aW.x * boneM(aJ.x, f) + aW.y * boneM(aJ.y, f) + aW.z * boneM(aJ.z, f) + aW.w * boneM(aJ.w, f); }
mat4 skinM(){
#ifdef ONE_FRAME
  return skinAt(aA.y > aA.x && aA.z > .5 ? aA.y : aA.x);
#else
  return aA.z < .01 ? skinAt(aA.x) : skinAt(aA.x) * (1. - aA.z) + skinAt(aA.y) * aA.z;
#endif
}
mat4 instM(){ return mat4(aI0.x, aI1.x, aI2.x, 0., aI0.y, aI1.y, aI2.y, 0., aI0.z, aI1.z, aI2.z, 0., aI0.w, aI1.w, aI2.w, 1.); }
`;

const LIGHT = /* glsl */`
uniform vec3 uL, uKey, uCam; uniform mat3 uToWorld; uniform sampler2D tHoney, tPaint;
float honeyH(vec2 p){ return texture2D(tHoney, p * .002 + .5).r; }
float paintH(vec2 p){ return texture2D(tPaint, p * .002 + .5).r; }
`;

const bodyVS = SKIN_VS + /* glsl */`
attribute vec4 aTan;
varying vec3 vP, vN; varying vec4 vT; varying vec2 vUv; varying float vSeed;
#ifdef WING
attribute vec2 aWing;
uniform vec4 uWB; uniform float uAbdB; uniform vec3 uBindP[5];     // bones: root L/R, tip L/R, abdomen tip
vec3 jointAt(float b, vec3 bp, float f){ return (boneM(b, f) * vec4(bp, 1.)).xyz; }
vec3 rotA(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1. - c); }
#endif
void main(){
  mat4 S = skinM(), I = instM();
  vec4 q = S * vec4(position, 1.);
  vec3 nq = mat3(S) * normal;
#ifdef WING
  // at rest a worker folds her wings back over the abdomen, one over the other
  float fold = clamp(-aA.w, 0., 1.);
  if (fold > 0.) {
    bool r = aWing.y > 0.;
    float f = aA.x;
    vec3 root = jointAt(r ? uWB.y : uWB.x, r ? uBindP[1] : uBindP[0], f), tip = jointAt(r ? uWB.w : uWB.z, r ? uBindP[3] : uBindP[2], f);
    vec3 abd = jointAt(uAbdB, uBindP[4], f);
    vec3 d = normalize(tip - root), back = normalize(abd - root), up = vec3(0., 1., 0.);
    vec3 lat = normalize(cross(up, back)); lat *= sign(dot(lat, d));
    vec3 tgt = normalize(back + lat * .2 + up * .16);
    vec3 k = cross(d, tgt); float sl = length(k);
    if (sl > 1e-4) { k /= sl; float a = atan(sl, dot(d, tgt)) * fold; q.xyz = root + rotA(q.xyz - root, k, a); nq = rotA(nq, k, a); }
  }
#endif
  vec4 p = I * q;
  mat3 R = mat3(I) * mat3(S);
  vN = normalize(mat3(I) * nq); vT = vec4(normalize(R * aTan.xyz), aTan.w);
  vP = p.xyz; vUv = uv; vSeed = fract(aI0.w * 13.1 + aI1.w * 7.7);
#ifdef WING
  if (aA.w > .5) { gl_Position = vec4(0., 0., -2., 1.); return; }     // flying: the blurred fan draws the wings
#endif
  gl_Position = projectionMatrix * modelViewMatrix * p;
}`;

const bodyFS = ENV + HONEY + LIGHT + /* glsl */`
uniform sampler2D tAlb, tMR, tNrm, tAO;
varying vec3 vP, vN; varying vec4 vT; varying vec2 vUv; varying float vSeed;
void main(){
  vec3 alb = texture2D(tAlb, vUv).rgb;
  vec2 mr = texture2D(tMR, vUv).gb; float ao = texture2D(tAO, vUv).r;
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 T = normalize(vT.xyz - N * dot(vT.xyz, N)), B = cross(N, T) * vT.w;
  vec3 tn = texture2D(tNrm, vUv).xyz * 2. - 1.;
  vec3 n = normalize(T * tn.x + B * tn.y + N * tn.z);
  vec3 V = normalize(uCam - vP);
  float rough = clamp(mr.x * .9 + .12, .18, 1.);
  // the model is painted lemon and black; an Apis mellifera worker is amber, tawny and dark brown
  float lum = dot(alb, vec3(.3, .59, .11));
  alb = mix(vec3(lum), alb, .72) * vec3(.95, .66, .4);
  alb = max(alb, vec3(.012, .008, .005) * (1. + lum * 8.));
  // workers vary: a little warmer or duller from bee to bee
  alb *= mix(vec3(1.05, .98, .92), vec3(.9, .88, .86), vSeed);
  // crowded and close to the canvas: the room light is cut off underneath
  float hon = max(honeyH(vP.xy), 0.), hz = hon + paintH(vP.xy);   // honey lies on the paint
  float lift = vP.z - hz;
  float gao = mix(.35, 1., smoothstep(-.2, 3.2, lift));
  vec3 nW = uToWorld * n, VW = uToWorld * V;
  float nl = max(dot(n, uL), 0.);
  // hair: light wraps around the fuzz, and grazing views pick up a soft sheen
  float wrap = max((dot(n, uL) + .35) / 1.35, 0.);
  vec3 E = shIrr(nW) * ao * gao + uKey * mix(nl, wrap, .55) * mix(.55, 1., gao);
  vec3 col = alb * E / 3.14159;
  float nv = max(dot(n, V), 0.);
  float F = fresnel(nv, .045);
  vec3 R = reflect(-VW, nW);
  col += envLod(R, roughLod(rough)) * F * ao * gao * .9;
  col += uKey * ggxSpec(n, V, uL, rough * rough) * mix(.4, 1., 1. - mr.x) * gao;
  col += alb * pow(1. - nv, 3.) * (shIrr(nW) * .5 + uKey * wrap * .25) * ao * .6;
  // feet and tarsi in the honey: seen through the film, absorbed like the rest of it
  float sub = min(hz - vP.z, hon);
  if (sub > 0.) {
    col *= exp(-SIGMA_A * sub * 1.8) * .85;
    col += uKey * ggxSpec(vec3(0, 0, 1), V, uL, .09) * .15;
  }
  gl_FragColor = vec4(col, 1.);
}`;

// translucent membrane, veins opaque-ish; ghost=1 for the motion-blurred copies
const wingFS = ENV + HONEY + LIGHT + /* glsl */`
uniform sampler2D tAlb; uniform float uGhost;
varying vec3 vP, vN; varying vec4 vT; varying vec2 vUv; varying float vSeed;
void main(){
  vec3 a = texture2D(tAlb, vUv).rgb;
  float lum = dot(a, vec3(.3, .55, .15));
  float vein = 1. - smoothstep(.28, .55, lum);
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vP), nW = uToWorld * N, VW = uToWorld * V;
  float nv = abs(dot(N, V));
  float F = fresnel(nv, .05);
  // thin-film colour in the membrane: a faint shift with angle
  vec3 film = .5 + .5 * cos(6.2832 * (nv * 1.6 + vec3(0., .33, .67)));
  vec3 spec = envLod(reflect(-VW, nW), 1.2) * F * mix(vec3(1.), film, .35) + uKey * ggxSpec(N, V, uL, .12) * .6;
  vec3 trans = (shIrr(nW) + shIrr(-nW)) * .5 / 3.14159 * vec3(.92, .88, .8) + uKey * abs(dot(N, uL)) * .02;
  float al = mix(.06, .55, vein) + F * .25;
  vec3 c = mix(trans * .9, vec3(.08, .06, .04) * trans * 6., vein) * al + spec * (1. - vein * .5);
  if (uGhost > 0.) { al *= uGhost; c *= uGhost; }
  gl_FragColor = vec4(c, al);
}`;

const blurVS = SKIN_VS + /* glsl */`
attribute vec4 aTan; attribute vec2 aWing;   // copy index, side (-1 left, +1 right)
uniform float uFW;                             // wing pose frame
uniform vec3 uPiv[2], uAx[2]; uniform vec2 uAmp; uniform float uK;
varying vec3 vP, vN; varying vec4 vT; varying vec2 vUv; varying float vSeed;
vec3 rotA(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1. - c); }
void main(){
  mat4 S = skinAt(uFW), I = instM();
  vec4 q = S * vec4(position, 1.);
  int sd = aWing.y > 0. ? 1 : 0;
  // copies spread over the stroke the way the wing spends its time: bunched at the turnarounds
  float ph = fract((aWing.x + aA.x) / uK);
  float th = uAmp[sd] * (.5 - .5 * cos(3.14159 * ph * 2.));
  vec3 pv = sd == 1 ? uPiv[1] : uPiv[0], ax = sd == 1 ? uAx[1] : uAx[0];
  q.xyz = pv + rotA(q.xyz - pv, ax, th);
  vec4 p = I * q;
  mat3 R = mat3(I) * mat3(S);
  vN = normalize(R * rotA(normal, ax, th)); vT = vec4(normalize(R * aTan.xyz), aTan.w);
  vP = p.xyz; vUv = uv; vSeed = 0.;
  gl_Position = aA.w > .5 ? projectionMatrix * modelViewMatrix * p : vec4(0., 0., -2., 1.);
}`;

const shadowVS = SKIN_VS + /* glsl */`
uniform vec3 uLs; uniform float uExt; varying float vZ;
void main(){
  vec4 p = instM() * (skinM() * vec4(position, 1.));
  vZ = max(p.z, 0.);
  vec2 s = p.xy - uLs.xy * (p.z / uLs.z);
  gl_Position = vec4(s / uExt, 0., 1.);
}`;
const shadowFS = /* glsl */`varying float vZ; void main(){ gl_FragColor = vec4(1., 0., 1. / (vZ + .5), 1.); }`;

// ------------------------------------------------------------------ loading + baking
export async function loadBees(renderer, opt) {
  const { env, keyL, keyCol, toWorld3, honeyTex, paintTex, upL, shExt, frameCam } = opt;
  const [gltf] = await Promise.all([new GLTFLoader().loadAsync('./assets/bees/source/Bee.glb'), MeshoptSimplifier.ready]);
  const sk = gltf.scene.getObjectByProperty('type', 'SkinnedMesh');
  const bones = sk.skeleton.bones, NB = bones.length;
  const clip = gltf.animations[0];
  const NF = Math.floor(clip.duration * FPS) + 1;
  const mixer = new THREE.AnimationMixer(gltf.scene); mixer.clipAction(clip).play();
  const boneTex = new Float32Array(NF * NB * 3 * 4);
  const bodyM = new Float32Array(NF * 16);
  const body = gltf.scene.getObjectByName('body_jnt3');
  const m = new THREE.Matrix4();
  const wingBones = bones.map((b) => /wing/.test(b.name));
  const tipL = bones.findIndex((b) => /^l_wing_endjnt/.test(b.name)), tipR = bones.findIndex((b) => /^r_wing_endjnt/.test(b.name));
  const rootL = bones.findIndex((b) => /^l_wingroot/.test(b.name)), rootR = bones.findIndex((b) => /^r_wingroot/.test(b.name));
  const tips = [];      // per frame: wing tips + roots (model units, relative to the body)
  for (let f = 0; f < NF; f++) {
    mixer.setTime(Math.min(f / FPS, clip.duration - 1e-4)); gltf.scene.updateMatrixWorld(true);
    for (let b = 0; b < NB; b++) {
      m.multiplyMatrices(bones[b].matrixWorld, sk.skeleton.boneInverses[b]).multiply(sk.bindMatrix);
      const e = m.elements, o = (f * NB * 3 + b * 3) * 4;
      for (let r = 0; r < 3; r++) { boneTex[o + r * 4] = e[r]; boneTex[o + r * 4 + 1] = e[r + 4]; boneTex[o + r * 4 + 2] = e[r + 8]; boneTex[o + r * 4 + 3] = e[r + 12]; }
    }
    body.matrixWorld.toArray(bodyM, f * 16);
    const inv = body.matrixWorld.clone().invert(), P = (i) => new THREE.Vector3().setFromMatrixPosition(bones[i].matrixWorld).applyMatrix4(inv);
    tips.push([P(tipL), P(tipR), P(rootL), P(rootR)]);
  }
  const tex = new THREE.DataTexture(boneTex, NB * 3, NF, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  const Bf = (f, out) => out.fromArray(bodyM, Math.max(0, Math.min(NF - 1, f)) * 16);
  const fRef = Math.round(T_REF * FPS), Bref = Bf(fRef, new THREE.Matrix4());

  // the wing stroke, measured from the hover: the two most separated tip positions per side (body frame)
  const fw0 = Math.round(T_HOVER0 * FPS), fw1 = Math.round(T_HOVER1 * FPS);
  const stroke = [0, 1].map((s) => {
    let best = 0, A = fw0, Bk = fw0;
    for (let a = fw0; a < fw0 + 8; a++) for (let b = a + 1; b < a + 8; b++) { const d = tips[a][s].distanceTo(tips[b][s]); if (d > best) { best = d; A = a; Bk = b; } }
    return { A, B: Bk };
  });
  // pose all copies from the frame of the left wing's first extreme; sweep each wing about its root toward the other extreme
  const FW = stroke[0].A;
  const bodyAt = (f) => Bf(f, new THREE.Matrix4());
  const piv = [], ax = [], amp = [];
  for (let s = 0; s < 2; s++) {
    const fa = FW; let fb = FW, dmax = 0;
    for (let f = FW + 1; f < FW + 8; f++) { const d = tips[f][s].distanceTo(tips[FW][s]); if (d > dmax) { dmax = d; fb = f; } }
    // positions in model space at frame FW (the copies are skinned at FW)
    const BA = bodyAt(fa);
    const root = tips[fa][2 + s].clone().applyMatrix4(BA);
    const ta = tips[fa][s].clone().applyMatrix4(BA), tb = tips[fb][s].clone().applyMatrix4(BA);
    const va = ta.clone().sub(root), vb = tb.clone().sub(root);
    piv.push(root); ax.push(new THREE.Vector3().crossVectors(va, vb).normalize()); amp.push(Math.max(.6, Math.min(2.1, va.angleTo(vb) * 1.1)));
  }

  // ---------------------------------------------------------------- geometry split + levels of detail
  const g = sk.geometry, P = g.attributes.position, Nn = g.attributes.normal, UV = g.attributes.uv, TA = g.attributes.tangent;
  const J = g.attributes.skinIndex, W = g.attributes.skinWeight, idx = g.index.array;
  const nv = P.count;
  const isWing = new Uint8Array(nv), side = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    let w = 0, l = 0;
    for (let k = 0; k < 4; k++) { const j = J.getComponent(i, k), ww = W.getComponent(i, k); if (wingBones[j]) { w += ww; if (/^l_/.test(bones[j].name)) l += ww; } }
    isWing[i] = w > .5 ? 1 : 0; side[i] = l > w * .5 ? -1 : 1;
  }
  const bodyIdx = [], wingIdx = [];
  for (let t = 0; t < idx.length; t += 3) { const a = idx[t], b = idx[t + 1], c = idx[t + 2]; (isWing[a] + isWing[b] + isWing[c] >= 2 ? wingIdx : bodyIdx).push(a, b, c); }
  const pos = new Float32Array(P.array.length / P.itemSize * 3); for (let i = 0; i < nv; i++) { pos[i * 3] = P.getX(i); pos[i * 3 + 1] = P.getY(i); pos[i * 3 + 2] = P.getZ(i); }
  const simplify = (ix, ratio) => {
    if (ratio >= 1) return new Uint32Array(ix);
    const src = new Uint32Array(ix);
    const target = Math.max(3, Math.floor(src.length * ratio / 3) * 3);
    return MeshoptSimplifier.simplify(src, pos, 3, target, 1, [])[0];
  };
  const build = (ix, copies = 0) => {
    const remap = new Int32Array(nv).fill(-1), list = [];
    const out = new Uint32Array(ix.length);
    for (let i = 0; i < ix.length; i++) { let r = remap[ix[i]]; if (r < 0) { r = remap[ix[i]] = list.length; list.push(ix[i]); } out[i] = r; }
    const n = list.length, C = Math.max(1, copies);
    const a = { position: new Float32Array(n * 3 * C), normal: new Float32Array(n * 3 * C), uv: new Float32Array(n * 2 * C), aTan: new Float32Array(n * 4 * C), aJ: new Float32Array(n * 4 * C), aW: new Float32Array(n * 4 * C) };
    const wg = new Float32Array(n * 2 * C);
    for (let c = 0; c < C; c++) for (let k = 0; k < n; k++) {
      const i = list[k], o = c * n + k;
      a.position.set([P.getX(i), P.getY(i), P.getZ(i)], o * 3); a.normal.set([Nn.getX(i), Nn.getY(i), Nn.getZ(i)], o * 3);
      a.uv.set([UV.getX(i), UV.getY(i)], o * 2);
      a.aTan.set(TA ? [TA.getX(i), TA.getY(i), TA.getZ(i), TA.getW(i)] : [1, 0, 0, 1], o * 4);
      for (let q = 0; q < 4; q++) { a.aJ[o * 4 + q] = J.getComponent(i, q); a.aW[o * 4 + q] = W.getComponent(i, q); }
      wg[o * 2] = c; wg[o * 2 + 1] = side[i];
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(a.position, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2)); geo.setAttribute('aTan', new THREE.BufferAttribute(a.aTan, 4));
    geo.setAttribute('aJ', new THREE.BufferAttribute(a.aJ, 4)); geo.setAttribute('aW', new THREE.BufferAttribute(a.aW, 4));
    geo.setAttribute('aWing', new THREE.BufferAttribute(wg, 2));
    const I = new Uint32Array(out.length * C); for (let c = 0; c < C; c++) for (let i = 0; i < out.length; i++) I[c * out.length + i] = out[i] + c * n;
    geo.setIndex(new THREE.BufferAttribute(I, 1));
    return geo;
  };
  const LODS = [[1, 1], [.22, .5], [.06, .15], [.018, .05]];
  const lodGeo = LODS.map(([rb, rw]) => ({ body: build(simplify(bodyIdx, rb)), wing: build(simplify(wingIdx, rw)) }));
  const blurGeo = build(simplify(wingIdx, .08), K_BLUR);
  const shadowGeo = build(simplify([...bodyIdx, ...wingIdx], .012));
  const tris = lodGeo.map((l) => [l.body.index.count / 3, l.wing.index.count / 3]);

  // ---------------------------------------------------------------- materials
  const mat0 = sk.material;
  const tAlb = mat0.map, tMR = mat0.metalnessMap || mat0.roughnessMap, tNrm = mat0.normalMap, tAO = mat0.aoMap;
  for (const t of [tAlb, tMR, tNrm, tAO]) if (t) t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const U = {
    ...env.uniforms, tBones: { value: tex }, tAlb: { value: tAlb }, tMR: { value: tMR }, tNrm: { value: tNrm }, tAO: { value: tAO || tAlb },
    uL: { value: keyL }, uKey: { value: keyCol }, uCam: { value: new THREE.Vector3() }, uToWorld: { value: toWorld3 }, tHoney: { value: honeyTex }, tPaint: { value: paintTex },
  };
  const bodyMat = (lod) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: bodyVS, fragmentShader: bodyFS, defines: lod >= 2 ? { ONE_FRAME: 1 } : {} });
  const abdB = bones.findIndex((b) => /^abdomen_jnt04/.test(b.name));
  const bindP = [rootL, rootR, tipL, tipR, abdB].map((b) => new THREE.Vector3().setFromMatrixPosition(sk.skeleton.boneInverses[b].clone().invert()));
  const foldU = { uWB: { value: new THREE.Vector4(rootL, rootR, tipL, tipR) }, uAbdB: { value: abdB }, uBindP: { value: bindP } };
  const wingMat = (lod) => new THREE.ShaderMaterial({ uniforms: { ...U, ...foldU, uGhost: { value: 0 } }, vertexShader: bodyVS, fragmentShader: wingFS, defines: lod >= 2 ? { ONE_FRAME: 1, WING: 1 } : { WING: 1 },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const blurMat = new THREE.ShaderMaterial({ uniforms: { ...U, uGhost: { value: 1.15 / K_BLUR }, uFW: { value: FW }, uPiv: { value: piv }, uAx: { value: ax }, uAmp: { value: new THREE.Vector2(amp[0], amp[1]) }, uK: { value: K_BLUR } },
    vertexShader: blurVS, fragmentShader: wingFS, defines: { ONE_FRAME: 1 },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const shU = { tBones: { value: tex }, uLs: { value: keyL }, uExt: { value: shExt } };
  const shadowMat = new THREE.ShaderMaterial({ uniforms: shU, vertexShader: shadowVS, fragmentShader: shadowFS, defines: { ONE_FRAME: 1 },
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide });

  // instance buffers: one set per draw list
  const MAXN = 7200;
  const mkInst = (geo, n = MAXN) => {
    const arr = ['aI0', 'aI1', 'aI2', 'aA'].map((k) => { const at = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); at.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(k, at); return at; });
    geo.instanceCount = 0; return arr;
  };
  const group = new THREE.Group();
  const lists = lodGeo.map((l, i) => {
    const inst = mkInst(l.body);
    for (const k of ['aI0', 'aI1', 'aI2', 'aA']) l.wing.setAttribute(k, l.body.getAttribute(k));
    const mb = new THREE.Mesh(l.body, bodyMat(i)), mw = new THREE.Mesh(l.wing, wingMat(i));
    mw.renderOrder = 20;
    for (const x of [mb, mw]) { x.frustumCulled = false; group.add(x); }
    return { inst, geos: [l.body, l.wing], n: 0 };
  });
  const blurInst = mkInst(blurGeo);
  const blurMesh = new THREE.Mesh(blurGeo, blurMat); blurMesh.frustumCulled = false; blurMesh.renderOrder = 21; group.add(blurMesh);
  const shInst = mkInst(shadowGeo);
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat); shadowMesh.frustumCulled = false; shadowMesh.layers.set(1);

  // ---------------------------------------------------------------- honey heights on the CPU (for where to land)
  const HR = 128;
  const hRT = new THREE.WebGLRenderTarget(HR, HR, { type: THREE.FloatType, depthBuffer: false });
  const hMat = new THREE.ShaderMaterial({ uniforms: { tH: { value: honeyTex }, tP: { value: paintTex } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `uniform sampler2D tH, tP; varying vec2 vUv; void main(){ float s = 0., m = 0.; for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) { vec2 q = vUv + (vec2(i, j) - 1.5) / 512.; s += texture2D(tH, q).r; m = max(m, texture2D(tP, q).r); } gl_FragColor = vec4(s / 16., m, 0., 1.); }` });
  const hQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), hMat); hQuad.frustumCulled = false;
  const hScene = new THREE.Scene(); hScene.add(hQuad); const hCam = new THREE.Camera();
  const hBuf = new Float32Array(HR * HR * 4);
  let honey = null, paint = null;
  function readHoney() {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(hRT); renderer.render(hScene, hCam); renderer.readRenderTargetPixels(hRT, 0, 0, HR, HR, hBuf); renderer.setRenderTarget(prev);
    honey = new Float32Array(HR * HR); paint = new Float32Array(HR * HR); for (let i = 0; i < HR * HR; i++) { honey[i] = Math.max(0, hBuf[i * 4]); paint[i] = Math.max(0, hBuf[i * 4 + 1]); }
  }
  const honeyAt = (x, y, F = honey) => {
    if (!F) return 0;
    const u = (x / 500 + .5) * HR - .5, v = (y / 500 + .5) * HR - .5;
    const i = Math.max(0, Math.min(HR - 2, Math.floor(u))), j = Math.max(0, Math.min(HR - 2, Math.floor(v))), fx = Math.min(1, Math.max(0, u - i)), fy = Math.min(1, Math.max(0, v - j));
    const h = (a, b) => F[b * HR + a];
    return (h(i, j) * (1 - fx) + h(i + 1, j) * fx) * (1 - fy) + (h(i, j + 1) * (1 - fx) + h(i + 1, j + 1) * fx) * fy;
  };

  const paintAt = (x, y) => honeyAt(x, y, paint);

  // ---------------------------------------------------------------- the crowd
  const bees = [];
  let planned = false;
  const nrm = new THREE.Vector3(0, 0, 1);
  const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
  const surfMatrix = (x, y, z, psi, s, out) => {
    const h = new THREE.Vector3(Math.sin(psi), Math.cos(psi), 0), X = new THREE.Vector3().crossVectors(nrm, h);
    return out.makeBasis(X, nrm, h).scale(_s.set(s, s, s)).setPosition(x, y, z);
  };
  // a flying bee's attitude: head along the horizontal heading, nose up by alpha, banked by roll
  const flightQuat = (head, alpha, roll, out) => {
    const up = upL, f = head.clone().addScaledVector(up, -head.dot(up)); if (f.lengthSq() < 1e-6) f.set(0, 0, -1); f.normalize();
    const fz = f.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(up, Math.sin(alpha));
    let uy = up.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(f, -Math.sin(alpha));
    const x = new THREE.Vector3().crossVectors(uy, fz);
    if (roll) { const c = Math.cos(roll), s = Math.sin(roll); const nx = x.clone().multiplyScalar(c).addScaledVector(uy, s); uy = uy.multiplyScalar(c).addScaledVector(x, -s); x.copy(nx); }
    return out.setFromRotationMatrix(_m2.makeBasis(x, uy, fz));
  };

  // plan: where every bee will stand (random packing of body capsules, tighter on the honey), and when.
  // Bee 0 lands on honey near spot0, two more beside it, then an exponential build-up that fills the honey first and
  // spreads out from it; late in the scene some bees leave and others keep arriving.
  function plan(p) {
    readHoney();
    const R = rng(77), E = 242, CS = 16;
    const grids = [new Map(), new Map(), new Map()], slots = [];
    const segOf = (x, y, psi) => { const hx = Math.sin(psi), hy = Math.cos(psi); return [x + hx * 5, y + hy * 5, x - hx * 6.5, y - hy * 6.5]; };
    const segD = (a, b) => {      // distance between two 2D segments
      const d = (px, py, ax, ay, bx, by) => { const vx = bx - ax, vy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy))); return Math.hypot(px - ax - vx * t, py - ay - vy * t); };
      return Math.min(d(a[0], a[1], b[0], b[1], b[2], b[3]), d(a[2], a[3], b[0], b[1], b[2], b[3]), d(b[0], b[1], a[0], a[1], a[2], a[3]), d(b[2], b[3], a[0], a[1], a[2], a[3]));
    };
    const fits = (x, y, psi, clear, L = 0) => {
      const grid = grids[L], sg = segOf(x, y, psi), cx = Math.floor(x / CS), cy = Math.floor(y / CS);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of grid.get((cx + i) * 4096 + cy + j) || []) if (segD(sg, o.seg) < Math.max(clear, o.clear)) return false;
      return true;
    };
    const add = (x, y, psi, clear, L = 0) => { const grid = grids[L], o = { x, y, psi, clear, L, seg: segOf(x, y, psi), h: honeyAt(x, y) }; const k = Math.floor(x / CS) * 4096 + Math.floor(y / CS); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(o); slots.push(o); return o; };
    const upPsi = () => (R() < .62 ? (R() + R() + R() - 1.5) * .8 : (R() - .5) * 6.28);
    const clearAt = (x, y) => { const h = honeyAt(x, y); return h > .3 ? 3.4 : h > .05 ? 3.6 : 3.8; };
    // bee 0: on honey, near the spot asked for, head up and a little turned
    let b0 = null, best = -1e9;
    for (let k = 0; k < 4000; k++) { const x = p.spot0[0] + (R() - .5) * 60, y = p.spot0[1] + (R() - .5) * 50; const h = honeyAt(x, y); const sc = Math.min(1.2, h) * 40 - Math.hypot(x - p.spot0[0], y - p.spot0[1]); if (h > .35 && sc > best) { best = sc; b0 = [x, y]; } }
    if (!b0) b0 = p.spot0.slice();
    const s0 = add(b0[0], b0[1], -.35, 5);
    // bees 1 and 2: beside it, in the same shot
    const near = [];
    for (const [ox, oy, ps] of [[17, -6, .5], [-15, 10, -.9]]) {
      let bp = null, bs = -1e9;
      for (let k = 0; k < 3000; k++) { const x = b0[0] + ox + (R() - .5) * 14, y = b0[1] + oy + (R() - .5) * 14, psi = ps + (R() - .5) * .5; if (!fits(x, y, psi, 5)) continue; const sc = Math.min(1, honeyAt(x, y)) * 10 - Math.hypot(x - b0[0] - ox, y - b0[1] - oy); if (sc > bs) { bs = sc; bp = [x, y, psi]; } }
      if (bp) near.push(add(bp[0], bp[1], bp[2], 5));
    }
    // everyone else: random sequential packing, shoulder to shoulder on the canvas...
    for (let k = 0; k < 160000 && slots.length < MAXN; k++) {
      const x = (R() * 2 - 1) * E, y = (R() * 2 - 1) * E, psi = upPsi(), c = clearAt(x, y);
      if (fits(x, y, psi, c)) add(x, y, psi, c);
    }
    // ...then a swarm's way: bees climb onto bees, a second layer over the gaps and lumpy clusters on top of that
    const lump = (x, y) => Math.sin(x * .021 + 1.3) * Math.cos(y * .017 - .4) + .6 * Math.sin((x + y) * .033 + 2.1) + .4 * Math.cos((x - y) * .047);
    for (let k = 0; k < 150000 && slots.length < MAXN - 900; k++) {
      const x = (R() * 2 - 1) * (E - 3), y = (R() * 2 - 1) * (E - 3), psi = upPsi();
      if (fits(x, y, psi, 3.7, 1)) add(x, y, psi, 3.7, 1);
    }
    for (let k = 0; k < 90000 && slots.length < MAXN; k++) {
      const x = (R() * 2 - 1) * (E - 8), y = (R() * 2 - 1) * (E - 8), psi = (R() - .5) * 6.28;
      if (lump(x, y) < -.2 - R() * .6) continue;
      if (fits(x, y, psi, 4.2, 2)) add(x, y, psi, 4.2, 2);
    }
    // arrival order: honey hot spots ignite one after another (bee 0's first) and the crowd spreads out from them
    const hmax = Math.max(...slots.map((o) => o.h), .1);
    const seeds = [{ x: s0.x, y: s0.y, c: 0 }];
    for (const o of slots.slice().sort((a, b) => b.h - a.h)) { if (seeds.length >= 7) break; if (seeds.every((q) => Math.hypot(q.x - o.x, q.y - o.y) > 110)) seeds.push({ x: o.x, y: o.y, c: 40 + seeds.length * 22 }); }
    for (const o of slots) {
      const hn = Math.min(1, o.h / (hmax * .5));
      let c = 1e9; for (const q of seeds) c = Math.min(c, q.c + Math.hypot(o.x - q.x, o.y - q.y));
      o.cost = c / (1 + 1.8 * hn) + R() * 26 + o.L * 120;
    }
    const rest = slots.filter((o) => o !== s0 && !near.includes(o)).sort((a, b) => a.cost - b.cost);
    const order = [s0, ...near, ...rest];
    // timing: 1, then 2, then exponential; the last ~10% trickle in through the final shot
    // timing: 1, then 2, then exponential until the air is as full as it gets, then a steady pour; the last few trickle in
    const N = order.length, NB = Math.floor(N * .96), t0 = p.t0;
    const touch = [t0, t0 + 4.2, t0 + 5.6];
    { const k = p.k || .42, RMAX = p.rmax || 520; let tau = 0, cnt = 3;
      while (touch.length < NB) { tau += .005; cnt += Math.min(3 * k * Math.exp(k * tau), RMAX) * .005; while (touch.length < Math.min(NB, Math.floor(cnt))) touch.push(t0 + 7.5 + tau + (R() - .5) * .4); } }
    const tEnd = touch[NB - 1];
    for (let i = NB; i < N; i++) touch.push(tEnd - 4 + R() * (p.tail + 4));
    for (let i = 0; i < N; i++) {
      const s = order[i], r = rng(1000 + i);
      const psi = s.psi;
      const scale = BEE_MM * (.94 + r() * .1);
      const zOff = s.L ? s.L * 3.1 + r() * 1.2 : 0;            // standing on the bees below
      const z = paintAt(s.x, s.y) + s.h * .78 + zOff;                              // tarsi sink a little into the honey
      const Surf = surfMatrix(s.x, s.y, z, psi, scale, new THREE.Matrix4());
      if (s.L) Surf.multiply(_m.makeRotationFromEuler(new THREE.Euler((r() - .5) * .7, 0, (r() - .5) * .8)));   // footing on backs: pitched and rolled
      const tT = touch[i];
      const tL = tT - (T_TOUCH - T_LAND) / LAND_SPEED;
      const hover = i < 3 ? .9 + r() * .5 : .35 + r() * .8;
      const tH = tL - hover;
      const dist = i < 3 ? 150 + r() * 30 : 200 + r() * 250;
      const flyT = i < 3 ? 2.4 + r() * .6 : dist / (150 + r() * 120);
      const tS = tH - flyT;
      // the pose the clip's descent starts from, and where the approach hands over to it
      const PoseL = Surf.clone().multiply(bodyAt(Math.round(T_LAND * FPS))).multiply(Bref.clone().invert());
      const posL = new THREE.Vector3(), qL = new THREE.Quaternion(); PoseL.decompose(posL, qL, _s);
      // scan point: a bit out from the canvas and to one side
      const H0 = posL.clone().add(new THREE.Vector3((r() - .5) * 30, (r() - .5) * 16, 16 + r() * 16));
      const away = () => { const a = r() * Math.PI * 2, el = .15 + r() * .9; return new THREE.Vector3(Math.cos(a) * Math.cos(el), Math.sin(a) * Math.cos(el) * .7, Math.sin(el) + .25).normalize(); };
      let S;
      if (i < 3) {
        // the first few come in from beyond the edge of the shot
        S = H0.clone().addScaledVector(p.enter[i].clone().normalize(), dist).add(new THREE.Vector3(0, (r() - .3) * 20, 8 + r() * 15));   // low, well clear of the lens
      } else S = H0.clone().addScaledVector(away(), dist);
      // a curved approach: leaves along a sideways tangent, comes in square to the canvas
      const side = new THREE.Vector3(r() - .5, r() - .5, 0).normalize().multiplyScalar(dist * (.25 + r() * .35));
      const C1 = S.clone().lerp(H0, .33).add(side), C2 = H0.clone().add(new THREE.Vector3(0, 0, dist * .3)).addScaledVector(side, -.3);
      const b = { i, zOff, Surf, PoseL, posL, qL, H0, S, C1, C2, tS, tH, tL, tT, scale, psi,
        zig: { a: 4 + r() * 9, f: 1.6 + r() * 2.2, p: r() * 6.28 }, sway: { a: 2 + r() * 4, f: 1.8 + r() * 1.5, p: r() * 6.28 },
        idleRate: .85 + r() * .3, seed: r(), q: new THREE.Quaternion(), head: new THREE.Vector3(0, 0, -1), tDep: Infinity };
      // some, fed, leave again: a take-off, then away
      if (i >= 3 && i < NB && s.L === 2 && r() < .2) {
        b.tDep = Math.max(tT + 5 + r() * 4, tEnd - 8 + r() * (p.tail + 8));
        const dd = away(), dist2 = 260 + r() * 200;
        b.dep = { dir: dd, dist: dist2, T: dist2 / (180 + r() * 120), side: new THREE.Vector3(r() - .5, r() - .5, 0).normalize().multiplyScalar(dist2 * .3) };
      }
      bees.push(b);
    }
    planned = true;
    return { n: N, first: [s0.x, s0.y], seeds, layers: [0, 1, 2].map((L) => slots.filter((o) => o.L === L).length), tEnd };
  }

  const bez = (b, u, out) => {
    const v = 1 - u;
    return out.set(0, 0, 0).addScaledVector(b.S, v * v * v).addScaledVector(b.C1, 3 * v * v * u).addScaledVector(b.C2, 3 * v * u * u).addScaledVector(b.H0, u * u * u);
  };
  // where the bee is (as a "standing frame" Pose: position + attitude) while it flies
  const _p0 = new THREE.Vector3(), _p1 = new THREE.Vector3(), _vel = new THREE.Vector3();
  function flightPose(b, t, posOut, qOut) {
    if (t < b.tH) {
      const x = (t - b.tS) / (b.tH - b.tS);
      const ease = (x) => 1 - Math.pow(1 - x, 2.2);
      const u = ease(Math.max(0, x)), u2 = ease(Math.min(1, Math.max(0, x) + .02));
      bez(b, u, posOut); bez(b, u2, _p1);
      _vel.subVectors(_p1, posOut).divideScalar(.02 * (b.tH - b.tS));
      // wavering flight: a sideways zigzag that dies out as it slows
      const sp = _vel.length();
      const lat = _v.crossVectors(_vel, upL).normalize();
      const w = Math.sin((t - b.tS) * b.zig.f * 6.28 + b.zig.p) * b.zig.a * Math.min(1, (1 - x) * 3);
      posOut.addScaledVector(lat, w);
      const latA = -Math.cos((t - b.tS) * b.zig.f * 6.28 + b.zig.p) * b.zig.a * (b.zig.f * 6.28) ** 2 * Math.min(1, (1 - x) * 3);
      if (sp > 30) b.head.copy(_vel).normalize();
      const alpha = .18 + .45 * (1 - Math.min(1, sp / 350));
      flightQuat(b.head, alpha, Math.max(-.5, Math.min(.5, latA / 6000)), qOut);
      b.q.copy(qOut); b.qFly = b.qFly || new THREE.Quaternion(); b.qFly.copy(qOut);
      return;
    }
    // hovering in front of the spot, side-stepping, settling into the clip's landing attitude
    const x = Math.min(1, (t - b.tH) / (b.tL - b.tH)), e = ss(0, 1, x);
    posOut.copy(b.H0).lerp(b.posL, e);
    const sw = Math.sin((t - b.tH) * b.sway.f * 6.28 + b.sway.p) * b.sway.a * (1 - e);
    posOut.x += sw; posOut.y += sw * .3;
    if (!b.qFly) flightQuat(b.H0.clone().sub(b.S), .3, 0, (b.qFly = new THREE.Quaternion()));
    const face = flightQuat(new THREE.Vector3(0, 0, -1), .5, 0, _q2);
    qOut.copy(b.qFly).slerp(face, ss(0, .45, x)).slerp(b.qL, ss(.25, 1, x));
  }

  // clip time -> [f0, f1, mix]
  const frames = (ct, out) => { const f = ct * FPS; const f0 = Math.floor(f); out[0] = f0; out[1] = Math.min(NF - 1, f0 + 1); out[2] = f - f0; return out; };
  const idleFrames = (u, b, out) => {
    // after settling: the two idle stretches back to back, crossfaded where they meet
    const L0 = IDLE[0][1] - T_SET, L1 = IDLE[1][1] - IDLE[1][0], XF = .45;
    let ct = u * b.idleRate;
    if (ct < L0) return frames(T_SET + ct, out);
    ct = (ct - L0) % (L1 + (IDLE[0][1] - IDLE[0][0]));
    const seg = ct < L1 ? 1 : 0, local = seg === 1 ? ct : ct - L1;
    const A = seg === 1 ? IDLE[1][0] + local : IDLE[0][0] + local;
    if (local < XF) {        // crossfade from the end of the other stretch
      const prevEnd = seg === 1 ? IDLE[0][1] : IDLE[1][1];
      out[0] = Math.min(NF - 1, Math.round(prevEnd * FPS)); out[1] = Math.round(A * FPS); out[2] = ss(0, XF, local); return out;
    }
    return frames(A, out);
  };

  const fr = [0, 0, 0], fr2 = [0, 0, 0];
  const frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();
  const camL = new THREE.Vector3(), camF = new THREE.Vector3();
  const Imat = new THREE.Matrix4(), Bm = new THREE.Matrix4(), Bm2 = new THREE.Matrix4(), Iw = new THREE.Matrix4(), BrefInvFW = new THREE.Matrix4();
  const BFWinv = bodyAt(FW).invert();
  const put = (inst, k, M, a0, a1, a2, a3) => {
    const e = M.elements, o = k * 4;
    inst[0].array[o] = e[0]; inst[0].array[o + 1] = e[4]; inst[0].array[o + 2] = e[8]; inst[0].array[o + 3] = e[12];
    inst[1].array[o] = e[1]; inst[1].array[o + 1] = e[5]; inst[1].array[o + 2] = e[9]; inst[1].array[o + 3] = e[13];
    inst[2].array[o] = e[2]; inst[2].array[o + 1] = e[6]; inst[2].array[o + 2] = e[10]; inst[2].array[o + 3] = e[14];
    inst[3].array[o] = a0; inst[3].array[o + 1] = a1; inst[3].array[o + 2] = a2; inst[3].array[o + 3] = a3;
  };
  const stats = { vis: 0, fly: 0, lod: [0, 0, 0, 0], snd: { near: 0, pan: 0, near2: 0, pan2: 0, air: 0, crowd: 0, landed: 0 } };
  const camR = new THREE.Vector3();

  let lastRead = -1e9;
  function update(t, camera, mmWorld, H) {
    if (!planned) return;
    if (t - lastRead > 2) {
      lastRead = t; readHoney();
      for (const b of bees) {
        if (t > b.tS - .1) continue;
        const e = b.Surf.elements, dz = paintAt(e[12], e[13]) + honeyAt(e[12], e[13]) * .78 + b.zOff - e[14];
        if (Math.abs(dz) < 1e-3) continue;
        e[14] += dz; b.posL.z += dz; b.H0.z += dz; b.PoseL.elements[14] += dz;
      }
    }
    camera.updateMatrixWorld();
    _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mmWorld);
    frustum.setFromProjectionMatrix(_pm);
    camL.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(_m.copy(mmWorld).invert());
    camF.set(0, 0, -1).transformDirection(camera.matrixWorld).transformDirection(_m);
    const pxK = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    for (const l of lists) l.n = 0;
    let nb = 0, ns = 0;
    stats.vis = 0; stats.fly = 0; stats.lod.fill(0);
    // what a microphone at the lens would hear: the two loudest flyers (level, left/right), the rest of the air, the crawling crowd
    camR.set(1, 0, 0).transformDirection(camera.matrixWorld).transformDirection(_m);
    const S = stats.snd; S.near = S.pan = S.near2 = S.pan2 = S.air = S.crowd = S.landed = 0;
    for (const b of bees) {
      if (t < b.tS) continue;
      let fly = 0;
      const u = t - b.tL;
      if (u < 0) {
        // flying: clip hover (its body motion cancelled), then the clip's own run-in to the descent
        let ct = T_LAND + u;
        if (ct < T_HOVER0) { const L = T_HOVER1 - T_HOVER0; ct = T_HOVER0 + ((ct - T_HOVER0) % L + L) % L; }
        frames(ct, fr);
        flightPose(b, t, _p0, _q);
        Bm.fromArray(bodyM, fr[0] * 16); Bm2.fromArray(bodyM, fr[1] * 16);
        for (let k = 0; k < 16; k++) Bm.elements[k] += (Bm2.elements[k] - Bm.elements[k]) * fr[2];
        Imat.compose(_p0, _q, _s.set(b.scale, b.scale, b.scale)).multiply(Bref).multiply(Bm.invert());
        fly = 1;
      } else if (t < b.tDep) {
        const ct = T_LAND + u * LAND_SPEED;
        if (ct < T_SET) frames(ct, fr);
        else idleFrames((ct - T_SET) / LAND_SPEED, b, fr);
        const since = u - (T_TOUCH - T_LAND) / LAND_SPEED;
        fly = since < -.03 ? 1 : -ss(.1, .6, since);
        Imat.copy(b.Surf);
      } else {
        // leaving: wings up, the clip's own take-off, then away (accelerating, turning onto its heading)
        const v = t - b.tDep, TO = (T_TO1 - T_TO0) / TO_SPEED;
        fly = 1;
        if (v < TO) {
          frames(T_TO0 + v * TO_SPEED, fr);
          if (v < .3) { const uI = (T_LAND + (b.tDep - b.tL) * LAND_SPEED - T_SET) / LAND_SPEED; idleFrames(Math.max(0, uI), b, fr2); fr[1] = fr[0]; fr[0] = fr2[0]; fr[2] = ss(0, .3, v); }
          Imat.copy(b.Surf);
        } else if (v < TO + b.dep.T) {
          const D = b.dep;
          if (!D.P0) {
            const PT = b.Surf.clone().multiply(bodyAt(Math.round(T_TO1 * FPS))).multiply(Bref.clone().invert());
            D.P0 = new THREE.Vector3(); D.q0 = new THREE.Quaternion(); PT.decompose(D.P0, D.q0, _s);
            D.C1 = D.P0.clone().add(new THREE.Vector3(0, 0, 35)).addScaledVector(upL, 20);
            D.P3 = D.P0.clone().addScaledVector(D.dir, D.dist); D.C2 = D.P0.clone().lerp(D.P3, .6).add(D.side);
          }
          const w = (v - TO) / D.T, e = (x) => Math.pow(x, 1.7);
          const bz = (x, out) => { const a = 1 - x; return out.set(0, 0, 0).addScaledVector(D.P0, a * a * a).addScaledVector(D.C1, 3 * a * a * x).addScaledVector(D.C2, 3 * a * x * x).addScaledVector(D.P3, x * x * x); };
          bz(e(w), _p0); bz(e(Math.min(1, w + .02)), _p1);
          _vel.subVectors(_p1, _p0);
          if (_vel.lengthSq() > 1e-6) b.head.copy(_vel).normalize();
          flightQuat(b.head, .25, 0, _q2);
          _q.copy(D.q0).slerp(_q2, ss(0, .35, w));
          frames(Math.min(T_TO1 + (v - TO), T_HOVER1 + 20), fr);
          Bm.fromArray(bodyM, fr[0] * 16); Bm2.fromArray(bodyM, fr[1] * 16);
          for (let k = 0; k < 16; k++) Bm.elements[k] += (Bm2.elements[k] - Bm.elements[k]) * fr[2];
          Imat.compose(_p0, _q, _s.set(b.scale, b.scale, b.scale)).multiply(Bref).multiply(Bm.invert());
        } else continue;
      }
      // sound: inverse-square with distance (mm), flight louder than crawling
      _v.setFromMatrixPosition(Imat).sub(camL);
      { const d = _v.length(), g = 1 / (1 + (d / 40) ** 2), pn = _v.dot(camR) / Math.max(d, 1);
        if (fly > .5) { S.air += g; if (g > S.near) { S.near2 = S.near; S.pan2 = S.pan; S.near = g; S.pan = pn; } else if (g > S.near2) { S.near2 = g; S.pan2 = pn; } }
        else { S.crowd += g; S.landed++; } }
      // cull + level of detail
      _sph.center.setFromMatrixPosition(Imat); _sph.radius = 9 * b.scale / BEE_MM + (fly > .5 ? 25 : 0);
      // shadows are wanted even off-screen
      if (ns < MAXN) { put(shInst, ns, Imat, fr[0], fr[1], fr[2], fly); ns++; }
      if (!frustum.intersectsSphere(_sph)) continue;
      const depth = Math.max(5, _v.subVectors(_sph.center, camL).dot(camF));
      const px = 14 * b.scale / BEE_MM * pxK / depth;
      const L = px > 260 ? 0 : px > 90 ? 1 : px > 28 ? 2 : 3;
      const li = lists[L]; put(li.inst, li.n, Imat, fr[0], fr[1], fr[2], fly); li.n++;
      stats.lod[L]++; stats.vis++;
      if (fly > .5 && nb < MAXN) {
        // the wing fan: skinned at the stroke frame, placed on the body as it is now
        Bm.fromArray(bodyM, fr[0] * 16);
        Iw.copy(Imat).multiply(Bm).multiply(BFWinv);
        put(blurInst, nb, Iw, (t * 37.3 + b.seed * 9) % 1 * K_BLUR, 0, 0, 1); nb++; stats.fly++;
      }
    }
    for (const l of lists) {
      for (const g of l.geos) g.instanceCount = l.n;
      for (const a of l.inst) { a.clearUpdateRanges(); a.addUpdateRange(0, l.n * 4); a.needsUpdate = true; }
    }
    blurGeo.instanceCount = nb; for (const a of blurInst) { a.clearUpdateRanges(); a.addUpdateRange(0, nb * 4); a.needsUpdate = true; }
    shadowGeo.instanceCount = ns; for (const a of shInst) { a.clearUpdateRanges(); a.addUpdateRange(0, ns * 4); a.needsUpdate = true; }
    U.uCam.value.copy(camL);
    group.visible = ns > 0; shadowMesh.visible = ns > 0;
  }

  function reset() { bees.length = 0; planned = false; lastRead = -1e9; for (const l of lists) for (const g of l.geos) g.instanceCount = 0; blurGeo.instanceCount = 0; shadowGeo.instanceCount = 0; }
  return { group, shadowMesh, plan, update, reset, stats, tris, honeyAt, readHoney, get planned() { return planned; }, bees, info: { NF, FW, amp, stroke, blurVerts: blurGeo.attributes.position.count / K_BLUR, shadowTris: shadowGeo.index.count / 3 } };
}
