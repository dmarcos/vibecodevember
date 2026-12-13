// Screen-space honey (flying gobs), depth of field, bloom, tone mapping, grain.
import * as THREE from 'three';
import { ENV, HONEY } from './glsl.js?v=42';

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export class Post {
  constructor(renderer, env) {
    this.r = renderer; this.env = env;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad); this.cam = new THREE.Camera();
    const mk = (fs, u = {}, extra = {}) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: fs, depthTest: false, depthWrite: false, ...extra });

    // bilateral smoothing of the particle depth (and plain blur of thickness)
    this.blurMat = mk(/* glsl */`
      uniform sampler2D tA; uniform sampler2D tT; uniform vec2 uDir; uniform vec2 uPx; uniform float uScale; uniform float uFirst; varying vec2 vUv;
      vec2 get(vec2 uv){ vec4 a = texture2D(tA, uv); return uFirst > .5 ? vec2(a.r, texture2D(tT, uv).r) : a.rg; }
      void main(){
        vec2 c = get(vUv); float d0 = c.x;
        float tS = 0., tW = 0.;
        float rpx = d0 < 50. ? clamp(uScale / d0, 1.5, 40.) : 8.;
        float st = rpx / 7.;
        float dS = 0., dW = 0.;
        for (int i = -7; i <= 7; i++) {
          vec2 s = get(vUv + uDir * uPx * float(i) * st);
          float g = exp(-float(i * i) / 24.);
          tS += s.y * g; tW += g;
          if (d0 < 50. && s.x < 50.) { float w = g * exp(-pow((s.x - d0) / .004, 2.)); dS += s.x * w; dW += w; }
        }
        gl_FragColor = vec4(d0 < 50. ? dS / dW : d0, tS / tW, 0., 1.);
      }`, { tA: { value: null }, tT: { value: null }, uDir: { value: new THREE.Vector2() }, uPx: { value: new THREE.Vector2() }, uScale: { value: 1 }, uFirst: { value: 0 } });

    // composite the flying honey over the scene
    this.compMat = mk(ENV + HONEY + /* glsl */`
      uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tF;
      uniform vec2 uPx; uniform float uNear, uFar; uniform vec2 uTanHalf; uniform mat3 uViewToWorld; uniform vec3 uKey, uKeyV, uFill, uFillV; uniform float uDebug;
      varying vec2 vUv;
      float lin(float d){ float z = d * 2. - 1.; return 2. * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
      vec3 vpos(vec2 uv, float d){ return vec3((uv * 2. - 1.) * uTanHalf * d, -d); }
      void main(){
        vec3 sc = texture2D(tScene, vUv).rgb; float sd = lin(texture2D(tDepth, vUv).r);
        vec2 f = texture2D(tF, vUv).rg; float fd = f.x;
        if (fd > 50. || fd > sd + .0008) { gl_FragColor = vec4(sc, sd); return; }
        vec3 P = vpos(vUv, fd);
        float dr = texture2D(tF, vUv + vec2(uPx.x, 0.)).r, dl = texture2D(tF, vUv - vec2(uPx.x, 0.)).r;
        float du = texture2D(tF, vUv + vec2(0., uPx.y)).r, dd = texture2D(tF, vUv - vec2(0., uPx.y)).r;
        vec3 ddx = vpos(vUv + vec2(uPx.x, 0.), dr) - P, ddx2 = P - vpos(vUv - vec2(uPx.x, 0.), dl);
        if (dr > 50. || (dl < 50. && abs(ddx2.z) < abs(ddx.z))) ddx = ddx2;
        vec3 ddy = vpos(vUv + vec2(0., uPx.y), du) - P, ddy2 = P - vpos(vUv - vec2(0., uPx.y), dd);
        if (du > 50. || (dd < 50. && abs(ddy2.z) < abs(ddy.z))) ddy = ddy2;
        vec3 n = normalize(cross(ddx, ddy)); vec3 V = normalize(-P); if (dot(n, V) < 0.) n = -n;
        float th = f.y * .6;
        if (uDebug > .5) { gl_FragColor = vec4(n * .5 + .5, sd); return; }   // overlapping spheres double-count thickness
        float F = fresnel(dot(n, V), .039);
        vec3 refl = envLod(uViewToWorld * reflect(-V, n), .2);
        vec2 off = n.xy * (.006 + th * .0016);
        vec3 bg = texture2D(tScene, vUv - off).rgb;
        vec3 T = exp(-SIGMA_A * th * .9);
        // light scattered inside the gob, strongest when the window is behind it
        float back = pow(max(dot(-V, uKeyV), 0.), 4.);
        vec3 glow = (1. - T) * vec3(.62, .33, .06) * (shIrr(uViewToWorld * n) * .05 + uKey * (.02 + .12 * back));
        vec3 col = F * refl * 1.3 + uKey * ggxSpec(n, V, uKeyV, .085) * .55 + uFill * ggxSpec(n, V, uFillV, .22) * .45 + (1. - F) * (bg * T + glow);
        float a = smoothstep(0., .9, th);
        gl_FragColor = vec4(mix(sc, col, a), mix(sd, fd, step(.5, a)));
      }`, { ...env.uniforms, tScene: { value: null }, tDepth: { value: null }, tF: { value: null }, uPx: { value: new THREE.Vector2() },
      uNear: { value: .01 }, uFar: { value: 60 }, uTanHalf: { value: new THREE.Vector2() }, uViewToWorld: { value: new THREE.Matrix3() },
      uKey: { value: new THREE.Vector3() }, uKeyV: { value: new THREE.Vector3() }, uFill: { value: new THREE.Vector3() }, uFillV: { value: new THREE.Vector3() }, uDebug: { value: 0 } });

    // bloom chain
    this.downMat = mk(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPx; uniform float uThresh; varying vec2 vUv;
      void main(){ vec3 c = .25 * (texture2D(tSrc, vUv + uPx * vec2(-1, -1)).rgb + texture2D(tSrc, vUv + uPx * vec2(1, -1)).rgb + texture2D(tSrc, vUv + uPx * vec2(-1, 1)).rgb + texture2D(tSrc, vUv + uPx * vec2(1, 1)).rgb);
        if (uThresh > 0.) { float l = dot(c, vec3(.2126, .7152, .0722)); c *= max(l - uThresh, 0.) / max(l, 1e-4); c = min(c, vec3(40.)); }
        gl_FragColor = vec4(c, 1.); }`, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uThresh: { value: 0 } });
    this.upMat = mk(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
      void main(){ vec3 c = vec3(0.);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) c += texture2D(tSrc, vUv + uPx * vec2(i, j)).rgb * (float(2 - abs(i)) * float(2 - abs(j)) / 16.);
        gl_FragColor = vec4(c, 1.); }`, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() } },
      { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });

    // depth of field + bloom + filmic tone map + grain
    this.finalMat = mk(/* glsl */`
      uniform sampler2D tC; uniform sampler2D tBloom; uniform vec2 uPx; uniform float uFocus, uAperture, uExposure, uTime, uBloom; uniform vec3 uWB;
      varying vec2 vUv;
      float coc(float z){ return clamp(uAperture * abs(1. - uFocus / max(z, 1e-3)), 0., 22.); }
      vec3 aces(vec3 v){
        const mat3 I = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
        const mat3 O = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
        v = I * v; vec3 a = v * (v + .0245786) - .000090537, b = v * (.983729 * v + .4329510) + .238081; return clamp(O * (a / b), 0., 1.);
      }
      void main(){
        vec4 c0 = texture2D(tC, vUv);
        float r0 = coc(c0.a);
        vec3 acc = c0.rgb; float wsum = 1.;
        if (r0 > .6) {
          acc *= .5; wsum = .5;
          for (int i = 0; i < 32; i++) {
            float fr = sqrt((float(i) + .5) / 32.), a = float(i) * 2.39996;
            vec2 o = vec2(cos(a), sin(a)) * fr * r0;
            vec4 s = texture2D(tC, vUv + o * uPx);
            float rs = coc(s.a);
            float w = s.a > c0.a + .01 ? smoothstep(fr * r0 - 1., fr * r0, rs) : 1.;
            acc += s.rgb * w; wsum += w;
          }
        }
        vec3 col = acc / wsum + texture2D(tBloom, vUv).rgb * uBloom;
        col *= uExposure * uWB;
        col = aces(col);
        vec2 q = vUv - .5; col *= 1. - .32 * dot(q, q) * 1.6;
        col = pow(col, vec3(1. / 2.2));
        float n = fract(sin(dot(vUv * 1000. + fract(uTime * 7.13) * 37., vec2(12.9898, 78.233))) * 43758.5453);
        col += (n - .5) * .018;
        gl_FragColor = vec4(col, 1.);
      }`, { tC: { value: null }, tBloom: { value: null }, uPx: { value: new THREE.Vector2() }, uFocus: { value: .5 }, uAperture: { value: 0 },
      uExposure: { value: 1 }, uWB: { value: new THREE.Vector3(1, 1, 1) }, uTime: { value: 0 }, uBloom: { value: .06 } });
    this.w = 0; this.h = 0;
  }

  resize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const k of ['main', 'fd', 'ft', 'b1', 'b2', 'comp', ...(this.bl || []).map((_, i) => 'bl' + i)]) this[k]?.dispose();
    const H = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const F = { ...H, type: this.r.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType };
    const dt = new THREE.DepthTexture(w, h); dt.type = THREE.UnsignedIntType;
    this.main = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture: dt, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.fd = new THREE.WebGLRenderTarget(w, h, { ...F, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.ft = new THREE.WebGLRenderTarget(w, h, { ...H, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.b1 = new THREE.WebGLRenderTarget(w, h, { ...F, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.b2 = new THREE.WebGLRenderTarget(w, h, { ...F, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.comp = new THREE.WebGLRenderTarget(w, h, H);
    this.bl = [];
    let bw = w, bh = h;
    for (let i = 0; i < 5; i++) { bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1); this.bl.push(new THREE.WebGLRenderTarget(bw, bh, H)); }
  }

  pass(mat, target, clear = true) {
    this.quad.material = mat; this.r.setRenderTarget(target);
    if (clear) this.r.clear(); this.r.render(this.scene, this.cam);
  }
}
