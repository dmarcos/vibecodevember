// Entry, descent and landing: the cinematic prologue that delivers the scout drone, in the spirit of JPL's "7 Minutes of Terror".
// Cruise stage separation, atmospheric entry under a glowing heat shield, supersonic parachute, heat shield separation,
// terrain-relative navigation, backshell separation and powered descent, then a sky crane lowers the scout over the wash,
// cuts it loose and flies away. The scout's own camera takes over from there (index.html).
//
// High-altitude shots are drawn in two layers: a background scene in kilometres (Mars from the Viking colour mosaic, its
// atmosphere, Jezero from orbit) and a foreground scene in metres around the vehicle. The last shots use the main 3D landscape.

import { createPlanet } from './planet.js?v=3';
export const EDL_P = 66; // seconds of prologue

export function createEDL(ctx) {
  const { THREE, renderer, mainScene, camera, rtScene, quadCam, quadGeo, marsTex, hgt, noise3, SUN_DIR, startPose, sun } = ctx;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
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
  add(fg, fgSun, fgHemi, plasmaLight);
  const env = (() => { // a simple environment so metals and foil have something to reflect
    const es = new THREE.Scene(); es.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), new THREE.MeshBasicMaterial({ color: 0x3a2a22, side: THREE.BackSide })));
    const s = new THREE.Mesh(new THREE.SphereGeometry(1.4, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.4, 4.8) })); s.position.copy(SUN_DIR).multiplyScalar(8); es.add(s);
    const g = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ color: 0xa06a48 })); g.rotation.x = -Math.PI / 2; g.position.y = -4; es.add(g);
    const pm = new THREE.PMREMGenerator(renderer); return pm.fromScene(es, 0.03).texture;
  })();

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
    }`;
  // a standard material with a procedural surface: body() sets diffuseColor.rgb, float bH (height, m) and float rM (roughness scale)
  const surfMat = (opts, body, emissive = '', uniforms = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, envMap: env, ...opts });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLP, vON;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position; vON = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vLP, vON; uniform float heat, charV, time; ${NOISE} ${BUMP}`)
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
  const shieldMat = surfMat({ roughness: 0.9, metalness: 0, envMapIntensity: 0.35 }, `
    float rr = length(vLP.xz), ang = atan(vLP.z, vLP.x), fw = length(fwidth(vLP)), aa = smoothstep(.03, .006, fw);
    if (vON.y > .4) { // the back face: composite structure, grey, with radial stiffening ribs
      float rib = smoothstep(.02, .006, (.5 - abs(fract(ang / 6.2831853 * 18.) - .5)) * 6.2831853 * rr / 18.) * step(.3, rr);
      float ring = smoothstep(.02, .006, abs(rr - 1.15));
      diffuseColor.rgb = vec3(.30, .29, .27) * (.9 + .2 * vn3(vLP * 7.)) * (1. - .25 * max(rib, ring));
      bH = max(rib, ring) * .012 * aa; rM = .7;
    } else {          // PICA tiles in staggered rings, RTV filled gaps between them
      float ring = floor(rr / .42), N = 8. + ring * 7., sp = 6.2831853 / N, a2 = (ang + ring * .3) / sp;
      float dS = min((.5 - abs(fract(rr / .42) - .5)) * .42, (.5 - abs(fract(a2) - .5)) * sp * max(rr, .05));
      dS = rr < .25 ? 1. : dS;
      float gap = smoothstep(.013, .006, dS) * aa;
      float id = h13(vec3(ring, floor(a2), 3.));
      float fib = fbm3(vLP * 26.), fine = vn3(vLP * 160.);
      vec3 pica = vec3(.075, .056, .043) * (.82 + .36 * id) * (.75 + .5 * fib) * (.9 + .2 * fine);
      vec3 c = mix(pica, vec3(.26, .22, .18), gap);
      // ablated and charred after entry: darker, sootier, streaked outward from the stagnation point
      float streak = vn3(vec3(ang * 22., rr * 1.5, 0.));
      c = mix(c, vec3(.022, .019, .017) * (.7 + .6 * fib) * (.8 + .5 * streak), charV * (.65 + .35 * smoothstep(2.3, .3, rr)));
      diffuseColor.rgb = c;
      bH = -gap * .004 + (fib - .5) * .003 + (fine - .5) * .0006;
      rM = mix(1., .85, gap);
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
  const backMat = surfMat({ roughness: 0.82, metalness: 0, envMapIntensity: 0.45, side: THREE.DoubleSide }, `
    float ang = atan(vLP.z, vLP.x), y = vLP.y, r = length(vLP.xz), fw = length(fwidth(vLP)), aa = smoothstep(.025, .005, fw);
    float sec = y < 1.235 ? 0. : y < 2.03 ? 1. : 2.;
    float N = sec == 0. ? 16. : sec == 1. ? 12. : 8., p = sec == 0. ? .275 : sec == 1. ? .24 : .21, y0 = sec == 0. ? .1 : sec == 1. ? 1.27 : 2.07;
    float yy = (y - y0) / p, ri = floor(yy), a = ang / 6.2831853 * N + mod(ri, 2.) * .5 + sec * .25, gi = floor(a);
    float wid = 6.2831853 * r / N;
    float dG = (.5 - abs(fract(a) - .5)) * wid, dR = (.5 - abs(fract(yy) - .5)) * p;
    float d = (y < .1 || y > 2.575) ? 1. : min(dG, dR);
    // the interface lip and closeout ring are bare aluminium; the panels are SLA-561V, a cork-filled silicone, off white
    float metal = (y < .1 || (y > 2.47 && y < 2.575)) ? 1. : 0.;
    float seam = smoothstep(.009, .003, d) * aa;
    // fasteners: a row along each panel edge
    float rv = smoothstep(.0075, .0045, length(vec2(dG - .022, (fract(yy * 5.) - .5) * p / 5.)));
    rv = max(rv, smoothstep(.0075, .0045, length(vec2(dR - .022, (fract(a * 6.) - .5) * wid / 6.))));
    rv *= aa * (1. - metal) * step(d, .05);
    float id = h13(vec3(gi, ri, sec + 7.)), cork = fbm3(vLP * 48.), blot = fbm3(vLP * 3.1);
    vec3 c = vec3(.70, .66, .58) * (.94 + .1 * id) * (.92 + .12 * blot) * (.9 + .16 * cork);
    c = mix(c, vec3(.5, .47, .42), seam * .7);
    c = mix(c, vec3(.42, .42, .43), rv);
    // entry heating browns the lower cone and leaves streaks along the flow
    float streak = vn3(vec3(ang * 34., y * 1.2, 1.));
    c *= mix(1., (.5 + .25 * streak) * 1., charV * smoothstep(1.1, .05, y) * .55);
    c = mix(c, vec3(.32, .32, .33) * (.85 + .2 * vn3(vLP * 30.)), metal);
    diffuseColor.rgb = c;
    bH = (-seam * .0035 + rv * .002) + (cork - .5) * .0015 * (1. - metal);
    rM = mix(.95 + .1 * cork - rv * .4, .7, metal);
    mM = metal * .6;
    if (!gl_FrontFacing) { // the inside: bare honeycomb structure with ring frames and stringers, dark
      float st = smoothstep(.02, .008, (.5 - abs(fract(ang / 6.2831853 * 24.) - .5)) * 6.2831853 * r / 24.);
      float fr = smoothstep(.03, .012, (.5 - abs(fract(y / .42) - .5)) * .42);
      diffuseColor.rgb = vec3(.13, .125, .12) * (.85 + .3 * vn3(vLP * 6.)) * (1. + .5 * max(st, fr));
      bH = max(st, fr) * .015; rM = .9; mM = .3;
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
    alu: new THREE.MeshStandardMaterial({ color: 0xb4b2ae, metalness: 0.85, roughness: 0.38, envMap: env }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2c2b2a, metalness: 0.5, roughness: 0.55, envMap: env }),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x3b3936, metalness: 0.9, roughness: 0.3, envMap: env, side: THREE.DoubleSide }),
    tung: new THREE.MeshStandardMaterial({ color: 0x77797b, metalness: 1, roughness: 0.28, envMap: env }),
    white: new THREE.MeshStandardMaterial({ color: 0xe4e0d8, metalness: 0, roughness: 0.6, envMap: env, envMapIntensity: 0.4 }),
  };
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };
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
  function makeAeroshell() {
    const g = new THREE.Group();
    const shield = new THREE.Mesh(shieldGeo, shieldMat), back = new THREE.Mesh(backGeo, backMat);
    // RCS: four pods of two thrusters, set into the lower cone, firing outward and sideways
    const bell = new THREE.CylinderGeometry(0.022, 0.05, 0.1, 20, 1, true); bell.rotateX(Math.PI / 2); bell.translate(0, 0, 0.07);
    const throat = new THREE.CylinderGeometry(0.03, 0.03, 0.05, 12); throat.rotateX(Math.PI / 2); throat.translate(0, 0, 0.025);
    const jets = [];
    for (let k = 0; k < 4; k++) {
      const f = onCone('c1', k * Math.PI / 2, 0.95, 0.005);
      f.add(mesh(new THREE.BoxGeometry(0.36, 0.24, 0.025), M.dark, 0, 0, 0.004));
      for (const s of [-1, 1]) {
        const t = new THREE.Group(); t.position.set(s * 0.09, 0, 0.012); t.rotation.y = s * 0.45; t.add(mesh(throat, M.alu), mesh(bell, M.nozzle));
        const jm = jetMat(), j = new THREE.Mesh(jetGeo, jm); j.frustumCulled = false; j.visible = false; t.add(j); jets.push({ k, s, m: jm, mesh: j });
        f.add(t);
      }
      // a cable raceway running up from each pod to the shoulder
      const tray = onCone('c1', k * Math.PI / 2 + 0.12, 1.08, 0.01); tray.add(mesh(new THREE.BoxGeometry(0.05, 0.22, 0.02), M.alu)); g.add(tray);
      g.add(f);
    }
    // entry balance masses: tungsten blocks on brackets
    const ebms = EBM.map(([a, y]) => { const f = onCone('c1', a, y, 0.002); f.add(mesh(new THREE.BoxGeometry(0.26, 0.17, 0.012), M.alu), mesh(ebmGeo, M.tung, 0, 0, 0.006)); g.add(f); return f; });
    // separation bolts around the lip
    for (let k = 0; k < 8; k++) { const f = onCone('c1', (k + 0.5) / 8 * Math.PI * 2, 0.16, 0); f.add(mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.05, 12).rotateX(Math.PI / 2), M.alu, 0, 0, 0.02)); g.add(f); }
    // UHF patch antennas and the tilted low-gain antenna on the cones
    for (const a of [1.15, 4.3]) { const f = onCone('c1', a, 0.72, 0.004); f.add(mesh(new THREE.BoxGeometry(0.24, 0.24, 0.012), M.white)); f.add(mesh(new THREE.BoxGeometry(0.17, 0.17, 0.016), M.dark)); g.add(f); }
    { const f = onCone('c2', 2.4, 1.62, 0); const horn = new THREE.Group(); horn.rotation.x = -0.5;
      horn.add(mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.12, 12).rotateX(Math.PI / 2), M.alu, 0, 0, 0.06), mesh(new THREE.CylinderGeometry(0.11, 0.05, 0.16, 20, 1, true).rotateX(Math.PI / 2), M.white, 0, 0, 0.2));
      f.add(horn); g.add(f); }
    // top plate: parachute mortar cover, the parachute low-gain antenna, and the three cruise-stage fittings (now empty)
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.05, 40), M.alu, 0, 2.635, 0), mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 40), M.dark, 0, 2.67, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.2, 16), M.white, 0.55, 2.71, 0.18), mesh(new THREE.SphereGeometry(0.055, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.white, 0.55, 2.81, 0.18));
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + 0.5; g.add(mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.07, 16), M.alu, Math.cos(a) * 0.7, 2.64, Math.sin(a) * 0.7)); }
    add(g, shield, back);
    return { g, shield, back, ebms, jets };
  }
  const plumeMat = () => new THREE.ShaderMaterial({
    uniforms: { time: U.time, thr: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vP, vN, vV; void main(){ vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float time, thr; varying vec3 vP, vN, vV; ${NOISE}
      void main(){
        // hydrazine exhaust is nearly clear: a faint hot core, shock diamonds near the nozzle, a soft edge
        float t = clamp((1.2 - vP.y) / 2.4, 0., 1.);          // 0 at the nozzle (top of the cone), 1 at the plume's tail
        float face = abs(dot(normalize(vN), normalize(vV)));
        float core = pow(face, 2.) * pow(1. - t, 1.6);
        float diamonds = .65 + .35 * sin(t * 38. - time * 40.) * (1. - t);
        float flick = .8 + .4 * vn3(vec3(vP.xz * 6., time * 30. + vP.y * 4.));
        vec3 c = mix(vec3(.6, .72, 1.), vec3(1., .6, .3), smoothstep(.05, .5, t));
        gl_FragColor = vec4(c * core * diamonds * flick * thr * .9, 1.);
      }`,
  });
  // descent stage ("sky crane"): an aluminium frame with beams out to four engine clusters (eight throttleable Mars Lander
  // Engines), three titanium propellant tanks and two helium pressurant tanks, avionics boxes in gold and silver foil,
  // the landing radar's six antennas underneath, and the bridle/umbilical hardware in the middle
  const foil = (rgb, scale = 22) => surfMat({ metalness: 1, roughness: 0.32, envMapIntensity: 1.1 }, `
    float cr = fbm3(vLP * ${scale.toFixed(1)}), cr2 = vn3(vLP * ${(scale * 3.1).toFixed(1)});
    diffuseColor.rgb = vec3(${rgb}) * (.85 + .3 * cr);
    bH = (cr - .5) * .006 + (cr2 - .5) * .0015; rM = .55 + 1.1 * cr2;`, '', surfU);
  const goldFoil = foil('.86, .6, .27'), silverFoil = foil('.78, .78, .8', 18);
  const titan = new THREE.MeshStandardMaterial({ color: 0xa9aaac, metalness: 0.92, roughness: 0.26, envMap: env });
  const compo = new THREE.MeshStandardMaterial({ color: 0x3c3d3f, metalness: 0.2, roughness: 0.5, envMap: env });
  const bellGeo = lathe([[0.035, 0.0], [0.03, -0.02], [0.034, -0.05], [0.055, -0.11], [0.085, -0.19], [0.115, -0.27], [0.13, -0.3]], 32);
  const beam = (a, b, w, mat) => { // a box beam between two points
    const d = b.clone().sub(a), m = mesh(new THREE.BoxGeometry(w, d.length(), w), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize()); return m;
  };
  const rod = (a, b, r, mat) => {
    const d = b.clone().sub(a), m = mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize()); return m;
  };
  function makeDescentStage() {
    const g = new THREE.Group(), plumes = [];
    // central deck and ring frame
    g.add(mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.05, 8), M.alu, 0, 0.32, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.9, 0.98, 0.16, 8, 1, true), M.alu, 0, 0.22, 0));
    g.add(mesh(new THREE.TorusGeometry(0.97, 0.025, 6, 8), M.alu, 0, 0.14, 0).rotateX(Math.PI / 2));
    // propellant tanks on struts, with an equator weld ring
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 2 + k * Math.PI * 2 / 3, c = V3(Math.cos(a) * 0.55, 0.78, Math.sin(a) * 0.55);
      g.add(mesh(new THREE.SphereGeometry(0.36, 32, 20), titan, c.x, c.y, c.z));
      g.add(mesh(new THREE.TorusGeometry(0.362, 0.012, 6, 40), M.alu, c.x, c.y, c.z).rotateX(Math.PI / 2));
      for (let j = 0; j < 3; j++) { const b = a + (j - 1) * 0.9; g.add(rod(V3(c.x + Math.cos(b) * 0.3, 0.34, c.z + Math.sin(b) * 0.3), V3(c.x + Math.cos(b) * 0.2, 0.62, c.z + Math.sin(b) * 0.2), 0.012, M.alu)); }
    }
    // helium pressurant tanks, carbon overwrapped, lying between them
    for (const a of [Math.PI / 6 + Math.PI, -Math.PI / 6]) { const t = mesh(new THREE.CapsuleGeometry(0.11, 0.42, 6, 16), compo, Math.cos(a) * 0.62, 0.48, Math.sin(a) * 0.62); t.rotation.set(0, -a, Math.PI / 2); g.add(t); }
    // avionics and power boxes in foil
    g.add(mesh(new THREE.BoxGeometry(0.48, 0.2, 0.34), goldFoil, 0.12, 0.45, -0.05), mesh(new THREE.BoxGeometry(0.3, 0.16, 0.26), silverFoil, -0.3, 0.43, 0.12));
    // four beams out to the engine clusters, braced from below
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, dir = V3(Math.cos(a), 0, Math.sin(a)), tip = dir.clone().multiplyScalar(1.42).setY(0.36);
      g.add(beam(dir.clone().multiplyScalar(0.6).setY(0.32), tip, 0.09, M.alu));
      g.add(rod(dir.clone().multiplyScalar(0.85).setY(0.15), tip.clone().setY(0.28), 0.018, M.alu));
      // the cluster: a foil-wrapped bracket and two engines canted outward, each with its valve and feed line
      const cl = new THREE.Group(); cl.position.copy(tip); cl.rotation.y = -a;
      cl.add(mesh(new THREE.BoxGeometry(0.34, 0.16, 0.42), goldFoil, 0, 0.04, 0));
      for (const s of [-1, 1]) {
        const e = new THREE.Group(); e.position.set(0.04, -0.06, s * 0.13); e.rotation.z = -0.38; // canted out
        e.add(mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 12), M.alu, 0, 0.02, 0), mesh(new THREE.BoxGeometry(0.06, 0.05, 0.07), M.dark, -0.06, 0.03, 0));
        e.add(mesh(bellGeo, M.nozzle, 0, -0.02, 0));
        const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.5, 2.4, 20, 8, true), plumeMat()); pl.position.y = -1.52; plumes.push(pl.material); e.add(pl);
        cl.add(e);
        g.add(rod(V3(Math.cos(a) * 0.6, 0.42, Math.sin(a) * 0.6), tip.clone().setY(0.42).addScaledVector(V3(-Math.sin(a), 0, Math.cos(a)), s * 0.1), 0.009, M.dark));
      }
      g.add(cl);
    }
    // landing radar (terminal descent sensor): six antennas on a canted plate underneath
    const tds = new THREE.Group(); tds.position.set(-0.5, 0.08, -0.45); tds.rotation.set(0.3, 0.6, 0);
    tds.add(mesh(new THREE.BoxGeometry(0.62, 0.035, 0.34), M.alu));
    for (let i = 0; i < 6; i++) tds.add(mesh(new THREE.BoxGeometry(0.15, 0.02, 0.12), M.white, -0.21 + (i % 3) * 0.21, -0.025, i < 3 ? -0.08 : 0.08));
    g.add(tds);
    // bridle/umbilical device and the three release points the scout hangs from
    g.add(mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.18, 20), M.alu, 0, 0.08, 0), mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.03, 20), goldFoil, 0, 0.0, 0));
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; g.add(mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.1, 10), M.dark, Math.cos(a) * 0.3, 0.06, Math.sin(a) * 0.3)); }
    g.userData.plumes = plumes;
    return g;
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
    bH = -pl * .0008;`, '', surfU);
  const glass = new THREE.MeshStandardMaterial({ color: 0x050608, metalness: 0.2, roughness: 0.04, envMap: env, envMapIntensity: 2 });
  const bladeGeo = (() => { // a tapered, slightly twisted blade, root at the origin, along +x
    const s = new THREE.Shape(); s.moveTo(0, -0.008); s.bezierCurveTo(0.05, -0.02, 0.13, -0.017, 0.19, -0.007); s.lineTo(0.19, 0.004); s.bezierCurveTo(0.12, 0.012, 0.05, 0.016, 0, 0.008);
    const gm = new THREE.ExtrudeGeometry(s, { depth: 0.003, bevelEnabled: false }); gm.rotateX(-Math.PI / 2);
    const p = gm.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), tw = 0.35 * (1 - x / 0.19); const z = p.getZ(i), y = p.getY(i); p.setY(i, y * Math.cos(tw) - z * Math.sin(tw)); p.setZ(i, y * Math.sin(tw) + z * Math.cos(tw)); }
    gm.computeVertexNormals(); return gm;
  })();
  function makeDrone() {
    const g = new THREE.Group(), arms = [], rotors = [];
    const carbon = surfMat({ roughness: 0.4, metalness: 0.3 }, `
      diffuseColor.rgb = vec3(.035, .036, .04) * (.85 + .3 * vn3(vLP * 60.)); rM = .9;`, '', surfU);
    // belly in foil, shell on top, battery radiator fins at the back
    g.add(mesh(roundBox(0.34, 0.44, 0.09, 0.07, 0.02), goldFoil, 0, -0.01, 0));
    g.add(mesh(roundBox(0.31, 0.4, 0.07, 0.065, 0.025), shellMat, 0, 0.06, 0.005));
    for (let i = 0; i < 5; i++) g.add(mesh(new THREE.BoxGeometry(0.2, 0.05, 0.004), M.alu, 0, 0.0, 0.225 + i * 0.012));
    // top: radio puck and whip, vents
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.016, 20), M.white, 0.06, 0.103, 0.08), mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.12, 6), M.dark, -0.08, 0.15, 0.12));
    for (let i = 0; i < 3; i++) g.add(mesh(new THREE.BoxGeometry(0.08, 0.006, 0.012), M.dark, -0.04, 0.097, -0.06 + i * 0.022));
    // nose: gimbal yoke, camera ball, lens; two lights; stereo navigation cameras looking down
    const gim = new THREE.Group(); gim.position.set(0, -0.03, -0.235);
    gim.add(mesh(new THREE.BoxGeometry(0.012, 0.07, 0.05), M.alu, -0.058, 0.01, 0), mesh(new THREE.BoxGeometry(0.012, 0.07, 0.05), M.alu, 0.058, 0.01, 0), mesh(new THREE.BoxGeometry(0.128, 0.012, 0.05), M.alu, 0, 0.045, 0));
    gim.add(mesh(new THREE.SphereGeometry(0.05, 24, 16), carbon));
    const lens = mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.03, 24), M.alu, 0, 0, -0.045); lens.rotation.x = Math.PI / 2; gim.add(lens);
    const lg = mesh(new THREE.CircleGeometry(0.022, 24), glass, 0, 0, -0.0605); lg.rotation.y = Math.PI; gim.add(lg);
    g.add(gim);
    for (const sx of [-0.1, 0.1]) { g.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.012), M.dark, sx, -0.02, -0.222)); const l = mesh(new THREE.CircleGeometry(0.014, 16), new THREE.MeshBasicMaterial({ color: 0xfff4dd }), sx, -0.02, -0.2285); l.rotation.y = Math.PI; g.add(l); }
    for (const sx of [-0.035, 0.035]) { const c = mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 12), M.dark, sx, -0.06, -0.15); g.add(c); g.add(mesh(new THREE.CircleGeometry(0.008, 12), glass, sx, -0.0705, -0.15).rotateX(Math.PI / 2)); }
    // landing legs
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const a = V3(sx * 0.11, -0.05, sz * 0.15), b = V3(sx * 0.15, -0.15, sz * 0.19); g.add(rod(a, b, 0.006, M.alu), mesh(new THREE.SphereGeometry(0.012, 10, 8), M.dark, b.x, b.y, b.z)); }
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.35, metalness: 0.2, transparent: true, opacity: 1, envMap: env, side: THREE.DoubleSide });
    const discMat = new THREE.MeshBasicMaterial({ color: 0x26262a, transparent: true, opacity: 0, depthWrite: false });
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, hinge = new THREE.Group();
      hinge.position.set(Math.cos(a) * 0.14, 0.02, Math.sin(a) * 0.17); hinge.rotation.y = -a;
      hinge.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.045, 14), M.alu)); // hinge knuckle
      const arm = mesh(new THREE.CylinderGeometry(0.012, 0.017, 0.34, 12), carbon, 0.18, 0, 0); arm.rotation.z = Math.PI / 2; hinge.add(arm);
      // bell motor: stator mount, spinning bell with cooling slots
      hinge.add(mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.02, 20), M.dark, 0.36, 0.005, 0), mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.032, 20), M.alu, 0.36, 0.031, 0), mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 10), M.dark, 0.36, 0.055, 0));
      // nav light under the motor: red on the left, green on the right
      hinge.add(mesh(new THREE.SphereGeometry(0.009, 10, 8), new THREE.MeshBasicMaterial({ color: Math.cos(a) < 0 ? 0xff3020 : 0x30ff60 }), 0.36, -0.012, 0));
      const rotor = new THREE.Group(); rotor.position.set(0.36, 0.068, 0);
      for (const s of [0, Math.PI]) { const b = new THREE.Mesh(bladeGeo, bladeMat); b.rotation.y = s; if (k % 2) b.scale.z = -1; rotor.add(b); }
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.19, 32), discMat); disc.rotation.x = -Math.PI / 2; rotor.add(disc);
      hinge.add(rotor); g.add(hinge); arms.push(hinge); rotors.push(rotor);
    }
    g.userData = { arms, rotors, bladeMat, discMat, spin: 0 };
    return g;
  }
  function setDrone(d, unfold, rpm, dt) { // unfold 0 folded up .. 1 flying; rpm 0..1
    const u = d.userData;
    u.arms.forEach(h => { h.rotation.z = lerp(1.45, 0.06, unfold); });
    u.spin += rpm * dt * 140; u.rotors.forEach((r, k) => { r.rotation.y = u.spin * (k % 2 ? 1 : -1); });
    u.bladeMat.opacity = 1 - sstep(0.35, 0.8, rpm); u.discMat.opacity = sstep(0.3, 0.8, rpm) * 0.35;
  }
  // parachute: a 21.5 m disk-gap-band in red and white gores, its lines gathered to a single riser
  const chuteU = { inflate: { value: 0 }, pack: { value: 1 }, time: U.time };
  const chuteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide, envMap: env, envMapIntensity: 0.3 });
  chuteMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, chuteU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nuniform float inflate, pack, time; varying vec3 vLP; ${NOISE}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLP = position;
        float ang = atan(position.z, position.x), f = inflate;
        float breathe = 1. + .035 * sin(time * 2.6 + ang * 3.) * f;
        // packed in its bag (pack = 1), then stripped out to a streamer hanging from the apex, then inflated
        transformed.xz *= mix(mix(.06, .03, pack), 1., f) * breathe;
        transformed.y = mix(position.y * mix(1.5, .22, pack), position.y, f);
        transformed += normal * (vn3(vec3(position.xz * .5, time * 1.5)) - .5) * .35 * f;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vLP; ${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float ang = atan(vLP.z, vLP.x) / 6.2831853 + .5, gore = floor(ang * 80.);
        float rr = length(vLP.xz), band = step(vLP.y, -2.2);
        float ring = band > .5 ? 9. : floor(rr / 2.6);
        float red = step(.55, h13(vec3(gore, ring, 7.)));
        vec3 c = mix(vec3(.95, .93, .9), vec3(.78, .14, .08), red);
        float seam = smoothstep(.04, 0., abs(fract(ang * 80.) - .5) - .46);
        diffuseColor.rgb = c * (1. - seam * .3);`);
  };
  function makeChute() {
    const g = new THREE.Group();
    // canopy apex at y=0 (vent), disk down to y≈-2, gap, then the band
    const disk = new THREE.Mesh(lathe([[0.45, 0.02], [2.5, -0.18], [5, -0.75], [7.5, -1.6], [9.4, -2.05]], 80), chuteMat);
    const bandG = new THREE.Mesh(lathe([[9.7, -2.45], [9.8, -3.4], [9.7, -4.4]], 80), chuteMat);
    const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xd8d0c4, transparent: true, opacity: 0.55 }));
    const lp = new Float32Array(80 * 2 * 3 + 6); lines.geometry.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    add(g, disk, bandG, lines);
    g.userData = { lines, lp };
    return g;
  }
  function setChute(c, inflate, conf, pack) { // conf: confluence point in chute-local space (the riser's top); same mapping as the shader
    const { lines, lp } = c.userData, f = inflate, s = lerp(lerp(0.06, 0.03, pack), 1, f), yb = lerp(-4.4 * lerp(1.5, 0.22, pack), -4.4, f);
    for (let k = 0; k < 80; k++) { const a = k / 80 * Math.PI * 2; lp.set([Math.cos(a) * 9.7 * s, yb, Math.sin(a) * 9.7 * s, conf.x, conf.y, conf.z], k * 6); }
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
        const int N = 12; float dt = (t1 - t0) / float(N), j = fract(ign(gl_FragCoord.xy) + time * 7.13);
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
        gl_PointSize = max(1., (.04 + seed.w * .1) * scale / -mv.z); gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform float cool; varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(mix(vec3(1., .7, .35), vec3(.85, .9, 1.), cool) * vA * (1. - .5 * cool) * smoothstep(.5, .0, d) * 1.2, 1.); }`,
  });
  const sparks = new THREE.Points(sparkGeo, sparkMat); sparks.frustumCulled = false;
  // RCS thruster puffs and pyro puffs: a few soft additive sprites reused
  const puffMat = new THREE.ShaderMaterial({
    uniforms: {}, transparent: true, depthWrite: false,
    vertexShader: `attribute float alpha; attribute float size; varying float vA; void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.); gl_PointSize = size * 700. / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vec3(.92, .9, .88), vA * smoothstep(.5, .1, d)); }`,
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
  const riser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V3(), V3()]), new THREE.LineBasicMaterial({ color: 0xd8d0c4, transparent: true, opacity: 0.7 }));
  const masses = EBM.map(() => mesh(ebmGeo, M.tung));
  add(fg, stack, plasmaGroup, chute, riser, puffs, ...masses);

  // ================================================================ main-scene props for the last shots: sky crane, scout, dust
  const crane = makeDescentStage(), droneMain = makeDrone();
  crane.scale.setScalar(1); droneMain.scale.setScalar(1.25);
  const DUST = 2200, dustGeo = new THREE.BufferGeometry();
  { const sd = new Float32Array(DUST * 4); for (let i = 0; i < DUST * 4; i++) sd[i] = Math.random(); dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3)); dustGeo.setAttribute('seed', new THREE.BufferAttribute(sd, 4)); }
  const dustU = { time: U.time, center: { value: V3() }, power: { value: 0 }, crash: { value: V3() }, crashT: { value: -1 }, sunDir: { value: SUN_DIR.clone() } };
  const dustMat = new THREE.ShaderMaterial({
    uniforms: dustU, transparent: true, depthWrite: false,
    vertexShader: `attribute vec4 seed; uniform float time, power, crashT; uniform vec3 center, crash; varying float vA; varying float vL;
      void main(){
        vec3 p; float a, sz;
        if (seed.w < .8) {
          // the rocket blast: dust thrown out along the ground in a widening ring, curling up at its edge
          float age = fract(time * (.35 + seed.z * .25) + seed.x);
          float ang = seed.y * 6.2831853 + age * .4, r = 1. + age * (14. + seed.z * 16.);
          p = center + vec3(cos(ang) * r, .15 + age * age * (3. + seed.z * 5.) * (.5 + power), sin(ang) * r);
          a = power * (1. - age) * smoothstep(0., .06, age) * .75; sz = 3. + age * 9.;
        } else {
          // the descent stage hitting the ground far off: a slow, rising plume
          float age = clamp((time - crashT) / 6., 0., 1.);
          float ang = seed.y * 6.2831853, r = seed.z * 14. * sqrt(age);
          p = crash + vec3(cos(ang) * r, age * (8. + seed.x * 26.), sin(ang) * r);
          a = step(0., time - crashT) * (1. - age) * .45; sz = 6. + age * 18.;
        }
        vL = .75 + .25 * seed.x;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        vA = a; gl_PointSize = sz * 520. / -mv.z; gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vA; varying float vL; void main(){ vec2 q = gl_PointCoord - .5; float d = length(q); float shade = .75 + .35 * (-q.y + .2); gl_FragColor = vec4(vec3(.5, .38, .28) * vL * shade, vA * smoothstep(.5, .05, d)); }`,
  });
  const dust = new THREE.Points(dustGeo, dustMat); dust.frustumCulled = false;
  const craneRig = add(new THREE.Group(), crane, droneMain, dust);
  craneRig.visible = false; mainScene.add(craneRig);

  // ================================================================ the prologue's own frame: native screen resolution (the scout's feed is deliberately coarser), 4x MSAA
  const rtE = new THREE.WebGLRenderTarget(16, 9, { samples: 4, type: THREE.HalfFloatType });
  const rtEOut = new THREE.WebGLRenderTarget(16, 9, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  // the planet is smooth, distant and costly to shade: it renders coarser and is laid under the full-resolution vehicles
  const rtBg = new THREE.WebGLRenderTarget(16, 9, { samples: 4, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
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
    const w = Math.max(320, Math.round(Math.min(1920, W, H * 16 / 9) * (adaptive ? dyn.s : 1))), h = Math.round(w * 9 / 16);
    if (rtE.width !== w || rtE.height !== h) {
      rtE.setSize(w, h); rtEOut.setSize(w, h);
      const bw = Math.min(w, Math.max(Math.round(1024 * dyn.s), Math.round(w * 0.6))); rtBg.setSize(bw, Math.round(bw * 9 / 16));
    }
    return h;
  };

  // ================================================================ cinema pass: tone mapping, grain, vignette, letterbox, fades
  const cineMat = new THREE.ShaderMaterial({
    uniforms: { src: { value: rtE.texture }, exposure: { value: 1 }, time: { value: 0 }, fade: { value: 1 }, flash: { value: 0 }, flareP: { value: new THREE.Vector2() }, flareI: { value: 0 }, blurD: { value: new THREE.Vector2() }, aspect: { value: 16 / 9 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `uniform sampler2D src; uniform float exposure, time, fade, flash, flareI, aspect; uniform vec2 flareP, blurD; varying vec2 vUv;
      float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      void main(){
        vec2 uv = vUv, c = uv - .5;
        vec3 hdr = texture2D(src, uv).rgb;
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
        vec3 col = aces(hdr * exposure + flash);
        col *= mix(.72, 1., smoothstep(1.15, .3, length(c * vec2(1.5, 1.))));
        col = pow(col, vec3(1. / 2.2));
        col += (h(uv * 1280. + fract(time * 13.7) * 300.) - .5) * .022;
        float bar = step(abs(c.y), .5 * (16. / 9.) / 2.2);     // 2.2:1 letterbox
        gl_FragColor = vec4(col * bar * fade, 1.);
      }`,
    depthTest: false, depthWrite: false,
  });
  const cineScene = new THREE.Scene(); cineScene.add(new THREE.Mesh(quadGeo, cineMat));

  // ================================================================ choreography
  const Vtraj = u => { // the vehicle's direction of travel in the local frame (moving north, -z, and down)
    const gamma = lerp(0.21, 1.45, sstep(25, 33, u)); // flight path angle steepens to a vertical fall under the parachute
    return V3(0, -Math.sin(gamma), -Math.cos(gamma)).normalize();
  };
  // parachute: mortar at 27 s throws the bag back along the wind; the bag pays out the bridle and suspension lines first
  // (line stretch at 27.7 s), then the canopy strips out of it and inflates (27.75-28.2 s) with an overshoot. After the
  // snatch the capsule swings under the riser as a damped pendulum while the canopy itself oscillates gently.
  const CH = { fire: 27, stretch: 0.7, bridle: 8, lines: 31.6, depth: 4.4 }, CH_L = CH.bridle + CH.lines + CH.depth;
  const chuteDir = (u, v) => { // from the capsule towards the canopy: up the relative wind, coning a few degrees
    const s = sideOf(v), w = V3().crossVectors(s, v).normalize(), k = sstep(28, 30, u);
    return v.clone().negate().addScaledVector(s, Math.sin(u * 0.9) * 0.06 * k).addScaledVector(w, Math.cos(u * 0.7) * 0.05 * k).normalize();
  };
  const hangQ = (u, v) => { // capsule axis (+y) along the riser, plus a pendulum swing kicked off by the snatch
    const t = Math.max(0, u - CH.fire - CH.stretch), d = chuteDir(u, v), s = sideOf(v);
    const sw = 0.32 * Math.exp(-t / 1.6) * Math.sin(t * 2 * Math.PI / 1.7) + 0.05 * Math.sin(u * 1.15);
    const sw2 = 0.12 * Math.exp(-t / 2.2) * Math.sin(t * 2 * Math.PI / 2.1 + 1) + 0.04 * Math.cos(u * 0.8);
    const ax = d.clone().applyAxisAngle(s, sw).applyAxisAngle(V3().crossVectors(s, d).normalize(), sw2);
    return qAlign(V3(0, 1, 0), ax);
  };
  const sideOf = v => V3(1, 0, 0).cross(v).lengthSq() > 1e-4 ? V3().crossVectors(v, V3(0, 1, 0)).normalize() : V3(1, 0, 0);
  const qAlign = (from, to) => new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
  const shake = (u, amp) => V3(noise3(u * 17, 1.3, 0), noise3(u * 15, 2.7, 0), noise3(u * 19, 3.9, 0)).multiplyScalar(amp);
  const look = (cam, pos, target, roll = 0) => { cam.position.copy(pos); cam.up.set(0, 1, 0); cam.lookAt(target); if (roll) cam.rotateZ(roll); cam.updateMatrixWorld(); };
  const CR = startPose.clone().add(V3(9, 0, 18)); CR.y = hgt(CR.x, CR.z) + 21; // sky-crane hover point
  const fpvDir = startPose.userDir.clone();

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
      if (u > 27.7) q.slerp(hangQ(u, v), sstep(27.7, 28.0, u)); // the snatch at line stretch yanks it round under the riser
    }
    stack.quaternion.copy(q); stack.position.set(0, 0, 0); stack.updateMatrixWorld();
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
    const top = V3(0, 2.62, 0).applyQuaternion(q), dirC = chuteDir(u, v);
    if (ct > 0) {
      once('mortar', () => puff(u, top, dirC.clone().multiplyScalar(14), 0.6, 1.2, 8));
      const pay = Math.min(1, ct / CH.stretch); dist = CH_L * (1 - Math.pow(1 - pay, 2.2)); // the bag slows as the lines pay out
      pack = 1 - sstep(CH.stretch - 0.05, CH.stretch + 0.12, ct);
      const it = ct - CH.stretch - 0.05; infl = it < 0 ? 0 : Math.min(1.12, it / 0.4) - (it > 0.4 ? 0.12 * Math.min(1, (it - 0.4) / 0.5) : 0);
      infl = Math.max(0, infl) * (1 + 0.04 * Math.sin(u * 2.1));
      if (it > 0.25) once('chuteSnap', () => puff(u, top.clone().addScaledVector(dirC, CH_L - CH.depth), dirC.clone().multiplyScalar(-3), 3, 1.4, 6));
    }
    // apex on the line through the riser; the confluence sits a bridle length out (or at the bag until then)
    chute.position.copy(top).addScaledVector(dirC, dist); chute.quaternion.copy(qAlign(V3(0, 1, 0), dirC)); chute.updateMatrixWorld();
    chuteU.inflate.value = clamp(infl, 0, 1.15); chuteU.pack.value = pack;
    const conW = top.clone().addScaledVector(dirC, Math.min(CH.bridle, dist));
    setChute(chute, clamp(infl, 0, 1.1), chute.worldToLocal(conW.clone()), pack);
    riser.geometry.setFromPoints([top, conW]);
    // --- heat shield separation at 34 s: it drops away along the fall, tumbling
    const hs = u - 34;
    if (hs > 0) { once('hsSep', () => puff(u, V3(0, -0.6, 0).applyQuaternion(q), v.clone().multiplyScalar(3), 0.8, 1.5, 10)); }
    shell.shield.position.set(0, 0, 0); shell.shield.rotation.set(0, 0, 0);
    if (hs > 0) { const d = 0.5 * 3.2 * hs * hs + hs * 0.8; const loc = stack.worldToLocal(v.clone().multiplyScalar(d)); shell.shield.position.copy(loc); shell.shield.rotation.set(hs * 0.35, 0, hs * 0.22); }
    shell.shield.visible = hs < 7;
    // --- backshell separation at 45.6 s: the descent stage (with the scout) falls free, lights its engines at 46.6, diverts sideways
    const bs = u - 45.6;
    let dsWorld = null;
    if (bs > 0) {
      once('bsSep', () => puff(u, V3(0, 0.1, 0).applyQuaternion(q), v.clone().multiplyScalar(2), 0.7, 1.2, 10));
      // free fall for a second, then the engines hold it while the backshell, still on its parachute, slows above it; then a sideways divert
      const fall = bs < 1 ? 1.855 * bs * bs : 1.855 + 3.71 * (bs - 1) + 1.6 * (bs - 1) * (bs - 1);
      const div = Math.max(0, bs - 1.5) ** 2 * 1.3;
      dsWorld = v.clone().multiplyScalar(fall).addScaledVector(side, div);
      const loc = stack.worldToLocal(dsWorld.clone());
      dsFg.position.copy(loc); droneFg.position.copy(loc).add(V3(0, -0.15, 0));
    } else { dsFg.position.set(0, 0.05, 0); droneFg.position.set(0, -0.1, 0); }
    dsFg.visible = u > 33.9; droneFg.visible = u > 33.9;
    const thrFg = sstep(46.6, 46.9, u);
    dsFg.userData.plumes.forEach(m => { m.uniforms.thr.value = thrFg * (0.85 + 0.15 * noise3(u * 20, 1, 0)); });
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
    return { v, side, up, q, dsWorld, chuteTop: top.clone().addScaledVector(v, -dist) };
  }

  // per-shot cameras; each returns { scene: 'space' | 'main', exposure, fov }
  function shotFg(u, S) {
    const { v, side, up } = S;
    if (u < 8) { // cruise: a slow orbit around the vehicle with Mars below
      const a = 0.6 + u * 0.05, p = V3(Math.cos(a) * 12, 7.5 - u * 0.12, Math.sin(a) * 12);
      look(fgCam, p, V3(Math.cos(a) * 3.5, -0.4, Math.sin(a) * 3.5)); return { exp: 1.0, fov: 46 };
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
    if (u < 26) { // side view as the glow dies, balance masses thrown off
      const p = V3().addScaledVector(side, 13).addScaledVector(up, 1.5).addScaledVector(v, -1.5).add(shake(u, 0.05));
      look(fgCam, p, V3()); return { exp: 0.95, fov: 40 };
    }
    if (u < 33) { // parachute: from beside and below, looking back up the lines
      const p = V3().addScaledVector(side, 24).addScaledVector(v, 7).addScaledVector(up, -3).add(shake(u, u > 27.7 && u < 29.2 ? 0.4 * Math.exp(-(u - 27.7) * 1.8) + 0.06 : 0.06));
      look(fgCam, p, V3().addScaledVector(v, -16)); return { exp: 0.95, fov: 58 };
    }
    if (u < 39) { // heat shield separation: from underneath, the shield falls past the camera
      const p = V3().addScaledVector(v, 6.5).addScaledVector(side, 3.2).addScaledVector(up, 1.0).add(shake(u, 0.03));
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
    const descend = sstep(51, 54, u);
    const cp = CR.clone(); cp.y = lerp(hoverY + 55, hoverY, descend);
    let pitch = 0;
    const fa = u - 56.4;
    if (fa > 0) { cp.add(V3(fa * fa * 2.6, fa * 2.5 + fa * fa * 1.1, -fa * fa * 0.9)); pitch = Math.min(0.6, fa * 0.35); }
    // a small bob upward as it sheds the scout's mass
    const rel = u - REL; if (rel > 0) cp.y += 0.35 * (1 - Math.exp(-rel * 2)) * (fa > 0 ? 1 : 1);
    crane.position.copy(cp); crane.rotation.set(0, 0.4, -pitch);
    const thr = (fa < 0 ? 0.75 + 0.25 * (1 - descend) : 1) * (0.9 + 0.1 * noise3(u * 18, 2, 0));
    crane.userData.plumes.forEach(m => { m.uniforms.thr.value = u < 63.2 ? thr : 0; });
    // scout: held under the crane, released at 54 s into free fall (Mars gravity, 3.71 m/s²), arms unfolding and rotors spinning
    // up as it drops; its own thrust arrests the fall from 55.4 s, then it flies low to the start of the FPV run and hovers
    const hold = cp.clone().add(V3(0, -0.32, 0));
    let dp, tumble = 0;
    if (rel <= 0) dp = hold;
    else {
      const g = 3.71, tc = 1.4, vc = g * tc, brake = 1.1; // free fall until tc, then decelerate to rest over 'brake' seconds
      const fall = rel < tc ? 0.5 * g * rel * rel : 0.5 * g * tc * tc + vc * Math.min(rel - tc, brake) - 0.5 * (vc / brake) * Math.min(rel - tc, brake) ** 2;
      const caught = CR.clone().add(V3(0.6, -0.32, 0.4)); caught.y -= fall;
      caught.x += rel * 0.25; // drifts a little in the crane's downwash
      const k = sstep(tc + brake, 6.2, rel);
      dp = caught.lerp(startPose, k); dp.y += Math.sin(k * Math.PI) * 1.5;
      tumble = sstep(0, 0.3, rel) * (1 - sstep(0.9, tc + 0.4, rel));
    }
    droneMain.position.copy(dp);
    const yaw = Math.atan2(-fpvDir.x, -fpvDir.z), turn = sstep(REL + 2.6, REL + 5.4, u);
    const fly = sstep(REL + 2.5, REL + 3.2, u) * (1 - sstep(REL + 5.2, REL + 6.4, u)); // nose down while it flies in
    droneMain.rotation.set(-0.22 * fly + tumble * 0.35 * Math.sin(u * 5.1), lerp(0.4, yaw, turn) + tumble * 0.4 * Math.sin(u * 3.3), tumble * 0.3 * Math.sin(u * 4.2 + 1));
    setDrone(droneMain, sstep(REL + 0.15, REL + 0.8, u), sstep(REL + 0.5, REL + 1.3, u), dt);
    // dust: thrown up under the crane while it is low and burning; the crash raises a plume far off
    dustU.center.value.set(cp.x, hgt(cp.x, cp.z), cp.z);
    dustU.power.value = sstep(hoverY + 45, hoverY + 8, cp.y) * (u < 63.2 ? 1 : 0) * clamp(1 - Math.max(0, cp.y - hoverY - 6) / 30, 0, 1);
    const crashAt = V3(230, 0, 520); crashAt.y = hgt(crashAt.x, crashAt.z);
    dustU.crash.value.copy(crashAt); dustU.crashT.value = 63.6;
    crane.visible = u < 63.6;
    // cameras
    if (u < REL - 0.4) { // from the ground, low, as the crane comes down into its own dust
      const base = CR.clone().add(V3(-19, 0, 24)); base.y = hgt(base.x, base.z) + 1.6;
      look(camera, base.add(shake(u, 0.03 + dustU.power.value * 0.08)), cp.clone().lerp(dustU.center.value, 0.5)); return { exp: 0.78, fov: 62 };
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
  function drawHud(g, W, Hh, DPR, u) {
    g.setTransform(DPR, 0, 0, DPR, 0, 0); g.clearRect(0, 0, W, Hh);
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
  let A = null;
  function initAudio(AC, out) {
    const nb = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const loop = (type, f, q) => { const s = AC.createBufferSource(); s.buffer = nb; s.loop = true; const fl = AC.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = AC.createGain(); g.gain.value = 0; s.connect(fl); fl.connect(g); g.connect(out); s.start(); return { g, fl }; };
    A = { AC, out, nb, rumble: loop('lowpass', 160, 0.7), roar: loop('lowpass', 900, 0.5), flutter: loop('bandpass', 320, 1.2), hum: loop('lowpass', 90, 0.5) };
    const o = AC.createOscillator(); o.type = 'sine'; o.frequency.value = 52; const og = AC.createGain(); og.gain.value = 0; o.connect(og); og.connect(out); o.start(); A.sub = og;
    A.rot = [0, 1, 2, 3].map(k => { const r = AC.createOscillator(); r.type = 'sawtooth'; r.frequency.value = 40; const g = AC.createGain(); g.gain.value = 0; const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; r.connect(f); f.connect(g); g.connect(out); r.start(); return { r, g }; });
  }
  const bang = (at, v, dur, f0) => { // a pyrotechnic thump: a noise burst through a falling lowpass, plus a low sine drop
    const { AC, out, nb } = A; const s = AC.createBufferSource(); s.buffer = nb; const fl = AC.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(f0, at); fl.frequency.exponentialRampToValueAtTime(80, at + dur);
    const g = AC.createGain(); g.gain.setValueAtTime(v, at); g.gain.exponentialRampToValueAtTime(0.0001, at + dur); s.connect(fl); fl.connect(g); g.connect(out); s.start(at); s.stop(at + dur + 0.05);
    const o = AC.createOscillator(); o.frequency.setValueAtTime(90, at); o.frequency.exponentialRampToValueAtTime(30, at + dur * 0.8); const og = AC.createGain(); og.gain.setValueAtTime(v * 0.8, at); og.gain.exponentialRampToValueAtTime(0.0001, at + dur); o.connect(og); og.connect(out); o.start(at); o.stop(at + dur + 0.05);
  };
  const tone = (at, f, d, v) => { const { AC, out } = A; const o = AC.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = AC.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + d); o.connect(g); g.connect(out); o.start(at); o.stop(at + d + 0.05); };
  const afired = new Set(), aonce = (k, f) => { if (!afired.has(k)) { afired.add(k); f(); } };
  function audio(u, at) {
    if (!A) return;
    const on = u < EDL_P, tc = 0.15;
    const ht = heat.value;
    A.rumble.g.gain.setTargetAtTime(on ? ht * 0.9 + (u > 27 && u < 46 ? 0.12 : 0) : 0, at, 0.3);
    A.rumble.fl.frequency.setTargetAtTime(120 + ht * 500, at, 0.3);
    A.hum.g.gain.setTargetAtTime(on && u < 8 ? 0.05 : 0, at, 0.5);
    A.flutter.g.gain.setTargetAtTime(on && u > 27.4 && u < 45.6 ? 0.18 : 0, at, 0.3);
    A.flutter.fl.frequency.setTargetAtTime(280 + 60 * Math.sin(u * 7), at, 0.05);
    // engines: from the backshell separation, loud under the crane, fading as it flies off
    const eng = u > 46.6 && u < 63.4 ? (u < 51 ? 0.35 : u < 60.6 ? 0.55 : 0.55 * (1 - sstep(60.6, 63.2, u))) : 0;
    A.roar.g.gain.setTargetAtTime(on ? eng : 0, at, 0.12); A.roar.fl.frequency.setTargetAtTime(500 + eng * 900, at, 0.2);
    A.sub.gain.setTargetAtTime(on ? (ht * 0.25 + eng * 0.3) : 0, at, 0.2);
    const rpm = on ? sstep(54.5, 55.3, u) * (u < 63 ? 1 : 1 - sstep(64, 66, u)) : 0;
    A.rot.forEach(({ r, g }, k) => { r.frequency.setTargetAtTime(40 + rpm * 120 + k * 3, at, 0.2); g.gain.setTargetAtTime(rpm * 0.05, at, 0.2); });
    if (u > 0.5 && u < 8) aonce('tone' + Math.floor(u / 1.6), () => tone(at, 1210, 0.16, 0.05)); // carrier tones from the cruise phase
    if (u > 8.7) aonce('entry', () => { tone(at, 880, 0.25, 0.06); tone(at + 0.3, 880, 0.25, 0.06); });
    if (u > 15.1) aonce('rcs1', () => bang(at, 0.08, 0.15, 3000));
    if (u > 18.3) aonce('rcs2', () => bang(at, 0.08, 0.15, 3000));
    if (u > 23) aonce('masses', () => bang(at, 0.12, 0.3, 2400));
    if (u > 27) aonce('mortar', () => { bang(at, 0.6, 0.7, 2500); bang(at + 0.58, 0.8, 1.2, 1400); });
    if (u > 34) aonce('hs', () => bang(at, 0.5, 0.9, 2200));
    if (u > 45.6) aonce('bs', () => bang(at, 0.55, 0.9, 2200));
    if (u > 54) aonce('release', () => { bang(at, 0.3, 0.25, 4000); tone(at + 0.2, 1320, 0.1, 0.05); });
    if (u > 63.7) aonce('crash', () => bang(at + 0.6, 0.35, 2.2, 600)); // far off: the sound arrives late and dull
  }

  // ================================================================ per-frame entry point
  function frame(u, dt, hud) {
    const rtH = sizeRT(hud.W(), hud.H(), hud.adaptive);
    const S = updateFg(u, dt);
    const useMain = u >= 51;
    U.time.value = u;
    let shot;
    if (useMain) shot = shotMain(u, dt);
    else { craneRig.visible = false; shot = shotFg(u, S); }
    // background camera: the vehicle's position over Mars (km) plus the foreground camera's offset
    const m = missionAt(u), altKm = u < 8 ? 620 - u * 6 : altAt(m), drKm = u < 8 ? 760 : downAt(m);
    bgCam.position.set(0, altKm, drKm).addScaledVector(fgCam.position, 0.001); bgCam.quaternion.copy(fgCam.quaternion);
    bgCam.fov = fgCam.fov = shot.fov;
    planet.setSite(...(u < 8 ? OLYMPUS : JEZERO)); // the opening shot passes over Olympus Mons (licence: the real approach to Jezero never sees it)
    planet.update(bgCam, altKm, u); fgCam.updateProjectionMatrix(); bgCam.updateMatrixWorld();
    { // the sun stands low over the planet while we are high (raking light brings out the relief), climbing to the afternoon sun of the landing site
      const el = THREE.MathUtils.degToRad(lerp(9, 43, sstep(10, 32, u))), az = Math.atan2(SUN_DIR.x, SUN_DIR.z);
      const sd = V3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
      planet.uniforms.sunW.value.copy(sd); planet.uniforms.relief.value = lerp(1.15, 2.2, sstep(15, 250, altKm)); fgSun.position.copy(sd).multiplyScalar(100); }
    { const c = planet.sunColour(altKm); fgSun.color.setRGB(1, 0.945, 0.88).multiply(new THREE.Color(c[0], c[1], c[2]).multiplyScalar(1 / Math.max(c[0], 1e-3))); }
    sparkMat.uniforms.scale.value = rtH / (2 * Math.tan(THREE.MathUtils.degToRad(shot.fov / 2)));
    fgHemi.intensity = lerp(0.35, 1.1, sstep(20, 30, u)); fgHemi.color.setRGB(0.9, 0.75, 0.6).lerp(new THREE.Color(0.4, 0.4, 0.5), 1 - sstep(20, 30, u));
    cineMat.uniforms.exposure.value = shot.exp; cineMat.uniforms.time.value = u;
    cineMat.uniforms.fade.value = sstep(0, 1.2, u) * (1 - sstep(64, 64.6, u)) * (u > 50.85 && u < 51 ? 0 : 1);
    cineMat.uniforms.flash.value = (u > 27.55 && u < 27.7 ? 0.25 : 0);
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
    renderer.setRenderTarget(rtE);
    if (useMain) {
      camera.fov = shot.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      hud.prepMain();
      renderer.render(mainScene, camera);
    } else {
      renderer.setRenderTarget(rtBg); renderer.render(bg, bgCam);
      renderer.setRenderTarget(rtE); renderer.render(bgQuad, quadCam);
      renderer.autoClear = false; renderer.clearDepth(); renderer.render(fg, fgCam); renderer.autoClear = true;
    }
    renderer.setRenderTarget(rtEOut); renderer.render(cineScene, quadCam);
    hud.blit(rtEOut.texture);
    drawHud(hud.ctx, hud.W(), hud.H(), hud.DPR(), u);
  }
  function hideMain() { craneRig.visible = false; }
  return { frame, audio, initAudio, reset: () => { reset(); afired.clear(); }, hideMain, P: EDL_P, planet, _dbg: { rtE, dyn } };
}
