// Entry, descent and landing: the cinematic prologue that delivers the scout drone, in the spirit of JPL's "7 Minutes of Terror".
// Cruise stage separation, atmospheric entry under a glowing heat shield, supersonic parachute, heat shield separation,
// terrain-relative navigation, backshell separation and powered descent, then a sky crane lowers the scout over the wash,
// cuts it loose and flies away. The scout's own camera takes over from there (index.html).
//
// High-altitude shots are drawn in two layers: a background scene in kilometres (Mars from the Viking colour mosaic, its
// atmosphere, Jezero from orbit) and a foreground scene in metres around the vehicle. The last shots use the main 3D landscape.

import { createPlanet } from './planet.js?v=5';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
export const EDL_P = 66; // seconds of prologue

export function createEDL(ctx) {
  const { THREE, renderer, mainScene, camera, rtScene, quadCam, quadGeo, marsTex, hgt, noise3, SUN_DIR, startPose, sun } = ctx;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
  // HDR targets where the GPU can render to them (some mobile GPUs cannot): otherwise plain 8-bit
  const HDR_T = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const table = rows => x => { if (x <= rows[0][0]) return rows[0][1]; for (let i = 0; i < rows.length - 1; i++) { const [x0, y0] = rows[i], [x1, y1] = rows[i + 1]; if (x <= x1) return lerp(y0, y1, (x - x0) / (x1 - x0)); } return rows[rows.length - 1][1]; };
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  // ---------------------------------------------------------------- mission clock, altitude and speed (real EDL timings, compressed)
  const missionAt = table([[0, -610], [8, -12], [9, 0], [22, 150], [26, 232], [27, 240], [33, 258], [39, 285], [45, 355], [46, 360], [51, 385], [60, 405], [64, 412], [66, 414]]);
  const altAt = table([[-610, 640], [-12, 132], [0, 125], [80, 45], [150, 24], [232, 12], [240, 11], [258, 9.2], [285, 6.5], [355, 2.2], [360, 2.05], [385, 0.6], [400, 0.021], [414, 0.003]]);
  const kmhAt = table([[-610, 15200], [0, 19500], [80, 16000], [150, 6000], [240, 1550], [258, 560], [285, 320], [355, 290], [360, 280], [385, 110], [400, 2.7], [414, 0]]);
  const downAt = table([[-610, 2600], [0, 600], [80, 230], [150, 110], [232, 30], [240, 22], [258, 12], [285, 7], [355, 1.0], [360, 0.8], [400, 0]]);
  const EVENTS = [
    [0.6, 7.2, 'CRUISE STAGE SEPARATION', 'E − 10 min · the entry vehicle is on its own'],
    [8.6, 12.6, 'ATMOSPHERIC ENTRY', '125 km · 19,500 km/h'],
    [12.8, 16, 'PEAK HEATING', 'heat shield ≈ 1,300 °C · 10 g deceleration'],
    [16.2, 21.5, 'GUIDED ENTRY', 'bank reversals steer toward Jezero crater'],
    [22.6, 25.8, 'BALANCE MASSES JETTISONED', 'straightening up for the parachute'],
    [27, 32.6, 'PARACHUTE DEPLOY', 'Mach 1.7 · 11 km · 21.5 m disk-gap-band'],
    [33.8, 38.6, 'HEAT SHIELD SEPARATION', 'radar and cameras see the ground'],
    [39.4, 44.6, 'TERRAIN-RELATIVE NAVIGATION', 'landing site locked · Jezero delta front'],
    [45.6, 50.6, 'BACKSHELL SEPARATION', 'powered descent · 2.1 km'],
    [51.2, 53.9, 'SKY CRANE', 'hovering 21 m over the delta · ARES-7 scout underneath'],
    [54, 56.4, 'SCOUT RELEASE', 'free fall · arms unfold · rotors spin up'],
    [56.6, 59.6, 'AUTONOMOUS FLIGHT', 'scout catches itself and flies on its own'],
    [59.8, 64.2, 'DESCENT STAGE FLYAWAY', 'full throttle, away from the scout'],
  ];
  const PHASES = [['CRUISE', 0], ['ENTRY', 8.6], ['PARACHUTE', 27], ['HEAT SHIELD', 33.8], ['TRN', 39.4], ['POWERED', 45.6], ['SKY CRANE', 51.2], ['SCOUT', 60]];

  // ---------------------------------------------------------------- shared materials and small helpers
  const R = 3389.5; // Mars radius, km
  const latlon = (lat, lon) => { const a = lat * Math.PI / 180, b = lon * Math.PI / 180; return V3(Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b)); };
  // world frame at the landing site: +y up, -z north, +x east
  const J = latlon(18.4447, 77.4508), pole = V3(0, 1, 0);
  const north = pole.clone().addScaledVector(J, -pole.dot(J)).normalize(), east = north.clone().cross(J).normalize();
  const toPlanet = new THREE.Matrix3().set(east.x, J.x, -north.x, east.y, J.y, -north.y, east.z, J.z, -north.z); // world dir -> planet dir
  const NOISE = `
    float h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
    float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
      return mix(mix(mix(h13(i), h13(i+vec3(1,0,0)), f.x), mix(h13(i+vec3(0,1,0)), h13(i+vec3(1,1,0)), f.x), f.y),
                 mix(mix(h13(i+vec3(0,0,1)), h13(i+vec3(1,0,1)), f.x), mix(h13(i+vec3(0,1,1)), h13(i+vec3(1,1,1)), f.x), f.y), f.z); }
    float fbm3(vec3 p){ float s = 0., a = .5; for (int k = 0; k < 5; k++) { s += vn3(p) * a; p *= 2.03; a *= .5; } return s / .96875; }`;
  const add = (g, ...o) => { o.forEach(x => g.add(x)); return g; };

  // ================================================================ background scene (kilometres): Mars, its air, Jezero
  const bg = new THREE.Scene();
  const bgCam = new THREE.PerspectiveCamera(50, 16 / 9, 0.02, 40000);
  const U = { sun: { value: SUN_DIR.clone() }, toPlanet: { value: toPlanet }, map: { value: marsTex }, alt: { value: 100 }, time: { value: 0 } };
  // Mars itself: real topography and imagery under a ray-marched dusty atmosphere (planet.js)
  const JEZERO = [18.4447, 77.4508], OLYMPUS = [20.0, 230.0];
  const planet = createPlanet({ THREE, data: ctx.marsData, globalColour: marsTex, SUN_DIR, site: JEZERO });
  bg.add(planet.group);

  // ================================================================ foreground scene (metres): the spacecraft
  const fg = new THREE.Scene();
  const fgCam = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 4000);
  const fgSun = new THREE.DirectionalLight(0xfff1e0, 3.2); fgSun.position.copy(SUN_DIR).multiplyScalar(100);
  const fgHemi = new THREE.HemisphereLight(0x6a6a80, 0x8a5a3a, 0.35);
  const plasmaLight = new THREE.PointLight(0xff8a40, 0, 30, 1.5);
  const pyroLight = new THREE.PointLight(0xfff0dd, 0, 12, 2);
  // in space there is no sky: one hard sun, black all round, and the planet's warm bounce from below
  const marsFill = new THREE.DirectionalLight(0xe9b48e, 0); marsFill.position.set(0.25, -1, 0.15).multiplyScalar(100);
  add(fg, fgSun, fgHemi, marsFill, plasmaLight, pyroLight);
  const env = (() => { // a simple environment so metals and foil have something to reflect
    // Mars by day: a pale butterscotch-grey dome, brightest in a hazy band at the horizon, the ground below a darker red-brown
    const es = new THREE.Scene(); es.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide,
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `varying vec3 vD; void main(){ float y = vD.y;
        vec3 sky = mix(vec3(.62, .55, .48), vec3(.42, .4, .4), smoothstep(.05, .9, y));
        vec3 hz = vec3(.8, .68, .55), gr = vec3(.32, .2, .14);
        vec3 c = y > 0. ? mix(hz, sky, smoothstep(0., .25, y)) : mix(hz * .8, gr, smoothstep(0., .2, -y));
        gl_FragColor = vec4(c, 1.); }` })));
    const s = new THREE.Mesh(new THREE.SphereGeometry(1.4, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.4, 4.8) })); s.position.copy(SUN_DIR).multiplyScalar(8); es.add(s);
    const pm = new THREE.PMREMGenerator(renderer); return pm.fromScene(es, 0.03).texture;
  })();
  // what the vehicle reflects out in space: black, the sun, and below it the lit planet filling half the sky, warm, brightest
  // toward its sunlit limb, so the satin coating's sheen slides over the curves the way it does on orbital photographs
  const envSpace = (() => {
    const es = new THREE.Scene(); es.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide,
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `varying vec3 vD; void main(){ float y = vD.y;
        vec3 c = vec3(0.);
        float planet = smoothstep(.05, -.15, y);
        c += vec3(.42, .21, .1) * planet * (.55 + .45 * smoothstep(-.2, -.9, y));
        c += vec3(.9, .55, .32) * exp(-pow((y + .08) / .06, 2.)) * .6;   // the bright limb and its thin atmosphere
        gl_FragColor = vec4(c, 1.); }` })));
    const s2 = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(40, 37, 33) })); s2.position.copy(SUN_DIR).multiplyScalar(8); es.add(s2);
    const pm = new THREE.PMREMGenerator(renderer); return pm.fromScene(es, 0.02).texture;
  })();
  const shellMats = []; // the backshell's materials: they reflect envSpace while the vehicle is out of the atmosphere

  // ---------------------------------------------------------------- the aeroshell (MSL / Mars 2020 design, 4.5 m)
  // Heat shield: a 70° sphere-cone of PICA tiles with RTV gap filler, charring during entry and glowing with the plasma.
  // Backshell: two cones and the parachute closeout cone, skinned with cork-like SLA-561V panels, carrying the RCS thruster
  // pairs, the entry balance masses, the low-gain antennas, the cruise-stage fittings and the parachute mortar cover.
  const heat = { value: 0 }, charV = { value: 0 }, cool = { value: 0 }; // cool: the second phase of entry, the sheath turns from orange to white
  const lathe = (pts, segs = 96) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segs);
  // bump from a procedural height (three's perturbNormalArb), so seams, tiles and fasteners catch the light
  const BUMP = `
    vec3 bumpN(vec3 n, float h){
      vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
      float dhx = dFdx(h), dhy = dFdy(h);
      vec3 r1 = cross(dpy, n), r2 = cross(n, dpx); float det = dot(dpx, r1);
      return normalize(abs(det) * n - sign(det) * (dhx * r1 + dhy * r2));
    }
    // a line of half-width w at distance d, filtered over the pixel's footprint fw: thinner than a pixel, it fades to its
    // average darkness instead of breaking up and crawling as the vehicle moves
    float lineAA(float d, float w, float fw){ return clamp((w - d) / fw + .5, 0., 1.) * min(1., 2. * w / fw); }
    float dotAA(float d, float r, float fw){ return clamp((r - d) / fw + .5, 0., 1.) * min(1., pow(2. * r / fw, 2.)); }
    // distance to the nearest wall of a hexagonal cell (unit cells), for honeycomb
    float hexEdge(vec2 p){ const vec2 s = vec2(1., 1.7320508); vec4 hc = floor(vec4(p, p - vec2(.5, 1.)) / s.xyxy) + .5;
      vec4 h = vec4(p - hc.xy * s, p - (hc.zw + .5) * s); vec2 q = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw; q = abs(q); return .5 - max(dot(q, s * .5), q.x); }`;
  // a standard material with a procedural surface: body() sets diffuseColor.rgb, float bH (height, m) and float rM (roughness scale)
  const surfMat = (opts, body, emissive = '', uniforms = {}) => {
    const { physical, ...o2 } = opts; const m = new (physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)({ color: 0xffffff, envMap: env, ...o2 });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLP, vON;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position; vON = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vLP, vON; uniform float heat, charV, time; ${Object.keys(uniforms).filter(k => !['heat', 'charV', 'time'].includes(k)).map(k => `uniform float ${k};`).join(' ')} ${NOISE} ${BUMP}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\nfloat bH = 0., rM = 1., mM = -1.;\n${body}`)
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (mM >= 0.) metalnessFactor = mM;')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * rM, .04, 1.);')
        // specular anti-aliasing (Kaplanyan-Hoffman): where the bumped normal varies within a pixel, widen the lobe so seams don't sparkle
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = bumpN(normal, bH);
          { vec3 dnx = dFdx(normal), dny = dFdy(normal); float a2 = roughnessFactor * roughnessFactor; a2 *= a2;
            roughnessFactor = sqrt(sqrt(min(a2 + min(dot(dnx, dnx) + dot(dny, dny), .3), 1.))); }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + emissive);
    };
    // every surfMat shares this onBeforeCompile's source, which three uses as the program cache key: key on the body instead,
    // or materials with the same settings silently share the first one's shader
    m.customProgramCacheKey = () => body + '|' + emissive;
    return m;
  };
  const surfU = { heat, charV, time: U.time };

  // heat shield profile: spherical nose (1.1 m radius) blending into the 70° cone, a rounded shoulder, a flat back face
  const shieldPts = [];
  for (let i = 0; i <= 10; i++) { const r = 0.376 * i / 10; shieldPts.push([r, -1 + 1.1 - Math.sqrt(1.21 - r * r)]); }
  for (let i = 1; i <= 14; i++) { const r = 0.376 + (2.13 - 0.376) * i / 14; shieldPts.push([r, -0.934 + (r - 0.376) * 0.364]); }
  for (let i = 1; i <= 10; i++) { const a = -1.22 + i / 10 * 2.6, c = [2.13, -0.17]; shieldPts.push([c[0] + Math.cos(a) * 0.12, c[1] + Math.sin(a) * 0.12]); }
  shieldPts.push([2.0, -0.05], [1.2, -0.02], [0.25, 0.0], [0, 0.0]);
  const shieldGeo = lathe(shieldPts, 160);
  const shieldMat = surfMat({ roughness: 0.9, metalness: 0, envMapIntensity: 1.1 }, `
    float rr = length(vLP.xz), ang = atan(vLP.z, vLP.x), fw = max(length(fwidth(vLP)), 1e-4), aa = smoothstep(.03, .006, fw), fq = smoothstep(.006, .0015, fw);
    if (vON.y > .4) { // the back face: composite structure, grey, with radial stiffening ribs
      float rib = lineAA((.5 - abs(fract(ang / 6.2831853 * 18.) - .5)) * 6.2831853 * rr / 18., .013, fw) * step(.3, rr);
      float ring = lineAA(abs(rr - 1.15), .013, fw);
      diffuseColor.rgb = vec3(.30, .29, .27) * (.9 + .2 * vn3(vLP * 7.)) * (1. - .25 * max(rib, ring));
      bH = max(rib, ring) * .012 * aa; rM = .7;
    } else {          // PICA tiles in staggered rings, RTV filled gaps between them
      float ring = floor(rr / .42), N = 8. + ring * 7., sp = 6.2831853 / N, a2 = (ang + ring * .3) / sp;
      float dS = min((.5 - abs(fract(rr / .42) - .5)) * .42, (.5 - abs(fract(a2) - .5)) * sp * max(rr, .05));
      dS = rr < .25 ? 1. : dS;
      float gap = lineAA(dS, .0095, fw);
      float id = h13(vec3(ring, floor(a2), 3.));
      float fib = fbm3(vLP * 26.), fine = vn3(vLP * 160.);
      fine = mix(.5, fine, fq);
      vec3 pica = vec3(.075, .056, .043) * (.82 + .36 * id) * (.75 + .5 * fib) * (.9 + .2 * fine);
      vec3 c = mix(pica, vec3(.26, .22, .18), gap);
      // ablated and charred after entry: a charcoal-brown crust, mottled; streaks fanned out from the stagnation point by the
      // flow; the RTV in the gaps baked pale; spalled pits showing fresher tan PICA; a heavier, glossier char toward the shoulder
      float streak = vn3(vec3(ang * 22., rr * 1.5, 0.)), st2 = vn3(vec3(ang * 70., rr * .7, 3.)), mott = fbm3(vLP * 4.5);
      float flowS = smoothstep(.35, .8, streak * .55 + st2 * .45) * smoothstep(.2, 1.2, rr);
      vec3 charC = vec3(.19, .15, .12) * (.5 + 1. * mott) * (.75 + .5 * fib);
      charC = mix(charC, vec3(.3, .25, .2) * (.8 + .4 * fib), flowS * .6);                  // lighter, eroded streaks
      charC = mix(charC, vec3(.035, .03, .027), smoothstep(1.4, 2.1, rr) * (.5 + .5 * st2));   // heavier char toward the shoulder
      float pit = smoothstep(.78, .86, vn3(vLP * 11.)) * smoothstep(.5, 1.8, rr);
      charC = mix(charC, vec3(.24, .17, .11) * (.8 + .4 * fine), pit * .7);                    // spalled pits: fresh PICA
      vec3 rtv = vec3(.25, .23, .21) * (.8 + .3 * fib);
      c = mix(c, mix(charC, rtv, gap * .6), charV);
      diffuseColor.rgb = c;
      bH = -gap * .004 + (fib - .5) * .003 + (fine - .5) * .0006 + charV * (-pit * .004 + flowS * .0015);
      rM = mix(1., .85, gap) * mix(1., .75, charV * smoothstep(1.4, 2.1, rr));
    }`, `
    if (heat > 0. && vON.y < .4) {
      float rr = length(vLP.xz), stag = 1. - smoothstep(0., 2.3, rr);
      // hottest at the stagnation point, cooler toward the shoulder; the tile gaps and fibres run a little cooler
      float t = heat * (.45 + .55 * stag) * (.8 + .35 * vn3(vec3(vLP.xz * 2.5, time * 3.))) * (1. - .25 * smoothstep(.35, .7, fbm3(vLP * 9.)));
      vec3 hot = mix(vec3(.45, .06, .01), vec3(1., .38, .08), smoothstep(.2, .55, t));
      hot = mix(hot, vec3(1., .86, .66), smoothstep(.62, .95, t));
      totalEmissiveRadiance += hot * t * (1.1 + 3.5 * smoothstep(.75, 1., t));
    }`, surfU);

  // backshell profile: lip at the interface, cone 1 (to the shoulder), cone 2, parachute closeout cone, top plate
  const BS = { c1: [2.2, 0.1, 1.53, 1.2], c2: [1.47, 1.27, 0.99, 1.98] }; // [r0, y0, r1, y1]
  const backGeo = lathe([[2.17, -0.03], [2.225, -0.02], [2.235, 0.02], [2.235, 0.075], [2.2, 0.1], [1.53, 1.2], [1.51, 1.235], [1.47, 1.27], [0.99, 1.98], [0.965, 2.015], [0.92, 2.04], [0.905, 2.07],
    [0.9, 2.47], [0.93, 2.49], [0.935, 2.545], [0.9, 2.575], [0.84, 2.6], [0.3, 2.61], [0, 2.61]], 160);
  const backMat = surfMat({ physical: true, roughness: 0.46, metalness: 0, envMapIntensity: 1, clearcoat: 0.35, clearcoatRoughness: 0.3, side: THREE.DoubleSide }, `
    float ang = atan(vLP.z, vLP.x), y = vLP.y, r = length(vLP.xz), fw = max(length(fwidth(vLP)), 1e-4), aa = smoothstep(.025, .005, fw), fq = smoothstep(.02, .005, fw);
    float sec = y < 1.235 ? 0. : y < 2.03 ? 1. : 2.;
    float N = sec == 0. ? 16. : sec == 1. ? 12. : 8., p = sec == 0. ? .275 : sec == 1. ? .24 : .21, y0 = sec == 0. ? .1 : sec == 1. ? 1.27 : 2.07;
    float yy = (y - y0) / p, ri = floor(yy), a = ang / 6.2831853 * N + mod(ri, 2.) * .5 + sec * .25, gi = floor(a);
    float wid = 6.2831853 * r / N;
    float dG = (.5 - abs(fract(a) - .5)) * wid, dR = (.5 - abs(fract(yy) - .5)) * p;
    float d = (y < .1 || y > 2.575) ? 1. : min(dG, dR);
    // the interface lip and closeout ring are bare aluminium; the panels are SLA-561V, a cork-filled silicone, off white
    float metal = (y < .1 || (y > 2.47 && y < 2.575)) ? 1. : 0.;
    float seam = lineAA(d, .006, fw);
    // fasteners: a row along each panel edge
    float rv = dotAA(length(vec2(dG - .022, (fract(yy * 5.) - .5) * p / 5.)), .006, fw);
    rv = max(rv, dotAA(length(vec2(dR - .022, (fract(a * 6.) - .5) * wid / 6.)), .006, fw));
    rv *= (1. - metal) * step(d, .05);
    float id = h13(vec3(gi, ri, sec + 7.)), cork = mix(.5, fbm3(vLP * 48.), fq), blot = fbm3(vLP * 3.1);
    // SLA-561V: cork and silica in silicone, packed into a phenolic honeycomb; ivory with a warm beige cast, each panel its own
    // batch. Up close the honeycomb shows faintly through as ~1 cm cells, and the cork as fine dark speckle; it has yellowed a
    // little in patches, and hands and tools have left grey smudges low on the shell. Every one of these fades out as it
    // shrinks under a few pixels, so nothing crawls.
    vec2 pu = vec2(ang * r, y * 1.04) / .0115; float hfw = fw / .0115;
    // a smooth satin white coating over it: the honeycomb and cork show only very close, faintly; a few sparse dark specks
    float nearK = 1. - smoothstep(.0012, .005, fw);
    float hcell = lineAA(hexEdge(pu), .055, hfw) * (1. - smoothstep(.2, .55, hfw)) * (1. - metal) * .35;
    float spk = smoothstep(.86, .93, vn3(vLP * 90.)) * (1. - smoothstep(.002, .006, fw)) * (1. - metal);
    float mott = fbm3(vLP * 11. + 2.), mott2 = vn3(vLP * 26.);
    vec3 c = vec3(.83, .815, .785) * (.985 + .025 * id) * (.985 + .03 * blot) * (1. + nearK * ((cork - .5) * .08 + (mott - .5) * .05));
    c *= 1. - hcell * .08; c = mix(c, vec3(.2, .19, .18), spk * .7);
    float smudge = smoothstep(.6, .82, fbm3(vLP * 5.5 + 11.)) * smoothstep(1.3, .25, y);
    c = mix(c, c * vec3(.9, .9, .89), smudge * .3);
    c = mix(c, c * .82, seam * .45);
    c = mix(c, vec3(.55, .55, .56), rv * .45);
    // burn marks from entry: the gas wrapping the shoulder browns the lower cone, more on the windward side, and drags
    // soot up the shell in streaks along the flow; protrusions leave darker trails downstream; the RCS plumes scorch fans
    float wind = .65 + .35 * cos(ang - .6);
    float streak = vn3(vec3(ang * 34., y * 1.2, 1.)), sk2 = vn3(vec3(ang * 90., y * .5, 5.)), sk3 = vn3(vec3(ang * 12., y * .8, 9.));
    float reach = .35 + 1.5 * wind * sk3;                              // how far up the shell each streak runs
    float soot = smoothstep(reach, 0., y - .08) * (.45 + .55 * smoothstep(.35, .75, streak * .6 + sk2 * .4));
    float brown = smoothstep(1.3, .0, y) * wind;
    float trail = 0.;
    for (int k = 0; k < 4; k++) { float da = abs(mod(ang - float(k) * 1.5707963 + 3.14159, 6.2831853) - 3.14159) * r;
      trail = max(trail, smoothstep(.22 + (y - .95) * .12, .05, da) * smoothstep(.95, 1.1, y) * smoothstep(2.2, 1.2, y) * (.6 + .4 * sk2)); // behind each RCS pod
      float dn = length(vec2(abs(da) - .09, (y - .95) * 1.6)); trail = max(trail, smoothstep(.32, .05, dn) * .9); }                // nozzle scorch fans
    for (int k = 0; k < 2; k++) { float da = abs(mod(ang - float(k) * 3.14159 + 3.14159, 6.2831853) - 3.14159) * r;
      trail = max(trail, smoothstep(.55, .2, da) * smoothstep(.4, .55, y) * smoothstep(1.4, .6, y) * .7 * (.6 + .4 * sk2)); }  // behind the balance masses
    float blister = smoothstep(.72, .8, vn3(vLP * 22.)) * smoothstep(.6, .1, y);
    vec3 burnt = vec3(.09, .065, .05) * (.8 + .4 * cork);
    c = mix(c, c * vec3(.78, .62, .46), charV * brown * .8);                 // scorched tan to brown
    c = mix(c, burnt, charV * clamp(soot * wind * .85 + trail * .75 + blister * .5, 0., 1.) * (1. - metal * .5));
    c = mix(c, vec3(.32, .32, .33) * (.85 + .2 * vn3(vLP * 30.)), metal);
    diffuseColor.rgb = c;
    bH = (-seam * .0018 + rv * .0012) * aa + ((cork - .5) * .0004 * nearK - hcell * .00015) * (1. - metal);
    rM = mix(1. + .06 * cork + smudge * .2 + spk * .5, 1.4, metal);
    rM = mix(rM, 2.1, charV * clamp(soot + brown * .6 + trail, 0., 1.)); // burnt: dull and dry
    mM = metal * .6;
    if (!gl_FrontFacing) { // the inside: bare honeycomb structure with ring frames and stringers, dark
      float st = smoothstep(.02, .008, (.5 - abs(fract(ang / 6.2831853 * 24.) - .5)) * 6.2831853 * r / 24.);
      float fr = smoothstep(.03, .012, (.5 - abs(fract(y / .42) - .5)) * .42);
      // the inside: multilayer blankets between the frames, black Kapton and gold-aluminised panels, quilted, taped at the seams
      float pg = floor(ang / 6.2831853 * 12.), pr = floor(y / .42), gold = step(.62, h13(vec3(pg, pr, 4.)));
      vec2 qq = vec2(ang * r * 6., y * 6.); vec2 qf = abs(fract(qq) - .5);
      float stitch = smoothstep(.46, .5, max(qf.x, qf.y)), puff = 1. - max(qf.x, qf.y) * 2.;
      vec3 bl = mix(vec3(.05, .048, .05), vec3(.62, .45, .2), gold) * (.8 + .4 * vn3(vLP * 14.));
      diffuseColor.rgb = mix(bl, vec3(.5, .5, .52), max(st, fr) * .8);
      bH = max(st, fr) * .015 + puff * .005 - stitch * .002; rM = mix(.7, .35, gold); mM = mix(.1, .9, gold) * (1. - max(st, fr));
    }`, '', surfU);

  // a frame on the cone surface at (angle, height): +z out of the surface, +y up the slope
  const onCone = (c, ang, y, lift = 0) => {
    const [r0, y0, r1, y1] = BS[c], k = (r1 - r0) / (y1 - y0), r = r0 + (y - y0) * k;
    const rad = V3(Math.cos(ang), 0, Math.sin(ang)), n = rad.clone().addScaledVector(V3(0, 1, 0), -k).normalize();
    const t = rad.clone().multiplyScalar(k).add(V3(0, 1, 0)).normalize(), x = t.clone().cross(n);
    const o = new THREE.Object3D(); o.position.copy(rad).multiplyScalar(r).setY(y).addScaledVector(n, lift);
    o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, t, n)); return o;
  };
  const M = {
    alu: new THREE.MeshStandardMaterial({ color: 0xb8b7b4, metalness: 0.6, roughness: 0.42, envMap: env }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2c2b2a, metalness: 0.5, roughness: 0.55, envMap: env }),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x3b3936, metalness: 0.9, roughness: 0.3, envMap: env, side: THREE.DoubleSide }),
    tung: new THREE.MeshStandardMaterial({ color: 0x77797b, metalness: 1, roughness: 0.28, envMap: env }),
    white: new THREE.MeshStandardMaterial({ color: 0xe4e0d8, metalness: 0, roughness: 0.6, envMap: env, envMapIntensity: 0.4 }),
  };
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };
  // merge a model's static parts into one mesh per material (hundreds of small parts would otherwise be hundreds of draw calls);
  // shader-material parts (plumes, jets) and anything under a kept node stay as they are
  const bake = (root, keep = () => false) => {
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert(), byMat = new Map(), gone = [];
    root.traverse(o => {
      if (!o.isMesh || o.material.isShaderMaterial || o.children.length || keep(o)) return;
      for (let p = o.parent; p && p !== root; p = p.parent) if (keep(p)) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      if (o.matrixWorld.determinant() < 0) { const ix = g.attributes.position; for (let i = 0; i < ix.count; i += 3) for (const at of Object.values(g.attributes)) { for (let c = 0; c < at.itemSize; c++) { const t = at.array[i * at.itemSize + c]; at.array[i * at.itemSize + c] = at.array[(i + 2) * at.itemSize + c]; at.array[(i + 2) * at.itemSize + c] = t; } } }
      if (!byMat.has(o.material)) byMat.set(o.material, []);
      byMat.get(o.material).push(g); gone.push(o);
    });
    gone.forEach(o => o.parent.remove(o));
    for (const [m, gs] of byMat) { const mg = mergeGeometries(gs); if (mg) root.add(new THREE.Mesh(mg, m)); }
    return root;
  };
  const ebmGeo = new THREE.BoxGeometry(0.2, 0.13, 0.09); ebmGeo.translate(0, 0, 0.045);
  const EBM = []; // where the six entry balance masses sit (angle, height), three each side, thrown off before the parachute
  for (const s of [0, Math.PI]) for (const da of [-0.17, 0, 0.17]) EBM.push([s + da, 0.33]);
  // RCS jet: a long, thin, nearly white plume standing out of the bell, lit through by the plasma around it
  const JET_L = 4.2;
  const jetGeo = new THREE.CylinderGeometry(0.03, 0.55, JET_L, 16, 8, true); jetGeo.translate(0, -JET_L / 2, 0); jetGeo.rotateX(-Math.PI / 2); jetGeo.translate(0, 0, 0.11);
  const jetMat = () => new THREE.ShaderMaterial({
    uniforms: { time: U.time, thr: { value: 0 }, seed: { value: Math.random() * 100 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vP, vN, vV; varying float vE; void main(){ vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.); vV = normalize(-mv.xyz);
      vE = 1. - smoothstep(.55, .92, abs(dot(normalize(normalMatrix * vec3(0., 0., 1.)), vV))); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float time, thr, seed; varying vec3 vP, vN, vV; varying float vE; ${NOISE}
      void main(){
        float t = clamp((vP.z - .11) / ${JET_L.toFixed(2)}, 0., 1.);
        float face = abs(dot(normalize(vN), normalize(vV)));
        float core = pow(face, 3.) * pow(1. - t, 1.3) * 1.6 + pow(face, 1.2) * pow(1. - t, 3.) * .5;
        float flick = .75 + .5 * vn3(vec3(vP.xy * 5., time * 40. + vP.z * 3. + seed));
        vec3 c = mix(vec3(.92, .96, 1.), vec3(.62, .72, 1.), smoothstep(.1, .8, t));
        gl_FragColor = vec4(c * core * flick * thr * vE * smoothstep(0., .03, t + .02), 1.);
      }`,
  });
  // printed labels on the backshell: thruster pod IDs, pyro warnings by the separation bolts, a hazard label by the mortar
  // (made lazily: the canvas decal helper is defined further down)
  let labels = null;
  const makeLabels = () => {
    const lab = (w, h, draw) => decal(w, h, draw);
    const id = txt => lab(256, 96, (x, w, h) => { x.fillStyle = '#e9e5da'; x.fillRect(0, 0, w, h); x.strokeStyle = '#222'; x.lineWidth = 4; x.strokeRect(4, 4, w - 8, h - 8);
      x.fillStyle = '#1b1b1b'; x.font = 'bold 44px "Share Tech Mono", monospace'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, w / 2, h / 2 + 2); });
    const pyro = lab(256, 96, (x, w, h) => { x.fillStyle = '#f0c419'; x.fillRect(0, 0, w, h); x.fillStyle = '#151515'; x.font = 'bold 30px Inter, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('PYRO', w / 2, h / 2 - 14); x.font = 'bold 20px Inter, sans-serif'; x.fillText('DO NOT TOUCH', w / 2, h / 2 + 18); });
    const warn = lab(512, 192, (x, w, h) => { x.fillStyle = '#f0c419'; x.fillRect(0, 0, w, h); x.fillStyle = '#151515';
      for (let i = -4; i < 16; i++) { x.beginPath(); x.moveTo(i * 40, 0); x.lineTo(i * 40 + 20, 0); x.lineTo(i * 40 + 20 - 28, 28); x.lineTo(i * 40 - 28, 28); x.fill(); x.beginPath(); x.moveTo(i * 40, h - 28); x.lineTo(i * 40 + 20, h - 28); x.lineTo(i * 40 - 8, h); x.lineTo(i * 40 - 28, h); x.fill(); }
      x.font = 'bold 48px Inter, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('WARNING', w / 2, h / 2 - 20); x.font = 'bold 26px Inter, sans-serif'; x.fillText('MORTAR · EXPLOSIVE CHARGE', w / 2, h / 2 + 24); });
    const plt = lab(256, 96, (x, w, h) => { x.fillStyle = '#d8d4ca'; x.fillRect(0, 0, w, h); x.fillStyle = '#2a2a2a'; x.font = '26px "Share Tech Mono", monospace'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText('BS-SLA  LOT 2207', 14, 30); x.fillText('P/N 10431-07', 14, 66); });
    return [id('RCS 1'), id('RCS 2'), id('RCS 3'), id('RCS 4'), pyro, warn, plt];
  };
  function makeAeroshell() {
    labels = labels || makeLabels();
    const g = new THREE.Group();
    const regMats = () => { g.traverse(o => { if (o.isMesh && o.material.envMap && !shellMats.includes(o.material)) shellMats.push(o.material); }); };
    const shield = new THREE.Mesh(shieldGeo, shieldMat), back = new THREE.Mesh(backGeo, backMat);
    // small parts in their real materials: the ablator-covered fairings, white fibreglass radomes, machined aluminium,
    // niobium thruster bells (heat-tinted, dark inside), steel fasteners
    const A = {
      abl: new THREE.MeshPhysicalMaterial({ color: 0xd6d3cc, roughness: 0.45, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.3, envMap: env, envMapIntensity: 1 }),
      rad: new THREE.MeshStandardMaterial({ color: 0xdedbd3, roughness: 0.32, metalness: 0, envMap: env, envMapIntensity: 1 }),
      mach: new THREE.MeshStandardMaterial({ color: 0x7d7c79, roughness: 0.3, metalness: 1, envMap: env }),
      nb: new THREE.MeshStandardMaterial({ color: 0x5a4f46, roughness: 0.38, metalness: 0.85, envMap: env, side: THREE.DoubleSide }),
      nbIn: new THREE.MeshStandardMaterial({ color: 0x1b1816, roughness: 0.6, metalness: 0.6, envMap: env, side: THREE.BackSide }),
      steel: new THREE.MeshStandardMaterial({ color: 0x8d8c89, roughness: 0.38, metalness: 1, envMap: env }),
      black: new THREE.MeshStandardMaterial({ color: 0x141312, roughness: 0.75, metalness: 0.05, envMap: env, envMapIntensity: 0.3 }),
    };
    const bolt = new THREE.CylinderGeometry(0.0075, 0.0075, 0.006, 6).rotateX(Math.PI / 2).translate(0, 0, 0.003);
    const washer = new THREE.CylinderGeometry(0.011, 0.011, 0.0015, 16).rotateX(Math.PI / 2);
    const fastener = (f, x, y, z = 0) => { f.add(mesh(washer, A.steel, x, y, z + 0.0008), mesh(bolt, A.steel, x, y, z + 0.0015)); };
    // RCS: four pods of two thrusters, set into the lower cone, firing outward and sideways. Each pod is a low ablator-covered
    // fairing; the thrusters' niobium bells stand out of it on short injector bodies with their valve blocks
    const bellG = new THREE.LatheGeometry([[0.0125, 0], [0.014, 0.006], [0.021, 0.022], [0.031, 0.048], [0.042, 0.08], [0.05, 0.106], [0.052, 0.112]].map(([x, y]) => new THREE.Vector2(x, y)), 28);
    bellG.rotateX(Math.PI / 2); bellG.translate(0, 0, 0.055);
    const lipG = new THREE.TorusGeometry(0.0515, 0.0025, 6, 28).translate(0, 0, 0.167);
    const injG = new THREE.CylinderGeometry(0.019, 0.022, 0.055, 16).rotateX(Math.PI / 2).translate(0, 0, 0.028);
    const valveG = new THREE.BoxGeometry(0.05, 0.03, 0.03).translate(0, 0.03, 0.02);
    const fairG = new THREE.CapsuleGeometry(0.07, 0.22, 6, 18); fairG.rotateZ(Math.PI / 2); fairG.scale(1, 1.35, 0.45);
    const jets = [];
    for (let k = 0; k < 4; k++) {
      const f = onCone('c1', k * Math.PI / 2, 0.95, 0.003);
      f.add(mesh(fairG, A.abl, 0, 0, 0.012));
      for (const x of [-0.17, -0.06, 0.06, 0.17]) for (const y of [-0.085, 0.085]) fastener(f, x, y, 0.024);
      for (const s2 of [-1, 1]) {
        const t = new THREE.Group(); t.position.set(s2 * 0.09, 0, 0.03); t.rotation.y = s2 * 0.45;
        t.add(mesh(injG, A.mach), mesh(valveG, A.mach), mesh(bellG, A.nb), mesh(bellG, A.nbIn), mesh(lipG, A.nb));
        const jm = jetMat(), j = new THREE.Mesh(jetGeo, jm); j.frustumCulled = false; j.visible = false; t.add(j); jets.push({ k, s: s2, m: jm, mesh: j });
        f.add(t);
      }
      // the pod's label, and its cable raceway up to the shoulder, clamped down every few centimetres
      { const l = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.03), labels[k % labels.length]); l.position.set(0, -0.135, 0.004); f.add(l); }
      const tray = onCone('c1', k * Math.PI / 2 + 0.12, 1.08, 0.006); tray.add(mesh(new THREE.BoxGeometry(0.045, 0.22, 0.014), A.abl)); // the run is covered and coated like the shell: only its clamps show metal
      for (let i = -2; i <= 2; i++) tray.add(mesh(new THREE.BoxGeometry(0.052, 0.008, 0.017), A.steel, 0, i * 0.045, 0.004));
      g.add(tray, f);
    }
    // entry balance masses: tungsten blocks on machined brackets, bolted down (thrown off before the parachute)
    const ebms = EBM.map(([a, y]) => { const f = onCone('c1', a, y, 0.002);
      f.add(mesh(new THREE.BoxGeometry(0.26, 0.17, 0.012), A.mach), mesh(ebmGeo, M.tung, 0, 0, 0.006));
      for (const x of [-0.115, 0.115]) for (const yy of [-0.07, 0.07]) fastener(f, x, yy, 0.012);
      g.add(f); return f; });
    // separation bolts round the lip, each in a machined housing with a pyro connector and its lead
    for (let k = 0; k < 8; k++) { const f = onCone('c1', (k + 0.5) / 8 * Math.PI * 2, 0.17, 0);
      f.add(mesh(new THREE.CylinderGeometry(0.035, 0.042, 0.05, 16).rotateX(Math.PI / 2), A.mach, 0, 0, 0.02), mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 12).rotateX(Math.PI / 2), A.steel, 0, 0, 0.055));
      f.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.04, 10), A.black, 0.045, 0.02, 0.02));
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.025), labels[4]); d.position.set(0, -0.06, 0.003); f.add(d);
      g.add(f); }
    // UHF antennas: square fibreglass radomes on ablator-covered mounts, a ring of screws; the tilted low-gain antenna on
    // the upper cone, a white radome on a machined stalk
    for (const a of [1.15, 4.3]) { const f = onCone('c1', a, 0.72, 0.003);
      f.add(mesh(new THREE.BoxGeometry(0.26, 0.26, 0.012), A.abl, 0, 0, 0.006), mesh(new THREE.BoxGeometry(0.2, 0.2, 0.014).translate(0, 0, 0.012), A.rad));
      for (let i = 0; i < 12; i++) { const u = (i % 3 - 1) * 0.1, side = Math.floor(i / 3); fastener(f, side < 2 ? u : (side === 2 ? -0.115 : 0.115), side < 2 ? (side ? 0.115 : -0.115) : u, 0.012); }
      g.add(f); }
    { const f = onCone('c2', 2.4, 1.62, 0); const horn = new THREE.Group(); horn.rotation.x = -0.5;
      horn.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.02, 20).rotateX(Math.PI / 2), A.mach, 0, 0, 0.01), mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.12, 16).rotateX(Math.PI / 2), A.mach, 0, 0, 0.07));
      horn.add(mesh(new THREE.CylinderGeometry(0.1, 0.06, 0.15, 28, 1, true).rotateX(Math.PI / 2), A.rad, 0, 0, 0.2), mesh(new THREE.CircleGeometry(0.1, 28).translate(0, 0, 0.275), A.rad));
      f.add(horn); g.add(f); }
    // access panels: ablator-filled plugs, each held by four screws
    for (const [a, y] of [[0.6, 0.45], [2.1, 0.62], [3.3, 0.4], [5.2, 0.55], [0.9, 1.5], [3.9, 1.6]]) {
      const f = onCone(y < 1.2 ? 'c1' : 'c2', a, y, 0.001); f.add(mesh(new THREE.BoxGeometry(0.17, 0.13, 0.004), A.abl, 0, 0, 0.002));
      for (const x of [-0.07, 0.07]) for (const yy of [-0.05, 0.05]) fastener(f, x, yy, 0.004); g.add(f); }
    // a warning decal by the mortar and two pyro labels low on the cone
    for (const [c, a, y, i] of [['c2', 0.3, 1.88, 5], ['c1', 0.25, 0.3, 6], ['c1', 3.4, 0.3, 6]]) { const f = onCone(c, a, y, 0.0015); f.add(new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.06), labels[i])); g.add(f); }
    // top plate: the parachute mortar's cover on a bolted ring, the parachute low-gain antenna, and the three cruise-stage
    // interface fittings (now empty): machined aluminium bosses with their separation nuts
    g.add(mesh(new THREE.CylinderGeometry(0.32, 0.33, 0.035, 64), A.mach, 0, 2.628, 0), mesh(new THREE.CylinderGeometry(0.255, 0.26, 0.03, 64), A.abl, 0, 2.66, 0),
      mesh(new THREE.SphereGeometry(0.25, 40, 10, 0, Math.PI * 2, 0, 0.35), A.abl, 0, 2.43, 0));
    for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2, f = new THREE.Object3D(); f.position.set(Math.cos(a) * 0.29, 2.646, Math.sin(a) * 0.29); f.rotation.x = -Math.PI / 2; fastener(f, 0, 0); g.add(f); }
    g.add(mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.03, 24), A.mach, 0.55, 2.625, 0.18), mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.19, 20), A.rad, 0.55, 2.73, 0.18),
      mesh(new THREE.SphereGeometry(0.05, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), A.rad, 0.55, 2.825, 0.18));
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + 0.5, x = Math.cos(a) * 0.7, z = Math.sin(a) * 0.7;
      g.add(mesh(new THREE.BoxGeometry(0.2, 0.025, 0.14), A.mach, x, 2.622, z), mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.06, 6), A.mach, x, 2.66, z),
        mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.035, 6), A.steel, x, 2.705, z), mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 10), A.black, x + 0.08, 2.65, z));
      for (const [dx, dz] of [[-0.08, -0.05], [0.08, -0.05], [-0.08, 0.05], [0.08, 0.05]]) { const f = new THREE.Object3D(); f.position.set(x + dx, 2.635, z + dz); f.rotation.x = -Math.PI / 2; fastener(f, 0, 0); g.add(f); } }
    add(g, shield, back);
    // inside: ring frames and stringers in machined aluminium, the parachute cone's support ring, cable runs
    for (const [c, ys] of [['c1', [0.3, 0.62, 0.94]], ['c2', [1.45, 1.75]]]) {
      const [r0, y0, r1, y1] = BS[c];
      for (const y of ys) { const r = r0 + (y - y0) * (r1 - r0) / (y1 - y0) - 0.05; g.add(mesh(new THREE.TorusGeometry(r, 0.025, 6, 64), M.alu, 0, y, 0).rotateX(Math.PI / 2)); }
    }
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * Math.PI * 2, d = V3(Math.cos(a), 0, Math.sin(a));
      g.add(beam(d.clone().multiplyScalar(2.13).setY(0.14), d.clone().multiplyScalar(1.48).setY(1.2), 0.035, M.alu));
      if (k % 2 === 0) g.add(beam(d.clone().multiplyScalar(1.42).setY(1.3), d.clone().multiplyScalar(0.95).setY(1.96), 0.03, M.alu));
    }
    g.add(mesh(new THREE.TorusGeometry(0.92, 0.04, 8, 48), M.alu, 0, 2.0, 0).rotateX(Math.PI / 2));
    for (let k = 0; k < 3; k++) { const a = 0.4 + k * 2.1, d = V3(Math.cos(a), 0, Math.sin(a));
      g.add(tube([d.clone().multiplyScalar(1.96).setY(0.2), d.clone().multiplyScalar(1.66).setY(0.7), d.clone().multiplyScalar(1.28).setY(1.35), d.clone().multiplyScalar(0.86).setY(1.95)], 0.02, harness)); } // well inside the skin (the curve bulged out through it)
    bake(g, o => o === shield || ebms.includes(o));
    regMats();
    return { g, shield, back, ebms, jets };
  }
  // engine plume, ray-marched through a cylinder around the exhaust (object space: nozzle exit at y = +1.2, tail at -1.2, the
  // y axis stretched 3.5x so the column is 8.4 m long). The MLEs burn hydrazine over a catalyst: no flame, no shock diamonds,
  // nearly transparent. A small white-hot core about an exit wide, a long pale cream jet widening and fading over metres, and a
  // faint broad cone of warm haze around it. A gentle shimmer flows down it. Purely emissive, added over the scene.
  const PL = { R: 1.0, Y: 3.5 };
  const plumeMat = () => new THREE.ShaderMaterial({
    uniforms: { time: U.time, thr: { value: 0 }, seed: { value: Math.random() * 50 } }, transparent: true, depthWrite: false, side: THREE.BackSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
    vertexShader: `varying vec3 vP, vO; void main(){ vP = position; vO = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform float time, thr, seed; varying vec3 vP, vO; ${NOISE}
      float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
      void main(){
        if (thr < .01) discard;
        // march in metres: undo the stretch of y
        vec3 ro = vO * vec3(1., ${PL.Y.toFixed(1)}, 1.), rd = vP * vec3(1., ${PL.Y.toFixed(1)}, 1.) - ro; float t1 = length(rd); rd /= t1;
        const float RR = ${PL.R.toFixed(2)}, YT = ${(1.2 * PL.Y).toFixed(2)};
        float a = dot(rd.xz, rd.xz), b = 2. * dot(ro.xz, rd.xz), c = dot(ro.xz, ro.xz) - RR * RR, disc = b * b - 4. * a * c;
        float t0 = 0.;
        if (a > 1e-6 && disc > 0.) t0 = max(t0, (-b - sqrt(disc)) / (2. * a));
        if (abs(rd.y) > 1e-5) { float ya = (YT - ro.y) / rd.y, yb = (-YT - ro.y) / rd.y; t0 = max(t0, min(ya, yb)); }
        if (t1 <= t0) discard;
        // integrated front to back: light emitted, and (in the tail) a little dark smoke that dims what is behind it
        const int N = 16; float dt = (t1 - t0) / float(N), j = ign(gl_FragCoord.xy);
        vec3 L = vec3(0.); float T = 1.;
        for (int i = 0; i < N; i++) {
          vec3 p = ro + rd * (t0 + (float(i) + j) * dt);
          float z = YT - p.y, r = length(p.xz);               // z: metres below the exit
          if (z < 0.) continue;
          float fade = 1. - smoothstep(.7, 1., z / (2. * YT));
          float n = vn3(vec3(p.x * 2.6, z * 1.1 - time * 8., p.z * 2.6) + seed) * .65 + vn3(vec3(p.x * 6., z * 2.4 - time * 15., p.z * 6.) + seed) * .35;
          float wob = (n - .5) * min(z, 3.) * .06;           // the column frays as it goes
          float rc = .085 + .03 * z + wob * .5, rj = .12 + .05 * z + wob, rh = .3 + .12 * z;
          // at the exit: white-hot with a faint violet cast; down the column it yellows to cream and clears
          float exitG = exp(-pow(r / .2, 2.)) * exp(-z * 6.);
          float core = exp(-pow(r / rc, 2.)) * exp(-z * 1.35);
          float jet = exp(-pow(r / rj, 2.) * 1.4) * exp(-z * .62) * (.8 + .4 * n) * fade;
          float haze = exp(-pow(r / rh, 2.)) * exp(-z * .18) * (.8 + .4 * n) * fade;
          vec3 cCore = mix(vec3(1., .97, 1.), vec3(1., .85, .55), smoothstep(.2, 1.6, z));
          vec3 e = vec3(1., .88, 1.) * exitG * 12. + cCore * core * 8. + vec3(1., .86, .6) * jet * .26 + vec3(.95, .8, .62) * haze * .006;
          // the smoke: thin, grey-brown, only where the jet has cooled, broken into wisps
          float sm = smoothstep(2., 4.5, z) * exp(-pow(r / (.16 + .09 * z), 2.)) * smoothstep(.42, .78, n) * fade * .4;
          L += T * (e + vec3(.03, .027, .024) * sm) * dt;
          T *= exp(-sm * dt);
        }
        gl_FragColor = vec4(L * thr * .55, (1. - T) * thr);
      }`,
  });
  // heat haze: a widening cone down each engine's axis, drawn (on its own layer) into a half-resolution buffer of screen
  // offsets that the cinema pass refracts the frame by. Strong at the nozzle, fading down the column, cut off where the scene
  // (ground, vehicle) is nearer than the cone, so nothing in front of it smears.
  const HZ_LAYER = 7;
  const hazeU = { time: U.time, tDepth: { value: null }, res: { value: new THREE.Vector2(16, 9) }, cNear: { value: 0.1 }, cFar: { value: 1000 } };
  const hazeGeo = new THREE.CylinderGeometry(0.13, 3.6, 30, 28, 10, true).translate(0, -15, 0);
  const hazeMat = thr => new THREE.ShaderMaterial({
    uniforms: { ...hazeU, thr }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
    vertexShader: `varying vec3 vLP, vN, vV; void main(){ vLP = position; vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `#include <packing>
      uniform float time, thr, cNear, cFar; uniform sampler2D tDepth; uniform vec2 res; varying vec3 vLP, vN, vV; ${NOISE}
      void main(){
        float myZ = length(vV);
        float sceneZ = -perspectiveDepthToViewZ(texture2D(tDepth, gl_FragCoord.xy / res).x, cNear, cFar);
        float soft = clamp((sceneZ - (-vV.z)) / 1.2, 0., 1.);
        if (soft <= 0. || thr < .01) discard;
        float z = -vLP.y, facing = abs(dot(normalize(vN), normalize(vV)));
        vec3 q = vec3(vLP.x * 1.7, vLP.y * .8 + time * 9., vLP.z * 1.7);
        vec2 n = vec2(vn3(q), vn3(q + 17.3)) - .5 + (vec2(vn3(q * 2.7 + 5.), vn3(q * 2.7 + 9.)) - .5) * .5;
        float amp = thr * (exp(-z / 7.) + .25 * exp(-z / 22.)) * smoothstep(0., .5, z) * facing * facing * soft * clamp(14. / myZ, .3, 1.6);
        gl_FragColor = vec4(n * amp * .009, amp * .006, 0.);
      }`,
  });
  // descent stage ("sky crane"): an aluminium frame with beams out to four engine clusters (eight throttleable Mars Lander
  // Engines), three titanium propellant tanks and two helium pressurant tanks, avionics boxes in gold and silver foil,
  // the landing radar's six antennas underneath, and the bridle/umbilical hardware in the middle
  const nozGlow = { value: 0 };
  const foil = (rgb, scale = 22) => surfMat({ metalness: 1, roughness: 0.3, envMapIntensity: 1.2 }, `
    float fw = max(length(fwidth(vLP)), 1e-4), fq = 1. - smoothstep(.002, .012, fw);
    vec3 an = abs(vON); vec2 uv = an.y > .6 ? vLP.xz : an.x > .6 ? vLP.zy : vLP.xy;
    // crumpled: V-shaped creases (ridges of noise) at two scales facet the foil; finer than a pixel they average out
    float cr = fbm3(vLP * ${scale.toFixed(1)}), k1 = abs(vn3(vLP * ${(scale * 1.7).toFixed(1)}) - .5) * 2., k2 = abs(vn3(vLP * ${(scale * 4.3).toFixed(1)} + 3.) - .5) * 2.;
    float crink = k1 * .6 + mix(.5, k2, fq) * .4;
    // the blankets are taped along their seams
    float tp = max(lineAA(abs(fract(uv.x / .32) - .5) * .32, .011, fw), lineAA(abs(fract(uv.y / .32) - .5) * .32, .011, fw));
    diffuseColor.rgb = vec3(${rgb}) * (.68 + .45 * crink) * (.9 + .2 * cr);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${rgb}) * .78, tp);
    bH = mix(sqrt(crink) * .003 + (cr - .5) * .004, .0004, tp); rM = mix(.4 + 1.5 * (1. - crink), .55, tp);`, '', surfU);
  // the descent stage's machined aluminium: a brushed grain on every face, handling grime, and the top deck milled into
  // an isogrid of triangular pockets
  const craneAlu = surfMat({ metalness: 0.75, roughness: 0.36, envMapIntensity: 0.8 }, `
    float fw = max(length(fwidth(vLP)), 1e-4), fq = 1. - smoothstep(.003, .015, fw);
    vec3 an = abs(vON);
    float br = an.y > .6 ? vn3(vec3(vLP.x * 140., vLP.y * 3., vLP.z * 3.)) : an.x > .6 ? vn3(vec3(vLP.x * 3., vLP.y * 140., vLP.z * 3.)) : vn3(vec3(vLP.x * 3., vLP.y * 3., vLP.z * 140.));
    br = mix(.5, br, fq);
    float gr = smoothstep(.45, .85, fbm3(vLP * 2.7));
    vec3 c = vec3(.56, .56, .555) * (.92 + .16 * br) * (1. - .22 * gr);
    float deck = step(.6, vON.y) * smoothstep(.012, .004, abs(vLP.y - .345)) * step(length(vLP.xz), .9), iso = 0.;
    if (deck > 0.) {
      vec2 q = vLP.xz / .14; float d1 = abs(fract(q.x) - .5), d2 = abs(fract(q.x * .5 + q.y * .866) - .5), d3 = abs(fract(q.x * .5 - q.y * .866) - .5);
      float rib = max(max(lineAA(d1 * .14, .005, fw), lineAA(d2 * .14, .005, fw)), lineAA(d3 * .14, .005, fw));
      iso = deck * (1. - rib);
    }
    diffuseColor.rgb = c * (1. - iso * .38);
    bH = -iso * .004 + (br - .5) * .0002; rM = 1. + .45 * gr + iso * .35;`, '', surfU);
  const goldFoil = foil('.86, .6, .27'), silverFoil = foil('.78, .78, .8', 18);
  // titanium tanks: satin, faintly brushed along the meridians, the girth weld and its heat tint, stencilled patches
  const titan = surfMat({ metalness: 0.75, roughness: 0.34, envMapIntensity: 0.7 }, `
    vec3 q = normalize(vLP); float lat = asin(clamp(q.y, -1., 1.)), lon = atan(q.z, q.x);
    float brush = vn3(vec3(lon * 60., lat * 3., 2.)), weld = smoothstep(.035, .0, abs(lat)), haz = smoothstep(.16, .03, abs(lat));
    diffuseColor.rgb = vec3(.44, .46, .5) * (.9 + .15 * brush) * mix(1., .82, haz) * mix(vec3(1.), vec3(1.05, .92, .75), haz * .6);
    float stn = step(abs(lon - .9), .18) * step(abs(lat - .45), .08);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85, .84, .8), stn);
    rM = .9 + .3 * brush + weld * .6 + stn; bH = weld * .002;`, '', surfU);
  // multi-layer insulation: black Kapton blankets, quilted with stitch lines and button tacks
  const mli = surfMat({ metalness: 0.1, roughness: 0.55, envMapIntensity: 0.6 }, `
    vec2 q = vLP.xz * 7. + vLP.y * 3.; vec2 f = abs(fract(q) - .5);
    float fw = max(length(fwidth(vLP)), 1e-4);
    float stitch = lineAA((.5 - max(f.x, f.y)) / 7., .0025, fw), tack = dotAA(length(fract(q) - .5) / 7., .006, fw);
    float puff = 1. - max(f.x, f.y) * 2.;
    diffuseColor.rgb = vec3(.1, .095, .1) * (.75 + .5 * vn3(vLP * 25.)) * (1. - .45 * stitch);
    bH = puff * .006 - stitch * .003 - tack * .002 + (vn3(vLP * 60.) - .5) * .0015; rM = .6 + .7 * stitch;`, '', surfU);
  // niobium nozzle: dark, heat-tinted toward the exit in bronze and blue
  const nozzleHot = surfMat({ metalness: 0.6, roughness: 0.5, envMapIntensity: 0.3, side: THREE.DoubleSide }, `
    float t = clamp((-vLP.y - .09) / .265, 0., 1.);
    { float fw = max(length(fwidth(vLP)), 1e-4); float hoop = lineAA(abs(fract(-vLP.y / .045) - .5) * .045, .0015, fw) * step(.1, -vLP.y); rM = 1.; bH = hoop * .0006; }
    vec3 c = mix(vec3(.1, .1, .105), vec3(.2, .15, .1), smoothstep(.2, .55, t));
    c = mix(c, vec3(.11, .13, .22), smoothstep(.55, .95, t));
    diffuseColor.rgb = c * (.85 + .3 * vn3(vLP * 80.)); rM += .3 * t;`, `
    { float t = clamp((-vLP.y - .09) / .265, 0., 1.); totalEmissiveRadiance += vec3(1., .5, .2) * nozGlow * (smoothstep(.85, 1., t) * .5 + (1. - t) * smoothstep(0., .2, t) * .12); }`, { ...surfU, nozGlow });
  const harness = new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: 0.7, metalness: 0.1, envMap: env });
  const lk = (m, p) => { m.lookAt(p); return m; };
  const boltGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.006, 6);
  const tube = (pts, r, mat) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, r, 6, false), mat);
  const compo = new THREE.MeshStandardMaterial({ color: 0x3c3d3f, metalness: 0.2, roughness: 0.5, envMap: env });
  const bellGeo = (() => { // chamber, throat, a contoured bell to a 27 cm exit, and a rolled lip; open, seen from inside too
    const P = [[0.046, 0.03], [0.048, -0.035], [0.04, -0.058], [0.027, -0.08], [0.022, -0.093]];
    for (let i = 1; i <= 18; i++) { const x = i / 18; P.push([0.02 + (0.112 - 0.02) * (1 - Math.pow(1 - x, 1.85)), -0.093 - x * 0.26]); }
    P.push([0.116, -0.356], [0.118, -0.35]);
    return lathe(P, 40);
  })();
  const beam = (a, b, w, mat) => { // a machined I-beam between two points, its web kept vertical
    const d = b.clone().sub(a), L = d.length(); d.normalize();
    let x = V3().crossVectors(d, V3(0, 1, 0)); if (x.lengthSq() < 1e-4) x.set(1, 0, 0); x.normalize(); const z = V3().crossVectors(x, d);
    const g = new THREE.Group(); g.position.copy(a).add(b).multiplyScalar(0.5); g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, d, z));
    const t = w * 0.16;
    g.add(mesh(new THREE.BoxGeometry(w, L, t), mat, 0, 0, (w - t) / 2), mesh(new THREE.BoxGeometry(w, L, t), mat, 0, 0, -(w - t) / 2), mesh(new THREE.BoxGeometry(t * 0.8, L, w - 2 * t), mat));
    return g;
  };
  const rod = (a, b, r, mat) => {
    const d = b.clone().sub(a), m = mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize()); return m;
  };
  // ambient occlusion baked into vertex colours: the model is voxelised, then every vertex looks out over its hemisphere
  // through the voxels; crevices, the undersides of tanks and the insides of the frame darken as on the real hardware
  const vcMats = new Map();
  const vcMat = m => { if (!vcMats.has(m)) { const c = m.clone(); c.vertexColors = true; c.onBeforeCompile = m.onBeforeCompile;
    const key = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : () => ''; c.customProgramCacheKey = () => key() + '|ao'; vcMats.set(m, c); } return vcMats.get(m); };
  function bakeAO(root) {
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert(), meshes = [], xf = [], box = new THREE.Box3(), v = V3();
    root.traverse(o => { if (o.isMesh && !o.material.isShaderMaterial && !o.material.transparent && !o.material.isMeshBasicMaterial) { meshes.push(o); xf.push(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)); } });
    meshes.forEach((o, i) => { const p = o.geometry.attributes.position; for (let k = 0; k < p.count; k++) box.expandByPoint(v.fromBufferAttribute(p, k).applyMatrix4(xf[i])); });
    const size = box.getSize(V3()), cs = Math.max(size.x, size.y, size.z) / 96;
    const nx = Math.ceil(size.x / cs) + 3, ny = Math.ceil(size.y / cs) + 3, nz = Math.ceil(size.z / cs) + 3, grid = new Uint8Array(nx * ny * nz);
    const ci = (x, y, z) => { const i = Math.floor((x - box.min.x) / cs) + 1, j = Math.floor((y - box.min.y) / cs) + 1, k = Math.floor((z - box.min.z) / cs) + 1;
      return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (k * ny + j) * nx + i; };
    const a = V3(), b = V3(), c = V3();
    meshes.forEach((o, i) => { const g = o.geometry, p = g.attributes.position, ix = g.index, T = ix ? ix.count / 3 : p.count / 3;
      for (let t = 0; t < T; t++) {
        const i0 = ix ? ix.getX(t * 3) : t * 3, i1 = ix ? ix.getX(t * 3 + 1) : t * 3 + 1, i2 = ix ? ix.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(p, i0).applyMatrix4(xf[i]); b.fromBufferAttribute(p, i1).applyMatrix4(xf[i]); c.fromBufferAttribute(p, i2).applyMatrix4(xf[i]);
        const n = Math.min(60, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / cs * 1.5));
        for (let u = 0; u <= n; u++) for (let w = 0; w <= n - u; w++) { const f1 = u / n || 0, f2 = w / n || 0;
          const q = ci(a.x + (b.x - a.x) * f1 + (c.x - a.x) * f2, a.y + (b.y - a.y) * f1 + (c.y - a.y) * f2, a.z + (b.z - a.z) * f1 + (c.z - a.z) * f2); if (q >= 0) grid[q] = 1; }
      } });
    const dirs = []; for (let k = 0; k < 18; k++) { const y = 1 - (k + 0.5) / 18 * 2, r = Math.sqrt(1 - y * y), ph = k * 2.39996; dirs.push(V3(Math.cos(ph) * r, y, Math.sin(ph) * r)); }
    const nrm = V3(), nm = new THREE.Matrix3();
    meshes.forEach((o, i) => {
      if (o.userData.keep) o.geometry = o.geometry.clone(); // shared geometry (the bells) gets its own copy for its own AO
      const g = o.geometry, p = g.attributes.position, nA = g.attributes.normal, col = new Float32Array(p.count * 3); nm.getNormalMatrix(xf[i]);
      for (let k = 0; k < p.count; k++) {
        v.fromBufferAttribute(p, k).applyMatrix4(xf[i]); nrm.fromBufferAttribute(nA, k).applyMatrix3(nm).normalize();
        let occ = 0, tot = 0;
        for (const d of dirs) { const cw = d.dot(nrm); if (cw < 0.08) continue; tot += cw;
          for (let st = 1; st <= 9; st++) { const s1 = cs * (1.3 + st * 1.15);
            const q = ci(v.x + nrm.x * cs * 1.1 + d.x * s1, v.y + nrm.y * cs * 1.1 + d.y * s1, v.z + nrm.z * cs * 1.1 + d.z * s1);
            if (q < 0) break; if (grid[q]) { occ += cw * (1 - st / 12); break; } } }
        const ao = tot > 0 ? Math.max(0.32, 1 - 1.1 * occ / tot) : 1;
        col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = ao;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); o.material = vcMat(o.material);
    });
    return root;
  }
  function makeDescentStage() {
    const g = new THREE.Group(), plumes = [], nozzles = [];
    // central deck and ring frame
    g.add(mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.05, 8), craneAlu, 0, 0.32, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.9, 0.98, 0.16, 8, 1, true), craneAlu, 0, 0.22, 0));
    g.add(mesh(new THREE.TorusGeometry(0.97, 0.025, 6, 8), craneAlu, 0, 0.14, 0).rotateX(Math.PI / 2));
    // propellant tanks on struts, with an equator weld ring
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 2 + k * Math.PI * 2 / 3, c = V3(Math.cos(a) * 0.55, 0.78, Math.sin(a) * 0.55);
      { const tk = mesh(new THREE.SphereGeometry(0.36, 40, 24), titan, c.x, c.y, c.z); tk.userData.keep = true; g.add(tk); }
      for (let b = 0; b < 24; b++) { const ba = b / 24 * Math.PI * 2; g.add(mesh(boltGeo, M.tung, c.x + Math.cos(ba) * 0.374, c.y, c.z + Math.sin(ba) * 0.374).rotateZ(Math.PI / 2).rotateX(ba)); }
      g.add(mesh(new THREE.TorusGeometry(0.362, 0.012, 6, 40), craneAlu, c.x, c.y, c.z).rotateX(Math.PI / 2));
      for (let j = 0; j < 3; j++) { const b = a + (j - 1) * 0.9; g.add(rod(V3(c.x + Math.cos(b) * 0.3, 0.34, c.z + Math.sin(b) * 0.3), V3(c.x + Math.cos(b) * 0.2, 0.62, c.z + Math.sin(b) * 0.2), 0.012, craneAlu)); }
    }
    // helium pressurant tanks, carbon overwrapped, lying between them
    for (const a of [Math.PI / 6 + Math.PI, -Math.PI / 6]) { const t = mesh(new THREE.CapsuleGeometry(0.11, 0.42, 6, 16), compo, Math.cos(a) * 0.62, 0.48, Math.sin(a) * 0.62); t.rotation.set(0, -a, Math.PI / 2); g.add(t); }
    // avionics and power boxes in foil
    g.add(mesh(new THREE.BoxGeometry(0.48, 0.2, 0.34), goldFoil, 0.12, 0.45, -0.05), mesh(new THREE.BoxGeometry(0.3, 0.16, 0.26), silverFoil, -0.3, 0.43, 0.12));
    // four beams out to the engine clusters, braced from below
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, dir = V3(Math.cos(a), 0, Math.sin(a)), tip = dir.clone().multiplyScalar(1.42).setY(0.36);
      g.add(beam(dir.clone().multiplyScalar(0.6).setY(0.32), tip, 0.09, craneAlu));
      g.add(rod(dir.clone().multiplyScalar(0.85).setY(0.15), tip.clone().setY(0.28), 0.018, craneAlu));
      // the cluster: a foil-wrapped bracket and two engines canted outward, each with its valve and feed line
      const cl = new THREE.Group(); cl.position.copy(tip); cl.rotation.y = -a;
      cl.add(mesh(new THREE.BoxGeometry(0.34, 0.16, 0.42), goldFoil, 0, 0.04, 0));
      for (const s of [-1, 1]) {
        const e = new THREE.Group(); e.position.set(0.04, -0.06, s * 0.13); e.rotation.set(-s * 0.1, 0, 0.36); // canted out ~21° (plus a little apart), so the jets miss the payload
        e.add(mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 12), craneAlu, 0, 0.02, 0), mesh(new THREE.BoxGeometry(0.06, 0.05, 0.07), M.dark, -0.06, 0.03, 0));
        { const bl = mesh(bellGeo, nozzleHot, 0, -0.02, 0); bl.userData.keep = true; e.add(bl); }
        // injector head and flange, the two propellant valves with their solenoids, the bipod that carries the engine
        e.add(mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.016, 20), craneAlu, 0, 0.018, 0));
        for (let b = 0; b < 8; b++) { const ba = b / 8 * Math.PI * 2; e.add(mesh(boltGeo, M.tung, Math.cos(ba) * 0.054, 0.029, Math.sin(ba) * 0.054)); }
        for (const vz of [-0.034, 0.034]) { const sv = mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.055, 12), M.dark, -0.02, 0.06, vz); sv.rotation.x = Math.PI / 2; e.add(sv, mesh(new THREE.BoxGeometry(0.03, 0.024, 0.03), craneAlu, -0.02, 0.045, vz)); }
        e.add(rod(V3(-0.05, 0.03, 0.04), V3(-0.02, 0.15, 0.09), 0.006, craneAlu), rod(V3(-0.05, 0.03, -0.04), V3(-0.02, 0.15, -0.09), 0.006, craneAlu), rod(V3(0.05, 0.03, 0), V3(0.02, 0.15, 0), 0.006, craneAlu));
        const pl = new THREE.Mesh(new THREE.CylinderGeometry(PL.R, PL.R, 2.4, 20, 1, false), plumeMat()); pl.scale.y = PL.Y; pl.position.y = -0.37 - 1.2 * PL.Y; pl.frustumCulled = false; plumes.push(pl.material); e.add(pl);
        const hz = new THREE.Mesh(hazeGeo, hazeMat(pl.material.uniforms.thr)); hz.position.y = -0.37; hz.layers.set(HZ_LAYER); hz.frustumCulled = false; e.add(hz);
        nozzles.push(e);
        cl.add(e);
        g.add(rod(V3(Math.cos(a) * 0.6, 0.42, Math.sin(a) * 0.6), tip.clone().setY(0.42).addScaledVector(V3(-Math.sin(a), 0, Math.cos(a)), s * 0.1), 0.009, M.dark));
      }
      g.add(cl);
    }
    // landing radar (terminal descent sensor): six antennas on a canted plate underneath
    const tds = new THREE.Group(); tds.position.set(-0.5, 0.08, -0.45); tds.rotation.set(0.3, 0.6, 0);
    tds.add(mesh(new THREE.BoxGeometry(0.62, 0.035, 0.34), craneAlu));
    for (let i = 0; i < 6; i++) tds.add(mesh(new THREE.BoxGeometry(0.15, 0.02, 0.12), M.white, -0.21 + (i % 3) * 0.21, -0.025, i < 3 ? -0.08 : 0.08));
    g.add(tds);
    // bridle/umbilical device and the three release points the scout hangs from
    g.add(mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.18, 20), craneAlu, 0, 0.08, 0), mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.03, 20), goldFoil, 0, 0.0, 0));
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; g.add(mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.1, 10), M.dark, Math.cos(a) * 0.3, 0.06, Math.sin(a) * 0.3)); }
    // --- the rest of the structure: lower ring frame, posts and diagonal truss tubes between the decks
    for (let k = 0; k < 8; k++) {
      const a0 = k / 8 * Math.PI * 2 + Math.PI / 8, a1 = (k + 1) / 8 * Math.PI * 2 + Math.PI / 8;
      const p0 = V3(Math.cos(a0) * 0.98, 0.05, Math.sin(a0) * 0.98), p1 = V3(Math.cos(a1) * 0.98, 0.05, Math.sin(a1) * 0.98);
      g.add(beam(p0, p1, 0.045, craneAlu), rod(p0, p0.clone().setY(0.3), 0.02, craneAlu), rod(p0.clone().setY(0.3), p1, 0.011, craneAlu));
      g.add(mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), craneAlu, p0.x, p0.y, p0.z)); // node fittings
    }
    // tank saddles and girth straps, helium tank cradles
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 2 + k * Math.PI * 2 / 3, c = V3(Math.cos(a) * 0.55, 0.78, Math.sin(a) * 0.55);
      g.add(mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.06, 20, 1, true), craneAlu, c.x, 0.46, c.z));
      // outlet line: down from the tank's bottom, along the deck, out to the nearest two engine clusters
      for (const j of [0, 1]) {
        const ea = Math.PI / 4 + ((k + j) % 4) * Math.PI / 2, tipP = V3(Math.cos(ea) * 1.3, 0.38, Math.sin(ea) * 1.3);
        g.add(tube([V3(c.x, 0.42, c.z), V3(c.x * 0.8, 0.37, c.z * 0.8), V3(Math.cos(ea) * 0.8, 0.37, Math.sin(ea) * 0.8), tipP], 0.012, craneAlu));
      }
      // instrumentation bosses and the fill/drain valve on top
      g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 10), craneAlu, c.x, c.y + 0.37, c.z), mesh(new THREE.BoxGeometry(0.05, 0.04, 0.05), M.dark, c.x, c.y + 0.42, c.z));
    }
    for (const a of [Math.PI / 6 + Math.PI, -Math.PI / 6]) {
      const c = V3(Math.cos(a) * 0.62, 0.48, Math.sin(a) * 0.62), ax = V3(-Math.sin(a), 0, Math.cos(a));
      for (const s of [-0.16, 0.16]) { const m = mesh(new THREE.TorusGeometry(0.115, 0.01, 6, 24), craneAlu, c.x + ax.x * s, c.y, c.z + ax.z * s); g.add(lk(m, m.position.clone().add(ax))); }
      g.add(tube([c.clone().addScaledVector(ax, 0.3), c.clone().addScaledVector(ax, 0.38).setY(0.42), V3(0, 0.4, 0)], 0.008, craneAlu)); // pressurant line to the regulator
    }
    g.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.1), craneAlu, 0, 0.4, 0)); // pressure regulator panel
    // underside: a quilted blanket over the deck, the avionics and power boxes bolted beneath, an IMU, pyro and cable boxes
    // the underside: eight blanket panels, each its own quilt, sagging a little between the radial beams that carry the deck
    for (let k = 0; k < 8; k++) {
      const a0 = k / 8 * Math.PI * 2 + Math.PI / 8, pm = [mli, mli, silverFoil, mli, goldFoil, mli, mli, silverFoil][k];
      g.add(mesh(new THREE.CylinderGeometry(0.89, 0.89, 0.016, 2, 1, false, a0 + 0.02, Math.PI / 4 - 0.04), pm, 0, 0.128 - (k % 3) * 0.006, 0));
      const d = V3(Math.cos(a0), 0, Math.sin(a0));
      g.add(beam(d.clone().multiplyScalar(0.2).setY(0.1), d.clone().multiplyScalar(0.95).setY(0.1), 0.045, craneAlu));
    }
    for (const [x, z, w, d, h, mat] of [[0.42, 0.2, 0.3, 0.22, 0.12, goldFoil], [-0.38, 0.32, 0.26, 0.2, 0.1, silverFoil], [0.3, -0.42, 0.22, 0.26, 0.11, mli], [-0.45, -0.1, 0.18, 0.16, 0.08, craneAlu], [0.05, 0.5, 0.2, 0.14, 0.09, M.dark]])
      g.add(mesh(new THREE.BoxGeometry(w, h, d), mat, x, 0.12 - h / 2, z));
    for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; g.add(mesh(new THREE.BoxGeometry(0.03, 0.03, 0.05), M.dark, Math.cos(a) * 0.72, 0.105, Math.sin(a) * 0.72)); }
    // black blankets over the deck between the tanks, more foil boxes
    for (let k = 0; k < 3; k++) { const a = Math.PI / 2 + Math.PI / 3 + k * Math.PI * 2 / 3; g.add(mesh(new THREE.BoxGeometry(0.42, 0.05, 0.3), mli, Math.cos(a) * 0.52, 0.37, Math.sin(a) * 0.52).rotateY(-a)); }
    g.add(mesh(new THREE.BoxGeometry(0.22, 0.12, 0.18), goldFoil, -0.05, 0.42, 0.42), mesh(new THREE.BoxGeometry(0.18, 0.1, 0.22), silverFoil, 0.42, 0.41, 0.1));
    // cable harnesses along the beams, tie-wrapped
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, d = V3(Math.cos(a), 0, Math.sin(a)), n = V3(-d.z, 0, d.x);
      const h0 = d.clone().multiplyScalar(0.62).setY(0.395).addScaledVector(n, 0.06), h1 = d.clone().multiplyScalar(1.3).setY(0.395).addScaledVector(n, 0.06);
      g.add(tube([h0, h0.clone().lerp(h1, 0.5).setY(0.405), h1], 0.016, harness));
      for (let i = 1; i < 6; i++) { const p = h0.clone().lerp(h1, i / 6); g.add(lk(mesh(new THREE.TorusGeometry(0.018, 0.004, 4, 10), M.white, p.x, p.y, p.z), p.clone().add(d))); }
    }
    // antennas: a UHF helix mast and a low-gain patch on top, the X-band horn
    g.add(rod(V3(0.7, 0.33, -0.3), V3(0.7, 0.75, -0.3), 0.012, craneAlu), mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 12), M.white, 0.7, 0.86, -0.3));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.02, 20), M.white, -0.66, 0.36, -0.36));
    { const horn = mesh(new THREE.CylinderGeometry(0.07, 0.03, 0.14, 16, 1, true), craneAlu, -0.2, 0.42, -0.62); horn.rotation.x = -0.5; g.add(horn); }
    // bolts round the deck's edge and the ring frame's nodes
    for (let k = 0; k < 64; k++) { const a = k / 64 * Math.PI * 2, r = 0.9 / Math.cos(((a + Math.PI / 8) % (Math.PI / 4)) - Math.PI / 8) * 0.985; g.add(mesh(boltGeo, M.tung, Math.cos(a) * r, 0.349, Math.sin(a) * r)); }
    // --- greebles: avionics boxes with connectors round the deck, cable runs from them to the centre, propellant-line valves
    // and transducers, gussets at the beam roots, a harness tied round the ring frame
    { let sd = 7; const rr = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      const mats = [goldFoil, silverFoil, craneAlu, M.dark, mli];
      for (let k = 0; k < 22; k++) {
        const a = rr() * Math.PI * 2, r = 0.45 + rr() * 0.42, w = 0.05 + rr() * 0.1, d = 0.04 + rr() * 0.08, h = 0.03 + rr() * 0.06, top = rr() < 0.55;
        const y = top ? 0.345 + h / 2 : 0.12 - h / 2, x = Math.cos(a) * r, z = Math.sin(a) * r, m = mats[(rr() * mats.length) | 0];
        if (top && Math.abs(Math.hypot(x - Math.cos(Math.PI / 2 + Math.round((a - Math.PI / 2) / (Math.PI * 2 / 3)) * Math.PI * 2 / 3) * 0.55, z - Math.sin(Math.PI / 2 + Math.round((a - Math.PI / 2) / (Math.PI * 2 / 3)) * Math.PI * 2 / 3) * 0.55)) < 0.4) continue; // not inside a tank
        const bx = mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z); bx.rotation.y = -a; g.add(bx);
        const n = 1 + ((rr() * 3) | 0), out = V3(Math.cos(a), 0, Math.sin(a)), tg = V3(-Math.sin(a), 0, Math.cos(a));
        for (let c = 0; c < n; c++) { const cp = V3(x, y, z).addScaledVector(tg, (c - (n - 1) / 2) * 0.022).addScaledVector(out, -w / 2 - 0.006);
          const cn = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 10), M.tung, cp.x, cp.y, cp.z); g.add(lk(cn, cp.clone().add(out)).rotateX(Math.PI / 2));
          if (c === 0) g.add(tube([cp, cp.clone().addScaledVector(out, -0.06).setY(top ? 0.36 : 0.11), V3(Math.cos(a + 0.3) * 0.22, top ? 0.36 : 0.11, Math.sin(a + 0.3) * 0.22)], 0.006, harness)); }
      }
      for (let k = 0; k < 3; k++) { const a = Math.PI / 2 + k * Math.PI * 2 / 3, c = V3(Math.cos(a) * 0.55 * 0.8, 0.37, Math.sin(a) * 0.55 * 0.8);
        g.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 12), craneAlu, c.x, c.y + 0.02, c.z), mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 10), M.dark, c.x + 0.03, c.y + 0.04, c.z)); }
      for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + k * Math.PI / 2, d = V3(Math.cos(a), 0, Math.sin(a)), n = V3(-d.z, 0, d.x);
        for (const sg of [-1, 1]) { const gp = d.clone().multiplyScalar(0.68).setY(0.3).addScaledVector(n, sg * 0.05); const gu = mesh(new THREE.BoxGeometry(0.012, 0.09, 0.12), craneAlu, gp.x, gp.y, gp.z); gu.rotation.y = -a; g.add(gu); } }
      const ring = []; for (let k = 0; k <= 48; k++) { const a = k / 48 * Math.PI * 2; ring.push(V3(Math.cos(a) * 0.93, 0.19 + 0.01 * Math.sin(a * 5), Math.sin(a) * 0.93)); }
      g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring, true), 120, 0.014, 6, true), harness));
      for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2, p = V3(Math.cos(a) * 0.93, 0.19 + 0.01 * Math.sin(a * 5), Math.sin(a) * 0.93); g.add(lk(mesh(new THREE.TorusGeometry(0.016, 0.004, 4, 10), M.white, p.x, p.y, p.z), p.clone().add(V3(-Math.sin(a), 0, Math.cos(a))))); }
    }
    g.userData.plumes = plumes; g.userData.nozzles = nozzles;
    return bakeAO(bake(g, o => o.userData.keep));
  }
  // the scout: a small four-rotor drone. A white composite shell over a gold-foil belly, a gimballed camera and two lights in
  // the nose, stereo navigation cameras underneath, folding carbon arms with bell motors and two-blade rotors, nav lights.
  const roundBox = (w, d, h, r, bev) => {
    const s = new THREE.Shape(), x = w / 2 - r, z = d / 2 - r;
    s.absarc(x, z, r, 0, Math.PI / 2); s.absarc(-x, z, r, Math.PI / 2, Math.PI); s.absarc(-x, -z, r, Math.PI, Math.PI * 1.5); s.absarc(x, -z, r, Math.PI * 1.5, Math.PI * 2);
    const gm = new THREE.ExtrudeGeometry(s, { depth: h - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 4, curveSegments: 10 });
    gm.rotateX(-Math.PI / 2); gm.translate(0, -(h - 2 * bev) / 2, 0); gm.computeVertexNormals(); return gm;
  };
  const shellMat = surfMat({ roughness: 0.45, metalness: 0, envMapIntensity: 0.6 }, `
    float pl = smoothstep(.003, .001, abs(vLP.z - .06)) + smoothstep(.003, .001, abs(abs(vLP.x) - .1)) * step(.06, vLP.y);
    diffuseColor.rgb = vec3(.78, .77, .74) * (1. - .35 * pl) * (.95 + .08 * vn3(vLP * 40.));
    bH = -pl * .0008;
    { // a film of dust settled on the top faces, and wear: scuffs and darker grime toward the edges and round the seams
      float fw = max(length(fwidth(vLP)), 1e-5), up = smoothstep(.3, .95, normalize(vON).y);
      float dn = vn3(vLP * 90.) * .6 + vn3(vLP * 260.) * .4 * (1. - smoothstep(.0015, .006, fw));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.6, .43, .3), up * smoothstep(.45, .85, dn) * .35);
      float sc = smoothstep(.72, .8, vn3(vec3(vLP.x * 30., vLP.y * 400., vLP.z * 30.))) * (1. - smoothstep(.001, .004, fw));
      diffuseColor.rgb *= 1. - sc * .12 - pl * .1 * vn3(vLP * 70.); rM += up * dn * .4;
    }`, '', surfU);
  const droneFoil = foil('.86, .6, .27', 75); // finer crinkle at the scout's scale
  const glass = new THREE.MeshStandardMaterial({ color: 0x050608, metalness: 0.2, roughness: 0.04, envMap: env, envMapIntensity: 2 });
  const bladeGeo = (() => { // a cambered airfoil (NACA 4-digit form) along +x from the hub, chord tapering, twisted 24° at the root to 6° at the tip
    const S = 16, C = 9, pos = [], idx = [];
    for (let i = 0; i <= S; i++) {
      const f = i / S, x = 0.016 + f * 0.174;
      const chord = (0.031 - 0.013 * f) * (f > 0.82 ? 0.25 + 0.75 * Math.sqrt(Math.max(0, 1 - ((f - 0.82) / 0.18) ** 2)) : 1);
      const tw = 0.42 - 0.32 * f, th = 0.13 - 0.05 * f;
      for (let k = 0; k < C * 2; k++) {
        const up = k < C, xc = up ? 0.5 - 0.5 * Math.cos(Math.PI * k / (C - 1)) : 0.5 + 0.5 * Math.cos(Math.PI * (k - C) / (C - 1));
        const yt = 5 * th * (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc ** 3 - 0.1036 * xc ** 4);
        const yc = 0.05 * (xc < 0.4 ? (0.8 * xc - xc * xc) / 0.16 : (0.2 + 0.8 * xc - xc * xc) / 0.36);
        const yy = (yc + (up ? yt : -yt)) * chord, zz = (xc - 0.25) * chord;
        pos.push(x, yy * Math.cos(tw) + zz * Math.sin(tw), -yy * Math.sin(tw) + zz * Math.cos(tw));
      }
    }
    for (let i = 0; i < S; i++) for (let k = 0; k < C * 2; k++) { const a = i * C * 2 + k, b = i * C * 2 + (k + 1) % (C * 2), c = a + C * 2, d = b + C * 2; idx.push(a, b, c, b, d, c); }
    const gm = new THREE.BufferGeometry(); gm.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gm.setIndex(idx); gm.computeVertexNormals(); return gm;
  })();
  // carbon-fibre tubes: a 2x2 twill of 2.5 mm tows under clear coat, the tows catching the light by their direction
  const weaveMat = surfMat({ roughness: 0.28, metalness: 0.15, envMapIntensity: 0.9 }, `
    float fw = max(length(fwidth(vLP)), 1e-5), aa = 1. - smoothstep(.0007, .0028, fw);
    vec2 q = vec2(atan(vLP.z, vLP.x) * .015, vLP.y) / .0025, cq = floor(q), f2 = fract(q);
    float tw = mod(cq.x + cq.y, 4.) < 2. ? 1. : 0., edge = min(min(f2.x, 1. - f2.x), min(f2.y, 1. - f2.y));
    diffuseColor.rgb = vec3(.03, .032, .036) * (1. + aa * (tw * .9 - .2 + smoothstep(0., .18, edge) * .25));
    rM = 1. - aa * tw * .3; bH = aa * smoothstep(0., .25, edge) * .00012;`, '', surfU);
  // motor bells: dark anodised aluminium with cooling windows round the side and spokes on top, the copper windings showing through
  const bellMat = surfMat({ roughness: 0.35, metalness: 0.8, envMapIntensity: 0.8 }, `
    float fw = max(length(fwidth(vLP)), 1e-5), ang = atan(vLP.z, vLP.x), r = length(vLP.xz);
    float slot = lineAA(abs(fract(ang / 6.2831853 * 14.) - .5) * r * 6.2831853 / 14., .0035, fw) * step(abs(vLP.y), .009) * step(.03, r);
    float spoke = 1. - lineAA(abs(fract(ang / 6.2831853 * 6.) - .5) * r * 6.2831853 / 6., .0045, fw);
    spoke *= step(.0155, vLP.y) * smoothstep(.011, .013, r) * smoothstep(.029, .027, r);
    float hole = max(slot, spoke);
    diffuseColor.rgb = mix(vec3(.16, .16, .18) * (.9 + .2 * vn3(vLP * 300.)), vec3(.32, .16, .07), hole);
    rM = mix(1., 1.8, hole); bH = -hole * .0008;`, '', surfU);
  const decal = (w, h, draw) => { // a printed label: canvas texture, mipmapped and anisotropic
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, metalness: 0, envMap: env, envMapIntensity: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
  };
  const idLabel = decal(512, 256, (x, w, h) => {
    x.fillStyle = '#e8e5dd'; x.fillRect(0, 0, w, h); x.fillStyle = '#1a1a1a';
    x.font = 'bold 54px Inter, Helvetica, sans-serif'; x.fillText('ARES-7 SCOUT', 22, 70);
    x.font = '28px "Share Tech Mono", monospace'; x.fillText('FLIGHT MODEL FM-2   S/N 0007', 24, 118); x.fillText('MASS 1.92 kg   CG REF A', 24, 152);
    for (let i = 0; i < 60; i++) { const bw = 2 + (i * 7919 % 5); x.fillRect(24 + i * 7.4, 178, bw, 54); }
    x.strokeStyle = '#1a1a1a'; x.lineWidth = 6; x.strokeRect(3, 3, w - 6, h - 6);
  });
  const warnLabel = decal(256, 96, (x, w, h) => {
    x.fillStyle = '#e3b21c'; x.fillRect(0, 0, w, h); x.fillStyle = '#141414';
    x.beginPath(); x.moveTo(48, 14); x.lineTo(84, 80); x.lineTo(12, 80); x.closePath(); x.fill();
    x.fillStyle = '#e3b21c'; x.font = 'bold 44px Inter, sans-serif'; x.fillText('!', 41, 74);
    x.fillStyle = '#141414'; x.font = 'bold 24px Inter, sans-serif'; x.fillText('ROTATING', 98, 44); x.fillText('BLADES', 98, 74);
  });
  const portLabel = decal(128, 64, (x, w, h) => { x.fillStyle = '#2a2a2c'; x.fillRect(0, 0, w, h); x.fillStyle = '#d9d6cf'; x.font = 'bold 20px "Share Tech Mono", monospace'; x.fillText('SVC  J3', 14, 26); x.fillText('ARM  J4', 14, 52); });
  function makeDrone() {
    const g = new THREE.Group(), arms = [], rotors = [];
    const carbon = surfMat({ roughness: 0.4, metalness: 0.3 }, `
      diffuseColor.rgb = vec3(.035, .036, .04) * (.85 + .3 * vn3(vLP * 60.)); rM = .9;`, '', surfU);
    // belly in foil, shell on top, battery radiator fins at the back
    g.add(mesh(roundBox(0.34, 0.44, 0.09, 0.07, 0.02), droneFoil, 0, -0.01, 0));
    g.add(mesh(roundBox(0.31, 0.4, 0.07, 0.065, 0.025), shellMat, 0, 0.06, 0.005));
    for (let i = 0; i < 5; i++) g.add(mesh(new THREE.BoxGeometry(0.2, 0.05, 0.004), M.alu, 0, 0.0, 0.225 + i * 0.012));
    // top: radio puck and whip, vents
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.016, 32), M.white, 0.06, 0.103, 0.08), mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.002, 32), M.dark, 0.06, 0.1115, 0.08));
    g.add(mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.012, 14), M.alu, -0.08, 0.101, 0.12), mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.02, 10), M.dark, -0.08, 0.117, 0.12));
    for (let i = 0; i < 8; i++) g.add(mesh(new THREE.TorusGeometry(0.0042, 0.0009, 4, 10), M.tung, -0.08, 0.129 + i * 0.0026, 0.12).rotateX(Math.PI / 2));
    g.add(mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.09, 6), M.dark, -0.08, 0.186, 0.12), mesh(new THREE.SphereGeometry(0.0035, 8, 6), M.dark, -0.08, 0.232, 0.12));
    g.add(mesh(new THREE.BoxGeometry(0.03, 0.004, 0.03), M.white, 0.1, 0.098, -0.12), mesh(new THREE.BoxGeometry(0.02, 0.0015, 0.02), droneFoil, 0.1, 0.1005, -0.12));
    // cooling grille: a recessed frame with louvres
    g.add(mesh(new THREE.BoxGeometry(0.094, 0.004, 0.066), M.dark, -0.04, 0.0955, -0.038));
    for (let i = 0; i < 7; i++) { const lv = mesh(new THREE.BoxGeometry(0.084, 0.0016, 0.007), M.alu, -0.04, 0.0975, -0.064 + i * 0.0087); lv.rotation.x = 0.5; g.add(lv); }
    // printed labels: ID plate on the top, a warning on each side, the service-port label by the connectors
    { const lb = mesh(new THREE.PlaneGeometry(0.084, 0.042), idLabel, -0.065, 0.0952, 0.1); lb.rotation.x = -Math.PI / 2; g.add(lb); }
    for (const sx of [-1, 1]) { const wl = mesh(new THREE.PlaneGeometry(0.05, 0.019), warnLabel, sx * 0.1905, -0.01, -0.08); wl.rotation.y = sx * Math.PI / 2; g.add(wl); }
    { const pl = mesh(new THREE.PlaneGeometry(0.034, 0.017), portLabel, 0.1905, -0.012, 0.075); pl.rotation.y = Math.PI / 2; g.add(pl); }
    // service connectors on the right flank: circular mil-spec plugs with knurled collars and a dust cap on a lanyard
    for (const [zz, r] of [[0.035, 0.011], [0.06, 0.008]]) {
      const c1 = mesh(new THREE.CylinderGeometry(r * 1.25, r * 1.25, 0.004, 6), M.alu, 0.192, -0.012, zz); c1.rotation.z = Math.PI / 2; g.add(c1);
      const c2 = mesh(new THREE.CylinderGeometry(r, r, 0.01, 20), M.dark, 0.198, -0.012, zz); c2.rotation.z = Math.PI / 2; g.add(c2);
      const c3 = mesh(new THREE.CylinderGeometry(r * 0.75, r * 0.75, 0.002, 20), M.tung, 0.2035, -0.012, zz); c3.rotation.z = Math.PI / 2; g.add(c3);
    }
    g.add(tube([V3(0.2, -0.012, 0.047), V3(0.21, -0.03, 0.05), V3(0.206, -0.04, 0.06)], 0.0011, M.dark));
    // nose: gimbal yoke, camera ball, lens; two lights; stereo navigation cameras looking down
    const gim = new THREE.Group(); gim.position.set(0, -0.03, -0.235);
    gim.add(mesh(new THREE.BoxGeometry(0.012, 0.07, 0.05), M.alu, -0.058, 0.01, 0), mesh(new THREE.BoxGeometry(0.012, 0.07, 0.05), M.alu, 0.058, 0.01, 0), mesh(new THREE.BoxGeometry(0.128, 0.012, 0.05), M.alu, 0, 0.045, 0));
    gim.add(mesh(new THREE.SphereGeometry(0.05, 24, 16), carbon));
    const lens = mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.03, 24), M.alu, 0, 0, -0.045); lens.rotation.x = Math.PI / 2; gim.add(lens);
    const lg = mesh(new THREE.CircleGeometry(0.022, 32), glass, 0, 0, -0.0605); lg.rotation.y = Math.PI; gim.add(lg);
    gim.add(mesh(new THREE.TorusGeometry(0.0235, 0.002, 6, 32), M.dark, 0, 0, -0.0605), mesh(new THREE.TorusGeometry(0.012, 0.0012, 6, 24), M.tung, 0, 0, -0.058));
    for (let b = 0; b < 4; b++) { const a = b / 4 * Math.PI * 2 + 0.4; gim.add(mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.002, 6), M.tung, Math.cos(a) * 0.04, Math.sin(a) * 0.04, -0.0455).rotateX(Math.PI / 2)); }
    g.add(gim);
    for (const sx of [-0.1, 0.1]) { g.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.012), M.dark, sx, -0.02, -0.222)); const l = mesh(new THREE.CircleGeometry(0.014, 16), new THREE.MeshBasicMaterial({ color: 0xfff4dd }), sx, -0.02, -0.2285); l.rotation.y = Math.PI; g.add(l); }
    for (const sx of [-0.035, 0.035]) { const c = mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 12), M.dark, sx, -0.06, -0.15); g.add(c); g.add(mesh(new THREE.CircleGeometry(0.008, 20), glass, sx, -0.0705, -0.15).rotateX(Math.PI / 2), mesh(new THREE.TorusGeometry(0.0095, 0.0015, 6, 20), M.alu, sx, -0.0705, -0.15).rotateX(Math.PI / 2)); }
    // landing legs
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const a = V3(sx * 0.11, -0.04, sz * 0.15), m = V3(sx * 0.14, -0.1, sz * 0.18), b = V3(sx * 0.155, -0.155, sz * 0.195);
      g.add(tube([a, m, b], 0.0055, carbon), mesh(new THREE.BoxGeometry(0.03, 0.014, 0.024), M.alu, a.x, a.y + 0.004, a.z));
      g.add(rod(a.clone().lerp(m, 0.3), a.clone().lerp(m, 0.75), 0.0085, M.dark));
      const ft = mesh(new THREE.SphereGeometry(0.013, 14, 10), M.dark, b.x, b.y - 0.004, b.z); ft.scale.y = 0.6; g.add(ft);
    }
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.35, metalness: 0.2, transparent: true, opacity: 1, envMap: env, side: THREE.DoubleSide });
    const discMat = new THREE.MeshBasicMaterial({ color: 0x26262a, transparent: true, opacity: 0, depthWrite: false });
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, hinge = new THREE.Group();
      hinge.position.set(Math.cos(a) * 0.14, 0.02, Math.sin(a) * 0.17); hinge.rotation.y = -a;
      hinge.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.045, 14), M.alu)); // hinge knuckle
      const arm = mesh(new THREE.CylinderGeometry(0.012, 0.017, 0.34, 18), weaveMat, 0.18, 0, 0); arm.rotation.z = Math.PI / 2; hinge.add(arm);
      // bell motor: stator mount, spinning bell with cooling slots
      hinge.add(mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.02, 20), M.dark, 0.36, 0.005, 0), mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.032, 40), bellMat, 0.36, 0.031, 0), mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 10), M.dark, 0.36, 0.055, 0));
      // nav light under the motor: red on the left, green on the right
      hinge.add(mesh(new THREE.SphereGeometry(0.009, 10, 8), new THREE.MeshBasicMaterial({ color: Math.cos(a) < 0 ? 0xff3020 : 0x30ff60 }), 0.36, -0.012, 0));
      const rotor = new THREE.Group(); rotor.position.set(0.36, 0.068, 0);
      for (const s of [0, Math.PI]) { const b = new THREE.Mesh(bladeGeo, bladeMat); b.rotation.y = s; if (k % 2) b.scale.z = -1; rotor.add(b); }
      rotor.add(mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.012, 20), M.dark), mesh(new THREE.SphereGeometry(0.011, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.alu, 0, 0.006, 0));
      for (const sx of [-0.01, 0.01]) rotor.add(mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.003, 8), M.tung, sx, 0.0065, 0.008));
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.19, 32), discMat); disc.rotation.x = -Math.PI / 2; rotor.add(disc);
      hinge.add(rotor); g.add(hinge); arms.push(hinge); rotors.push(rotor);
    }
    // --- finer parts: a seam trim between shell and belly, screws, a hatch with latches, a lidar puck and a sun sensor,
    // a nose sensor bar, motor wiring along the arms, arm braces and hinge locks, status LEDs and an orange ID stripe
    g.add(mesh(roundBox(0.325, 0.415, 0.012, 0.068, 0.004), M.dark, 0, 0.03, 0.003));
    for (const [x, z] of [[-0.13, -0.17], [0.13, -0.17], [-0.13, 0.17], [0.13, 0.17], [0, -0.18], [0, 0.18], [-0.14, 0], [0.14, 0]]) g.add(mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.004, 8), M.alu, x, 0.099, z));
    g.add(mesh(new THREE.BoxGeometry(0.12, 0.004, 0.1), M.white, 0.02, 0.1, -0.02));
    for (const x of [-0.035, 0.075]) g.add(mesh(new THREE.BoxGeometry(0.012, 0.006, 0.016), M.alu, x, 0.102, -0.075));
    g.add(mesh(new THREE.BoxGeometry(0.31, 0.003, 0.02), new THREE.MeshStandardMaterial({ color: 0xd2561c, roughness: 0.5 }), 0, 0.0975, 0.15));
    g.add(mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.03, 20), M.dark, 0, -0.072, 0.05), mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 20), glass, 0, -0.092, 0.05));
    g.add(mesh(new THREE.BoxGeometry(0.03, 0.01, 0.03), M.white, 0.1, 0.104, 0.15), mesh(new THREE.BoxGeometry(0.018, 0.004, 0.018), glass, 0.1, 0.11, 0.15));
    g.add(mesh(new THREE.BoxGeometry(0.16, 0.022, 0.02), M.dark, 0, 0.035, -0.215));
    for (const x of [-0.05, 0, 0.05]) g.add(mesh(new THREE.CircleGeometry(0.006, 12), glass, x, 0.035, -0.2255).rotateY(Math.PI));
    for (const [x, c] of [[-0.06, 0x30ff60], [0.06, 0x20a0ff]]) g.add(mesh(new THREE.SphereGeometry(0.005, 8, 6), new THREE.MeshBasicMaterial({ color: c }), x, 0.06, 0.225));
    for (const h of arms) {
      h.add(tube([V3(0.02, -0.015, 0), V3(0.18, -0.019, 0), V3(0.345, -0.012, 0)], 0.0035, harness));       // motor wires
      h.add(rod(V3(0.02, -0.03, 0.0), V3(0.16, -0.012, 0), 0.004, M.alu));                                     // brace
      h.add(mesh(new THREE.BoxGeometry(0.03, 0.012, 0.03), M.alu, 0.03, 0.022, 0));                             // hinge lock
      h.add(mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.03, 14), M.dark, 0.36, -0.022, 0));                 // motor mount
      h.add(mesh(new THREE.BoxGeometry(0.045, 0.012, 0.026), M.dark, 0.075, -0.024, 0));                       // ESC under the arm
      for (let f = 0; f < 6; f++) h.add(mesh(new THREE.BoxGeometry(0.04, 0.006, 0.0014), M.alu, 0.075, -0.033, -0.01 + f * 0.004)); // its heatsink fins
      for (const cx of [0.13, 0.22, 0.3]) h.add(mesh(new THREE.TorusGeometry(0.0155, 0.0016, 4, 14), M.dark, cx, -0.002, 0).rotateY(Math.PI / 2));     // cable clips
      for (let b = 0; b < 4; b++) { const a = b / 4 * Math.PI * 2 + 0.785; h.add(mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.002, 6), M.tung, 0.36 + Math.cos(a) * 0.006, 0.066, Math.sin(a) * 0.006)); }
    }
    g.userData = { arms, rotors, bladeMat, discMat, spin: 0 };
    return bakeAO(bake(g, o => arms.includes(o)));
  }
  function setDrone(d, unfold, rpm, dt) { // unfold 0 folded up .. 1 flying; rpm 0..1
    const u = d.userData;
    u.arms.forEach(h => { h.rotation.z = lerp(1.45, 0.06, unfold); });
    u.spin += rpm * dt * 140; u.rotors.forEach((r, k) => { r.rotation.y = u.spin * (k % 2 ? 1 : -1); });
    u.bladeMat.opacity = 1 - sstep(0.35, 0.8, rpm); u.discMat.opacity = sstep(0.3, 0.8, rpm) * 0.35;
  }
  // parachute: a 21.5 m disk-gap-band (about 16 m across inflated) in orange and white gores, 80 lines gathered to one riser.
  // Inflation is crown first, as in the flight footage: the ram air runs up the streamer and blows a bulb at the apex, the bulb
  // swells down the canopy with the mouth still pinched (a squid), then the skirt snaps open; after it the canopy breathes (area pulsing at ~2 Hz while still
  // supersonic) and lobes a little. Between the radial tapes the fabric bulges out, and the band's hem scallops between lines.
  const CHUTE = { R: 7.9, Rh: 7.6, D: 7.9, gores: 80 };
  const chuteU = { inflate: { value: 0 }, pack: { value: 1 }, breath: { value: 0 }, time: U.time };
  const CHUTE_GLSL = `
    float chH(vec3 p){ return clamp(-p.y / ${CHUTE.D.toFixed(2)}, 0., 1.); }
    float chFl(float h){ return clamp(inflate * 1.7 - h * .7, 0., max(inflate, 0.)); }    // crown first, skirt last
    float chBr(float h, float a){ return 1. + breath * sin(time * 13.8 + h * 1.2) + .025 * inflate * sin(a * 2. + time * 2.3) + .015 * inflate * sin(a * 3. - time * 3.1); }
    float chGx(float a){ return 2. * fract(a / 6.2831853 * ${CHUTE.gores}.) - 1.; }`;
  const chuteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide, envMap: env, envMapIntensity: 0.3 });
  chuteMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, chuteU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nuniform float inflate, pack, breath, time; varying vec3 vLP; ${NOISE} ${CHUTE_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float a = atan(position.z, position.x), x = chGx(a), fl = chFl(chH(position));
          objectNormal = normalize(objectNormal + vec3(-sin(a), 0., cos(a)) * x * .9 * fl); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLP = position;
        float ang = atan(position.z, position.x), h = chH(position), fl = chFl(h), x = chGx(ang), bul = 1. - x * x;
        // in the bag (pack = 1), stripped out to a long streamer, then filling from the mouth up
        float rs = mix(mix(.05, .025, pack), 1., fl) * chBr(h, ang);
        transformed.xz = position.xz * rs + normalize(position.xz + 1e-4) * bul * .17 * fl * smoothstep(.0, .1, h);
        transformed.y = mix(position.y * mix(1.6, .22, pack), position.y, clamp(inflate * 1.3, 0., 1.)) + bul * .5 * smoothstep(.94, 1., h) * fl;
        // flutter while it fills, a slow ripple after
        float fz = fl * (1. - fl) * 4. * step(inflate, 1.);
        transformed += normal * (vn3(vec3(position.xz * .9, time * (3. + 30. * fz))) - .5) * (.12 * inflate + .9 * fz);
        transformed.xz *= 1. + fz * .12 * sin(ang * 2. + 1.3 + h * 3.);   // fills a little lopsided`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vLP; ${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float ang = atan(vLP.z, vLP.x) / 6.2831853 + .5, gore = floor(ang * ${CHUTE.gores}.), gx = fract(ang * ${CHUTE.gores}.);
        float rr = length(vLP.xz), band = step(vLP.y, -5.);
        float ring = band > .5 ? 9. : floor(rr / 2.);
        float red = step(.5, h13(vec3(gore, ring, 7.))) * step(.9, rr);
        vec3 c = mix(vec3(.93, .91, .87), vec3(.86, .3, .1), red);
        // radial tapes on the seams, circumferential tapes at the ring joins, the vent band
        float tape = max(smoothstep(.12, .02, min(gx, 1. - gx)), smoothstep(.1, .02, abs(fract(rr / 2.) - .5) * 2. * (1. - band)));
        tape = max(tape, band * smoothstep(.12, .03, min(abs(vLP.y + 5.05), abs(vLP.y + ${(-CHUTE.D).toFixed(2)} * -1.) )));
        diffuseColor.rgb = mix(c, vec3(.96, .95, .92), tape * .7);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // the fabric is thin: lit through by the bright sky behind it (the tapes, doubled, block more)
        totalEmissiveRadiance += diffuseColor.rgb * .32 * (1. - tape * .5);`);
  };
  function makeChute() {
    const g = new THREE.Group();
    // apex vent at y=0; the disk domes down to y=-4.6, a gap, then the band from -5.0 to the hem at -7.9
    const diskP = []; for (let i = 0; i <= 16; i++) { const t = i / 16, a = t * 1.22; diskP.push([0.55 + Math.sin(a) * 7.4 / Math.sin(1.22), -(1 - Math.cos(a)) * 4.6 / (1 - Math.cos(1.22))]); }
    const bandP = []; for (let i = 0; i <= 6; i++) { const t = i / 6; bandP.push([lerp(7.95, CHUTE.Rh, t * t), lerp(-5.0, -CHUTE.D, t)]); }
    const disk = new THREE.Mesh(lathe(diskP, CHUTE.gores * 4), chuteMat), bandG = new THREE.Mesh(lathe(bandP, CHUTE.gores * 4), chuteMat);
    disk.frustumCulled = bandG.frustumCulled = false;
    const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xcfc6b8, transparent: true, opacity: 0.3 }));
    const lp = new Float32Array(CHUTE.gores * 12); lines.geometry.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    add(g, disk, bandG, lines);
    g.userData = { lines, lp };
    return g;
  }
  function setChute(c, inflate, conf, pack, snake) { // conf: the confluence in chute-local space; mirrors the shader at the hem (h = 1, on the seams)
    const { lines, lp } = c.userData, f = inflate, t = U.time.value, br = chuteU.breath.value;
    const hf = clamp(f * 1.7 - 0.7, 0, Math.max(f, 0)); // the hem's fill (chFl at h = 1)
    const rs = lerp(lerp(0.05, 0.025, pack), 1, hf), yb = lerp(-CHUTE.D * lerp(1.6, 0.22, pack), -CHUTE.D, clamp(f * 1.3, 0, 1));
    for (let k = 0; k < CHUTE.gores; k++) {
      const a = (k / CHUTE.gores - 0.5) * Math.PI * 2, s = rs * (1 + br * Math.sin(t * 13.8 + 1.2) + 0.025 * f * Math.sin(a * 2 + t * 2.3) + 0.015 * f * Math.sin(a * 3 - t * 3.1));
      const hx = Math.cos(a) * CHUTE.Rh * s, hz = Math.sin(a) * CHUTE.Rh * s, mx = (hx + conf.x) / 2 + snake.x, my = (yb + conf.y) / 2 + snake.y, mz = (hz + conf.z) / 2 + snake.z;
      lp.set([hx, yb, hz, mx, my, mz, mx, my, mz, conf.x, conf.y, conf.z], k * 12);
    }
    lines.geometry.attributes.position.needsUpdate = true; lines.geometry.computeBoundingSphere();
  }
  // plasma. At 5.5 km/s the CO2 ahead of the shield is compressed into a shock layer a few tens of centimetres thick and heated
  // to thousands of kelvin: white at the stagnation point, orange where it wraps the shoulder. It peels off the rim as a shear
  // layer and trails behind as a long turbulent wake of glowing gas and ablation products, cooling to a dull red-brown.
  const shockMat = new THREE.ShaderMaterial({
    uniforms: { heat, cool, time: U.time }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vP, vN, vV; void main(){ vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float heat, cool, time; varying vec3 vP, vN, vV; ${NOISE}
      void main(){
        float r = length(vP.xz), ang = atan(vP.z, vP.x);
        float rim = 1. - abs(dot(normalize(vN), normalize(vV)));
        float stag = exp(-r * r / .9);
        // turbulence carried outward across the face and back along the shear layer
        float n = fbm3(vec3(cos(ang) * 2.5, sin(ang) * 2.5, (r + max(vP.y, 0.)) * 2.2 - time * 11.));
        float n2 = vn3(vec3(cos(ang) * 6., sin(ang) * 6., vP.y * 3. - time * 14.));
        // the shear layer leaves the shoulder and tears up: no clean end to the shell
        float trail = exp(-max(vP.y + .25, 0.) / 1.1) * smoothstep(-.1, .45, n * .9 + n2 * .4 - max(vP.y, 0.) * .22);
        // a glowing gas layer has no hard silhouette: thickest just inside the limb, thinning to nothing at the edge itself
        float face = 1. - rim, edge = smoothstep(.0, .35 + .25 * n2, face);
        float a = (.35 + 1.6 * pow(rim, 2.) + 2.2 * stag) * (.55 + .9 * n) * trail * edge;
        vec3 c = mix(vec3(1., .42, .12), vec3(1., .78, .5), smoothstep(.3, .8, n));
        c = mix(c, vec3(1., .95, .88), stag);
        c = mix(c, vec3(.8, .5, 1.), smoothstep(.75, .95, n) * rim * .3);   // faint violet of ionised CO2 at the limb
        // second phase: slower, cooler, the sheath glows white with a blue edge and hugs the shoulder in a bright rim
        vec3 w = mix(vec3(1., .98, .95), vec3(.7, .82, 1.), smoothstep(.35, .9, rim) * .7);
        c = mix(c, w, cool); a *= 1. + cool * .35;
        gl_FragColor = vec4(c * a * heat * .9, 1.);
      }`,
  });
  const shock = new THREE.Mesh(lathe([[0, -1.2], [0.5, -1.14], [1.2, -0.9], [1.9, -0.65], [2.33, -0.45], [2.52, -0.24], [2.62, 0.02], [2.68, 0.45], [2.9, 1.2], [3.25, 2.4], [3.6, 3.8]], 128), shockMat);
  // the wake: ray-marched through a turbulent cone of glowing gas, emitting and (a little) absorbing
  const WK = { A: 2.35, B: 0.3, Y1: 75 };
  const wakeMat = new THREE.ShaderMaterial({
    uniforms: { heat, cool, time: U.time }, transparent: true, depthWrite: false, side: THREE.BackSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendEquation: THREE.AddEquation,
    vertexShader: `varying vec3 vP, vO; void main(){ vP = position; vO = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform float heat, cool, time; varying vec3 vP, vO;
      const float A = ${WK.A.toFixed(3)}, B = ${WK.B.toFixed(3)}, Y1 = ${WK.Y1.toFixed(1)};
      float h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(mix(h13(i), h13(i+vec3(1,0,0)), f.x), mix(h13(i+vec3(0,1,0)), h13(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(h13(i+vec3(0,0,1)), h13(i+vec3(1,0,1)), f.x), mix(h13(i+vec3(0,1,1)), h13(i+vec3(1,1,1)), f.x), f.y), f.z); }
      float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
      void main(){
        vec3 ro = vO, rd = vP - vO; float t1 = length(rd); rd /= t1;
        // clip the ray to the cone r = A + B y
        float k = A + B * ro.y, a = dot(rd.xz, rd.xz) - B * B * rd.y * rd.y, b = 2. * (dot(ro.xz, rd.xz) - k * B * rd.y), c = dot(ro.xz, ro.xz) - k * k;
        float t0 = 0., disc = b * b - 4. * a * c;
        if (disc > 0. && abs(a) > 1e-5) { float s = sqrt(disc), ta = (-b - s) / (2. * a), tb = (-b + s) / (2. * a); if (ta > tb) { float x = ta; ta = tb; tb = x; }
          if (a > 0.) { t0 = max(t0, ta); t1 = min(t1, tb); } else if (t1 > tb - .01) t0 = max(t0, tb); else t1 = min(t1, ta); }
        if (t1 <= t0) discard;
        // the dither is fixed to the screen, not re-rolled each frame: with no history to average it, a moving dither crawls
        const int N = 18; float dt = (t1 - t0) / float(N), j = ign(gl_FragCoord.xy);
        vec3 L = vec3(0.); float T = 1.;
        for (int i = 0; i < N; i++){
          vec3 p = ro + rd * (t0 + (float(i) + j) * dt);
          float y = p.y, r = length(p.xz), u = clamp(y / 30., 0., 1.), R = A + B * (1. - .5 * cool) * max(y, 0.), rn = r / R;
          if (y < -.3 || y > Y1) continue;
          // stretched along the flow, swept downstream
          // big billows, domain-warped so they roll and tear rather than streak
          vec3 q = vec3(p.x * .32, y * .06 - time * 5.5, p.z * .32);
          { float w = vn3(q * .7 + 2.); q.xz += (vec2(w, fract(w * 7.3)) - .5) * 1.6; q.y += (w - .5) * .8; }
          float n = vn3(q) * .62 + vn3(q * 2.3 + 7.1) * .38;
          float shell = exp(-pow((rn - mix(.84, .45, u)) / mix(.12, .5, u), 2.));
          float core = exp(-r * r / (.03 + y * .012)) * exp(-y / 14.);
          float d = (shell * smoothstep(.46, .78, n) * 1.8 + core * .5) * smoothstep(-.3, .8, y) * exp(-y / 30.) * smoothstep(1., .7, rn);
          float temp = exp(-y / 14.);
          vec3 col = mix(vec3(.45, .1, .03), vec3(1., .46, .14), temp);
          col = mix(col, vec3(1., .88, .7), exp(-y / 1.6) + core * .5);
          col = mix(col, mix(vec3(.55, .62, .8), vec3(.95, .97, 1.), temp), cool * .85);
          float e = d * heat * heat * (1. - .6 * cool);    // builds up with the heating, rather than hanging around at its edges
          L += T * col * e * (.11 + .7 * temp) * dt;
          T *= exp(-e * .5 * dt * (1. - .7 * temp));           // a little soot from the ablating shield, browner downstream
        }
        gl_FragColor = vec4(L, T);
      }`,
  });
  const wake = new THREE.Mesh(new THREE.CylinderGeometry(WK.A + WK.B * WK.Y1, WK.A - WK.B * 0.4, WK.Y1 + 0.4, 48, 1, false), wakeMat); wake.geometry.translate(0, (WK.Y1 - 0.4) / 2, 0);
  const SPARKS = 2400;
  const sparkGeo = new THREE.BufferGeometry(); { const sd = new Float32Array(SPARKS * 4); for (let i = 0; i < SPARKS * 4; i++) sd[i] = Math.random(); sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3)); sparkGeo.setAttribute('seed', new THREE.BufferAttribute(sd, 4)); }
  const sparkMat = new THREE.ShaderMaterial({
    uniforms: { heat, cool, time: U.time, scale: { value: 600 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 seed; uniform float heat, time, scale; varying float vA;
      void main(){
        float age = fract(time * (.9 + seed.w * .8) + seed.x);
        float a = seed.y * 6.2831853, r = 2.1 + seed.z * .3;
        vec3 p = vec3(cos(a) * r, -0.2, sin(a) * r) + vec3(cos(a), 0., sin(a)) * age * (2. + seed.z * 3.) + vec3(0., 1., 0.) * age * (45. + seed.w * 60.);
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        vA = (1. - age) * heat * step(.7, seed.z + heat * .25);
        float ps = (.04 + seed.w * .1) * scale / -mv.z; vA *= min(1., ps * ps / 2.25); // under a pixel and a half they fade rather than flicker
        gl_PointSize = max(1.5, ps); gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform float cool; varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(mix(vec3(1., .7, .35), vec3(.85, .9, 1.), cool) * vA * (1. - .5 * cool) * smoothstep(.5, .0, d) * 1.2, 1.); }`,
  });
  const sparks = new THREE.Points(sparkGeo, sparkMat); sparks.frustumCulled = false;
  // RCS thruster puffs and pyro puffs: a few soft additive sprites reused
  const puffMat = new THREE.ShaderMaterial({
    uniforms: {}, transparent: true, depthWrite: false,
    // pyro smoke: torn, lumpy, grey-brown, thinning fast; each puff its own shape (seeded by where it is)
    vertexShader: `attribute float alpha; attribute float size; varying float vA, vS; void main(){ vA = alpha; vS = fract(sin(dot(position, vec3(12.9, 78.2, 37.7))) * 4375.); vec4 mv = modelViewMatrix * vec4(position, 1.); gl_PointSize = size * 700. / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA, vS; ${NOISE}
      void main(){ vec2 q = gl_PointCoord - .5; float d = length(q);
        float n = vn3(vec3(q * 5., vS * 50.)) * .55 + vn3(vec3(q * 11., vS * 50. + 3.)) * .3 + vn3(vec3(q * 23., vS * 50. + 7.)) * .15;
        float a = smoothstep(.5, .15, d + (n - .5) * .55) * smoothstep(.3, .7, n + (.5 - d) * .6);
        vec3 c = mix(vec3(.42, .39, .36), vec3(.75, .72, .68), n) * (.8 + .3 * (-q.y));
        gl_FragColor = vec4(c, vA * a); }`,
  });
  const PUFFS = 64, puffGeo = new THREE.BufferGeometry();
  puffGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3)); puffGeo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(PUFFS), 1)); puffGeo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(PUFFS), 1));
  const puffs = new THREE.Points(puffGeo, puffMat); puffs.frustumCulled = false;
  const puffList = []; // {t0, pos, vel, size, life}
  const puff = (t0, pos, vel, size, life, n = 6) => { for (let k = 0; k < n; k++) puffList.push({ t0: t0 + k * 0.015, pos: pos.clone(), vel: vel.clone().add(V3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2).multiplyScalar(vel.length() * 0.35 + 0.5)), size, life }); };

  // the vehicle stack in the foreground
  const stack = new THREE.Group(); // origin: the aeroshell's centre, axis +y (heat shield down)
  const shell = makeAeroshell(), dsFg = makeDescentStage(), droneFg = makeDrone();
  dsFg.position.y = 0.05; dsFg.scale.setScalar(0.92); droneFg.position.y = -0.1; droneFg.scale.setScalar(1.3);
  add(stack, shell.g, dsFg, droneFg);
  const plasmaGroup = add(new THREE.Group(), wake, sparks);
  stack.add(shock); // the shock layer stands off the shield itself, so it tilts with the vehicle's angle of attack
  const chute = makeChute(); chute.visible = false;
  const riser = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 13 }, () => V3())), new THREE.LineBasicMaterial({ color: 0xd8d0c4, transparent: true, opacity: 0.7 }));
  const masses = EBM.map(() => mesh(ebmGeo, M.tung));
  // heat shield separation: fragments of the pyro bolts and their fairings thrown out from the rim
  const frags = Array.from({ length: 14 }, (_, k) => mesh(k % 3 ? new THREE.BoxGeometry(0.05, 0.03, 0.08) : new THREE.CylinderGeometry(0.025, 0.025, 0.09, 8), k % 2 ? M.alu : M.dark));
  add(fg, stack, plasmaGroup, chute, riser, puffs, ...masses, ...frags);

  // ================================================================ main-scene props for the last shots: sky crane, scout, dust
  const crane = makeDescentStage(), droneMain = makeDrone();
  crane.scale.setScalar(1); droneMain.scale.setScalar(1.25);
  const DUST = 2200, dustGeo = new THREE.BufferGeometry();
  { const sd = new Float32Array(DUST * 4); for (let i = 0; i < DUST * 4; i++) sd[i] = Math.random(); dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3)); dustGeo.setAttribute('seed', new THREE.BufferAttribute(sd, 4)); }
  const dustU = { spots: { value: [V3(), V3(), V3(), V3()] }, spotK: { value: [0, 0, 0, 0] }, time: U.time, center: { value: V3() }, power: { value: 0 }, crash: { value: V3() }, crashT: { value: -1 }, sunDir: { value: SUN_DIR.clone() } };
  const dustMat = new THREE.ShaderMaterial({
    uniforms: dustU, transparent: true, depthWrite: false,
    vertexShader: `attribute vec4 seed; uniform float time, power, crashT; uniform vec3 center, crash; uniform vec3 spots[4]; uniform float spotK[4]; varying float vA; varying float vL; varying float vSd;
      void main(){
        vec3 p; float a, sz;
        if (seed.w < .8) {
          // the rocket blast: dust thrown out along the ground in a widening ring, curling up at its edge
          float age = fract(time * (.35 + seed.z * .25) + seed.x);
          // the downwash scours fine dust off the surface and blows it out low along the ground in a widening ring
          // each particle belongs to one of the four spots where a pair of canted jets reaches the ground
          int k = int(min(seed.z * 4., 3.)); float fk = fract(seed.z * 4.);
          vec3 sp = k == 0 ? spots[0] : k == 1 ? spots[1] : k == 2 ? spots[2] : spots[3];
          float kk = k == 0 ? spotK[0] : k == 1 ? spotK[1] : k == 2 ? spotK[2] : spotK[3];
          vec2 out2 = normalize(sp.xz - center.xz + 1e-3);
          float ang = seed.y * 6.2831853 + age * .25, r = .5 + age * (7. + fk * 11.);
          vec2 d2 = vec2(cos(ang), sin(ang)); d2 = normalize(d2 + out2 * .6);   // blown mostly away from the vehicle
          p = sp + vec3(d2.x * r, .06 + age * age * (.6 + fk * 1.6) * (.4 + power), d2.y * r);
          a = power * kk * (1. - age) * smoothstep(0., .08, age) * .34; sz = 1. + age * 4.5;
        } else {
          // the descent stage hitting the ground far off: a slow, rising plume
          float age = clamp((time - crashT) / 6., 0., 1.);
          float ang = seed.y * 6.2831853, r = seed.z * 14. * sqrt(age);
          p = crash + vec3(cos(ang) * r, age * (8. + seed.x * 26.), sin(ang) * r);
          a = step(0., time - crashT) * (1. - age) * .45; sz = 6. + age * 18.;
        }
        vL = .75 + .25 * seed.x; vSd = seed.y * 7. + seed.z;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        vA = a; gl_PointSize = sz * 520. / -mv.z; gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vA; varying float vL; varying float vSd; ${NOISE}
      void main(){ vec2 q = gl_PointCoord - .5; float d = length(q);
        // each puff its own torn shape: noise breaks the edge and the inside, lit from above
        float n = vn3(vec3(q * 4., vSd * 40.)) * .5 + vn3(vec3(q * 9., vSd * 40. + 3.)) * .3 + vn3(vec3(q * 20., vSd * 40. + 7.)) * .2;
        float a = smoothstep(.5, .12, d + (n - .5) * .6) * smoothstep(.25, .65, n + (.5 - d) * .5);
        vec3 c = vec3(.6, .46, .34) * vL * (.75 + .45 * (-q.y + .2)) * (.85 + .3 * n);
        gl_FragColor = vec4(c, vA * a * .8); }`,
  });
  const dust = new THREE.Points(dustGeo, dustMat); dust.frustumCulled = false;
  const craneRig = add(new THREE.Group(), crane, droneMain, dust);
  craneRig.visible = false; mainScene.add(craneRig);

  // ================================================================ the prologue's own frame: native screen resolution (the scout's feed is deliberately coarser), 4x MSAA
  const rtE = new THREE.WebGLRenderTarget(16, 9, { samples: 4, type: HDR_T });
  rtE.depthTexture = new THREE.DepthTexture(16, 9);
  const rtHz = new THREE.WebGLRenderTarget(8, 5, { type: HDR_T, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  hazeU.tDepth.value = rtE.depthTexture;
  const _cc = new THREE.Color();
  function hazePass(scene, cam, vehicle) { // render the heat-haze cones into rtHz; returns whether there was anything to draw
    if (!vehicle.visible || !vehicle.userData.plumes.some(m => m.uniforms.thr.value > 0.01)) return false;
    renderer.getClearColor(_cc); const ca = renderer.getClearAlpha(), bgS = scene.background, au = renderer.shadowMap.autoUpdate, lm = cam.layers.mask;
    renderer.setClearColor(0, 0); scene.background = null; renderer.shadowMap.autoUpdate = false; cam.layers.set(HZ_LAYER);
    hazeU.cNear.value = cam.near; hazeU.cFar.value = cam.far; hazeU.res.value.set(rtHz.width, rtHz.height);
    renderer.setRenderTarget(rtHz); renderer.render(scene, cam);
    renderer.setClearColor(_cc, ca); scene.background = bgS; renderer.shadowMap.autoUpdate = au; cam.layers.mask = lm;
    return true;
  }
  const rtEOut = new THREE.WebGLRenderTarget(16, 9, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  // dissolves: at a cut, the outgoing shot's last frame is held and faded out over the new one
  const rtHold = new THREE.WebGLRenderTarget(16, 9, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const copyScene = new THREE.Scene(); copyScene.add(new THREE.Mesh(quadGeo, new THREE.ShaderMaterial({ uniforms: { src: { value: rtEOut.texture } }, depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `uniform sampler2D src; varying vec2 vUv; void main(){ gl_FragColor = texture2D(src, vUv); }` })));
  const DISSOLVES = [18.2, 22.3, 45, 51, 53.6, 57.4], DISSOLVE_LEN = 0.7;
  let prevU = null, holdT = -1;
  // the planet is smooth, distant and costly to shade: it renders coarser and is laid under the full-resolution vehicles
  const rtBg = new THREE.WebGLRenderTarget(16, 9, { samples: 4, type: HDR_T, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const bgQuad = new THREE.Scene(); bgQuad.add(new THREE.Mesh(quadGeo, new THREE.ShaderMaterial({
    uniforms: { src: { value: rtBg.texture } }, depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `uniform sampler2D src; varying vec2 vUv; void main(){ gl_FragColor = texture2D(src, vUv); }` })));
  // dynamic resolution: when frames start to slip past the vsync, the render scale drops a step; now and then it tries a step back up
  const dyn = { s: 1, last: 0, ema: 16.7, hold: 2.5, good: 0, wait: 4, up: false }; // hold: shaders compile in the first seconds
  function adapt() {
    const now = performance.now(), iv = now - dyn.last; dyn.last = now;
    if (!(iv > 0 && iv < 250)) return; // a pause, a tab switch: not a measurement
    dyn.hold -= iv / 1000;
    if (dyn.hold > 0) return;
    dyn.ema += (Math.min(iv, 34) - dyn.ema) * 0.06; // a lone hitch doesn't count, a run of missed vsyncs does
    if (dyn.ema > 18.6 && dyn.s > 0.55) {
      if (dyn.up) dyn.wait = Math.min(40, dyn.wait * 2); // the last step up didn't hold: wait longer before the next try
      dyn.s = Math.max(0.55, dyn.s - 0.1); dyn.hold = 0.6; dyn.ema = 16.7; dyn.good = 0; dyn.up = false;
    } else if (dyn.ema < 17.3) {
      dyn.good += iv / 1000;
      if (dyn.good > 3) dyn.up = false;
      if (dyn.s < 1 && dyn.good > dyn.wait) { dyn.s = Math.min(1, dyn.s + 0.1); dyn.hold = 0.6; dyn.good = 0; dyn.up = true; }
    }
  }
  const sizeRT = (W, H, adaptive) => { // the 16:9 frame as the screen shows it, capped at 1080p
    if (adaptive) adapt();
    const SSF = +(new URLSearchParams(location.search).get('ss') ?? 1); // (supersampled for the recorded films)
    const w = Math.max(320, Math.round(Math.min(1920, W, H * 16 / 9) * (adaptive ? dyn.s : 1) * SSF)), h = Math.round(w * 9 / 16);
    if (rtE.width !== w || rtE.height !== h) {
      rtE.setSize(w, h); rtEOut.setSize(w, h); rtHold.setSize(w, h); rtHz.setSize(w >> 1, h >> 1);
      const bw = Math.min(w, Math.max(Math.round(1024 * dyn.s), Math.round(w * 0.6))); rtBg.setSize(bw, Math.round(bw * 9 / 16));
    }
    return h;
  };

  // ================================================================ cinema pass: tone mapping, grain, vignette, letterbox, fades
  const cineMat = new THREE.ShaderMaterial({
    uniforms: { hz: { value: rtHz.texture }, hzK: { value: 0 }, sDepth: { value: rtE.depthTexture }, hold: { value: rtHold.texture }, holdK: { value: 0 }, src: { value: rtE.texture }, exposure: { value: 1 }, time: { value: 0 }, fade: { value: 1 }, flash: { value: 0 }, flareP: { value: new THREE.Vector2() }, flareI: { value: 0 }, blurD: { value: new THREE.Vector2() }, aspect: { value: 16 / 9 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `uniform sampler2D src, hold, hz, sDepth; uniform float hzK, holdK, exposure, time, fade, flash, flareI, aspect; uniform vec2 flareP, blurD; varying vec2 vUv;
      float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      void main(){
        vec2 uv = vUv, c = uv - .5;
        vec3 hdr;
        if (hzK > 0.) { // heat haze: look up the frame through the offsets; never pull in something nearer than this pixel
          vec3 o = texture2D(hz, uv).xyz * hzK; vec2 su = uv + o.xy;
          if (texture2D(sDepth, su).x < texture2D(sDepth, uv).x - 1e-4) su = uv;
          hdr = texture2D(src, su).rgb * (1. + o.z * 2.);
        } else hdr = texture2D(src, uv).rgb;
        // entry: the frame smeared along the flow (speed, heat shimmer), and the glare of the stagnation point
        if (dot(blurD, blurD) > 1e-8) {
          vec3 acc = vec3(0.); float jj = h(uv * 917. + time);
          for (int i = 0; i < 8; i++) acc += texture2D(src, uv + blurD * ((float(i) + jj) / 8. - .25)).rgb;
          hdr = mix(hdr, acc / 8., .7);
        }
        if (flareI > 0.) {
          vec2 d = (uv - flareP) * vec2(aspect, 1.); float r = length(d), ang = atan(d.y, d.x);
          // a soft bloom around the hottest point, no starburst: just the glow of it in the air and the lens
          float halo = .0008 / (r * r + .0008) + .1 * exp(-r * 9.);
          float rays = 0.;
          float streak = exp(-abs(d.y) * 380.) * exp(-abs(d.x) * 7.) * .25;
          hdr += vec3(1., .86, .68) * flareI * (halo * 2.5 + rays + streak);
        }
        if (any(isnan(hdr)) || any(isinf(hdr))) hdr = vec3(30., 28., 25.); // an overflowed pixel is white-hot, never a black hole
        vec3 col = aces(min(hdr, vec3(200.)) * exposure + flash);
        col *= mix(.72, 1., smoothstep(1.15, .3, length(c * vec2(1.5, 1.))));
        col = pow(col, vec3(1. / 2.2));
        col += (h(uv * 1280. + fract(time * 13.7) * 300.) - .5) * .022;
        float bar = ${new URLSearchParams(location.search).has('fill') ? '1.' : 'step(abs(c.y), .5 * (16. / 9.) / 2.2)'}; // 2.2:1 letterbox (none when cropped to fill, e.g. square cuts)
        gl_FragColor = vec4(mix(col * bar * fade, texture2D(hold, vUv).rgb, holdK), 1.);
      }`,
    depthTest: false, depthWrite: false,
  });
  const cineScene = new THREE.Scene(); cineScene.add(new THREE.Mesh(quadGeo, cineMat));

  // ================================================================ choreography
  const Vtraj = u => { // the vehicle's direction of travel in the local frame (moving north, -z, and down)
    const gamma = lerp(0.21, 1.45, sstep(25, 33, u)); // flight path angle steepens to a vertical fall under the parachute
    return V3(0, -Math.sin(gamma), -Math.cos(gamma)).normalize();
  };
  // parachute: the mortar at 27 s throws the bag out at ~45 m/s back along the wind; drag slows it as it pays out the bridle
  // and suspension lines, which trail straight behind it with a little snaking (line stretch ~0.85 s after the mortar). The
  // canopy strips out as a streamer, fills crown first and snaps open about half a second later with an overshoot; the peak
  // load (~9 g) jerks the capsule round under the riser, and it swings there as a damped pendulum.
  const CH = { fire: 27, stretch: 0.85, open: 0.55, bridle: 5, lines: 26, depth: 7.9 }, CH_L = CH.bridle + CH.lines + CH.depth;
  const CH_S1 = CH.fire + CH.stretch, CH_S2 = CH_S1 + CH.open; // line stretch, peak opening load
  const chInfl = it => { // canopy inflation from line stretch: streamer, crown bulb, squid, skirt open, overshoot, settle
    if (it < 0.08) return 0;
    if (it < CH.open) { const a = (it - 0.08) / (CH.open - 0.08), e = a * a * (3 - 2 * a); return 1.1 * Math.pow(e, 1.3); }
    const t = it - CH.open; return 1 + 0.1 * Math.exp(-t * 3.2) * Math.cos(t * 12.5);
  };
  const chuteDir = (u, v) => { // from the capsule towards the canopy: up the relative wind, coning a few degrees
    const s = sideOf(v), w = V3().crossVectors(s, v).normalize(), k = sstep(28, 30, u);
    return v.clone().negate().addScaledVector(s, Math.sin(u * 0.9) * 0.06 * k).addScaledVector(w, Math.cos(u * 0.7) * 0.05 * k).normalize();
  };
  const hangQ = (u, v) => { // capsule axis (+y) along the riser, plus a pendulum swing kicked off by the snatch
    const t = Math.max(0, u - CH.fire - CH.stretch), d = chuteDir(u, v), s = sideOf(v);
    const sw = 0.5 * Math.exp(-t / 1.6) * Math.sin(t * 2 * Math.PI / 1.7) + 0.05 * Math.sin(u * 1.15);
    const sw2 = 0.12 * Math.exp(-t / 2.2) * Math.sin(t * 2 * Math.PI / 2.1 + 1) + 0.04 * Math.cos(u * 0.8);
    const ax = d.clone().applyAxisAngle(s, sw).applyAxisAngle(V3().crossVectors(s, d).normalize(), sw2);
    return qAlign(V3(0, 1, 0), ax);
  };
  const sideOf = v => V3(1, 0, 0).cross(v).lengthSq() > 1e-4 ? V3().crossVectors(v, V3(0, 1, 0)).normalize() : V3(1, 0, 0);
  const qAlign = (from, to) => new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
  const shake = (u, amp) => V3(noise3(u * 17, 1.3, 0), noise3(u * 15, 2.7, 0), noise3(u * 19, 3.9, 0)).multiplyScalar(amp);
  const CRUISE_ROLL = +(new URLSearchParams(location.search).get('croll') ?? -1.0), CRUISE_FOV = +(new URLSearchParams(location.search).get('cfov') ?? 46), CRUISE_DIST = +(new URLSearchParams(location.search).get('cdist') ?? 12.5), CRUISE_D = +(new URLSearchParams(location.search).get('cd') ?? 0.42), CRUISE_H = +(new URLSearchParams(location.search).get('ch') ?? -0.2);
  const look = (cam, pos, target, roll = 0) => { cam.position.copy(pos); cam.up.set(0, 1, 0); cam.lookAt(target); if (roll) cam.rotateZ(roll); cam.updateMatrixWorld(); };
  const CR = startPose.clone().add(V3(9, 0, 18)); CR.y = hgt(CR.x, CR.z) + 21; // sky-crane hover point
  const fpvDir = startPose.userDir.clone();
  // ================================================================ seen from the ground: the entry as a streak across the sky
  // A cut down to the floor of the wash in the middle of the entry: the vehicle twenty kilometres up and far off, a white-hot
  // point dragging a long pale trail that widens and fades behind it, across a hazy sky over the hills
  const GROUND = [18.2, 22.3], inGround = u => u >= GROUND[0] && u < GROUND[1];
  const gCam = (() => { const p = startPose.clone().addScaledVector(fpvDir, -10).add(V3(3, 0, 0)); p.y = hgt(p.x, p.z) + 1.5; return p; })();
  const streak = (() => {
    const N = 120, pos = new Float32Array((N + 1) * 6), age = new Float32Array((N + 1) * 2), side = new Float32Array((N + 1) * 2);
    for (let i = 0; i <= N; i++) { side[i * 2] = -1; side[i * 2 + 1] = 1; age[i * 2] = age[i * 2 + 1] = i / N; }
    const idx = []; for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('age', new THREE.BufferAttribute(age, 1)); g.setAttribute('side', new THREE.BufferAttribute(side, 1)); g.setIndex(idx);
    const k = { value: 1 };
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, uniforms: { k, time: U.time },
      vertexShader: `attribute float age, side; varying float vA, vS; void main(){ vA = age; vS = side; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform float k, time; varying float vA, vS;
        float h(float x){ return fract(sin(x * 91.7) * 43758.5); }
        void main(){
          float a = vA; // 0 at the head, 1 at the end of the trail
          float core = exp(-vS * vS * mix(9., 2.2, sqrt(a)));
          float hot = exp(-a * 30.), glow = exp(-a * 2.2);
          float puff = .8 + .4 * h(floor(a * 60.)) * smoothstep(.05, .4, a);   // the trail breaks up into a beaded wake
          vec3 col = mix(vec3(1., .96, .86), vec3(.86, .74, .58), smoothstep(.0, .3, a));
          float I = core * (hot * 5. + 1.3 * glow * puff) * (1. - smoothstep(.75, 1., a)) * k;
          gl_FragColor = vec4(min(col * I, vec3(12.)), 1.); }` });
    const ribbon = new THREE.Mesh(g, m); ribbon.frustumCulled = false; ribbon.renderOrder = 10;
    // the head: a small hot glare
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,252,240,1)'); gr.addColorStop(0.12, 'rgba(255,240,205,.85)'); gr.addColorStop(0.4, 'rgba(255,215,160,.18)'); gr.addColorStop(1, 'rgba(255,200,140,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false, transparent: true }));
    head.renderOrder = 11; head.frustumCulled = false;
    const grp = new THREE.Group(); grp.add(ribbon, head); grp.visible = false;
    // the path, fixed in the sky as seen from the ground camera: azimuth and elevation relative to its view, at 20 km
    const D = 20000, yaw0 = Math.atan2(-fpvDir.x, -fpvDir.z);
    const at = s2 => { const az = yaw0 + 0.62 - 1.05 * s2, el = 0.5 - 0.2 * s2 - 0.05 * s2 * s2;
      return gCam.clone().add(V3(-Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(D)); };
    const _t = V3(), _c = V3(), _sd = V3();
    function update(u, cam) {
      const s0 = (u - GROUND[0]) / (GROUND[1] - GROUND[0]) * 0.9 + 0.12, L = 0.95;
      for (let i = 0; i <= N; i++) { const a2 = i / N, s2 = s0 - L * a2, p = at(s2), q = at(s2 + 0.002);
        _t.subVectors(q, p).normalize(); _c.subVectors(cam.position, p).normalize(); _sd.crossVectors(_t, _c).normalize();
        const w = 60 + 420 * Math.pow(a2, 1.2);
        pos.set([p.x - _sd.x * w, p.y - _sd.y * w, p.z - _sd.z * w, p.x + _sd.x * w, p.y + _sd.y * w, p.z + _sd.z * w], i * 6); }
      g.attributes.position.needsUpdate = true;
      head.position.copy(at(s0)); head.scale.setScalar(1300 * (0.9 + 0.2 * Math.sin(u * 37) * Math.sin(u * 23)));
      k.value = 1 - sstep(21.6, 22.3, u) * 0.3;
    }
    return { grp, update };
  })();
  mainScene.add(streak.grp);
  function shotGround(u) {
    craneRig.visible = false; streak.grp.visible = true;
    const k = sstep(GROUND[0], GROUND[1], u), yaw = Math.atan2(-fpvDir.x, -fpvDir.z) + 0.25 - 0.32 * k, pitch = 0.2 + 0.05 * k; // a slow pan following it
    const f = V3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    look(camera, gCam, gCam.clone().add(f)); streak.update(u, camera);
    return { exp: 0.36, fov: 52 };
  }

  let lastU = -1, state = {};
  function reset() { puffList.length = 0; lastU = -1; fired.clear(); }
  const fired = new Set(), once = (k, f) => { if (!fired.has(k)) { fired.add(k); f(); } };

  // RCS firing: the bank reversals spin the vehicle about its velocity (all four pods, one thruster of each pair, then the
  // other to stop it), and short guidance pulses trim the trajectory between them
  const pulse = (u, a, b) => sstep(a, a + 0.04, u) * (1 - sstep(b - 0.04, b, u));
  function rcsFire(u, k, s) {
    if (u < 9 || u > 23) return 0;
    let f = 0;
    f += pulse(u, 15.0, 15.3) * (s > 0) + pulse(u, 15.85, 16.15) * (s < 0);
    f += pulse(u, 18.2, 18.5) * (s < 0) + pulse(u, 19.05, 19.35) * (s > 0);
    // trim pulses: 0.6 s slots, a thruster now and then giving a short blip (a few more in the second phase)
    const slot = Math.floor(u / 0.6), hs = Math.sin(slot * 12.9898 + k * 78.233 + s * 37.719) * 43758.5453, h = hs - Math.floor(hs), ph = u / 0.6 - slot;
    if (h > lerp(0.985, 0.95, sstep(15, 17, u))) f += sstep(0.1, 0.14, ph) * (1 - sstep(0.26, 0.3, ph)) * 0.7;
    return Math.min(1, f) * (0.85 + 0.15 * Math.sin(u * 97 + k * 3 + s));
  }
  function updateFg(u, dt) {
    U.time.value = u;
    const v = Vtraj(u), side = sideOf(v), up = V3().crossVectors(side, v).normalize();
    // --- the stack's attitude: heat shield into the flow with a lift-producing tilt, banking for guidance; hanging under the chute later
    const aoa = 0.28 * (1 - sstep(22, 26, u));
    const bankS = u < 15 ? 0.9 : u < 16.2 ? lerp(0.9, -0.9, sstep(15, 16.2, u)) : u < 18.2 ? -0.9 : u < 19.4 ? lerp(-0.9, 0.9, sstep(18.2, 19.4, u)) : 0.9 * (1 - sstep(21, 24, u));
    let q;
    if (u < 8) q = qAlign(V3(0, -1, 0), V3(0.35, -1, -0.6)).premultiply(new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), u * 0.05));
    else {
      const into = v.clone().applyAxisAngle(side, aoa);
      q = qAlign(V3(0, -1, 0), into).premultiply(new THREE.Quaternion().setFromAxisAngle(v, bankS));
      if (u > CH_S1) q.slerp(hangQ(u, v), sstep(CH_S1, CH_S2 + 0.12, u)); // the opening load yanks it round under the riser
    }
    // the capsule against a camera that keeps falling: a small tug at line stretch, then the hard deceleration as the canopy opens
    const yk = (t0, r) => { const t = u - t0; return t > 0 ? (1 - Math.exp(-t * r)) * Math.exp(-t / 2.2) : 0; };
    const yank = 0.35 * yk(CH_S1, 30) + 4.2 * yk(CH_S2 - 0.12, 14);
    const yankV = chuteDir(u, Vtraj(u)).multiplyScalar(yank);
    stack.quaternion.copy(q); stack.position.copy(yankV); stack.updateMatrixWorld();
    // --- entry heating: rises from 9 s, peaks at 13-15 s, gone by 23 s
    const ht = sstep(8.6, 12.5, u) * (1 - sstep(17, 24, u)) * (0.9 + 0.1 * noise3(u * 9, 0, 0));
    heat.value = ht; charV.value = sstep(10, 17, u); cool.value = sstep(15, 17.5, u);
    plasmaLight.color.setRGB(1, 0.54, 0.25).lerp(new THREE.Color(0.8, 0.88, 1), cool.value);
    for (const j of shell.jets) { const f = rcsFire(u, j.k, j.s); j.m.uniforms.thr.value = f; j.mesh.visible = f > 0.01; }
    plasmaGroup.visible = shock.visible = ht > 0.01;
    plasmaGroup.quaternion.copy(qAlign(V3(0, -1, 0), v)); // the shock and wake follow the flow, not the vehicle
    plasmaLight.intensity = ht * 34; plasmaLight.position.copy(v).multiplyScalar(-7); // the glowing wake lights the backshell from behind
    // balance masses at 23 s
    // the entry balance masses leave their brackets at 23 s, kicked outward, tumbling, falling behind
    shell.ebms.forEach(f => { f.visible = u < 23; });
    masses.forEach((m, k) => { const t = u - 23; m.visible = t > 0 && t < 4; if (!m.visible) return;
      const f = shell.ebms[k]; f.updateMatrixWorld(); const p0 = V3().setFromMatrixPosition(f.matrixWorld), out = V3(0, 0, 1).transformDirection(f.matrixWorld);
      m.position.copy(p0).addScaledVector(out, t * (5 + k % 3)).addScaledVector(v, t * t * 4); m.quaternion.setFromRotationMatrix(f.matrixWorld); m.rotateX(t * (4 + k)); m.rotateY(t * 3 + k); });
    // --- parachute (see CH): bag out, lines out, canopy out, inflation
    const ct = u - CH.fire;
    chute.visible = ct > 0 && u < 51; riser.visible = chute.visible;
    let infl = 0, dist = 0, pack = 1;
    const top = V3(0, 2.62, 0).applyQuaternion(q).add(yankV), dirC = chuteDir(u, v);
    if (ct > 0) {
      // the bag leaves at ~45 m/s and drag slows it (x = L(1 - (1 - t/T)^1.6), so v0 = 1.6 L / T); the lines go taut with a slight overshoot
      const pay = Math.min(1, ct / CH.stretch), st = ct - CH.stretch;
      dist = CH_L * (1 - Math.pow(1 - pay, 1.6)) + (st > 0 ? 0.5 * Math.exp(-st * 9) * Math.sin(st * 30) : 0);
      pack = 1 - sstep(CH.stretch - 0.04, CH.stretch + 0.1, ct);
      infl = chInfl(st) * (1 + 0.04 * Math.sin(u * 2.1));
    }
    // apex on the line through the riser; the confluence sits a bridle length out (or at the bag until then)
    chute.position.copy(top).addScaledVector(dirC, dist); chute.quaternion.copy(qAlign(V3(0, 1, 0), dirC)); chute.updateMatrixWorld();
    chuteU.inflate.value = clamp(infl, 0, 1.15); chuteU.pack.value = pack;
    { const it = ct - CH.stretch - CH.open; // breathing: strong just after the snatch, settling to a steady supersonic pulse, gone once subsonic
      chuteU.breath.value = Math.min(1, infl) * (0.07 * Math.exp(-Math.max(0, it) / 1.3) + 0.028 * (1 - sstep(31, 35, u))); }
    const conW = top.clone().addScaledVector(dirC, Math.min(CH.bridle, dist));
    // while the lines pay out they snake: a wave running out along them, damped once they are taut
    const snk = ct > 0 ? 0.6 * (1 - sstep(CH.stretch - 0.15, CH.stretch + 0.05, ct)) : 0, sd = sideOf(dirC), wd = V3().crossVectors(sd, dirC);
    const snakeW = sd.clone().multiplyScalar(Math.sin(ct * 21) * snk).addScaledVector(wd, Math.cos(ct * 17) * snk * 0.6).applyQuaternion(chute.quaternion.clone().invert());
    setChute(chute, clamp(infl, 0, 1.12), chute.worldToLocal(conW.clone()), pack, snakeW);
    const rp = []; for (let i = 0; i <= 12; i++) { const f = i / 12; rp.push(top.clone().lerp(conW, f).addScaledVector(sd, Math.sin(f * 7 - ct * 21) * snk * 0.25 * Math.sin(f * Math.PI))); }
    riser.geometry.setFromPoints(rp);
    // --- heat shield separation at 34 s: it drops away along the fall, tumbling
    const hs = u - 34;
    shell.shield.position.set(0, 0, 0); shell.shield.rotation.set(0, 0, 0);
    if (hs > 0) {
      // the bolts fire: pyro smoke jets out round the rim, fragments fly, the shield is kicked off and spins away
      if (hs < 0.25) once('hsPyro', () => { for (let k = 0; k < 8; k++) { const a = (k + 0.5) / 8 * Math.PI * 2, rim = V3(Math.cos(a) * 2.1, -0.08, Math.sin(a) * 2.1).applyQuaternion(q), out = V3(Math.cos(a), 0, Math.sin(a)).applyQuaternion(q);
        puff(u, rim, out.multiplyScalar(7).addScaledVector(v, 2.5), 0.42, 0.9, 6); } });
      const d = 7 * hs + 0.5 * 4 * hs * hs; const loc = stack.worldToLocal(v.clone().multiplyScalar(d));
      shell.shield.position.copy(loc); shell.shield.rotation.set(hs * 1.1 + 0.12 * Math.min(1, hs * 25), hs * 0.5, hs * 0.7);
    }
    frags.forEach((m, k) => { m.visible = hs > 0 && hs < 3; if (!m.visible) return;
      const a = (k + 0.37 * k) / 14 * Math.PI * 2, out = V3(Math.cos(a), 0.15 * Math.sin(k * 3.1), Math.sin(a)).applyQuaternion(q), sp = 5 + (k % 4) * 1.6;
      m.position.copy(V3(Math.cos(a) * 2.1, -0.08, Math.sin(a) * 2.1).applyQuaternion(q)).addScaledVector(out, sp * hs).addScaledVector(v, 1.8 * hs * hs);
      m.rotation.set(hs * (7 + k), hs * (5 + k * 0.7), hs * 3); });
    shell.shield.visible = hs < 7;
    { const fl = t0 => { const t = u - t0; return t > 0 ? Math.exp(-t * 28) : 0; };
      const f1 = fl(CH.fire), f2 = fl(34), f3 = fl(45.6);
      pyroLight.intensity = 40 * (f1 + f2 + f3);
      pyroLight.position.copy(f1 > Math.max(f2, f3) ? top : f2 > f3 ? V3(0, -0.3, 0).applyQuaternion(q) : V3(0, 0.2, 0).applyQuaternion(q)); }
    // --- backshell separation at 45.6 s: the descent stage (with the scout) falls free, lights its engines at 46.6, diverts sideways
    const bs = u - 45.6;
    let dsWorld = null;
    if (bs > 0) {
      // free fall for a second, then the engines hold it while the backshell, still on its parachute, slows above it; then a sideways divert
      // a second of free fall (Mars g), then the engines bite: the drop is braked hard, continuous in position and speed
      const tb = bs - 1, fall = bs < 1 ? 1.855 * bs * bs : 1.855 + 3.31 * (1 - Math.exp(-2.5 * tb)) / 2.5 + 0.4 * tb;
      const div = Math.max(0, bs - 1.5) ** 2 * 1.3;
      dsWorld = v.clone().multiplyScalar(fall).addScaledVector(side, div);
      const loc = stack.worldToLocal(dsWorld.clone());
      dsFg.position.copy(loc); droneFg.position.copy(loc).add(V3(0, -0.15, 0));
    } else { dsFg.position.set(0, 0.05, 0); droneFg.position.set(0, -0.1, 0); }
    dsFg.visible = u > 33.9; droneFg.visible = u > 33.9;
    const thrFg = sstep(46.6, 46.75, u) * (1 + 0.5 * Math.exp(-Math.max(0, u - 46.6) * 1.5));
    dsFg.userData.plumes.forEach(m => { m.uniforms.thr.value = thrFg * (0.85 + 0.15 * noise3(u * 20, 1, 0)); }); nozGlow.value = thrFg;
    setDrone(droneFg, 0, 0, dt);
    // puffs
    const pa = puffGeo.attributes;
    for (let i = 0; i < PUFFS; i++) {
      const p = puffList[puffList.length - 1 - i]; const k = i * 3;
      if (!p) { pa.alpha.array[i] = 0; continue; }
      const age = u - p.t0, life = clamp(age / p.life, 0, 1);
      pa.position.array.set([p.pos.x + p.vel.x * age, p.pos.y + p.vel.y * age, p.pos.z + p.vel.z * age], k);
      pa.alpha.array[i] = age > 0 && life < 1 ? (1 - life) * 0.5 : 0; pa.size.array[i] = p.size * (0.6 + life * 2.5);
    }
    pa.position.needsUpdate = pa.alpha.needsUpdate = pa.size.needsUpdate = true;
    return { v, side, up, q, dsWorld, yankV, chuteTop: top.clone().addScaledVector(v, -dist) };
  }

  // per-shot cameras; each returns { scene: 'space' | 'main', exposure, fov }
  function shotFg(u, S) {
    const { v, side, up } = S;
    if (u < 8) { // cruise: a slow orbit around the vehicle with Mars below
      // high over the planet: Mars a great disk filling the right of the frame, its limb arcing down through the middle,
      // Olympus Mons on it; the vehicle at the left against black space, its nose over the limb
      const h = CRUISE_H + u * 0.018, d = CRUISE_D - u * 0.006, f = V3(Math.sin(h) * Math.cos(d), -Math.sin(d), -Math.cos(h) * Math.cos(d));
      look(fgCam, V3().addScaledVector(f, -(CRUISE_DIST + u * 0.2)), f.clone(), CRUISE_ROLL + u * 0.004);
      fgCam.translateX(+(new URLSearchParams(location.search).get("ctx") ?? 1.8)); fgCam.translateY(0.2); fgCam.rotateX(+(new URLSearchParams(location.search).get("ctilt") ?? -0.08)); fgCam.updateMatrixWorld(); return { exp: 1.0, fov: CRUISE_FOV };
    }
    if (u > 12.2 && u < 16.4) { // peak heating, from ahead and to the side: the shield's face burning, the plasma streaming past
      const k = sstep(12.2, 16.4, u), p = V3().addScaledVector(v, 2.5 - k * 1.2).addScaledVector(side, -(14.5 - k * 2.5)).addScaledVector(up, 1.4).add(shake(u, 0.12 + heat.value * 0.25));
      look(fgCam, p, V3().addScaledVector(v, -5).addScaledVector(up, 0.4), Math.sin(u * 0.9) * 0.02); return { exp: 0.8, fov: 50 };
    }
    if (u < 22) { // entry: chase from behind, the planet's limb ahead, buffeting
      const k = sstep(8, 22, u), p = V3().addScaledVector(v, -15 + k * 3).addScaledVector(up, 4.5 - k).addScaledVector(side, 5 - k * 2);
      p.add(shake(u, 0.05 + heat.value * 0.35));
      look(fgCam, p, v.clone().multiplyScalar(4), Math.sin(u * 0.7) * 0.03); return { exp: lerp(1, 0.75, heat.value), fov: 46 };
    }
    if (u <= CH.fire - 0.6) { // side view as the glow dies, balance masses thrown off
      const p = V3().addScaledVector(side, 13).addScaledVector(up, 1.5).addScaledVector(v, -1.5).add(shake(u, 0.05));
      look(fgCam, p, V3()); return { exp: 0.95, fov: 40 };
    }
    if (u > CH.fire - 0.6 && u < 29.9) { // deployment: just beside and below the capsule, looking up the lines; the canopy shoots out above it
      const top = V3(0, 2.62, 0).applyQuaternion(S.q), d = v.clone().negate(), k = sstep(26.4, 29.9, u);
      const p = top.clone().addScaledVector(d, -9 + k * 1.5).addScaledVector(side, 15 - k * 2).addScaledVector(up, 3.5)
        .add(shake(u, 0.03 + (u > CH.fire ? 0.05 * Math.exp(-(u - CH.fire) * 6) : 0) + (u > CH_S1 ? 0.1 * Math.exp(-(u - CH_S1) * 8) : 0) + (u > CH_S2 - 0.1 ? 0.5 * Math.exp(-(u - CH_S2 + 0.1) * 2.6) : 0)));
      look(fgCam, p, top.clone().addScaledVector(d, 12)); return { exp: 0.95, fov: 64 };
    }
    if (u >= 29.9 && u < 31.4) { // the up-look camera on the backshell: mortar, bag, lines, the canopy filling; it swings with the capsule
      const q = S.q, p = V3(0.78, 2.66, 0.3).applyQuaternion(q).add(S.yankV).add(shake(u, u > CH_S2 - 0.1 && u < 29.2 ? 0.06 * Math.exp(-(u - CH_S2) * 2.5) : 0.004));
      fgCam.position.copy(p); fgCam.up.copy(V3(1, 0, 0).applyQuaternion(q)); fgCam.lookAt(V3(0, 40, 0).applyQuaternion(q)); fgCam.updateMatrixWorld();
      return { exp: 0.9, fov: 38 };
    }
    if (u < 33) { // parachute: from beside and below, looking back up the lines
      const p = V3().addScaledVector(side, 24).addScaledVector(v, 7).addScaledVector(up, -3).add(shake(u, u > CH_S2 - 0.1 && u < 30 ? 0.4 * Math.exp(-(u - CH_S2 + 0.1) * 1.8) + 0.06 : 0.06));
      look(fgCam, p, V3().addScaledVector(v, -16)); return { exp: 0.95, fov: 58 };
    }
    if (u < 39) { // heat shield separation: from underneath, the shield falls past the camera
      const p = V3().addScaledVector(v, 6.5).addScaledVector(side, 3.2).addScaledVector(up, 1.0).add(shake(u, 0.03 + (u > 34 ? 0.3 * Math.exp(-(u - 34) * 4) : 0)));
      look(fgCam, p, V3(0, 0, 0).addScaledVector(v, -2)); return { exp: 1.0, fov: 62 };
    }
    if (u < 45) { // above the canopy, looking down past it to Jezero
      const p = V3().addScaledVector(v, -62).addScaledVector(side, 10).addScaledVector(up, 4);
      look(fgCam, p, V3().addScaledVector(v, 120)); return { exp: 1.35, fov: 60 };
    }
    // backshell separation and powered descent: track the descent stage as it drops away and diverts
    const ds = S.dsWorld || V3(), p = ds.clone().addScaledVector(side, -11).addScaledVector(up, 2.5).addScaledVector(v, -4.5).add(shake(u, 0.04));
    look(fgCam, p, ds.clone().addScaledVector(v, -2)); return { exp: 1.0, fov: 54 };
  }

  // last shots in the landscape: the crane over the wash, the scout dropped, catching itself and flying to where its own camera takes over
  function shotMain(u, dt) {
    craneRig.visible = true;
    // crane: descends from 76 m into its hover by 54 s, lets the scout go, holds a moment, then pitches over and flies
    // away at full throttle (to crash well beyond the ridge, as the real descent stage does)
    const hoverY = CR.y, REL = 54;
    const pd = clamp((u - 51) / 2.7, 0, 1), descend = 1 - Math.pow(1 - pd, 3); // fast, then a hard stop into the hover
    const cp = CR.clone(); cp.y = lerp(hoverY + 55, hoverY, descend);
    let pitch = 0;
    const fa = u - 56.4;
    if (fa > 0) { cp.add(V3(fa * fa * 2.6, fa * 2.5 + fa * fa * 1.1, -fa * fa * 0.9)); pitch = Math.min(0.6, fa * 0.35); }
    // a small bob upward as it sheds the scout's mass
    const rel = u - REL; if (rel > 0) cp.y += 0.35 * (1 - Math.exp(-rel * 2)) * (fa > 0 ? 1 : 1);
    crane.position.copy(cp); crane.rotation.set(0, 0.4, -pitch);
    const thr = (fa < 0 ? 0.8 + 0.7 * Math.pow(1 - pd, 2) : 1.1) * (0.88 + 0.12 * noise3(u * 18, 2, 0)); // full throttle while braking
    crane.userData.plumes.forEach(m => { m.uniforms.thr.value = u < 63.2 ? thr : 0; }); nozGlow.value = u < 63.2 ? thr : 0;
    { // where each pair's jets meet the ground: the dust is blown out from there, not from under the middle
      crane.updateMatrixWorld(true); const gy = hgt(cp.x, cp.z), nz = crane.userData.nozzles;
      for (let k = 0; k < 4; k++) {
        const acc = dustU.spots.value[k].set(0, 0, 0); let reach = 0;
        for (const e of [nz[k * 2], nz[k * 2 + 1]]) {
          const o = V3().setFromMatrixPosition(e.matrixWorld), ax = V3(0, -1, 0).transformDirection(e.matrixWorld), s = (o.y - gy) / Math.max(0.2, -ax.y);
          acc.addScaledVector(o.addScaledVector(ax, s), 0.5); reach += 0.5 * s;
        }
        acc.y = hgt(acc.x, acc.z); dustU.spotK.value[k] = sstep(48, 14, reach);
      }
    }
    // scout: held under the crane, released at 54 s into free fall (Mars gravity, 3.71 m/s²), arms unfolding and rotors spinning
    // up as it drops; its own thrust arrests the fall from 55.4 s, then it flies low to the start of the FPV run and hovers
    const hold = cp.clone().add(V3(0, -0.32, 0));
    let dp, tumble = 0;
    if (rel <= 0) dp = hold;
    else {
      const g = 3.71, tc = 1.4, vc = g * tc, brake = 1.1; // free fall until tc, then decelerate to rest over 'brake' seconds
      const fall = rel < tc ? 0.5 * g * rel * rel : 0.5 * g * tc * tc + vc * Math.min(rel - tc, brake) - 0.5 * (vc / brake) * Math.min(rel - tc, brake) ** 2;
      const caught = CR.clone().add(V3(0, -0.32, 0)); caught.y -= fall; // from exactly where it hung, under the middle of the crane
      caught.x += rel * 0.25; // drifts a little in the crane's downwash
      const k = sstep(tc + brake, 6.2, rel);
      dp = caught.lerp(startPose, k); dp.y += Math.sin(k * Math.PI) * 1.5;
      tumble = sstep(0, 0.3, rel) * (1 - sstep(0.9, tc + 0.4, rel));
    }
    droneMain.position.copy(dp);
    state.washPow = rel > 0.9 ? sstep(4.5, 1.2, dp.y - hgt(dp.x, dp.z)) * sstep(REL + 0.9, REL + 1.6, u) : 0; // its rotors raise dust once it is flying low
    const yaw = Math.atan2(-fpvDir.x, -fpvDir.z), turn = sstep(REL + 2.6, REL + 5.4, u);
    const fly = sstep(REL + 2.5, REL + 3.2, u) * (1 - sstep(REL + 5.2, REL + 6.4, u)); // nose down while it flies in
    droneMain.rotation.set(-0.22 * fly + tumble * 0.35 * Math.sin(u * 5.1), lerp(0.4, yaw, turn) + tumble * 0.4 * Math.sin(u * 3.3), tumble * 0.3 * Math.sin(u * 4.2 + 1));
    setDrone(droneMain, sstep(REL + 0.15, REL + 0.8, u), sstep(REL + 0.5, REL + 1.3, u), dt);
    // dust: thrown up under the crane while it is low and burning; the crash raises a plume far off
    dustU.center.value.set(cp.x, hgt(cp.x, cp.z), cp.z);
    dustU.power.value = Math.min(1.4, sstep(hoverY + 50, hoverY + 6, cp.y) * (u < 63.2 ? 1 : 0) * clamp(1 - Math.max(0, cp.y - hoverY - 6) / 36, 0, 1) * (1 + 0.5 * Math.pow(1 - pd, 2)));
    const crashAt = V3(230, 0, 520); crashAt.y = hgt(crashAt.x, crashAt.z);
    dustU.crash.value.copy(crashAt); dustU.crashT.value = 63.6;
    crane.visible = u < 63.6;
    // cameras
    if (u < REL - 0.4) { // from the ground, low, as the crane comes down into its own dust
      const base = CR.clone().add(V3(-19, 0, 24)); base.y = hgt(base.x, base.z) + 1.6;
      look(camera, base.add(shake(u, 0.03 + dustU.power.value * 0.08 + 0.12 * Math.pow(1 - pd, 2) * pd * 4)), cp.clone().lerp(dustU.center.value, 0.5)); return { exp: 0.78, fov: 62 };
    }
    if (u < REL + 3.4) { // in the air below and beside the crane: the scout drops out of it, unfolds and catches itself
      const base = CR.clone().add(V3(-3.6, -4.6, 4.2));
      look(camera, base.add(shake(u, 0.04)), dp.clone().lerp(cp, 0.35 * (1 - sstep(REL + 0.4, REL + 2.2, u)))); return { exp: 0.78, fov: 50 };
    }
    // from ahead of the scout's hover point: it flies in and settles; the crane leaves behind it
    const base = startPose.clone().addScaledVector(fpvDir, 13).add(V3(4, 0, 0)); base.y = hgt(base.x, base.z) + 4.5;
    const tgt = dp.clone().lerp(crane.position, 0.2 * (1 - sstep(REL + 3.4, REL + 5.5, u)));
    look(camera, base.add(shake(u, 0.02)), tgt); return { exp: 0.78, fov: 46 };
  }

  // ================================================================ telemetry overlay
  const NOTEXT = new URLSearchParams(location.search).has('notext');
  function drawHud(g, W, Hh, DPR, u) {
    g.setTransform(DPR, 0, 0, DPR, 0, 0); g.clearRect(0, 0, W, Hh);
    if (NOTEXT) return; // ?notext: no titles, clock or phase strip over the prologue (the scout's own HUD still shows later)
    let fw = W, fh = W * 9 / 16; if (fh > Hh) { fh = Hh; fw = Hh * 16 / 9; }
    const ox = (W - fw) / 2, oy = (Hh - fh) / 2, S = fw / 1280, barH = (720 - 1280 / 2.2) / 2;
    const T = (s, x, y, size, a = 'left', col = 'rgba(240,236,228,.92)', font = 'Inter') => { g.font = `${font === 'mono' ? '' : '500 '}${Math.round(size * S)}px ${font === 'mono' ? "'Share Tech Mono', monospace" : 'Inter, sans-serif'}`; g.textAlign = a; g.textBaseline = 'alphabetic'; g.fillStyle = col; g.fillText(s, ox + x * S, oy + y * S); };
    if (u > 64.2) { const a = sstep(64.2, 64.8, u) * (1 - sstep(65.5, 66, u)); g.globalAlpha = a; T('SCOUT ARES-7 · FREE FLIGHT', 640, 340, 20, 'center'); T('LINK HANDOVER → CAM 1 FPV', 640, 372, 13, 'center', 'rgba(240,236,228,.6)', 'mono'); g.globalAlpha = 1; return; }
    const m = missionAt(u), alt = u < 8 ? 620 - u * 6 : altAt(m), kmh = kmhAt(m);
    const clock = (m < 0 ? 'E − ' : 'E + ') + `${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.floor(Math.abs(m) % 60)).padStart(2, '0')}`;
    const yTop = barH + 34, yBot = 720 - barH - 22;
    T('ENTRY · DESCENT · LANDING', 40, yTop, 12, 'left', 'rgba(240,236,228,.55)', 'mono');
    T(u < 8 ? 'PASSING OLYMPUS MONS · 18.65°N 226.2°E' : 'JEZERO CRATER · 18.44°N 77.45°E', 40, yTop + 20, 12, 'left', 'rgba(240,236,228,.4)', 'mono');
    T(clock, 1240, yTop + 4, 22, 'right', 'rgba(240,236,228,.95)', 'mono');
    T(`ALT ${alt >= 10 ? alt.toFixed(0) : alt >= 1 ? alt.toFixed(1) : (alt * 1000).toFixed(0) + ' m'}${alt >= 1 ? ' km' : ''}   ·   ${kmh >= 100 ? Math.round(kmh).toLocaleString('en-US') : kmh.toFixed(1)} km/h`, 1240, yTop + 26, 13, 'right', 'rgba(240,236,228,.65)', 'mono');
    // phase strip
    const x0 = 300, x1 = 980, yS = barH * 0.62;
    g.strokeStyle = 'rgba(240,236,228,.25)'; g.lineWidth = S; g.beginPath(); g.moveTo(ox + x0 * S, oy + yS * S); g.lineTo(ox + x1 * S, oy + yS * S); g.stroke();
    PHASES.forEach(([name, at], k) => {
      const x = x0 + (x1 - x0) * k / (PHASES.length - 1), on = u >= at, cur = on && (k === PHASES.length - 1 || u < PHASES[k + 1][1]);
      g.fillStyle = cur ? 'rgba(255,190,110,1)' : on ? 'rgba(240,236,228,.85)' : 'rgba(240,236,228,.25)';
      g.beginPath(); g.arc(ox + x * S, oy + yS * S, (cur ? 4 : 2.6) * S, 0, 7); g.fill();
      T(name, x, yS - 9, 9.5, 'center', cur ? 'rgba(255,190,110,1)' : on ? 'rgba(240,236,228,.7)' : 'rgba(240,236,228,.3)', 'mono');
    });
    // current event
    for (const [a, b, title, sub] of EVENTS) {
      if (u < a || u > b) continue;
      const al = sstep(a, a + 0.35, u) * (1 - sstep(b - 0.4, b, u));
      g.globalAlpha = al;
      T(title, 40, yBot - 34, 24, 'left', 'rgba(250,246,238,.97)');
      if (sub) T(sub, 41, yBot - 12, 13, 'left', 'rgba(240,236,228,.7)', 'mono');
      g.globalAlpha = 1;
    }
    // terrain-relative navigation: the landing ellipse found and locked
    if (u > 39.6 && u < 45) {
      const p = V3(0, 0, 0).project(bgCam);
      if (p.z < 1) {
        const x = (p.x * 0.5 + 0.5) * 1280, y = (1 - (p.y * 0.5 + 0.5)) * 720, k = sstep(39.6, 41, u), r = lerp(160, 34, k);
        g.strokeStyle = `rgba(120,255,160,${0.85 * (u < 41 || Math.floor(u * 4) % 2 ? 1 : 0.4)})`; g.lineWidth = 1.4 * S;
        g.beginPath(); g.ellipse(ox + x * S, oy + y * S, r * S, r * 0.62 * S, 0, 0, 7); g.stroke();
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { g.beginPath(); g.moveTo(ox + (x + dx * (r + 6)) * S, oy + (y + dy * (r * 0.62 + 6)) * S); g.lineTo(ox + (x + dx * (r + 22)) * S, oy + (y + dy * (r * 0.62 + 22)) * S); g.stroke(); }
        if (k >= 1) T('SITE LOCK · 40 m', x + r + 26, y + 4, 11, 'left', 'rgba(120,255,160,.9)', 'mono');
      }
    }
  }

  // ================================================================ audio
  // Sound you feel: the burn of entry is a turbulent roar over a deep rumble with the plasma crackling through it; every
  // pyrotechnic event is a hard crack, a body of blast closing down, a sub drop and a long tail of debris, saturated and
  // thrown into a big space; the engines are rocket roar, hiss and crackle. Randomness in the crackle only.
  let A = null;
  function initAudio(AC, out) {
    const mk = (fn, sec = 3) => { const b = AC.createBuffer(1, AC.sampleRate * sec, AC.sampleRate), d = b.getChannelData(0); fn(d); return b; };
    const white = mk(d => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });
    const brown = mk(d => { let l = 0; for (let i = 0; i < d.length; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } });
    const pink = mk(d => { let b0 = 0, b1 = 0, b2 = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.997 * b0 + 0.029591 * w; b1 = 0.985 * b1 + 0.032534 * w; b2 = 0.95 * b2 + 0.048056 * w; d[i] = (b0 + b1 + b2 + w * 0.1848) * 1.6; } });
    // grit: a soft tanh saturation on everything loud, then a big dark space for the blasts
    const shaper = AC.createWaveShaper(); shaper.curve = Float32Array.from({ length: 2048 }, (_, i) => { const x = i / 1023.5 - 1; return Math.tanh(x * 2.4) / Math.tanh(2.4); }); shaper.oversample = '2x';
    const sat = AC.createGain(); sat.gain.value = 0.7; sat.connect(shaper); shaper.connect(out);
    const verb = AC.createConvolver(); { const n = AC.sampleRate * 3.2, ir = AC.createBuffer(2, n, AC.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < n; i++) { lp += (Math.random() * 2 - 1 - lp) * 0.15; d[i] = lp * Math.pow(1 - i / n, 3); } } verb.buffer = ir; }
    const verbG = AC.createGain(); verbG.gain.value = 0.7; verb.connect(verbG); verbG.connect(out);
    const loop = (buf, type, f, q, dest = sat) => { const s2 = AC.createBufferSource(); s2.buffer = buf; s2.loop = true; s2.loopStart = Math.random(); const fl = AC.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = AC.createGain(); g.gain.value = 0; s2.connect(fl); fl.connect(g); g.connect(dest); s2.start(); return { g, fl }; };
    A = { AC, out, white, brown, pink, sat, verb,
      burnLow: loop(brown, 'lowpass', 140, 0.6), burnMid: loop(pink, 'bandpass', 600, 0.6), burnHi: loop(white, 'highpass', 2500, 0.5),
      flutter: loop(pink, 'bandpass', 300, 1.4), hum: loop(brown, 'lowpass', 90, 0.5),
      engLow: loop(brown, 'lowpass', 220, 0.7), engMid: loop(pink, 'bandpass', 850, 0.5), engHi: loop(white, 'highpass', 3500, 0.4),
      rotor: loop(white, 'bandpass', 160, 5) };
    const o = AC.createOscillator(); o.type = 'sine'; o.frequency.value = 38; const og = AC.createGain(); og.gain.value = 0; o.connect(og); og.connect(out); o.start(); A.sub = og;
  }
  // a hard pyrotechnic event: crack, blast body, sub drop, debris tail; size 0..1; far: dull and late
  const boom = (at, size, far = 0) => {
    const { AC, white, brown, sat, verb } = A, v = size;
    const play = (buf, type, f0, f1, g0, dur, q = 0.7, dest = sat) => { const s2 = AC.createBufferSource(); s2.buffer = buf; s2.loopStart = Math.random(); const fl = AC.createBiquadFilter(); fl.type = type; fl.Q.value = q;
      fl.frequency.setValueAtTime(f0, at); fl.frequency.exponentialRampToValueAtTime(f1, at + dur * 0.8);
      const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(g0, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      s2.connect(fl); fl.connect(g); g.connect(dest); g.connect(verb); s2.start(at, Math.random()); s2.stop(at + dur + 0.05); };
    if (!far) play(white, 'highpass', 2500, 1200, v * 0.9, 0.05);                       // the crack
    play(white, 'lowpass', far ? 700 : 5000, 140, v * (far ? 0.5 : 1.1), 0.5 + v * 0.7);  // the blast, closing down
    play(brown, 'lowpass', 400, 60, v * 1.4, 1.6 + v * 2.2);                              // the rumble and debris after
    const o = AC.createOscillator(); o.frequency.setValueAtTime(far ? 50 : 75, at); o.frequency.exponentialRampToValueAtTime(26, at + 0.9);
    const og = AC.createGain(); og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(v * 1.1, at + 0.01); og.gain.exponentialRampToValueAtTime(0.0001, at + 1.4 + v); o.connect(og); og.connect(sat); o.start(at); o.stop(at + 2.6 + v);
  };
  // crackle: sparse tiny bursts, the plasma and the engine flames tearing
  const crackle = (at, dt, density, v, f = 2500) => {
    const { AC, white, sat } = A; const n = Math.floor(density * dt + Math.random());
    for (let k = 0; k < n; k++) { const t2 = at + Math.random() * dt, s2 = AC.createBufferSource(); s2.buffer = white; const hp = AC.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = f * (0.6 + Math.random()); hp.Q.value = 1.5;
      const g = AC.createGain(), a = v * (0.3 + Math.random()); g.gain.setValueAtTime(a, t2); g.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.004 + Math.random() * 0.012); s2.connect(hp); hp.connect(g); g.connect(sat); s2.start(t2, Math.random() * 2); s2.stop(t2 + 0.03); }
  };
  const afired = new Set(), aonce = (k, f) => { if (!afired.has(k)) { afired.add(k); f(); } };
  let lastAu = -1;
  function audio(u, at) {
    if (!A) return;
    const on = u < EDL_P, dt = lastAu < 0 ? 1 / 30 : clamp(u - lastAu, 0, 0.1); lastAu = u;
    const far = inGround(u) ? 1 : 0, ht = (on ? heat.value : 0) * (far ? 0.35 : 1), turb = 0.75 + 0.5 * Math.random();                  // turbulence: the roar never holds still
    A.burnLow.g.gain.setTargetAtTime(ht * 0.9 * turb, at, 0.08); A.burnLow.fl.frequency.setTargetAtTime(110 + ht * 260, at, 0.2);
    A.burnMid.g.gain.setTargetAtTime(ht * 0.32 * turb, at, 0.06); A.burnMid.fl.frequency.setTargetAtTime(380 + ht * 700 * (0.8 + 0.4 * Math.random()), at, 0.05);
    A.burnHi.g.gain.setTargetAtTime(ht * ht * 0.05, at, 0.1);
    if (ht > 0.05 && !far) crackle(at, dt, 40 * ht * ht, 0.18 * ht);
    A.burnMid.fl.frequency.setTargetAtTime(far ? 160 : A.burnMid.fl.frequency.value, at, 0.05);
    A.hum.g.gain.setTargetAtTime(on && u < 8 ? 0.02 : 0, at, 0.5);
    // the parachute: fabric thrashing in the supersonic flow, quieter as it slows
    const ch = on && u > 27.4 && u < 45.6 ? 1 - 0.5 * sstep(30, 40, u) : 0;
    A.flutter.g.gain.setTargetAtTime(ch * 0.22 * (0.6 + 0.8 * Math.random()), at, 0.03); A.flutter.fl.frequency.setTargetAtTime(240 + 160 * Math.random(), at, 0.03);
    A.burnLow.g.gain.setTargetAtTime(Math.max(ht * 0.9 * turb, ch * 0.18), at, 0.1);
    // engines: from the backshell separation, loud under the crane, fading as it flies off
    const eng = on && u > 46.6 && u < 63.4 ? (u < 51 ? 0.6 : u < 60.6 ? 0.85 : 0.85 * (1 - sstep(60.6, 63.2, u))) : 0, et = 0.85 + 0.3 * Math.random();
    A.engLow.g.gain.setTargetAtTime(eng * 0.8 * et, at, 0.06); A.engMid.g.gain.setTargetAtTime(eng * 0.3 * et, at, 0.05); A.engMid.fl.frequency.setTargetAtTime(700 + 400 * Math.random(), at, 0.04);
    A.engHi.g.gain.setTargetAtTime(eng * 0.05, at, 0.1);
    if (eng > 0.05) crackle(at, dt, 25 * eng, 0.1 * eng, 1800);
    A.sub.gain.setTargetAtTime(on ? (ht * 0.3 + eng * 0.25) : 0, at, 0.15);
    // the scout's rotors once they spin up: a thrum at the blade rate
    const rpm = on ? sstep(54.5, 55.3, u) * (u < 63 ? 1 : 1 - sstep(64, 66, u)) : 0;
    A.rotor.g.gain.setTargetAtTime(rpm * 0.12, at, 0.2); A.rotor.fl.frequency.setTargetAtTime(90 + rpm * 70, at, 0.2);
    if (u > 15.1) aonce('rcs1', () => boom(at, 0.12));
    if (u > 18.3) aonce('rcs2', () => boom(at, 0.12));
    if (u > 23) aonce('masses', () => { boom(at, 0.22); boom(at + 0.09, 0.16); });
    if (u > 27) aonce('mortar', () => { boom(at, 0.75); boom(at + 0.58, 0.55); });   // the mortar, then the canopy's snatch
    if (u > 34) aonce('hs', () => boom(at, 0.6));
    if (u > 45.6) aonce('bs', () => boom(at, 0.7));
    if (u > 54) aonce('release', () => boom(at, 0.18));
    if (u > 63.7) aonce('crash', () => boom(at + 0.6, 0.8, 1)); // far off: the sound arrives late and dull
  }
  // ================================================================ per-frame entry point
  function frame(u, dt, hud) {
    const rtH = sizeRT(hud.W(), hud.H(), hud.adaptive);
    const S = updateFg(u, dt);
    const ground = inGround(u), useMain = u >= 51 || ground;
    U.time.value = u;
    let shot; streak.grp.visible = false;
    if (ground) shot = shotGround(u);
    else if (useMain) shot = shotMain(u, dt);
    else { craneRig.visible = false; shot = shotFg(u, S); }
    // background camera: the vehicle's position over Mars (km) plus the foreground camera's offset
    const m = missionAt(u), altKm = u < 8 ? 620 - u * 6 : altAt(m), drKm = u < 8 ? 760 : downAt(m);
    bgCam.position.set(0, altKm, drKm).addScaledVector(fgCam.position, 0.001); bgCam.quaternion.copy(fgCam.quaternion);
    bgCam.fov = fgCam.fov = shot.fov;
    planet.setSite(...(u < 8 ? OLYMPUS : JEZERO)); // the opening shot passes over Olympus Mons (licence: the real approach to Jezero never sees it)
    planet.uniforms.msK.value = lerp(1.5, 0.35, sstep(12, 60, altKm)); // low down, light bounced many times fills the haze
    planet.update(bgCam, altKm, u); fgCam.updateProjectionMatrix(); bgCam.updateMatrixWorld();
    { // the sun stands low over the planet while we are high (raking light brings out the relief), climbing to the afternoon sun of the landing site
      const el = THREE.MathUtils.degToRad(lerp(9, 43, sstep(10, 32, u))), az = Math.atan2(SUN_DIR.x, SUN_DIR.z);
      const sd = V3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
      planet.uniforms.sunW.value.copy(sd); planet.uniforms.relief.value = lerp(1.15, 2.2, sstep(15, 250, altKm)); fgSun.position.copy(sd).multiplyScalar(100); }
    { const c = planet.sunColour(altKm); fgSun.color.setRGB(1, 0.945, 0.88).multiply(new THREE.Color(c[0], c[1], c[2]).multiplyScalar(1 / Math.max(c[0], 1e-3))); }
    sparkMat.uniforms.scale.value = rtH / (2 * Math.tan(THREE.MathUtils.degToRad(shot.fov / 2)));
    fgHemi.intensity = lerp(0.35, 1.1, sstep(20, 30, u)); fgHemi.color.setRGB(0.9, 0.75, 0.6).lerp(new THREE.Color(0.4, 0.4, 0.5), 1 - sstep(20, 30, u));
    { // out of the atmosphere: no ambient at all, a hard sun, the planet's warm bounce from below, black space in every reflection
      const sp = 1 - sstep(9, 13, u);
      fgHemi.intensity *= 1 - sp; marsFill.intensity = 0.32 * sp; fgSun.intensity = lerp(3.2, 4.6, sp);
      const want = sp > 0.5 ? envSpace : env; if (shellMats[0] && shellMats[0].envMap !== want) for (const m of shellMats) m.envMap = want;
    }
    cineMat.uniforms.exposure.value = shot.exp; cineMat.uniforms.time.value = u;
    cineMat.uniforms.fade.value = sstep(0, 1.2, u) * (1 - sstep(64, 64.6, u)) * (u > 50.85 && u < 51 ? 0 : 1);
    cineMat.uniforms.flash.value = 0;
    { // stagnation-point glare and flow blur, while the plasma burns
      const cu = cineMat.uniforms; cu.flareI.value = 0; cu.blurD.value.set(0, 0); cu.aspect.value = fgCam.aspect;
      if (!useMain && heat.value > 0.01) {
        const vt = Vtraj(u), nose = V3(0, -1.2, 0).applyQuaternion(stack.quaternion);
        const toCam = fgCam.position.clone().sub(nose).normalize(), facing = sstep(-0.3, 0.35, toCam.dot(vt));
        const s0 = nose.clone().project(fgCam), s1 = nose.clone().addScaledVector(vt, -12).project(fgCam);
        if (s0.z < 1 && Math.abs(s0.x) < 1.3 && Math.abs(s0.y) < 1.3) { cu.flareP.value.set(s0.x * 0.5 + 0.5, s0.y * 0.5 + 0.5); cu.flareI.value = heat.value * heat.value * facing * 0.6; }
        const dx = (s1.x - s0.x) * fgCam.aspect, dy = s1.y - s0.y, l = Math.hypot(dx, dy) || 1;
        cu.blurD.value.set(dx / l / fgCam.aspect, dy / l).multiplyScalar(0.014 * heat.value);
      }
    }
    // a cut was crossed since the last frame: hold what was on screen and dissolve from it
    if (prevU !== null && u > prevU && u - prevU < 0.5) for (const c of DISSOLVES) if (prevU < c && u >= c) { renderer.setRenderTarget(rtHold); renderer.render(copyScene, quadCam); holdT = c; }
    if (prevU !== null && u < prevU) holdT = -1;
    prevU = u;
    cineMat.uniforms.holdK.value = holdT >= 0 && u >= holdT ? 1 - sstep(holdT, holdT + DISSOLVE_LEN, u) : 0;
    renderer.setRenderTarget(rtE);
    if (useMain) {
      camera.fov = shot.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      hud.prepMain(ground ? 2.4 : 1); // the ground shot: the dust of the afternoon thick over the hills
      if (hud.wash && !ground) hud.wash(Math.min(dt, 0.05), state.washPow || 0, droneMain.position);
      renderer.render(mainScene, camera);
      cineMat.uniforms.hzK.value = hazePass(mainScene, camera, crane) ? 1 : 0;
    } else if (u >= 45) { // from the cut into the powered-descent shot, so the switch of landscape is never seen mid-shot
      // backshell separation to the cut: low enough that the planet model shows its coarseness, so the vehicles are drawn over
      // the drone flight's own landscape, the camera at the real altitude above the landing site
      // licence: a couple of hundred metres over the middle of the wash the drone will fly, not the true 2 km, so the ground
      // below is the detailed terrain and looks as it does in the flight
      const AX = -24, AZ = 215, anchor = V3(AX, hgt(AX, AZ) + 14 + altKm * 12, AZ); // over the floor of the wash, looking across at the mesa
      camera.fov = shot.fov; camera.position.copy(anchor).add(fgCam.position); camera.quaternion.copy(fgCam.quaternion);
      camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      hud.prepMain(1);
      renderer.render(mainScene, camera);
      renderer.autoClear = false; renderer.clearDepth(); renderer.render(fg, fgCam); renderer.autoClear = true;
      cineMat.uniforms.hzK.value = hazePass(fg, fgCam, dsFg) ? 1 : 0;
    } else {
      cineMat.uniforms.hzK.value = 0;
      renderer.setRenderTarget(rtBg); renderer.render(bg, bgCam);
      renderer.setRenderTarget(rtE); renderer.render(bgQuad, quadCam);
      renderer.autoClear = false; renderer.clearDepth(); renderer.render(fg, fgCam); renderer.autoClear = true;
    }
    renderer.setRenderTarget(rtEOut); renderer.render(cineScene, quadCam);
    hud.blit(rtEOut.texture);
    drawHud(hud.ctx, hud.W(), hud.H(), hud.DPR(), u);
  }
  function hideMain() { craneRig.visible = false; streak.grp.visible = false; }
  return { frame, audio, initAudio, reset: () => { reset(); afired.clear(); lastAu = -1; }, hideMain, P: EDL_P, planet, _dbg: { rtE, dyn } };
}
