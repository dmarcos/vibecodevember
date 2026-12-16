// The canvas face: primed linen, wet oil paint, and honey on top (ray-marched height field, refraction,
// Beer–Lambert absorption, amber light transmission and caustic focusing onto the ground beneath).
import { NOISE, WEAVE, ENV, HONEY } from './glsl.js?v=43';

export const CANVAS_VS = /* glsl */`
varying vec3 vP;
void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

export const CANVAS_FS = NOISE + WEAVE + ENV + HONEY + /* glsl */`
uniform sampler2D tPaint;   // t (mm), dt/dx, dt/dy
uniform sampler2D tHoney;   // h (mm), dS/dx, dS/dy, ∇²S
uniform sampler2D tHMax;    // coarse local max of h
uniform sampler2D tShadow;  // projected along the key: opaque cover, honey thickness (mm), 1/(height+.5)
uniform vec3 uCam, uL, uKey, uPigment, uGesso, uFillL, uFill;
uniform mat3 uToWorld;
uniform float uHoneyOn, uShExt, uHN;
varying vec3 vP;

vec2 toUV(vec2 p){ return p * .002 + .5; }
float honeyH(vec2 p){ return texture2D(tHoney, toUV(p)).r; }

vec4 cubicW(float v){ vec4 n = vec4(1., 2., 3., 4.) - v; vec4 s = n * n * n;
  float x = s.x, y = s.y - 4. * s.x, z = s.z - 4. * s.y + 6. * s.x; return vec4(x, y, z, 6. - x - y - z) / 6.; }
vec4 bicubic(sampler2D t, vec2 uv, float res){
  uv = uv * res - .5; vec2 f = fract(uv); uv -= f;
  vec4 xc = cubicW(f.x), yc = cubicW(f.y);
  vec4 c = uv.xxyy + vec2(-.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 o = (c + vec4(xc.yw, yc.yw) / s) / res;
  vec4 s0 = texture2D(t, o.xz), s1 = texture2D(t, o.yz), s2 = texture2D(t, o.xw), s3 = texture2D(t, o.yw);
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}

// what fraction (and colour) of the key light reaches canvas point p
vec3 keyVis(vec2 p, float hm){
  vec2 su = p / (2. * uShExt) + .5;
  const float TEX = 2. * 330. / 1024.;                              // mm per shadow-map texel
  // blocker search: mean 1/(height) over the covered part of a ~10 mm neighbourhood
  vec4 bs = textureLod(tShadow, su, 4.);
  float hb = bs.r > .002 ? max(bs.r / max(bs.b, 1e-4) - .5, 0.) : 0.;
  // the window is a big source: the penumbra grows ~0.14 mm per mm of height above the canvas
  float pen = max(hb * .14, .4);
  // eight taps on a ring one mip finer than the penumbra (four taps at the coarse mip showed its texels as steps)
  float lod = clamp(log2(pen / TEX) - 1., 0., 6.);
  float occ = 0.;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * .785398 + .39, rr = k % 2 == 0 ? .55 : .3;
    occ += textureLod(tShadow, su + vec2(cos(a), sin(a)) * rr * pen / (2. * uShExt), lod).r;
  }
  occ *= .125;
  float hth = textureLod(tShadow, su, 2.6).g;          // flying honey: a soft amber shadow
  vec3 T = vec3(1. - min(occ, 1.) * .97) * exp(-SIGMA_A * hth * .5);
  if (hm > .02) {
    vec3 u = -refract(-uL, vec3(0., 0., 1.), 1. / HONEY_IOR);       // up toward the light, inside honey
    float top = hm + .5, dz = top / 5., len = 0., lapE = 0.;
    for (int i = 0; i < 5; i++) {
      float z = (float(i) + .5) * dz;
      vec4 hd = texture2D(tHoney, toUV(p + u.xy * (z / u.z)));
      if (z < hd.r) { len += dz / u.z; lapE = hd.a; }
    }
    // a honey dome is a lens: convex tops focus the light into a bright amber caustic below
    float focus = len > 0. ? clamp(1. - 1.5 * lapE * len, .35, 2.8) : 1.;
    T *= exp(-SIGMA_A * len) * focus;
  }
  return T;
}

vec3 shadeCanvas(vec2 p, vec3 V, float fwmm, float hm, float under, vec3 ambAtt){
  vec4 pt = texture2D(tPaint, toUV(p));
  float t = max(pt.r, 0.);
  float amp = 1. - smoothstep(.28, .8, fwmm / PITCH);
  float hide = smoothstep(0., .2, t);
  vec2 g = pt.gb;
  float w0 = .6;
  if (amp > .01) {
    const float e = .11;
    w0 = weave(p);
    float wx = weave(p + vec2(e, 0.)), wy = weave(p + vec2(0., e));
    g += vec2(wx - w0, wy - w0) / e * WEAVE_MM * amp * (1. - .85 * hide);
  }
  float g0 = gessoRelief(p);
  g += vec2(gessoRelief(p + vec2(1.5, 0.)) - g0, gessoRelief(p + vec2(0., 1.5)) - g0) / 1.5 * (1. - hide);
  vec3 n = normalize(vec3(-g, 1.));
  float ws = 1.;
  if (amp > .01) {
    float hl = weave(p + uL.xy / max(uL.z, .25) * .2);
    ws = 1. - amp * (1. - hide) * clamp((hl - w0) * 1.5, 0., .6);
  }
  float cav = mix(.94, .82 + .2 * w0, amp) ;
  vec3 gesso = uGesso * mix(1., cav, 1. - hide)
             * (.975 + .04 * vnoise(vec2(p.x * .35, p.y * .007)) + .03 * vnoise(vec2(p.x * .007, p.y * .35)) + .015 * vnoise(p * .02));
  float cover = 1. - exp(-t * 18.);
  vec3 alb = mix(gesso, uPigment, cover);
  vec3 nW = normalize(uToWorld * n);
  vec3 vis = keyVis(p, hm);
  vec3 E = shIrr(nW) * ambAtt + uKey * max(dot(n, uL), 0.) * vis * ws;
  vec3 col = alb * E / 3.14159;
  if (under < .5) {
    float wet = smoothstep(.01, .09, t);
    float rough = mix(.62, .24, wet);
    vec3 R = reflect(V, n);
    col += uFill * ggxSpec(n, -V, uFillL, mix(.55, .35, wet)) * wet * .15;
    float F = fresnel(dot(n, -V), .04) * mix(.6, 1., wet);
    float occl = mix(.7, 1., dot(vis, vec3(.33)));
    col += F * envLod(uToWorld * R, roughLod(rough)) * occl * .8;
  }
  return col;
}

vec3 shadeHoney(vec3 X, vec3 V, float fwmm, float hm, vec4 hd){
  float h = max(hd.r, 0.);
  vec3 n = normalize(vec3(-hd.gb, 1.));
  float F = fresnel(dot(n, -V), .039);
  vec3 refl = envLod(uToWorld * reflect(V, n), .15);
  vec3 Tr = refract(V, n, 1. / HONEY_IOR);
  float d = h / max(-Tr.z, .3);
  vec2 q = X.xy + Tr.xy * d;
  float hq = honeyH(q);
  vec3 base = shadeCanvas(q, Tr, fwmm, hm, 1., exp(-SIGMA_A * hq * 1.7));
  vec3 Tv = exp(-SIGMA_A * d);
  // honey is not optically perfect: a little in-scatter makes thick pools glow from within
  vec3 glow = (1. - Tv) * vec3(.62, .34, .07) * (shIrr(uToWorld * n) * .045 + uKey * .025 * max(dot(n, uL), 0.));
  vec2 su = (X.xy + uL.xy / uL.z * X.z) / (2. * uShExt) + .5;
  float spec = ggxSpec(n, -V, uL, .085) * (1. - min(textureLod(tShadow, su, 3.).r, 1.) * .97);
  // a big white bounce card above the camera: broad sheen that shows the shape of every dome
  float fill = ggxSpec(n, -V, uFillL, .22);
  float edge = smoothstep(.02, .25, h);
  return F * refl * 1.3 + (uKey * spec * .55 + uFill * fill * .45) * edge + (1. - F) * (Tv * base * .97 + glow);
}

void main(){
  vec3 V = normalize(vP - uCam);
  float fwmm = length(fwidth(vP.xy));
  float hm = uHoneyOn > .5 ? texture2D(tHMax, toUV(vP.xy)).r : 0.;
  vec3 col;
  if (hm > .03) {
    vec2 r = V.xy / -V.z;                     // horizontal drift per mm of descent
    float top = hm + .6, zPrev = top, zHit = 0.;
    float ns = clamp(ceil(top / .3), 8., 28.);           // ~0.3 mm steps, then bisection
    for (int i = 1; i <= 28; i++) {
      if (float(i) > ns) break;
      float z = top * (1. - float(i) / ns);
      vec2 xy = vP.xy - r * z;
      if (z <= honeyH(xy) + (z < 1.6 ? texture2D(tPaint, toUV(xy)).r : 0.)) {
        float a = z, b = zPrev;
        for (int k = 0; k < 6; k++) { float m = .5 * (a + b); vec2 xm = vP.xy - r * m; if (m <= honeyH(xm) + texture2D(tPaint, toUV(xm)).r) a = m; else b = m; }
        zHit = .5 * (a + b); break;
      }
      zPrev = z;
    }
    vec3 X = vec3(vP.xy - r * zHit, zHit);
    vec4 hdx = bicubic(tHoney, toUV(X.xy), uHN); float hx = hdx.r;
    float mh = smoothstep(.012, .12, hx);
    if (mh >= 1.) col = shadeHoney(X, V, fwmm, hm, hdx);
    else {
      vec3 cc = shadeCanvas(X.xy, V, fwmm, hm, 0., vec3(1.));
      col = mh > 0. ? mix(cc, shadeHoney(X, V, fwmm, hm, hdx), mh) : cc;
    }
  } else col = shadeCanvas(vP.xy, V, fwmm, hm, 0., vec3(1.));
  gl_FragColor = vec4(col, 1.);
}`;

// the four wrapped edges of the canvas (no paint, no honey)
export const SIDE_FS = NOISE + WEAVE + ENV + HONEY + /* glsl */`
uniform vec3 uL, uKey, uGesso, uCam; uniform mat3 uToWorld; varying vec3 vP; varying vec3 vN;
void main(){
  vec3 N = normalize(vN);
  vec2 p = abs(N.y) > .5 ? vP.xz : vP.yz;
  float e = .12, w0 = weave(p);
  float fw = length(fwidth(p)), amp = 1. - smoothstep(.28, .8, fw / PITCH);
  vec2 g = vec2(weave(p + vec2(e, 0.)) - w0, weave(p + vec2(0., e)) - w0) / e * WEAVE_MM * amp;
  vec3 T1 = abs(N.y) > .5 ? vec3(1, 0, 0) : vec3(0, 1, 0), T2 = vec3(0, 0, 1);
  vec3 n = normalize(N - T1 * g.x - T2 * g.y);
  // canvas tension pulls into soft ripples near the corners
  float corner = smoothstep(200., 250., abs(abs(N.y) > .5 ? vP.x : vP.y));
  n = normalize(n + (T1 * .25 * sin(vP.z * .5 + p.x * .2)) * corner);
  vec3 alb = uGesso * mix(.94, .82 + .2 * w0, amp) * .97;
  vec3 E = shIrr(normalize(uToWorld * n)) + uKey * max(dot(n, uL), 0.);
  vec3 V = normalize(vP - uCam);
  vec3 col = alb * E / 3.14159 + fresnel(dot(n, -V), .04) * envLod(uToWorld * reflect(V, n), 4.6) * .5;
  gl_FragColor = vec4(col, 1.);
}`;
