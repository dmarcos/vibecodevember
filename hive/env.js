// Loads the studio HDRI, splits it into SH ambient + a key light (the window), and pre-blurs it into 7 levels.
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const BLUR_FS = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uSrcSize; varying vec2 vUv;
void main(){
  float lat = (vUv.y - .5) * 3.14159265;
  float sx = 1. / max(cos(lat), .08);                    // equirect texels shrink toward the poles
  vec3 s = vec3(0.); float ws = 0.;
  for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
    float w = exp(-.5 * float(i * i + j * j) / 2.6);
    vec2 o = vec2(float(i) * min(sx, 24.), float(j)) / uSrcSize;
    vec2 uv = vUv + o; uv.y = clamp(uv.y, .5 / uSrcSize.y, 1. - .5 / uSrcSize.y);
    s += w * texture2D(tSrc, uv).rgb; ws += w;
  }
  gl_FragColor = vec4(s / ws, 1.);
}`;

export async function loadEnv(renderer, url, wantKeyDirWorld) {
  const tex = await new RGBELoader().setDataType(THREE.FloatType).loadAsync(url);
  const { width: W, height: H, data } = tex.image;

  // ---- SH projection with the window pulled out as a directional key
  let meanL = 0, wsum = 0;
  const lum = (i) => .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
  for (let j = 0; j < H; j += 2) {
    const lat = (.5 - (j + .5) / H) * Math.PI, cw = Math.cos(lat);
    for (let i = 0; i < W; i += 2) { meanL += lum((j * W + i) * 4) * cw; wsum += cw; }
  }
  meanL /= wsum;
  const T = meanL * 5.0;                                   // radiance above this belongs to the key
  const sh = new Float32Array(27), key = [0, 0, 0], kdir = [0, 0, 0];
  const dOm = (2 * Math.PI / W) * (Math.PI / H);
  for (let j = 0; j < H; j++) {
    const lat = (.5 - (j + .5) / H) * Math.PI, cl = Math.cos(lat), y = Math.sin(lat), om = dOm * cl;
    for (let i = 0; i < W; i++) {
      const phi = ((i + .5) / W - .5) * 2 * Math.PI, x = cl * Math.cos(phi), z = cl * Math.sin(phi);
      const o = (j * W + i) * 4; let r = data[o], g = data[o + 1], b = data[o + 2];
      const L = .2126 * r + .7152 * g + .0722 * b;
      if (L > T) {
        const k = (L - T) / L;
        key[0] += r * k * om; key[1] += g * k * om; key[2] += b * k * om;
        const e = (L - T) * om; kdir[0] += x * e; kdir[1] += y * e; kdir[2] += z * e;
        r *= 1 - k; g *= 1 - k; b *= 1 - k;
      }
      const Y = [.282095, .488603 * y, .488603 * z, .488603 * x, 1.092548 * x * y, 1.092548 * y * z, .315392 * (3 * z * z - 1), 1.092548 * x * z, .546274 * (x * x - y * y)];
      for (let c = 0; c < 9; c++) { const w = Y[c] * om; sh[c * 3] += r * w; sh[c * 3 + 1] += g * w; sh[c * 3 + 2] += b * w; }
    }
  }
  const A = [Math.PI, 2 * Math.PI / 3, 2 * Math.PI / 3, 2 * Math.PI / 3, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4];
  const K = [.282095, .488603, .488603, .488603, 1.092548, 1.092548, .315392, 1.092548, .546274];
  const shU = [];
  for (let c = 0; c < 9; c++) shU.push(new THREE.Vector3(sh[c * 3] * A[c] * K[c], sh[c * 3 + 1] * A[c] * K[c], sh[c * 3 + 2] * A[c] * K[c]));
  const kd = new THREE.Vector3(...kdir).normalize();
  // the key's spread over the two windows loses a little to cosine; keep 85%
  const keyCol = new THREE.Vector3(...key).multiplyScalar(.85);

  // rotate the env about Y so the window lands where we want it in the world
  const azEnv = Math.atan2(kd.z, kd.x), azWant = Math.atan2(wantKeyDirWorld.z, wantKeyDirWorld.x);
  const rot = azEnv - azWant;
  // world-space key direction = env key direction rotated back
  const c = Math.cos(-rot), s = Math.sin(-rot);
  const keyDirWorld = new THREE.Vector3(c * kd.x - s * kd.z, kd.y, s * kd.x + c * kd.z).normalize();

  // ---- GPU levels
  const half = new Uint16Array(W * H * 4);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i], 60000));
  const L0 = new THREE.DataTexture(half, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  L0.flipY = true; L0.wrapS = THREE.RepeatWrapping; L0.wrapT = THREE.ClampToEdgeWrapping;
  L0.minFilter = L0.magFilter = THREE.LinearFilter; L0.generateMipmaps = false; L0.needsUpdate = true;

  const levels = [L0], rts = [];
  const mat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, uSrcSize: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: BLUR_FS, depthTest: false, depthWrite: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(quad); const cam = new THREE.Camera();
  let w = W, h = H, src = L0;
  for (let l = 1; l <= 6; l++) {
    w >>= 1; h >>= 1;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    mat.uniforms.tSrc.value = src; mat.uniforms.uSrcSize.value.set(src.image.width, src.image.height);
    renderer.setRenderTarget(rt); renderer.render(sc, cam);
    levels.push(rt.texture); rts.push(rt); src = rt.texture;
  }
  renderer.setRenderTarget(null);
  mat.dispose();

  // PMREM for the stock three.js materials (brush handle, ferrule, easel)
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer);
  const pmrem = pm.fromEquirectangular(tex).texture; pm.dispose();

  const uniforms = { uEnvRot: { value: rot }, uSH: { value: shU } };
  levels.forEach((t, i) => (uniforms['tEnv' + i] = { value: t }));
  return { uniforms, keyDirWorld, keyCol, rot, pmrem, meanL };
}
