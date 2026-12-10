// Shared GLSL. Canvas-local units are millimetres; the canvas face spans [-250, 250]^2 on z = 0.

export const NOISE = /* glsl */`
float hash11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm3(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return s / .875; }
`;

// Primed linen: plain weave, ~15 threads/cm, slubby threads that wander a little, valleys part-filled by gesso.
export const WEAVE = /* glsl */`
#define PITCH 0.66
#define WEAVE_MM 0.13
float tnoise(float id, float t){ float i = floor(t), f = fract(t); f = f * f * (3. - 2. * f); return mix(hash12(vec2(id, i)), hash12(vec2(id, i + 1.)), f); }
float thr(float f, float w){ float x = clamp(abs(f) / (.5 * w), 0., 1.); return sqrt(1. - x * x); }
float smax(float a, float b, float k){ float h = clamp(.5 + .5 * (a - b) / k, 0., 1.); return mix(b, a, h) + k * h * (1. - h); }
// raw weave, 0..~1.1
float weaveRaw(vec2 p){
  vec2 q = p / PITCH;
  q += .32 * vec2(vnoise(p * .043 + 3.1), vnoise(p * .051 + 7.7)) - .16;
  vec2 id = floor(q), f = fract(q) - .5;
  float wx = .74 + .42 * tnoise(id.x, q.y * .085) * tnoise(id.x + 71., q.y * .021);
  float wy = .74 + .42 * tnoise(id.y + 913., q.x * .085) * tnoise(id.y + 17., q.x * .019);
  float ck = mod(id.x + id.y, 2.) * 2. - 1.;
  float hw = thr(f.x, wx) * (.5 + .5 * ck * cos(f.y * 3.14159)) * wx;
  float hf = thr(f.y, wy) * (.5 - .5 * ck * cos(f.x * 3.14159)) * wy;
  // fibre: fine hairs running along whichever thread is on top
  float fib = hw > hf ? vnoise(vec2(p.x * 9., p.y * 1.3)) : vnoise(vec2(p.x * 1.3, p.y * 9.) + 40.);
  return max(hw, hf) + .07 * fib;
}
// primed surface, 0..1
float weave(vec2 p){ return smax(weaveRaw(p), .46, .16); }
// broad gesso brush marks (mm of relief)
float gessoRelief(vec2 p){
  vec2 r = mat2(.8, .6, -.6, .8) * p;
  return .016 * vnoise(vec2(r.x * .015, r.y * .22)) + .008 * vnoise(p * .05);
}
`;

// Environment: an equirect HDR pre-blurred into 7 levels, plus SH irradiance of the env with its brightest
// region (the window) pulled out into a separate key light.
export const ENV = /* glsl */`
uniform sampler2D tEnv0; uniform sampler2D tEnv1; uniform sampler2D tEnv2; uniform sampler2D tEnv3;
uniform sampler2D tEnv4; uniform sampler2D tEnv5; uniform sampler2D tEnv6;
uniform float uEnvRot;
uniform vec3 uSH[9];
vec3 envRot(vec3 d){ float c = cos(uEnvRot), s = sin(uEnvRot); return vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z); }
vec2 eqUV(vec3 d){ vec3 e = envRot(d); return vec2(atan(e.z, e.x) * .15915494 + .5, asin(clamp(e.y, -1., 1.)) * .31830989 + .5); }
vec3 envLevel(vec2 uv, int l){
  if (l <= 0) return textureLod(tEnv0, uv, 0.).rgb;
  if (l == 1) return textureLod(tEnv1, uv, 0.).rgb;
  if (l == 2) return textureLod(tEnv2, uv, 0.).rgb;
  if (l == 3) return textureLod(tEnv3, uv, 0.).rgb;
  if (l == 4) return textureLod(tEnv4, uv, 0.).rgb;
  if (l == 5) return textureLod(tEnv5, uv, 0.).rgb;
  return textureLod(tEnv6, uv, 0.).rgb;
}
vec3 envLod(vec3 d, float lod){
  vec2 uv = eqUV(d); lod = clamp(lod, 0., 6.);
  int l0 = int(floor(lod)); float f = lod - float(l0);
  vec3 a = envLevel(uv, l0);
  return f < .02 ? a : mix(a, envLevel(uv, l0 + 1), f);
}
vec3 shIrr(vec3 n){
  n = envRot(n);
  return max(vec3(0.), uSH[0] + uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x + uSH[4] * n.x * n.y + uSH[5] * n.y * n.z
    + uSH[6] * (3. * n.z * n.z - 1.) + uSH[7] * n.x * n.z + uSH[8] * (n.x * n.x - n.y * n.y));
}
float roughLod(float r){ return 6.2 * sqrt(clamp(r, 0., 1.)); }
`;

// Honey optics. Absorption per mm of path (Beer–Lambert): a 1 mm pass keeps ~93% red, 66% green, 19% blue,
// so thin films read pale gold and thick pools deep amber-red. IOR 1.49.
export const HONEY = /* glsl */`
const vec3 SIGMA_A = vec3(.045, .25, 1.25);
const float HONEY_IOR = 1.49;
float fresnel(float c, float f0){ float x = 1. - clamp(c, 0., 1.); float x2 = x * x; return f0 + (1. - f0) * x2 * x2 * x; }
// the window as a soft GGX lobe (it is also in the env, but only as a small patch)
float ggxSpec(vec3 n, vec3 v, vec3 l, float a){
  vec3 h = normalize(v + l); float nh = max(dot(n, h), 0.), nv = max(dot(n, v), 1e-3), nl = max(dot(n, l), 0.);
  float a2 = a * a, d = nh * nh * (a2 - 1.) + 1.; float D = a2 / (3.14159 * d * d);
  float k = a * .5, G = nl / (nl * (1. - k) + k) * nv / (nv * (1. - k) + k);
  return D * G / (4. * nv) * fresnel(dot(h, v), .039);
}
`;
