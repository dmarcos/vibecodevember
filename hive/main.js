import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { NOISE, WEAVE, ENV } from './glsl.js?v=43';
import { loadEnv } from './env.js?v=43';
import { BrushSim, makeStampMesh, makeBrushMeshes, BC, BR, BN, LB, SUB_DT } from './brush.js?v=43';
import { HoneyParticles, HoneyFilm, makeParticleMeshes, PDT, D0 } from './honey.js?v=43';
import { makeBottle } from './bottle.js?v=43';
import { CANVAS_VS, CANVAS_FS, SIDE_FS } from './canvas-shader.js?v=43';
import { Post } from './post.js?v=43';
import { loadBees } from './bees.js?v=43';

const params = new URLSearchParams(location.search);
const CAPTURE = params.has('capture');
const CAM_OVR = params.get('cam') ? params.get('cam').split(',').map(Number) : null;
if (CAPTURE) {
  document.body.classList.add('capture');
  let a = +(params.get('seed') || 7) >>> 0;
  Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const loadingEl = document.getElementById('loading');
const fail = (m) => { loadingEl.classList.remove('done'); loadingEl.textContent = 'Something went wrong: ' + m; };
addEventListener('error', (e) => fail(e.message || String(e)));
addEventListener('unhandledrejection', (e) => fail((e.reason && (e.reason.message || e.reason)) + ''));

// ---------------------------------------------------------------- renderer & world
const canvasEl = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAPTURE });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.autoClear = false;
const DPR = Math.min(window.devicePixelRatio || 1, 2);

const TILT = THREE.MathUtils.degToRad(7);          // easel leans the canvas back
const scene = new THREE.Scene();
const cv = new THREE.Group(); cv.position.set(0, 1.35, 0); cv.rotation.x = -TILT; scene.add(cv);
const mm = new THREE.Group(); mm.scale.setScalar(.001); cv.add(mm);
scene.updateMatrixWorld(true);
const toWorld3 = new THREE.Matrix3().setFromMatrix4(cv.matrixWorld);
const qInv = cv.quaternion.clone().invert();
const camera = new THREE.PerspectiveCamera(30, 1, .01, 60);

loadingEl.textContent = 'Stretching the canvas';
const env = await loadEnv(renderer, './assets/artist_workshop_2k.hdr', new THREE.Vector3(-.8, 0, .6));
const keyL = env.keyDirWorld.clone().applyQuaternion(qInv).normalize();       // canvas-local
// window light pushed up against the room fill for a raking, textural look
const keyCol = env.keyCol.multiplyScalar(2.3);
env.uniforms.uSH.value.forEach((v) => v.multiplyScalar(.62));
const shAt = (n) => { const s = env.uniforms.uSH.value, c = Math.cos(env.rot), si = Math.sin(env.rot);
  const x = c * n.x - si * n.z, y = n.y, z = si * n.x + c * n.z;
  return s[0].clone().add(s[1].clone().multiplyScalar(y)).add(s[2].clone().multiplyScalar(z)).add(s[3].clone().multiplyScalar(x))
    .add(s[4].clone().multiplyScalar(x * y)).add(s[5].clone().multiplyScalar(y * z)).add(s[6].clone().multiplyScalar(3 * z * z - 1))
    .add(s[7].clone().multiplyScalar(x * z)).add(s[8].clone().multiplyScalar(x * x - y * y)); };
const nW = new THREE.Vector3(0, 0, 1).applyQuaternion(cv.quaternion);
const Ecanvas = shAt(nW).add(keyCol.clone().multiplyScalar(Math.max(0, keyL.z)));
const gessoRad = .7 * (Ecanvas.x * .2126 + Ecanvas.y * .7152 + Ecanvas.z * .0722) / Math.PI;
const EXPOSURE = .62 / gessoRad;
const lumE = Ecanvas.x * .2126 + Ecanvas.y * .7152 + Ecanvas.z * .0722;
const WB = new THREE.Vector3(lumE / Ecanvas.x * 1.05, lumE / Ecanvas.y, lumE / Ecanvas.z * .9);
const ambAvg = shAt(new THREE.Vector3(0, 1, 0)).add(shAt(new THREE.Vector3(0, -1, 0))).add(shAt(nW)).multiplyScalar(1 / 3);

// background: the studio, out of focus
{
  const m = new THREE.ShaderMaterial({ uniforms: { ...env.uniforms }, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = (modelMatrix * vec4(position, 1.)).xyz - cameraPosition; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position.z = gl_Position.w * .99999; }',
    fragmentShader: ENV + 'varying vec3 vD; void main(){ gl_FragColor = vec4(envLod(normalize(vD), 3.4), 1.); }' });
  const bg = new THREE.Mesh(new THREE.SphereGeometry(30, 48, 24), m); bg.renderOrder = -10; bg.frustumCulled = false;
  scene.add(bg);
}

// ---------------------------------------------------------------- paint
const PAINT_N = 2048;
const paintAcc = new THREE.WebGLRenderTarget(PAINT_N, PAINT_N, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
const paintN = new THREE.WebGLRenderTarget(PAINT_N, PAINT_N, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
const stamp = makeStampMesh(4096);
const stampScene = new THREE.Scene(); stampScene.add(stamp.mesh);
const quadCam = new THREE.Camera();
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false;
const quadScene = new THREE.Scene(); quadScene.add(quad);
const gradMat = new THREE.ShaderMaterial({ uniforms: { tA: { value: paintAcc.texture }, uT: { value: 1 / PAINT_N }, uDx: { value: 500 / PAINT_N } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: /* glsl */`uniform sampler2D tA; uniform float uT, uDx; varying vec2 vUv;
    float T(vec2 o){ return texture2D(tA, vUv + o * uT).r; }
    void main(){
      float c = T(vec2(0.)), l = T(vec2(-1., 0.)), r = T(vec2(1., 0.)), d = T(vec2(0., -1.)), u = T(vec2(0., 1.));
      float t = .5 * c + .125 * (l + r + d + u);
      float gx = (T(vec2(1.5, 0.)) - T(vec2(-1.5, 0.))) / (3. * uDx), gy = (T(vec2(0., 1.5)) - T(vec2(0., -1.5))) / (3. * uDx);
      gl_FragColor = vec4(t, gx, gy, 1.); }`, depthTest: false, depthWrite: false });
function clearRT(rt) { renderer.setRenderTarget(rt); renderer.setClearColor(0, 0); renderer.clear(); }
function resetPaint() { clearRT(paintAcc); clearRT(paintN); }
function applyStamps(stamps) {
  if (!stamps.length) return false;
  const bb = stamp.fill(stamps);
  renderer.setRenderTarget(paintAcc); renderer.render(stampScene, quadCam);
  const k = PAINT_N / 500;
  const x0 = Math.max(0, Math.floor((bb[0] + 250) * k)), y0 = Math.max(0, Math.floor((bb[1] + 250) * k));
  const x1 = Math.min(PAINT_N, Math.ceil((bb[2] + 250) * k)), y1 = Math.min(PAINT_N, Math.ceil((bb[3] + 250) * k));
  if (x1 <= x0 || y1 <= y0) return false;
  quad.material = gradMat;
  paintN.scissor.set(x0, y0, x1 - x0, y1 - y0); paintN.scissorTest = true;
  renderer.setRenderTarget(paintN);
  renderer.render(quadScene, quadCam);
  paintN.scissorTest = false; renderer.setRenderTarget(null);
  return true;
}

// ---------------------------------------------------------------- honey
const HN = 512;
const gLocal = new THREE.Vector3(0, -9810, 0).applyQuaternion(qInv);
if (params.has('visc')) globalThis.__VISC = +params.get('visc');
if (params.has('hs')) globalThis.__HS = +params.get('hs');
const particles = new HoneyParticles(gLocal);
const film = new HoneyFilm(renderer, HN, paintN.texture);
const pMesh = makeParticleMeshes();
const shadowRT = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
const SH_EXT = 330;

// ---------------------------------------------------------------- the canvas
const PIGMENT = new THREE.Vector3(.026, .020, .016);       // warm ivory black, wet
const GESSO = new THREE.Vector3(.70, .675, .615);
const FILL_W = new THREE.Vector3(.15, .62, .77).normalize();               // bounce card, world (re-aimed per frame from the camera rig)
const FILL_COL = keyCol.clone().multiplyScalar(.3);
const canvasU = {
  ...env.uniforms,
  tPaint: { value: paintN.texture }, tHoney: { value: film.out.texture }, tHMax: { value: film.max.texture }, tShadow: { value: shadowRT.texture },
  uCam: { value: new THREE.Vector3() }, uL: { value: keyL }, uKey: { value: keyCol }, uPigment: { value: PIGMENT }, uGesso: { value: GESSO },
  uToWorld: { value: toWorld3 }, uHoneyOn: { value: 0 }, uFillL: { value: FILL_W.clone().applyQuaternion(qInv) }, uFill: { value: FILL_COL }, uShExt: { value: SH_EXT }, uHN: { value: HN },
};
const face = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), new THREE.ShaderMaterial({ uniforms: canvasU, vertexShader: CANVAS_VS, fragmentShader: CANVAS_FS }));
mm.add(face);
{
  const sideMat = new THREE.ShaderMaterial({ uniforms: { ...env.uniforms, uL: canvasU.uL, uKey: canvasU.uKey, uGesso: canvasU.uGesso, uCam: canvasU.uCam, uToWorld: canvasU.uToWorld },
    vertexShader: 'varying vec3 vP; varying vec3 vN; void main(){ vP = (modelMatrix * vec4(position, 1.)).xyz; vN = normalMatrix * normal; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }',
    fragmentShader: SIDE_FS });
  // positions are expressed in mm-local; feed them through a parent-relative matrix
  sideMat.vertexShader = 'uniform mat4 uLocal; varying vec3 vP; varying vec3 vN; void main(){ vP = (uLocal * vec4(position, 1.)).xyz; vN = normalize(mat3(uLocal) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
  const D = 24;
  const mkSide = (w, h, pos, rot) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h)); m.position.copy(pos); m.rotation.copy(rot); mm.add(m); m.updateMatrix();
    m.material = new THREE.ShaderMaterial({ uniforms: { ...sideMat.uniforms, uLocal: { value: m.matrix.clone() } }, vertexShader: sideMat.vertexShader, fragmentShader: SIDE_FS });
  };
  mkSide(500, D, new THREE.Vector3(0, 250, -D / 2), new THREE.Euler(-Math.PI / 2, 0, 0));
  mkSide(500, D, new THREE.Vector3(0, -250, -D / 2), new THREE.Euler(Math.PI / 2, 0, 0));
  mkSide(D, 500, new THREE.Vector3(-250, 0, -D / 2), new THREE.Euler(0, -Math.PI / 2, 0));
  mkSide(D, 500, new THREE.Vector3(250, 0, -D / 2), new THREE.Euler(0, Math.PI / 2, 0));
}

// easel: unfinished oak mast, top clamp with a turned knob, bottom tray. Scanned raw oak veneer (Poly Haven, CC0), matte,
// grain run along each piece, eased edges, faint handling wear.
{
  const tl = new THREE.TextureLoader(), aniso = renderer.capabilities.getMaxAnisotropy();
  const ld = (f, srgb) => tl.loadAsync('./assets/wood/' + f).then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; });
  const [dMap, nMap, rMap] = await Promise.all([ld('oak_veneer_03_diff_2k.jpg', true), ld('oak_veneer_03_nor_gl_2k.jpg'), ld('oak_veneer_03_rough_2k.jpg')]);
  const wood = new THREE.MeshPhysicalMaterial({
    map: dMap, color: new THREE.Color(1.06, .98, .89), normalMap: nMap, normalScale: new THREE.Vector2(.6, .6), roughnessMap: rMap, roughness: 1,
    // bare, unfinished wood: dead matte, raised grain; only a faint fibre sheen at grazing angles
    sheen: .3, sheenRoughness: .8, sheenColor: new THREE.Color(.5, .45, .38),
    envMap: env.pmrem, envMapRotation: new THREE.Euler(0, env.rot, 0) });
  wood.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vOP; varying vec3 vON;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vON = normal; vWP = (modelMatrix * vec4(position, 1.)).xyz * 1000.;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWP; varying vec3 vOP; varying vec3 vON; uniform vec3 uHalf;
      float eh(vec3 p){ p = fract(p * .1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
      float en(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(mix(eh(i), eh(i + vec3(1, 0, 0)), f.x), mix(eh(i + vec3(0, 1, 0)), eh(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(eh(i + vec3(0, 0, 1)), eh(i + vec3(1, 0, 1)), f.x), mix(eh(i + vec3(0, 1, 1)), eh(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
      float efbm(vec3 p){ return .5 * en(p) + .25 * en(p * 2.03) + .125 * en(p * 4.1) + .0625 * en(p * 8.3); }
      float paintMask; float edgeDist;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        // distance to the nearest edge of the piece (mm): handled, knocked edges darken and pick up grime
        vec3 q = uHalf - abs(vOP); vec3 an = abs(vON);
        float e = an.x > .5 ? min(q.y, q.z) : an.y > .5 ? min(q.x, q.z) : min(q.x, q.y);
        edgeDist = e;
        float grime = (1. - smoothstep(0., 6., e)) * .3 + smoothstep(.5, .85, efbm(vWP * .015)) * .2;
        diffuseColor.rgb *= 1. - grime * .12;
        paintMask = 0.;
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = .8 + .17 * roughnessFactor;                                // raw wood: no finish, no gloss
      roughnessFactor = mix(roughnessFactor * .9, roughnessFactor, smoothstep(0., 6., edgeDist));   // edges burnished by handling`);
    sh.uniforms.uHalf = { get value() { return wood.userData.half; } };
  };
  // each piece gets its own material clone so uHalf can differ; the shader program itself is shared
  const R = new THREE.Vector3();
  const piece = (w, h, d, x, y, z, seed) => {
    const r = Math.min(3.5, Math.min(w, h, d) * .22);
    const g = new RoundedBoxGeometry(w, h, d, 3, r);
    // grain along the longest axis, the across-grain coordinate along the face's other axis; 1 texture = 420 mm
    const dims = [w, h, d], L = dims.indexOf(Math.max(...dims)), P = g.attributes.position, N = g.attributes.normal, uv = g.attributes.uv;
    const off = [(seed * 37.1) % 1, (seed * 71.7) % 1];
    for (let i = 0; i < P.count; i++) {
      R.fromBufferAttribute(N, i); const na = [Math.abs(R.x), Math.abs(R.y), Math.abs(R.z)], nd = na.indexOf(Math.max(...na));
      const p = [P.getX(i), P.getY(i), P.getZ(i)];
      const ax = nd === L ? [0, 1, 2].filter((k) => k !== L) : [L, [0, 1, 2].find((k) => k !== L && k !== nd)];
      uv.setXY(i, p[ax[0]] / 420 + off[0], p[ax[1]] / 420 + off[1]);
    }
    const m = wood.clone(); m.onBeforeCompile = wood.onBeforeCompile; m.customProgramCacheKey = () => 'easelwood';
    m.userData.half = new THREE.Vector3(w / 2, h / 2, d / 2);
    m.onBeforeCompile = (sh) => { wood.onBeforeCompile(sh); sh.uniforms.uHalf = { value: m.userData.half }; };
    const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); mm.add(mesh); return mesh;
  };
  piece(44, 1800, 34, 0, -380, -24 - 17 - 3, 1);              // mast
  piece(66, 48, 82, 0, 250 + 24, -14, 2);                     // top clamp block
  piece(66, 9, 5, 0, 250 - 3, 2.6, 3);                        // clamp lip over the stretcher
  piece(780, 30, 84, 0, -250 - 15, -12, 4);                   // tray
  piece(780, 12, 8, 0, -250 + 3, 26, 5);                      // tray front lip
  // turned oak knob on the clamp's threaded rod
  const prof = [[0, 0], [7, 0], [7.5, 2], [13, 4], [15, 9], [14.5, 15], [11, 19], [5, 21], [0, 21.5]].map(([r, y]) => new THREE.Vector2(r, y));
  const kg = new THREE.LatheGeometry(prof, 32); kg.rotateX(Math.PI / 2);
  { const P = kg.attributes.position, uv = kg.attributes.uv; for (let i = 0; i < P.count; i++) uv.setXY(i, P.getX(i) / 420 + .3, P.getY(i) / 420 + .1); /* planar: grain runs straight across the turned face */ }
  const km = wood.clone(); km.userData.half = new THREE.Vector3(1e3, 1e3, 1e3); km.customProgramCacheKey = () => 'easelwood';
  km.onBeforeCompile = (sh) => { wood.onBeforeCompile(sh); sh.uniforms.uHalf = { value: km.userData.half }; };
  const knob = new THREE.Mesh(kg, km); knob.position.set(0, 250 + 26, -14 + 41); mm.add(knob);
}

// ---------------------------------------------------------------- brush
const sim = new BrushSim();
const B = makeBrushMeshes(env.pmrem);
B.ferrule.material.envMapRotation = new THREE.Euler(0, env.rot, 0);
B.handle.material.envMapRotation = new THREE.Euler(0, env.rot, 0);
mm.add(B.rig, B.strands);
B.strandMat.uniforms.uL.value.copy(keyL); B.strandMat.uniforms.uKey.value.copy(keyCol); B.strandMat.uniforms.uAmb.value.copy(ambAvg);
B.strandMat.uniforms.uPaint.value.copy(PIGMENT).multiplyScalar(1.2);
// shadow casters on layer 1 (drawn only into the key-light map)
const shF = new THREE.Mesh(B.ferrule.geometry, B.rigShadowMat), shH = new THREE.Mesh(B.handle.geometry, B.rigShadowMat);
shH.position.copy(B.handle.position); B.rig.add(shF, shH);
const shS = new THREE.Mesh(B.strands.geometry, B.strandShadowMat); shS.frustumCulled = false; mm.add(shS);
const shP = pMesh.mShadow; mm.add(shP); shP.renderOrder = 5;
for (const m of [shF, shH, shS, shP]) { m.layers.set(1); m.frustumCulled = false; }
B.shadowUniforms.uLs.value.copy(keyL); B.shadowUniforms.uExt.value = SH_EXT;
pMesh.shadowMat.uniforms.uLs.value.copy(keyL); pMesh.shadowMat.uniforms.uExt.value = SH_EXT;
const shadowCam = new THREE.Camera(); shadowCam.layers.set(1);

// the honey squeeze bottle (+ its key-light shadow)
const BOT = makeBottle(env.pmrem, env.rot);
mm.add(BOT.group); BOT.group.visible = false;
// the honey inside goes through the same screen-space honey renderer as the rope and the film: its front depth and
// its chord through the bottle, so it refracts the room behind it and absorbs like the rest of the honey
BOT.honey.layers.set(2);
const botFluid = (() => {
  const vs = 'varying float vZ; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); vZ = -mv.z; gl_Position = projectionMatrix * mv; }';
  const dm = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: 'varying float vZ; void main(){ gl_FragColor = vec4(vZ, 0., 0., 1.); }' });
  // signed depths of front and back faces sum to the chord length (mm); scaled for a lighter clover honey
  const tm = new THREE.ShaderMaterial({ vertexShader: vs, side: THREE.DoubleSide,
    fragmentShader: 'varying float vZ; void main(){ gl_FragColor = vec4((gl_FrontFacing ? -1. : 1.) * vZ * 1000. * .55, 0., 0., 1.); }',
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false });
  const d = new THREE.Mesh(BOT.honey.geometry, dm), t = new THREE.Mesh(BOT.honey.geometry, tm);
  for (const m of [d, t]) { m.matrixAutoUpdate = false; m.frustumCulled = false; }
  // the label and cap sit in front of the honey: in the depth pass they win and write "no honey here"
  const om = new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(1e4, 0., 0., 1.); }' });
  const occ = BOT.occluders.map((o) => { const m = o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, om, o.count) : new THREE.Mesh(o.geometry, om);
    if (o.isInstancedMesh) m.instanceMatrix = o.instanceMatrix; m.matrixAutoUpdate = false; m.frustumCulled = false; return [o, m]; });
  return { d, t, dm, tm, occ: occ.map((x) => x[1]), sync(vis) { d.visible = t.visible = vis; d.matrix.copy(BOT.honey.matrixWorld); t.matrix.copy(BOT.honey.matrixWorld);
    for (const [o, m] of occ) { m.visible = vis; m.matrix.copy(o.matrixWorld); } } };
})();
if ('transmissionResolutionScale' in renderer) renderer.transmissionResolutionScale = .5;

// honeybees, after the pour: one, then two, then the whole crowd (see bees.js)
loadingEl.textContent = 'Waking the hive';
const upL = new THREE.Vector3(0, 1, 0).applyQuaternion(qInv);
const BEES = await loadBees(renderer, { env, keyL, keyCol, toWorld3, honeyTex: film.out.texture, paintTex: paintN.texture, upL, shExt: SH_EXT });
mm.add(BEES.group, BEES.shadowMesh);

// particles for the screen-space fluid
const fluidDepthScene = new THREE.Scene(), fluidThickScene = new THREE.Scene();
for (const [s, m] of [[fluidDepthScene, pMesh.mDepth], [fluidThickScene, pMesh.mThick]]) { m.matrixAutoUpdate = false; m.matrix.copy(mm.matrixWorld); s.add(m); }
fluidDepthScene.add(botFluid.d, ...botFluid.occ); fluidThickScene.add(botFluid.t);

// ---------------------------------------------------------------- choreography
// Pointy-top honeycomb, 72 mm sides, full bleed; painted top to bottom with zigzags + vertical joins.
const SIDE = 72, HW = Math.sqrt(3) * SIDE, RH = 1.5 * SIDE, EDGE = 246;
function clipPolyX(pts) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    let [a, b] = [pts[i], pts[i + 1]];
    if ((a[0] < -EDGE && b[0] < -EDGE) || (a[0] > EDGE && b[0] > EDGE)) continue;
    const cl = (p, q) => { if (p[0] < -EDGE) { const t = (-EDGE - p[0]) / (q[0] - p[0]); return [-EDGE, p[1] + (q[1] - p[1]) * t]; } if (p[0] > EDGE) { const t = (EDGE - p[0]) / (q[0] - p[0]); return [EDGE, p[1] + (q[1] - p[1]) * t]; } return p; };
    a = cl(a, b); b = cl(b, a);
    if (!out.length) out.push(a);
    out.push(b);
  }
  return out;
}
function zigzag(r, from, to) {
  const yc = r * RH, ox = (r & 1) ? HW / 2 : 0, pts = [];
  for (let k = -8; k <= 8; k++) { const x = ox + k * HW / 2; const odd = Math.abs(k % 2) === 1; pts.push([x, yc + (odd ? SIDE / 2 : SIDE)]); }
  return clipPolyX(pts).filter((p) => p[0] >= from - .01 && p[0] <= to + .01);
}
function verticals(r) {
  const yc = r * RH, ox = (r & 1) ? HW / 2 : 0, out = [];
  for (let k = -3; k <= 3; k++) {
    const x = ox + (k + .5) * HW; if (Math.abs(x) > 240) continue;
    const y0 = Math.min(EDGE, yc + SIDE / 2), y1 = Math.max(-EDGE, yc - SIDE / 2);
    out.push([[x, y0], [x, y1]]);
  }
  return out;
}
const STROKES = [];
const halfZ = (r) => { const z = zigzag(r, -EDGE, EDGE); const mid = z.findIndex((p) => Math.abs(p[0]) < 1); return [z.slice(0, mid + 1), z.slice(mid)]; };
const order = [['Z', 1], ['V', 2], ['V', 1], ['Z', 0], ['V', 0], ['Z', -1], ['V', -1], ['Z', -2], ['V', -2]];
for (const [k, r] of order) {
  if (k === 'Z') { const [L, R] = halfZ(r); STROKES.push({ pts: L, speed: 250, reload: true }, { pts: R, speed: 250, reload: true, join: true }); }
  else verticals(r).forEach((p, i) => STROKES.push({ pts: p, speed: 175, reload: i % 2 === 0 }));
}

const HOVER = 6;
const PALETTE = { c: [360, -120], hover: 150, d: [1, 0] };
const SEGS = [];
let T = .6;
function polyInfo(pts) { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return cum; }
let prevEnd = { c: PALETTE.c, hover: PALETTE.hover, d: [1, 0] };
SEGS.push({ type: 'park', t0: 0, t1: T });
for (const s of STROKES) {
  const cum = polyInfo(s.pts), len = cum[cum.length - 1];
  const d0 = [s.pts[1][0] - s.pts[0][0], s.pts[1][1] - s.pts[0][1]]; const l0 = Math.hypot(...d0); d0[0] /= l0; d0[1] /= l0;
  const start = { c: s.pts[0], hover: HOVER, d: d0 };
  if (s.reload) {
    const dist = Math.hypot(PALETTE.c[0] - prevEnd.c[0], PALETTE.c[1] - prevEnd.c[1]) + Math.hypot(PALETTE.c[0] - start.c[0], PALETTE.c[1] - start.c[1]);
    const dur = .55 + dist / 1400;
    if (prevEnd !== null && SEGS.length > 1) { SEGS.push({ type: 'move', t0: T, t1: T + dur * .5, a: prevEnd, b: PALETTE }); T += dur * .5; }
    SEGS.push({ type: 'reload', t0: T, t1: T + .12 }); T += .12;
    SEGS.push({ type: 'move', t0: T, t1: T + dur * .5, a: PALETTE, b: start }); T += dur * .5;
  } else {
    const dist = Math.hypot(start.c[0] - prevEnd.c[0], start.c[1] - prevEnd.c[1]);
    const dur = .16 + dist / 700;
    SEGS.push({ type: 'move', t0: T, t1: T + dur, a: prevEnd, b: start }); T += dur;
  }
  const dur = len / s.speed + .22;
  SEGS.push({ type: 'stroke', t0: T, t1: T + dur, pts: s.pts, cum, len });
  T += dur;
  const n = s.pts.length, dE = [s.pts[n - 1][0] - s.pts[n - 2][0], s.pts[n - 1][1] - s.pts[n - 2][1]]; const lE = Math.hypot(...dE);
  prevEnd = { c: [s.pts[n - 1][0] + dE[0] / lE * 4, s.pts[n - 1][1] + dE[1] / lE * 4], hover: HOVER + 4, d: [dE[0] / lE, dE[1] / lE] };
}
SEGS.push({ type: 'move', t0: T, t1: T + .9, a: prevEnd, b: { c: [420, -330], hover: 380, d: [1, 0] } }); T += .9;
const PAINT_END = T;
SEGS.push({ type: 'park', t0: T, t1: 1e9, at: { c: [420, -330], hover: 380, d: [1, 0] } });

// honey: piped from a squeeze bottle held upside down just off the upright canvas. Honey is ~4000× as viscous as
// water: over a gap shorter than its viscous length (ν²/g)^⅓ ≈ 12 mm it does not fall or spray, it extrudes as one
// slow continuous rope held up by its own viscous tension, which touches down a little behind the moving spout and
// is laid onto the canvas as a bead.
const H0 = PAINT_END + 2.2;                                   // squeezing starts (action s)
const JET = {
  n: new THREE.Vector3(-.42, -.5, -.76).normalize(),          // spout direction (bottle axis reversed)
  Q: 560,                                                     // flow rate, mm³/s (a firm, steady squeeze)
  r0: 1.5, lip: 2.05,                                         // bore radius → exit speed Q/πr² ≈ 80 mm/s; outer lip radius
  gap: 4.5, sag: 2.2,                                         // spout height off the canvas, thread sag
  path: 120,                                                  // hand speed along the path, mm/s → a fine bead of ≈ 4.7 mm² section
  footprint: .5,
};
const DROP_VOL = 60;                                         // mm³ in the hanging drop before it touches down
const PARK_B = new THREE.Vector3(420, 250, 300);
// one continuous, elegant serpentine over the whole canvas: gentle waves across, soft turns at the ends, row by row down
const DRIZZLE_PTS = (() => {
  const pts = [], rows = 6, top = 196, bot = -196, W = 196;
  for (let r = 0; r < rows; r++) {
    const y = top + (bot - top) * r / (rows - 1), dir = r % 2 ? -1 : 1;
    for (let k = 0; k <= 8; k++) {
      const u = k / 8, x = dir * (-W + 2 * W * u);
      // a gentle wave along the row, its phase drifting from row to row, and the row sloping a touch
      pts.push([x, y + 17 * Math.sin(u * Math.PI * 3 + r * 1.1) - dir * 8 * (u - .5)]);
    }
    if (r < rows - 1) { const yn = top + (bot - top) * (r + 1) / (rows - 1);   // a round turn into the next row
      pts.push([dir * (W + 26), (y + yn) / 2 + 4]); }
  }
  return pts;
})();
function splinePath(pts, step = 2) {
  const out = []; const P = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < 16; k++) {
    const t = k / 16, p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2), t2 = t * t, t3 = t2 * t;
    out.push([0, 1].map((j) => .5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
  }
  out.push(pts[pts.length - 1]);
  const cum = [0]; for (let i = 1; i < out.length; i++) cum.push(cum[i - 1] + Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]));
  return { pts: out, cum, len: cum[cum.length - 1] };
}
// hand timing along a path: slower through tight turns, with a slow irregular drift in pace (a person, not a plotter)
function timePath(path) {
  const P = path.pts, T = [0];
  for (let i = 1; i < P.length; i++) {
    const a = P[Math.max(0, i - 2)], b = P[i - 1], c = P[i];
    const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]), t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let dth = Math.abs(t2 - t1); if (dth > Math.PI) dth = 2 * Math.PI - dth;
    const ds = path.cum[i] - path.cum[i - 1], curv = dth / Math.max(ds, 1e-3), sc = path.cum[i];
    const pace = .75 + .25 * Math.sin(sc * .021 + 1.3) + .15 * Math.sin(sc * .057 + .4);
    T.push(T[i - 1] + ds / (JET.path * pace / (1 + 6 * curv)));
  }
  path.tcum = T; path.dur = T[T.length - 1];
}
function sAtTime(path, t) {
  const T = path.tcum; t = Math.max(0, Math.min(path.dur, t)); let i = 1; while (i < T.length - 1 && T[i] < t) i++;
  const f = (t - T[i - 1]) / (T[i] - T[i - 1] || 1); return path.cum[i - 1] + (path.cum[i] - path.cum[i - 1]) * f;
}
function pathAt(path, s) {
  s = Math.max(0, Math.min(path.len, s)); let i = 1; while (i < path.cum.length - 1 && path.cum[i] < s) i++;
  const f = (s - path.cum[i - 1]) / (path.cum[i] - path.cum[i - 1] || 1), a = path.pts[i - 1], b = path.pts[i];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
// the spout rides a little ahead of where the thread touches down (the rope trails), just off the canvas
function nozzleAt(path, sp, lead = 2) { const xy = pathAt(path, sp + lead); return new THREE.Vector3(xy[0], xy[1] + JET.sag, JET.gap); }
const nozzleFor = (xy) => new THREE.Vector3(xy[0], xy[1] + JET.sag, JET.gap);
// the bottle's program: approach, pour along a path, leave. Clicks append short pours.
const BOTTLE = [], DROP = .6, TAIL = .7;
function addPour(t0, pts, approach = 1.1) {
  const path = splinePath(pts); timePath(path); const dur = path.dur, last = BOTTLE.length ? BOTTLE[BOTTLE.length - 1] : null;
  const from = last ? (last.type === 'pour' ? nozzleAt(last.path, last.path.len) : last.b.clone()) : PARK_B.clone();
  if (last && last.type === 'move' && last.exit) { BOTTLE.pop(); }      // cancel a pending exit and go straight on
  const start = Math.max(t0, last ? (last.exit ? last.t0 : last.t1) + approach : t0);
  BOTTLE.push({ type: 'move', t0: start - approach, t1: start, a: from, b: nozzleAt(path, 0) });
  // squeeze profile: a drop swells at the tip and touches down (DROP s) before the hand starts moving; at the end
  // the squeeze is released, the thread thins and breaks, and the hand lifts away
  BOTTLE.push({ type: 'pour', t0: start, t1: start + dur + DROP + TAIL, path, dur });
  BOTTLE.push({ type: 'move', t0: start + dur + DROP + TAIL, t1: start + dur + DROP + TAIL + 1.3, a: nozzleAt(path, path.len), b: PARK_B.clone(), exit: true });
}
addPour(H0, DRIZZLE_PTS, 1.2);
const POUR_END = BOTTLE[1].t1;
const BEE_T0 = POUR_END + 18.5;                               // the first bee's feet touch the honey
function bottleAt(t) {
  const seg = BOTTLE.find((q) => t >= q.t0 && t < q.t1);
  if (!seg) return { P: PARK_B, flow: 0, vis: false, land: null };
  const u = (t - seg.t0) / (seg.t1 - seg.t0);
  if (seg.type === 'move') {
    const k = smooth(u), P = seg.a.clone().lerp(seg.b, k);
    P.z += Math.sin(Math.PI * u) * 25;                          // a small arc toward the camera while travelling
    return { P, flow: 0, vis: true, land: null };
  }
  const te = t - seg.t0, sp = sAtTime(seg.path, te - DROP);
  // hand pressure: ramps up, small pulses of the grip, released at the end
  const flow = smooth(Math.min(1, te / .35)) * (1 - smooth(Math.min(1, Math.max(0, (te - DROP - seg.dur) / .35))))
    * (1 + .12 * Math.sin(te * 5.3) + .06 * Math.sin(te * 11.7 + 1));
  const v = (sAtTime(seg.path, te - DROP + .05) - sAtTime(seg.path, te - DROP - .05)) / .1;
  const P = nozzleAt(seg.path, sp, 1.5 + v * .05);             // the thread trails ~50 ms of hand travel
  // after release the hand eases back off the canvas, stretching the thread until it breaks
  const lift = smooth(Math.min(1, Math.max(0, (te - DROP - seg.dur - .15) / (TAIL - .15))));
  P.z += lift * 14; P.y += lift * 4;
  return { P, flow, vis: true, land: pathAt(seg.path, sp), te, seg, lift, v };
}

const smooth = (x) => x * x * (3 - 2 * x);
function along(seg, s) {
  const { pts, cum } = seg; s = Math.max(0, Math.min(seg.len, s));
  let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
  const f = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
}
function brushPose(t) {
  let seg = SEGS[0]; for (const s of SEGS) if (t >= s.t0 && t < s.t1) { seg = s; break; }
  const u = Math.min(1, Math.max(0, (t - seg.t0) / (seg.t1 - seg.t0)));
  let c, hover, d, press = 0;
  if (seg.type === 'park') { const a = seg.at || PALETTE; c = a.c; hover = a.hover; d = a.d; }
  else if (seg.type === 'reload') { c = PALETTE.c; hover = PALETTE.hover; d = PALETTE.d; }
  else if (seg.type === 'move') {
    const k = smooth(u), a = seg.a, b = seg.b;
    c = [a.c[0] + (b.c[0] - a.c[0]) * k, a.c[1] + (b.c[1] - a.c[1]) * k];
    const dist = Math.hypot(b.c[0] - a.c[0], b.c[1] - a.c[1]);
    hover = a.hover + (b.hover - a.hover) * k + Math.min(45, dist * .25) * Math.sin(Math.PI * u);
    const a0 = Math.atan2(a.d[1], a.d[0]), a1 = Math.atan2(b.d[1], b.d[0]); let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const an = a0 + da * smooth(Math.min(1, u * 1.3)); d = [Math.cos(an), Math.sin(an)];
  } else {
    const dur = seg.t1 - seg.t0, te = t - seg.t0;
    const s = seg.len * Math.min(1, Math.max(0, (te - .07) / (dur - .2))) ;
    const sE = s + (te > dur - .13 ? (te - (dur - .13)) * 50 : 0);
    const ss = seg.len * (.15 * smooth(Math.min(1, sE / seg.len)) + .85 * Math.min(1, sE / seg.len));
    c = along(seg, ss);
    const pa = along(seg, ss - 3), pb = along(seg, ss + 3); const dl = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1;
    d = [(pb[0] - pa[0]) / dl, (pb[1] - pa[1]) / dl];
    if (sE > seg.len) { c = [c[0] + d[0] * (sE - seg.len), c[1] + d[1] * (sE - seg.len)]; c[1] = Math.max(c[1], -247.5); }   // the flick-off stops at the bottom edge, above the tray
    const down = smooth(Math.min(1, te / .08)), up = smooth(Math.min(1, Math.max(0, (dur - te) / .13)));
    press = Math.min(down, up) * (.9 + .1 * Math.sin(te * 9.1 + seg.t0));
    hover = HOVER * (1 - Math.min(down, up));
    // the hand is not a machine
    const wob = Math.sin(te * 5.3 + seg.t0 * 3) * .35 + Math.sin(te * 11.7) * .15;
    c = [c[0] - d[1] * wob, c[1] + d[0] * wob];
  }
  return { c, hover, d, press };
}
// centre of the stroke being painted, or of the next one while the brush travels / reloads
function strokeCentre(t) {
  let i = SEGS.findIndex((q) => t >= q.t0 && t < q.t1); if (i < 0) return [0, 0];
  for (; i < SEGS.length; i++) if (SEGS[i].type === 'stroke') { const P = SEGS[i].pts; let x = 0, y = 0; for (const p of P) { x += p[0]; y += p[1]; } return [x / P.length, y / P.length]; }
  return [0, 0];
}
// the thread: one closed tube from inside the bore to the canvas. Honey wets the end face of the spout out to the
// lip and necks into the rope (a concave meniscus); the rope's radius follows continuity r = √(Q/πu) as it speeds up a
// little, the grip's pulses travel down it at the flow speed, and it flares into a fillet where it joins the bead.
const ROPE_NL = 44, ROPE_NR = 18;
const ropeGeo = (() => {
  const g = new THREE.BufferGeometry(), pos = new Float32Array((ROPE_NL * ROPE_NR + 2) * 3), idx = [];
  for (let i = 0; i < ROPE_NL - 1; i++) for (let j = 0; j < ROPE_NR; j++) {
    const a = i * ROPE_NR + j, b = i * ROPE_NR + (j + 1) % ROPE_NR, c = a + ROPE_NR, d = b + ROPE_NR; idx.push(a, b, c, b, d, c);
  }
  const s0 = ROPE_NL * ROPE_NR, s1 = s0 + 1, L = (ROPE_NL - 1) * ROPE_NR;
  for (let j = 0; j < ROPE_NR; j++) { idx.push(s0, (j + 1) % ROPE_NR, j); idx.push(s1, L + j, L + (j + 1) % ROPE_NR); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); return g;
})();
const _c = [], _T = new THREE.Vector3(), _N = new THREE.Vector3(), _Bn = new THREE.Vector3(), _rq = new THREE.Vector3(), _r1 = new THREE.Vector3(), _r2 = new THREE.Vector3(), _r3 = new THREE.Vector3();
for (let i = 0; i < ROPE_NL; i++) _c.push(new THREE.Vector3());
function updateRope(t) {
  const b = bottleAt(t);
  if (!b.land || b.lift >= 1) return false;
  const tip = b.P, fl = b.flow, u0 = JET.Q / (Math.PI * JET.r0 * JET.r0);
  const dropping = b.te < DROP + .2 && threadVol < DROP_VOL;
  const land = _r3.set(b.land[0], b.land[1], 0), gapL = tip.distanceTo(land);
  // centreline: 2 rings inside the bore, then a cubic leaving along the spout axis and settling onto the canvas
  const nIn = 3, rad = new Float32Array(ROPE_NL), arc = new Float32Array(ROPE_NL);
  let dropR = 0, dropC = null;
  if (dropping) { dropR = Math.cbrt(3 * Math.max(threadVol, 2) / (4 * Math.PI)); }
  for (let i = 0; i < ROPE_NL; i++) {
    if (i < nIn) { _c[i].copy(tip).addScaledVector(JET.n, -1.6 * (1 - i / nIn)); continue; }
    const u = (i - nIn) / (ROPE_NL - 1 - nIn), v = 1 - u;
    if (dropping) {        // a drop swelling on the end face, sagging under its own weight
      const L = dropR * 2.1;
      _c[i].copy(tip).addScaledVector(JET.n, L * u); _c[i].y -= dropR * .45 * u * u;
      continue;
    }
    // leaves along the spout axis, then lies down onto the canvas coming from the spout's side (tangential touchdown)
    _r1.copy(tip).addScaledVector(JET.n, Math.min(gapL * .3, 2.5));
    _r2.copy(tip).sub(land).setZ(0).multiplyScalar(.45).add(land); _r2.z = 1.2;
    _c[i].copy(tip).multiplyScalar(v * v * v).addScaledVector(_r1, 3 * v * v * u).addScaledVector(_r2, 3 * v * u * u).addScaledVector(land, u * u * u);
  }
  arc[nIn] = 0; for (let i = nIn + 1; i < ROPE_NL; i++) arc[i] = arc[i - 1] + _c[i].distanceTo(_c[i - 1]);
  const total = arc[ROPE_NL - 1] || 1, rEnd = 2.3 + .4 * fl;
  for (let i = 0; i < ROPE_NL; i++) {
    if (i < nIn) { rad[i] = JET.r0 * .97; continue; }
    const d = arc[i], um = d / total;
    if (dropping) {        // sphere of the drop, joined to the lip by the meniscus
      const x = um * 2.1 * dropR, sph = Math.sqrt(Math.max(0, dropR * dropR - (x - dropR * 1.05) ** 2));
      rad[i] = Math.max(sph, JET.lip * Math.exp(-x / .7), JET.r0 * .9 * (x < dropR ? 1 : 0));
      if (i === ROPE_NL - 1) rad[i] = 0;
      continue;
    }
    const age = d / u0, flowAt = Math.max(0, bottleAt(t - age).flow) * (b.lift > 0 ? (1 - b.lift) ** 1.5 : 1);
    let r = Math.sqrt(JET.Q * flowAt / (Math.PI * u0 * (1 + .6 * um)));
    if (b.lift > 0) r *= 1 - .8 * Math.sin(Math.PI * Math.min(1, um * 1.4)) * b.lift;       // necking before it snaps
    // meniscus on the end face: from the lip down to the rope over about a millimetre
    r = r + (JET.lip - r) * Math.exp(-d / .55) * (fl > .05 || b.lift > 0 ? 1 : 0);
    r += (rEnd - r) * smooth(Math.max(0, (um - .7) / .3)) * (1 - b.lift);            // the fillet into the bead
    rad[i] = Math.max(r, .05);
  }
  for (let i = nIn; i < ROPE_NL; i++) {
    const flat = dropping ? 1 : 1 - .6 * smooth(Math.max(0, (arc[i] / total - .6) / .4));
    _c[i].z = Math.max(_c[i].z, rad[i] * flat * .82);
  }
  // rings, with a rotation-minimising frame
  const pos = ropeGeo.attributes.position.array;
  _T.copy(_c[1]).sub(_c[0]).normalize(); _N.set(0, 0, 1).cross(_T); if (_N.lengthSq() < 1e-6) _N.set(1, 0, 0).cross(_T); _N.normalize();
  for (let i = 0; i < ROPE_NL; i++) {
    const Tn = _rq.copy(_c[Math.min(ROPE_NL - 1, i + 1)]).sub(_c[Math.max(0, i - 1)]).normalize();
    _N.addScaledVector(Tn, -_N.dot(Tn)).normalize(); _Bn.crossVectors(Tn, _N);
    // where it settles onto the canvas the section flattens into the low bead
    const flat = dropping ? 1 : 1 - .6 * smooth(Math.max(0, (arc[i] / total - .6) / .4));
    for (let j = 0; j < ROPE_NR; j++) {
      const a = j / ROPE_NR * Math.PI * 2, ca = Math.cos(a) * rad[i], sa = Math.sin(a) * rad[i], o = (i * ROPE_NR + j) * 3;
      pos[o] = _c[i].x + _N.x * ca + _Bn.x * sa; pos[o + 1] = _c[i].y + _N.y * ca + _Bn.y * sa;
      pos[o + 2] = Math.max(-.3, _c[i].z + (_N.z * ca + _Bn.z * sa) * flat);
    }
  }
  const s0 = ROPE_NL * ROPE_NR * 3, e = _c[ROPE_NL - 1];
  pos[s0] = _c[0].x; pos[s0 + 1] = _c[0].y; pos[s0 + 2] = _c[0].z; pos[s0 + 3] = e.x; pos[s0 + 4] = e.y; pos[s0 + 5] = Math.max(-.3, e.z);
  ropeGeo.attributes.position.needsUpdate = true;
  return true;
}

// the rope uses the honey materials too, but at full honey thickness (the bottle's honey is scaled for a lighter grade)
const ropeTm = botFluid.tm.clone(); ropeTm.fragmentShader = ropeTm.fragmentShader.replace('* .55,', '* 1.,');
const ropeD = new THREE.Mesh(ropeGeo, botFluid.dm), ropeT = new THREE.Mesh(ropeGeo, ropeTm);
for (const m of [ropeD, ropeT]) { m.matrixAutoUpdate = false; m.frustumCulled = false; m.visible = false; }
fluidDepthScene.add(ropeD); fluidThickScene.add(ropeT);

// what the camera drifts toward: the stroke being painted, then wherever the honey is landing (or about to)
function followPoint(t) {
  if (t < PAINT_END) return strokeCentre(t);
  const seg = BOTTLE.find((q) => q.type === 'pour' && t < q.t1);
  if (!seg) return [0, 0];
  const xy = t < seg.t0 ? seg.path.pts[0] : pathAt(seg.path, sAtTime(seg.path, t - seg.t0 - DROP));
  const nar = innerWidth / innerHeight < 1.3;                   // square / portrait frames: keep the bottle in shot
  return [xy[0] * (nar ? .9 : .45) + (nar ? 60 : 20), xy[1] + 40];                       // frame the stream and the bottle above it; sway gently
}
// where the operator wants the lens: the bristles while painting, the next stroke while the brush travels
function focusAt(t) {
  const i = SEGS.findIndex((s) => t >= s.t0 && t < s.t1); if (i < 0) return [0, 0];
  const s = SEGS[i];
  if (s.type === 'stroke') return brushPose(t).c;
  for (let j = i + 1; j < SEGS.length; j++) if (SEGS[j].type === 'stroke') return SEGS[j].pts[0];
  return [0, 0];
}
const A0 = new THREE.Vector3(.42, -.52, .74).normalize();
const _F = new THREE.Vector3(), _a = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4(), _t = new THREE.Vector3();
let lean = new THREE.Vector2();
// near the bottom edge the painter turns the wrist so the handle points up and out, clear of the tray
const A_LOW = new THREE.Vector3(.3, .78, .55).normalize();
const lowK = (c) => smooth(Math.min(1, Math.max(0, (-150 - c[1]) / 80)));
function baseAxis(c, out) { return out.copy(A0).lerp(A_LOW, lowK(c)).normalize(); }
function poseToFrame(P, dt, ln = lean) {
  // trailing lean along the stroke; reined in at the bottom edge, where the hand works from above
  ln.lerp(new THREE.Vector2(P.d[0], P.d[1]).multiplyScalar((P.press > .05 ? .32 : .1) * (1 - .75 * lowK(P.c))), 1 - Math.exp(-dt / .12));
  baseAxis(P.c, _a).add(_t.set(ln.x, ln.y, 0)).normalize();
  _w.set(-P.d[1], P.d[0], 0);
  _F.set(P.c[0], P.c[1], 0).addScaledVector(_a, LB * (1 - .45 * P.press)).add(_t.set(0, 0, P.hover));
  return [_F, _a, _w];
}

// ---------------------------------------------------------------- keep the brush out of the easel
// Easel parts as boxes [cx, cy, cz, hx, hy, hz] in canvas mm (mast, clamp, clamp lip, knob, tray, tray lip), plus the
// canvas itself. The brush is a capsule from the bristle tip up the whole handle. Wherever a travel move would cut
// through wood, the brush is lifted away from the canvas; the lift is precomputed and smoothed so it reads as intent.
const SOLIDS = [[0, -380, -44, 22, 900, 17], [0, 274, -14, 33, 24, 41], [0, 247, 2.6, 33, 4.5, 2.5], [0, 276, 38, 15, 15, 11],
  [0, -265, -12, 390, 15, 42], [0, -247, 26, 390, 6, 4], [0, 0, -20, 250, 250, 20]];
const BRUSH_LEN = LB + 241;
function brushClearance(cx, cy, hz, a) {
  let m = 1e9;
  for (let s = LB * .5; s <= BRUSH_LEN; s += 4) {
    const px = cx + a.x * s, py = cy + a.y * s, pz = hz + a.z * s, r = s < LB + 2 ? 4 : 6.5;
    for (let k = 0; k < SOLIDS.length; k++) {
      const b = SOLIDS[k];
      if (k === 6 && s < LB + 2) continue;                         // the bristles are meant to touch the canvas
      const dx = Math.max(Math.abs(px - b[0]) - b[3], 0), dy = Math.max(Math.abs(py - b[1]) - b[4], 0), dz = Math.max(Math.abs(pz - b[2]) - b[5], 0);
      m = Math.min(m, Math.hypot(dx, dy, dz) - r + (k === 6 ? 4.5 : 0));   // the canvas face only needs a hair of clearance
    }
  }
  return m;
}
// near the tray the brush escapes up the canvas as well as outward (straight out would run it into the tray lip)
function liftDir(c) { const k = lowK(c); const l = Math.hypot(k, 1); return [k / l, 1 / l]; }
let NEED;
const LIFT_HZ = 120, LIFT = (() => {
  const n = Math.ceil((PAINT_END + 3) * LIFT_HZ), need = new Float32Array(n), ln = new THREE.Vector2(), a = new THREE.Vector3();
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const t = i / LIFT_HZ, P = brushPose(t);
    poseToFrame(P, 1 / LIFT_HZ, ln); a.copy(_a);
    if (brushClearance(P.c[0], P.c[1], P.hover, a) >= 1.5) continue;
    const [ly, lz] = liftDir(P.c);
    let lo = 0, hi = 400; for (let k = 0; k < 14; k++) { const m = .5 * (lo + hi); if (brushClearance(P.c[0], P.c[1] + ly * m, P.hover + lz * m, a) >= 1.5) hi = m; else lo = m; }
    need[i] = hi; if (P.press > .3) { bad++; (window.__badAt ||= []).push([+t.toFixed(2), P.c.map(Math.round), +hi.toFixed(1)]); }
  }
  if (bad) console.warn('brush meets the easel while painting at', bad, 'samples');
  window.__liftNeed = need; NEED = need;
  // dilate then smooth (raised cosine, ±0.25 s) so the lift starts before it is needed and never jerks
  const W = Math.round(.18 * LIFT_HZ), dil = new Float32Array(n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) m = Math.max(m, need[j]); dil[i] = m; }
  for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let j = -W; j <= W; j++) { const k = Math.min(n - 1, Math.max(0, i + j)), q = .5 + .5 * Math.cos(Math.PI * j / W); s += dil[k] * q; w += q; } out[i] = Math.max(s / w, need[i]); }
  return out;
})();
function brushPoseSafe(t) {
  const P = brushPose(t), x = t * LIFT_HZ, i = Math.min(LIFT.length - 2, Math.max(0, Math.floor(x))), f = Math.min(1, Math.max(0, x - i));
  if (t < PAINT_END + 3) {
    const need = NEED[i] * (1 - f) + NEED[i + 1] * f, eased = (LIFT[i] * (1 - f) + LIFT[i + 1] * f) * (1 - P.press) ** 2;
    const l = Math.max(need, eased), [ly, lz] = liftDir(P.c);
    P.hover += lz * l; P.c = [P.c[0], P.c[1] + ly * l];
  }
  return P;
}
window.__brushCheck = () => { let worst = 1e9, at = 0; const ln = new THREE.Vector2(), a = new THREE.Vector3();
  for (let t = 0; t < PAINT_END + 2; t += 1 / 240) { const P = brushPoseSafe(t); poseToFrame(P, 1 / 240, ln); a.copy(_a); const c = brushClearance(P.c[0], P.c[1], P.hover, a); if (c < worst) { worst = c; at = t; window.__worstP = [P, a.toArray()]; } }
  return { worst: +worst.toFixed(2), at: +at.toFixed(2), maxLift: +Math.max(...LIFT).toFixed(1) }; };

// ---------------------------------------------------------------- camera path (canvas-local mm, action time)
// Each key: [time, aim point, view direction (from aim toward lens), distance, fov, aperture, follow].
// "follow" slides the whole rig (no panning) toward the brush, so the composition stays the same while it tracks.
let CAMK;
let B0 = [-40, 18];                         // the first bee's landing spot (set by the plan)
function buildCam() {
  const P = PAINT_END, Hh = H0, PE = POUR_END;
  const V = (x, y, z) => new THREE.Vector3(x, y, z).normalize().toArray();
  const front = V(-.34, .06, 1), low = V(-.3, -.12, 1);
  const k = (t, tgt, pos, fov, ap, w = 0) => {               // from a lens position
    const d = new THREE.Vector3(...pos).sub(new THREE.Vector3(...tgt));
    return [t, tgt, d.clone().normalize().toArray(), d.length(), fov, ap, w];
  };
  CAMK = [
    // close on the bare linen where the first stroke will land; the camera rides along the first zigzag
    [0, [0, 0, 0], V(-.42, .16, 1), 250, 30, 7, 1],
    [2.6, [0, 0, 0], V(-.36, .1, 1), 275, 30, 6.5, 1],
    [5.4, [0, 0, 0], V(-.3, .06, 1), 320, 30, 6, 1],          // second half of the zigzag
    [9, [0, 0, 0], front, 560, 30, 3, .75],                   // opening up as the first cells appear
    [14, [0, 0, 0], front, 1060, 30, 1.3, .12],               // the whole canvas
    [P - 6, [0, 10, 0], low, 1060, 30, 1.25, .1],
    [P - 1, [0, 15, 0], front, 1180, 30, 1.2, 0],             // the whole hive
    k(P + .3, [10, 15, 0], [-360, -20, 1080], 31, 1.2),
    [Hh - 1.3, [0, 0, 0], front, 860, 31, 1.6, .45],          // the bottle comes in
    [Hh + .6, [0, 0, 0], front, 470, 31, 2.8, .85],            // close on the spout as the honey starts
    [Hh + 5, [0, 0, 0], front, 640, 31, 2.2, .85],             // then ride along with the drizzle
    [PE - .4, [0, 0, 0], low, 700, 31, 2.0, .85],
    [PE + 2.6, [0, 10, 0], front, 1060, 31, 1.3, .05],        // the whole hive, honey starting to run
    // then in close: a slow drift along the honey as it runs over the paint
    [PE + 8, [-40, 60, 0], V(-.3, .1, 1), 380, 30, 3.6, 0],
    [PE + 14, [B0[0] - 30, B0[1] + 8, 0], V(-.38, .06, 1), 235, 30, 5, 0],
    // the first bee comes in to the honey in this shot, then two more beside it; then the crowd and a slow pull-back
    [BEE_T0 - 2.5, [B0[0] - 6, B0[1] + 3, 0], V(-.4, .05, 1), 160, 30, 5.6, 0],
    [BEE_T0 + .5, [B0[0], B0[1] + 2, 0], V(-.42, .06, 1), 118, 30, 5.6, 0],
    [BEE_T0 + 6, [B0[0] + 2, B0[1] + 1, 0], V(-.44, .05, 1), 128, 30, 5.6, 0],
    [BEE_T0 + 11, [B0[0] + 8, B0[1] + 2, 0], V(-.42, .04, 1), 300, 30, 4.4, 0],
    [BEE_T0 + 17, [B0[0] * .5, B0[1] * .5 + 5, 0], V(-.38, .05, 1), 560, 30, 2.6, 0],
    [BEE_T0 + 24, [0, 10, 0], front, 1060, 30, 1.3, 0],
    [BEE_T0 + 40, [0, 10, 0], front, 1100, 30, 1.3, 0],
  ];
}
buildCam();
function camAt(t) {
  const K = CAMK; let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++;
  const k0 = K[Math.max(0, i - 1)], k1 = K[i], k2 = K[i + 1], k3 = K[Math.min(K.length - 1, i + 2)];
  const u = Math.min(1, Math.max(0, (t - k1[0]) / (k2[0] - k1[0])));
  const herm = (a, b, c, d, j) => {
    const m1 = (c[j] - a[j]) / Math.max(1e-3, (k2[0] - k0[0])) * (k2[0] - k1[0]);
    const m2 = (d[j] - b[j]) / Math.max(1e-3, (k3[0] - k1[0])) * (k2[0] - k1[0]);
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * b[j] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * c[j] + (u3 - u2) * m2;
  };
  const su = u * u * u * (u * (u * 6 - 15) + 10), lin = (j) => k1[j] + (k2[j] - k1[j]) * su;   // quintic: no jolt at keys
  const tgt = [0, 1, 2].map((j) => herm(k0[1], k1[1], k2[1], k3[1], j));
  const dir = new THREE.Vector3(...[0, 1, 2].map((j) => k1[2][j] + (k2[2][j] - k1[2][j]) * su)).normalize();
  // distance eases in log space so push-ins feel even
  const dist = Math.exp(Math.log(k1[3]) + (Math.log(k2[3]) - Math.log(k1[3])) * su);
  return { tgt, dir, dist, fov: lin(4), ap: lin(5), w: lin(6) };
}

// ---------------------------------------------------------------- post
const post = new Post(renderer, env);
post.compMat.uniforms.uDebug.value = params.has('ssfn') ? 1 : 0;
post.compMat.uniforms.uKey.value.copy(keyCol);

// ---------------------------------------------------------------- state & loop
let tA = 0;                     // action time
let tD = 0;                     // display time
let threadVol = 0, bottleSq = 0, slow = 1, paintDirty = false, depTotal = 0;
const stamps = [], deposits = [];
let simAccB = 0, simAccP = 0;
let userCam = { x: 0, y: 0, tx: 0, ty: 0 };
const camFollow = { x: 0, y: 90, vx: 0, vy: 0, w: .8 }; let dtFrame = 1 / 60;
let resScale = 1, perfT = 0, perfN = 0;

function reset() {
  BEES.reset(); B0 = [-40, 18]; buildCam();
  tA = 0; tD = 0; threadVol = 0; slow = 1; particles.n = 0; BOTTLE.length = 3; resetPaint(); film.clearAll(); canvasU.uHoneyOn.value = 0;
  const P = brushPoseSafe(0); const [F, a, w] = poseToFrame(P, 1); sim.setFrame(F, a, w); sim.snap(); sim.reload(1);
  lean.set(0, 0); { const c0 = strokeCentre(0); camFollow.x = c0[0]; camFollow.y = c0[1]; } camFollow.vx = 0; camFollow.vy = 0; camFollow.w = .8;
}

// playback speed (action time per display second): eases between rates so nothing on screen lurches
function speedAt(t) {
  const ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  return 1 + 1.6 * ss(4.4, 7.5, t) - 1 * ss(PAINT_END - 6.5, PAINT_END - 3, t) - .6 * ss(PAINT_END - 2, PAINT_END + .5, t);
}

function step(dtD) {
  tD += dtD; dtFrame = dtD;
  const flying = particles.flying;
  const target = 1;
  slow += (target - slow) * (1 - Math.exp(-dtD / (target < slow ? .12 : .5)));
  const dtA = dtD * speedAt(tA) * slow;
  const t0 = tA; tA += dtA;

  // brush
  stamps.length = 0;
  simAccB += dtA;
  const nb = Math.floor(simAccB / SUB_DT); simAccB -= nb * SUB_DT;
  for (let i = 0; i < Math.min(nb, 80); i++) {
    const tt = t0 + (i + 1) * SUB_DT;
    const P = brushPoseSafe(tt);
    const seg = SEGS.find((s) => tt >= s.t0 && tt < s.t1);
    if (seg && seg.type === 'reload') sim.reload(1);
    const [F, a, w] = poseToFrame(P, SUB_DT);
    sim.setFrame(F, a, w);
    sim.step(stamps);
  }
  if (applyStamps(stamps)) paintDirty = true;
  if (paintDirty && (tA > PAINT_END || stamps.length === 0)) { film.updateSubstrate(); paintDirty = false; }

  // the extruded rope: volume leaves the spout at Q·flow and is laid down where the thread touches the canvas
  deposits.length = 0;
  {
    const n = Math.max(1, Math.ceil(dtA / .004));
    for (let i = 0; i < n; i++) {
      const tt = t0 + (i + .5) / n * dtA, Bt = bottleAt(tt);
      if (!Bt.land) { threadVol = 0; continue; }
      const dV = JET.Q * Bt.flow * dtA / n;
      // the first honey swells a drop at the tip until it touches the canvas
      if (threadVol < DROP_VOL && Bt.te < DROP + .2) { threadVol += dV; continue; }
      if (Bt.lift >= 1) { if (threadVol > 0) { deposits.push(Bt.land[0], Bt.land[1], threadVol * .7, JET.footprint); threadVol = 0; } continue; }
      if (threadVol > DROP_VOL * .3) { const r = Math.min(threadVol - DROP_VOL * .3, dV * 3); threadVol -= r; deposits.push(Bt.land[0], Bt.land[1], r, JET.footprint); }
      if (Bt.lift > 0) { threadVol = Math.max(0, threadVol - dV); continue; }
      deposits.push(Bt.land[0], Bt.land[1], dV, JET.footprint);
    }
  }
  if (deposits.length) { film.addDeposits(deposits); canvasU.uHoneyOn.value = 1; for (let i = 2; i < deposits.length; i += 4) depTotal += deposits[i]; }
  film.step(dtA, Math.cos(TILT), Math.sin(TILT));
}

// pointer: after the painting, click to have the bottle squeeze a little swirl there (and a touch of parallax)
const ray = new THREE.Raycaster();
canvasEl.addEventListener('pointermove', (e) => { userCam.tx = (e.clientX / innerWidth - .5); userCam.ty = (e.clientY / innerHeight - .5); });
canvasEl.addEventListener('pointerdown', (e) => {
  if (tA < POUR_END) return;
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const o = mm.worldToLocal(ray.ray.origin.clone()), d = mm.worldToLocal(ray.ray.origin.clone().add(ray.ray.direction)).sub(o).normalize();
  if (d.z >= 0) return;
  const hit = o.addScaledVector(d, -o.z / d.z);
  if (Math.abs(hit.x) > 225 || Math.abs(hit.y) > 225) return;
  const r = 18 + Math.random() * 14, ph = Math.random() * 6.28, pts = [];
  for (let k = 0; k <= 10; k++) { const a = ph + k / 10 * 7.5; pts.push([hit.x - 45 + k * 9 + Math.cos(a) * r * .5, hit.y + Math.sin(a) * r * .4]); }
  addPour(tA + .9, pts.map(([x, y]) => [Math.max(-232, Math.min(232, x)), Math.max(-232, Math.min(232, y))]), .9);
});
document.getElementById('replayBtn').addEventListener('click', () => reset());

// ---------------------------------------------------------------- render
const _v = new THREE.Vector3(), _q = new THREE.Vector3();
function render() {
  const W = Math.max(2, Math.floor(innerWidth * DPR * resScale)), H = Math.max(2, Math.floor(innerHeight * DPR * resScale));
  if (canvasEl.width !== Math.floor(innerWidth * DPR) || canvasEl.height !== Math.floor(innerHeight * DPR)) { renderer.setPixelRatio(DPR); renderer.setSize(innerWidth, innerHeight, false); }
  post.resize(W, H);

  // camera
  const C = camAt(tA);
  // the operator slides the rig to keep the brush in frame; the aim sits a little along the handle so the
  // bristles, ferrule and handle all read
  {
    // the aim drifts toward the middle of the stroke being painted (or the next one), through a critically damped
    // spring: no velocity jumps when the brush finishes a stroke or goes off to reload
    const want = followPoint(tA), w0 = 1.8, dt = Math.min(dtFrame, .05);
    for (const k of ['x', 'y']) {
      const tgtK = want[k === 'x' ? 0 : 1];
      camFollow['v' + k] += (w0 * w0 * (tgtK - camFollow[k]) - 2 * w0 * camFollow['v' + k]) * dt;
      camFollow[k] += camFollow['v' + k] * dt;
    }
    const w = C.w;
    C.tgt = [C.tgt[0] + camFollow.x * w, C.tgt[1] + camFollow.y * w, C.tgt[2]];
    C.pos = [0, 1, 2].map((j) => C.tgt[j] + C.dir.getComponent(j) * C.dist);
  }
  if (CAM_OVR) { C.pos = CAM_OVR.slice(0, 3); C.tgt = CAM_OVR.slice(3, 6); C.fov = CAM_OVR[6]; C.ap = CAM_OVR[7] ?? C.ap; }
  userCam.x += (userCam.tx - userCam.x) * .04; userCam.y += (userCam.ty - userCam.y) * .04;
  const dist = Math.hypot(C.pos[0] - C.tgt[0], C.pos[1] - C.tgt[1], C.pos[2] - C.tgt[2]);
  const pos = new THREE.Vector3(...C.pos).add(new THREE.Vector3(userCam.x * -.06 * dist, userCam.y * .04 * dist, 0));
  pos.x += Math.sin(tD * .31) * .004 * dist; pos.y += Math.sin(tD * .23 + 1) * .003 * dist;
  camera.position.copy(mm.localToWorld(pos.clone()));
  camera.up.set(0, 1, 0);
  camera.lookAt(mm.localToWorld(new THREE.Vector3(...C.tgt)));
  const aspect = W / H;
  camera.aspect = aspect;
  camera.fov = aspect >= 1 ? C.fov : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(C.fov) / 2) / aspect));
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  const camL = mm.worldToLocal(camera.position.clone());
  canvasU.uCam.value.copy(camL);
  // the bounce card rides just above the lens, so every gently curved top catches a soft sheen
  {  // a large soft source at the camera's mirror angle: flat wet surfaces pick up a broad sheen
    const toCam = camera.position.clone().sub(mm.localToWorld(new THREE.Vector3(...C.tgt))).normalize();
    FILL_W.copy(nW).multiplyScalar(2 * nW.dot(toCam)).sub(toCam).add(new THREE.Vector3(0, .3, 0)).normalize();
  }
  canvasU.uFillL.value.copy(FILL_W).applyQuaternion(qInv);

  // brush meshes from the sim
  const { F, a, w, t } = sim;
  // once the brush has been set down after the last stroke, take it (and its shadow) out of the scene
  B.rig.visible = B.strands.visible = shS.visible = tA < PAINT_END + 1.5;
  {
    const b = bottleAt(tA);
    BOT.group.visible = b.vis;
    if (b.vis) {
      BOT.pose(b.P, JET.n.clone().negate(), mm.worldToLocal(camera.position.clone()).sub(b.P).normalize());
      bottleSq += ((b.flow > 0 ? .5 + .5 * b.flow : 0) - bottleSq) * (1 - Math.exp(-dtFrame / .12));
      BOT.squeeze(bottleSq);
    }
  }
  _m.makeBasis(w, a, t); B.rig.matrix.copy(_m).setPosition(F); B.rig.matrixAutoUpdate = false; B.rig.matrixWorldNeedsUpdate = true;
  for (let i = 0; i < BC * BR * BN; i++) B.nodes[i].set(sim.x[i * 3], sim.x[i * 3 + 1], sim.x[i * 3 + 2]);
  B.strandMat.uniforms.uCamL.value.copy(camL);
  B.strandMat.uniforms.uWet.value = Math.min(1, .25 + sim.loadFrac() * 1.1);
  scene.updateMatrixWorld();
  // the bees' landing plan reads the honey as it lies a few seconds after the pour, and the camera is re-aimed at bee 0
  if (!BEES.planned && tA > BEE_T0 - 16.2) {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const r = BEES.plan({ t0: BEE_T0, spot0: B0, build: 17, tail: 16, enter: [V(1, .25, .15), V(.6, .9, .1), V(-1, .3, .15)] });
    B0 = r.first; buildCam(); console.log('bees planned', r.n, r.first.map((v) => +v.toFixed(1)));
  }
  BEES.update(tA, camera, mm.matrixWorld, H);
  B.shadowUniforms.uToLocal.value.copy(mm.matrixWorld).invert();

  // key-light map: brush (max) + flying honey (additive thickness)
  const ropeOn = updateRope(tA); ropeD.visible = ropeT.visible = ropeOn; ropeD.matrix.copy(mm.matrixWorld); ropeT.matrix.copy(mm.matrixWorld);
  pMesh.fill(particles);
  renderer.setRenderTarget(shadowRT); renderer.setClearColor(0, 0); renderer.clear();
  renderer.render(scene, shadowCam);

  // main pass
  renderer.setRenderTarget(post.main); renderer.setClearColor(0, 1); renderer.clear();
  renderer.render(scene, camera);

  // flying honey (screen-space fluid)
  botFluid.sync(BOT.group.visible);
  const hasP = particles.n > 0 || ropeOn || BOT.group.visible;
  if (hasP) {
    pMesh.mDepth.matrix.copy(mm.matrixWorld); pMesh.mThick.matrix.copy(mm.matrixWorld);
    renderer.setRenderTarget(post.fd); renderer.setClearColor(new THREE.Color(1e4, 0, 0), 1); renderer.clear(); renderer.render(fluidDepthScene, camera);
    renderer.setRenderTarget(post.ft); renderer.setClearColor(0, 0); renderer.clear(); renderer.render(fluidThickScene, camera);
    const bm = post.blurMat.uniforms; bm.uPx.value.set(1 / W, 1 / H);
    bm.uScale.value = .0007 * H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    bm.tA.value = post.fd.texture; bm.tT.value = post.ft.texture; bm.uFirst.value = 1; bm.uDir.value.set(1, 0); post.pass(post.blurMat, post.b1);
    bm.tA.value = post.b1.texture; bm.uFirst.value = 0; bm.uDir.value.set(0, 1); post.pass(post.blurMat, post.b2);
    bm.tA.value = post.b2.texture; bm.uDir.value.set(1, 0); post.pass(post.blurMat, post.b1);
    bm.tA.value = post.b1.texture; bm.uDir.value.set(0, 1); post.pass(post.blurMat, post.b2);
    bm.tA.value = post.b2.texture; bm.uDir.value.set(1, 0); post.pass(post.blurMat, post.b1);
    bm.tA.value = post.b1.texture; bm.uDir.value.set(0, 1); post.pass(post.blurMat, post.b2);
  } else { renderer.setRenderTarget(post.b2); renderer.setClearColor(new THREE.Color(1e4, 0, 0), 1); renderer.clear(); }
  renderer.setClearColor(0, 1);
  const cm = post.compMat.uniforms;
  cm.tScene.value = post.main.texture; cm.tDepth.value = post.main.depthTexture; cm.tF.value = post.b2.texture;
  cm.uPx.value.set(1 / W, 1 / H); cm.uNear.value = camera.near; cm.uFar.value = camera.far;
  const th = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2); cm.uTanHalf.value.set(th * camera.aspect, th);
  cm.uViewToWorld.value.setFromMatrix4(camera.matrixWorld);
  cm.uKeyV.value.copy(env.keyDirWorld).transformDirection(camera.matrixWorldInverse);
  cm.uFillV.value.copy(FILL_W).transformDirection(camera.matrixWorldInverse); cm.uFill.value.copy(FILL_COL);
  post.pass(post.compMat, post.comp);

  // bloom
  const dm = post.downMat.uniforms;
  let src = post.comp.texture, sw = W, sh = H;
  for (let i = 0; i < post.bl.length; i++) {
    dm.tSrc.value = src; dm.uPx.value.set(.5 / sw, .5 / sh); dm.uThresh.value = i === 0 ? 1.4 / EXPOSURE : 0;
    post.pass(post.downMat, post.bl[i]); src = post.bl[i].texture; sw = post.bl[i].width; sh = post.bl[i].height;
  }
  const um = post.upMat.uniforms;
  for (let i = post.bl.length - 1; i > 0; i--) { um.tSrc.value = post.bl[i].texture; um.uPx.value.set(1 / post.bl[i].width, 1 / post.bl[i].height); post.pass(post.upMat, post.bl[i - 1], false); }

  const fm = post.finalMat.uniforms;
  fm.tC.value = post.comp.texture; fm.tBloom.value = post.bl[0].texture; fm.uPx.value.set(1 / W, 1 / H);
  fm.uFocus.value = camera.position.distanceTo(mm.localToWorld(new THREE.Vector3(...C.tgt)));
  fm.uAperture.value = C.ap * H / 1080; fm.uExposure.value = EXPOSURE; fm.uWB.value.copy(WB); fm.uTime.value = tD;
  renderer.setRenderTarget(null); renderer.setViewport(0, 0, canvasEl.width / renderer.getPixelRatio(), canvasEl.height / renderer.getPixelRatio());   // three scales by the pixel ratio itself
  post.quad.material = post.finalMat; renderer.render(post.scene, post.cam);
}

reset();
loadingEl.classList.add('done');

if (!CAPTURE) {
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    step(dt);
    render();
    // adaptive resolution to hold frame rate
    perfT += dt; perfN++;
    if (perfN >= 45) {
      const avg = perfT / perfN; perfT = 0; perfN = 0;
      if (avg > 1 / 50 && resScale > .55) resScale = Math.max(.55, resScale - .1);
      else if (avg < 1 / 58 && resScale < 1) resScale = Math.min(1, resScale + .05);
    }
    if (tA > PAINT_END + 2 && !document.body.classList.contains('play')) document.body.classList.add('play');
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__info = () => ({ tA: +tA.toFixed(2), res: resScale, n: particles.n, hmax: film.hmax });
} else {
  // &jump=T: start at action time T with nothing simulated before it (look development only)
  const JUMP = params.has('jump') ? +params.get('jump') : 0;
  window.__frame = (i) => { if (JUMP && tA < JUMP) { tA = JUMP; tD = JUMP; } step(1 / 30); render(); return tD; };
  window.__info = () => ({ tA: +tA.toFixed(2), res: resScale, n: particles.n, key: keyCol.toArray().map(v=>+v.toFixed(3)), keyL: keyL.toArray().map(v=>+v.toFixed(3)), keyW: env.keyDirWorld.toArray().map(v=>+v.toFixed(3)), sh0: env.uniforms.uSH.value[0].toArray().map(v=>+v.toFixed(3)), shN: shAt(nW).toArray().map(v=>+v.toFixed(3)), EXPOSURE: +EXPOSURE.toFixed(3), load: +sim.loadFrac().toFixed(3) });
}
window.__shadowStats = () => { const b = new Uint16Array(1024 * 1024 * 4); renderer.readRenderTargetPixels(shadowRT, 0, 0, 1024, 1024, b);
  let r = 0, g = 0, mb = 0; for (let i = 0; i < b.length; i += 4) { const R = THREE.DataUtils.fromHalfFloat(b[i]); if (R > .5) r++; if (THREE.DataUtils.fromHalfFloat(b[i + 1]) > .01) g++; mb = Math.max(mb, THREE.DataUtils.fromHalfFloat(b[i + 2])); } return { r, g, mb }; };
window.__shadowImg = (ch = 0) => { const b = new Uint16Array(1024 * 1024 * 4); renderer.readRenderTargetPixels(shadowRT, 0, 0, 1024, 1024, b);
  const o = []; for (let y = 255; y >= 0; y--) for (let x = 0; x < 256; x++) o.push(Math.min(255, Math.round(THREE.DataUtils.fromHalfFloat(b[((y * 4) * 1024 + x * 4) * 4 + ch]) * 255))); return o; };
window.__nanStats = () => { const N = HN, out = {}; for (const [k, rt] of [['hA', film.hA], ['cur', film.cur], ['src', film.src], ['b', film.bRT]]) { const b = new Float32Array(N * N * 4);
  try { renderer.readRenderTargetPixels(rt, 0, 0, N, N, b); } catch (e) { out[k] = 'err'; continue; } let nan = 0, inf = 0, mx = 0; for (let i = 0; i < b.length; i += 4) { if (Number.isNaN(b[i])) nan++; else if (!isFinite(b[i])) inf++; else mx = Math.max(mx, Math.abs(b[i])); } out[k] = [nan, inf, +mx.toExponential(2)]; } return out; };
window.__filmStats = () => { const N = HN, b = new Float32Array(N * N * 4); renderer.readRenderTargetPixels(film.hA, 0, 0, N, N, b);
  let sum = 0, mx = 0, area = 0; for (let i = 0; i < b.length; i += 4) { sum += b[i]; mx = Math.max(mx, b[i]); if (b[i] > .05) area++; }
  const dA = (500 / N) ** 2; return { vol: +(sum * dA).toFixed(0), max: +mx.toFixed(2), area: +(area * dA).toFixed(0), dep: +depTotal.toFixed(0), n: particles.n }; };
window.__cam = () => camera.position.toArray();
window.__dbg = { get tA() { return tA; }, set tA(v) { tA = v; }, step, render, sim, particles, film, PAINT_END, H0, bottleAt, BOTTLE, BEES, BEE_T0, POUR_END, get POUR_START() { return BOTTLE.find((q) => q.type === 'pour')?.t0; }, get B0() { return B0; } };
