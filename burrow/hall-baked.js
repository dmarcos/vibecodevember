// The hall at the end of the burrow, sculpted and path-traced offline (tools/hall-sculpt.py, tools/hall-blender.py,
// tools/hall-encode.py): a cathedral carved out of one body of red rock, square columns of a dark stone cut with script
// standing in it, each rising into a round-headed bay and up a shaft to the daylight; sand drifted against the walls and
// round the columns' feet. Its light is baked: Cycles, every bounce, into lightmaps on the rock and the columns, and into a
// grid of irradiance probes for what moves or is scattered (the crowd, the fallen stones). Here the albedo and the fine
// relief are laid over that light, and the haze, the dust in the shafts and the beam on the leader over it all.
// Local frame (as hall.js): x across (-W..W), y up from the floor, z from the entrance wall (0) toward the back (L).

export async function loadHallAssets({ THREE, GLTFLoader, DRACOLoader, ver = '1' }) {
  const base = 'assets/hall/', q = '?v=' + ver;
  const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
  const gl = new GLTFLoader().setDRACOLoader(draco), tl = new THREE.TextureLoader();
  const ok = r => { if (!r.ok) throw new Error('could not load ' + r.url); return r; };
  const json = n => fetch(base + n + q).then(ok).then(r => r.json()), bin = n => fetch(base + n + q).then(ok).then(r => r.arrayBuffer());
  const tex = (n, lin = true) => new Promise((res, rej) => tl.load(base + n + q, t => { t.colorSpace = THREE.NoColorSpace; t.flipY = !lin; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; res(t); }, undefined, () => rej(new Error('could not load ' + n))));
  const [gltf, layout, lm, rocks, probes, floorH, lmShell, lmFloor, lmCols, glyphs] = await Promise.all([
    new Promise((res, rej) => gl.load(base + 'hall.glb' + q, res, undefined, () => rej(new Error('could not load hall.glb')))),
    json('layout.json'), json('lightmaps.json'), json('rocks.json'), bin('probes.bin'), bin('floor-h.bin'),
    tex('lm-shell.webp'), tex('lm-floor.webp'), tex('lm-columns.webp'), tex('glyphs.png', false)]);
  draco.dispose();
  glyphs.wrapS = glyphs.wrapT = THREE.RepeatWrapping; glyphs.anisotropy = 8;
  return { gltf, layout, lm, rocks, probes, floorH, tex: { shell: lmShell, floor: lmFloor, columns: lmCols, glyphs } };
}

export function createHallBaked({ THREE, noise3, GLSL_NOISE, T, origin, dir, floorY, openingY, rocks, baked }) {
  const LAY = baked.layout, { W, L, AZ, PILLARS, PSC, PROT, FHW, CR, SKY_Y, BAY_TOP, VAULT } = LAY;
  const group = new THREE.Group();
  const f = dir.clone().setY(0).normalize();
  group.position.set(origin.x, floorY, origin.z);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), f);
  group.updateMatrixWorld(true);
  const QP = new URLSearchParams(location.search), HP_ = (k, d) => +(QP.get(k) ?? d);
  const glow = { value: 0 }, time = { value: 0 }, glowW = { value: new THREE.Vector3() };
  const hallInvM = { value: new THREE.Matrix4().copy(group.matrixWorld).invert() };
  const LMP = { value: HP_('hlmp', 1) }, LMPC = { value: HP_('hlmpc', 1) }, LMK = { value: HP_('hlm', 2.0) }, COLK = { value: HP_('hlmc', 1.6) }, FLK = { value: HP_('hlmf', 0.32) }, ARK = { value: HP_('harris', 1) };
  const OC = LAY.OC, GLOWP = new THREE.Vector3(...LAY.GLOWP);
  const hallRot = { value: new THREE.Matrix3().setFromMatrix4(group.matrixWorld) };
  const lmU = (name) => ({ value: new THREE.Vector2(baked.lm[name].a, baked.lm[name].K) });
  // ---------------------------------------------------------------- the materials
  // the albedo and the fine relief from the rock scans (triplanar, in the hall's frame), times the baked light; the fine
  // relief answers a light that comes mostly from above (the openings), the baked light being for the surface's own normal
  const VARY = 'varying vec3 vLP, vLN, vWorldPos; varying vec2 vLm;';
  const COMMON = `
    uniform sampler2D tLm; uniform vec2 lmK; uniform mat3 hallRot; uniform float lmPow; uniform float lmGain, glow, time;
    vec3 lmDecode(vec3 w){ vec3 e = (exp2(w * lmK.y) - 1.) / lmK.x; return pow(e, vec3(lmPow)); } // (the light's range compressed, as a film's shoulder would)
    vec3 unpackN(vec4 t){ return t.xyz * 2. - 1.; }
    vec4 tri(sampler2D t, vec3 p, vec3 w){ return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z; }
    vec3 triN(sampler2D t, vec3 p, vec3 n, vec3 w){
      vec3 nx = unpackN(texture2D(t, p.zy)), ny = unpackN(texture2D(t, p.xz)), nz = unpackN(texture2D(t, p.xy));
      return normalize(n + vec3(0., nx.y, nx.x) * w.x * sign(n.x) + vec3(ny.x, 0., ny.y) * w.y * sign(n.y) + vec3(nz.x, nz.y, 0.) * w.z * sign(n.z)); }
    vec3 rust(vec3 c){ float l = dot(c, vec3(.3, .55, .15)); return mix(c, l * vec3(1.42, .84, .5), .88); }
    // the fine relief lit from above: how much more or less light it catches than the surface the bake saw
    float relief(vec3 nn, vec3 ng, float k){ vec3 Ld = normalize(vec3(0., 1., 0.) + ng * .45);
      return mix(1., clamp((dot(nn, Ld) + .2) / max(dot(ng, Ld) + .2, .15), .3, 2.2), k); }
    vec3 gN; float gRough = .9; vec3 gLight = vec3(0.);
    ${GLSL_NOISE}`;
  const mk = (kind, lmTex, lmName, extraU = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { SHEENK: { value: HP_('hsheen', 0.9) }, arK: ARK, sunH: { value: new THREE.Vector3(...LAY.SUN).normalize() }, lmPow: kind === 'column' ? LMPC : LMP, hallRot, tLm: { value: lmTex }, lmK: lmU(lmName), lmGain: kind === 'column' ? COLK : kind === 'floor' ? FLK : LMK, glow, time, glowW, hallInvM,
        tRock: { value: T.rock_wall_10.d }, tRockN: { value: T.rock_wall_10.n }, tSand: { value: T.coast_sand_01.d }, tSandN: { value: T.coast_sand_01.n },
        tTrail: { value: T.rocky_trail.d }, tTrailN: { value: T.rocky_trail.n }, ...extraU });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
          ${VARY} attribute vec2 lmuv;${kind === 'column' ? ' attribute vec2 gluv; varying vec2 vGl;' : ''}`)
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          vLP = position; vLN = objectNormal; vLm = lmuv; vWorldPos = (modelMatrix * vec4(position, 1.)).xyz;${kind === 'column' ? ' vGl = gluv;' : ''}`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          ${VARY}
          ${COMMON}
          uniform sampler2D tRock, tRockN, tSand, tSandN, tTrail, tTrailN; uniform vec3 glowW, sunH; uniform mat4 hallInvM; uniform float arK; uniform float SHEENK;
          ${kind === 'column' ? 'uniform sampler2D tGlyph; varying vec2 vGl;' : ''}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec3 n = normalize(vLN), p = vLP, c = vec3(.3), nn = n;
            vec3 E = lmDecode(texture2D(tLm, vLm).rgb) * lmGain;
            ${kind === 'rock' ? `
            // the cavern's rock: rock_wall_10 at two scales (a hand's breadth of chisel marks, a metre of crag), sharply
            // projected, its normals at full strength; the hollows of the scan darker and redder; broad slow variations of tone
            vec3 w8 = pow(abs(n), vec3(8.)); w8 /= dot(w8, vec3(1.));
            vec4 ra = tri(tRock, p * .42, w8), rb = tri(tRock, p * .11 + 3.1, w8);
            float hgt = mix(ra.a, rb.a, .4);
            c = rust(mix(ra.rgb, rb.rgb, .4)) * (.32 + .5 * hgt);
            c *= .78 + .44 * vn3(p * .045 + 5.);
            c = mix(c, c * vec3(1.1, .74, .58), smoothstep(.4, .15, hgt) * .6);
            c = mix(c, vec3(.36, .2, .12) * (.8 + .4 * vn3(p * 3.)), smoothstep(.75, .95, n.y) * .5);   // dust on the ledges
            vec3 nA = triN(tRockN, p * .42, n, w8), nB = triN(tRockN, p * .11 + 3.1, n, w8);
            nn = normalize(n + (nA - n) * .9 + (nB - n) * .6);
            gLight = c * E * relief(nn, n, .85);` : ''}
            ${kind === 'floor' ? `
            // the floor: flat, dark, dusty; the sand heaped on it orange, combed by the draughts, gravel at the foot of the
            // slopes; the dais a shelf of the bedrock
            vec2 P = p.xz; float y = p.y;
            vec2 ap = P - vec2(0., ${AZ.toFixed(1)}); float ar = length(ap * vec2(1., 1. / .86)), aa = atan(ap.y, ap.x);
            float dais = step(ar, 3.4) * smoothstep(.03, .08, y);
            float sand = smoothstep(.04, .3, y) * (1. - step(ar, 3.6)), fwp = length(fwidth(P)), gF = 1. - smoothstep(.01, .05, fwp);
            vec4 sd = texture2D(tSand, P / 3.), sd2 = texture2D(tSand, P / 11. + .37);
            // the floor: dark stone under dust (the rock scan, seen from above at two scales, greyed and darkened), sand blown
            // over it in drifts and streaks down the hall
            vec4 ra = texture2D(tRock, P / 4.7 + .13), rb = texture2D(tRock, P / 19. + .61);
            vec3 fl = rust(mix(ra.rgb, rb.rgb, .45)) * (.2 + .22 * mix(ra.a, rb.a, .45)) * vec3(.72, .66, .6);
            fl *= .7 + .6 * vn3(vec3(P * .06, 3.)) * (.7 + .3 * vn3(vec3(P * .23, 5.)));
            // laid on it, long ago: a pavement of big dressed flags in courses across the hall, each its own tone and a little
            // tilted, their edges chipped and worn round, the joints packed with dust, the odd one cracked
            vec2 pvN = vec2(0.); float pvJ = 0.; vec3 pvM = vec3(1.);
            { float PV = ${HP_('hpave', 1).toFixed(3)};
              vec2 q = P + (vec2(vn3(vec3(P * 1.7, 31.)), vn3(vec3(P * 1.7, 37.))) - .5) * .05;   // (edges not ruled: chipped, wandering)
              float rowH = 1.15, row = floor(q.y / rowH), ry = q.y / rowH - row;
              float hr = fract(sin(row * 12.9898) * 43758.5453), len = .95 + .9 * fract(hr * 7.13), off = fract(hr * 3.71) * len;
              float xs = (q.x + off) / len, cl = floor(xs), rx = xs - cl;
              float sid = fract(sin(dot(vec2(row, cl), vec2(12.9898, 78.233))) * 43758.5453);
              float dj = min(min(rx, 1. - rx) * len, min(ry, 1. - ry) * rowH);
              float aw = 1. - smoothstep(.04, .16, fwp);                                         // (the joints fade before they alias)
              float jw = .012 + .012 * vn3(vec3(P * 3., 41.));
              pvJ = (1. - smoothstep(jw, jw + .01 + fwp * 1.2, dj)) * aw * PV;
              float bev = smoothstep(.0, .07, dj);
              vec3 st = vec3(.58 + .75 * sid) * mix(vec3(1.), vec3(1.1, .94, .82), fract(sid * 5.3)) * (.85 + .3 * vn3(vec3(P * 2.3, sid * 9.)));
              float crack = (1. - smoothstep(.004, .012 + fwp, abs(vn3(vec3(q * 1.9, sid * 17.)) - .5) * .6)) * step(.72, fract(sid * 3.7)) * aw;
              st *= 1. - crack * .55;
              st *= mix(.78, 1., bev);                                                          // worn round at the edges
              pvM = mix(vec3(1.), st, PV);
              // the slab's tilt, and its edges rolling down into the joint
              vec2 tl = (vec2(fract(sid * 13.1), fract(sid * 29.7)) - .5) * .07;
              vec2 toE = vec2(rx < .5 ? -1. : 1., 0.) * step(min(rx, 1. - rx) * len, min(ry, 1. - ry) * rowH) + vec2(0., ry < .5 ? -1. : 1.) * step(min(ry, 1. - ry) * rowH, min(rx, 1. - rx) * len);
              pvN = (tl + toE * (1. - bev) * .35) * PV * aw; }
            float blown = smoothstep(.42, .75, vn3(vec3(P * vec2(.32, .07) + vn3(vec3(P * .2, 8.)) * 1.5, 11.)) * .7 + vn3(vec3(P * .5, 12.)) * .3);
            vec3 dust = vec3(.2, .11, .065) * (.8 + .4 * sd.a);
            fl = mix(fl, dust, blown * .6 + .1);
            fl *= pvM; fl = mix(fl, vec3(.03, .018, .012), pvJ * .9); // (the flags over the dust: their tones and joints read through)
            vec3 sc = vec3(.36, .19, .1) * (.7 + .6 * mix(sd.a, sd2.a, .5)) * (.85 + .3 * vn3(vec3(P * .3, 4.)));
            float grav = smoothstep(.5, .85, vn3(vec3(P * 5., 23.))) * smoothstep(.9, .1, y) * smoothstep(.02, .2, y);
            sc = mix(sc, vec3(.17, .11, .075), grav * .7);
            { vec2 dd = normalize(n.xz + 1e-4); float acr = dot(P, vec2(-dd.y, dd.x));
              sc *= .72 + .5 * vn3(vec3(acr * 1.6, y * .35, 3.)) * (.6 + .4 * vn3(vec3(acr * 5., y * 1.3, 4.)));   // streaks down the fall line
              sc *= 1. - .25 * smoothstep(.55, .85, length(n.xz)); }
            c = mix(fl, sc, sand);
            vec3 nS = unpackN(texture2D(tSandN, P / 3.)), nT = unpackN(texture2D(tRockN, P / 4.7 + .13)) * (1. - blown * .8);
            vec3 tg = normalize(cross(n, vec3(0., 0., 1.))), bt = cross(tg, n);
            vec3 dn = mix(nT, nS, max(sand, .4));
            nn = normalize(n + (tg * dn.x + bt * dn.y) * mix(.8, .6, sand));
            nn = normalize(nn + vec3(pvN.x, 0., pvN.y) * (1. - sand) * (1. - blown * .6));
            ${QP.has('hpdbg') ? 'c = mix(vec3(0.,1.,0.) * sand + vec3(1.,0.,0.) * (1. - sand), vec3(0.,0.,1.), pvJ); gLight = c; ' : ''}
            // ripples on the sand under the grazing light
            float rip = sin(dot(P, vec2(.6, 2.1)) * 3.1 + vn3(vec3(P * .35, 1.)) * 7.) * gF * sand;
            nn = normalize(nn + vec3(rip * .1, 0., rip * .05));
            // the dais: the same bedrock, worn smoother and a little paler where it has been walked, dust in its hollows
            c = mix(c, fl * vec3(1.25, 1.18, 1.1) * (.85 + .3 * vn3(vec3(P * 1.7, 2.))), dais * (1. - blown * .5));
            // rings cut round the place where the leader stands, spokes between the inner two
            float rings = smoothstep(.05, .02, abs(ar - 3.75)) + smoothstep(.04, .018, abs(ar - 4.3)) + smoothstep(.04, .018, abs(ar - 5.4));
            float spokes = step(3.75, ar) * step(ar, 4.3) * smoothstep(.05, .02, abs(fract(aa / 6.2831853 * 36.) - .5) * ar * .17);
            float inl = clamp(rings + spokes, 0., 1.) * (1. - sand);
            c = mix(c, c * .35, inl * .8);
            gRough = mix(.85, .97, sand);
            gLight = c * E * relief(nn, n, .7) + vec3(1., .55, .25) * smoothstep(.03, .0, abs(ar - 3.75)) * glow * (.45 + .55 * sin(time * .6 - aa * 2.)) * .05;` : ''}
            ${kind === 'column' ? `
            // the columns: a dark umber stone with a bronze cast, dressed smooth, satin; every face carved with lines of signs
            // in blocks up its height. The daylight down the gap round the column grazes the faces (in the bake); the cut
            // signs catch it on their lower lips and show dark in their hollows
            float fid = floor(vGl.x), u = clamp(vGl.x - fid, 0., 1.), y = 1. - vGl.y; // (glTF flips v)
            float sdv = fract(sin(fid * 12.9898 + 4.1) * 43758.5453);
            vec3 g = texture2D(tGlyph, vec2(u, y / 16.8 + sdv * 7.31)).rgb;
            float band = smoothstep(1., 1.3, y) * smoothstep(${(VAULT + 4).toFixed(1)}, ${(VAULT - 2).toFixed(1)}, y) * smoothstep(.0, .03, u) * smoothstep(1., .97, u);
            float cut = (1. - g.z) * band;
            c = vec3(.042, .031, .024) * (.75 + .4 * vn3(vec3(p.x * .7, p.y * .06, p.z * .7))) * (.88 + .24 * vn3(p * 2.3));
            c = mix(c, vec3(.12, .08, .052) * (.8 + .4 * vn3(p * 9.)), cut * .85);   // the cuts rough and dusty, paler than the dressed face
            vec3 tg = normalize(cross(vec3(0., 1., 0.), n) + 1e-5);
            vec2 gn = (g.xy * 2. - 1.) * band;
            nn = normalize(n - tg * gn.x * 2. + vec3(0., 1., 0.) * gn.y * 2.);
            gRough = mix(.38 + .1 * vn3(p * 1.7), .95, cut);
            float rl = relief(nn, n, 1.) * (1. + cut * max(dot(nn - n, normalize(vec3(0., 1., 0.) + n * .3)), 0.) * 6.);   // the cuts' lips catch the light from above
            // a satin sheen: the dressed face mirrors, dimly, the light round it (more so seen at a grazing angle up the face)
            vec3 V = normalize(cameraPosition - vWorldPos), Nw = normalize(hallRot * nn), Rr = reflect(-V, Nw);
            float fr = .045 + .5 * pow(1. - max(dot(Nw, V), 0.), 5.);
            float sheen = fr * (.35 + .65 * pow(abs(Rr.y), 2.)) * (1. - cut) * SHEENK;
            // the arris: the daylight coming down the shaft grazes the face turned to it and flares along its edge, brightest
            // high up (the lightmap cannot hold a line this fine; it still says how much daylight reaches here)
            float ed = min(u, 1. - u), arr = exp(-ed * 90.) + .25 * exp(-ed * 18.);
            float sunF = smoothstep(-.01, .09, dot(n, sunH));
            float arris = arr * sunF * (.25 + .75 * smoothstep(4., 30., y)) * arK;
            gLight = c * E * rl + E * sheen + vec3(1., .72, .46) * E * arris * .22;
            gLight = mix(vec3(dot(gLight, vec3(.3, .55, .15))), gLight, .55);   // (the stone's own grey under the warm light)` : ''}
            ${kind !== 'column' ? 'gLight = mix(vec3(dot(gLight, vec3(.3, .55, .15))), gLight, .72);' : ''}
            diffuseColor.rgb = c;
            gN = nn;
            ${QP.has('hdbg') ? 'gLight = vec3(E * .3); diffuseColor.rgb = vec3(0.);' : ''}
            ${QP.has('hdbguv') ? 'gLight = vec3(fract(vLm * 8.), 0.); diffuseColor.rgb = vec3(0.);' : ''}
          }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(hallRot * gN, 0.)).xyz);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gLight;')
        // (the bake holds this rock's light: the live lights only add the leader's beam round the dais, and no fill)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.directDiffuse *= mix(.1, 1., smoothstep(3.2, 1.2, length(vLP.xz - vec2(0., ${AZ.toFixed(1)}))));
          reflectedLight.directSpecular *= mix(.1, 1., smoothstep(3.2, 1.2, length(vLP.xz - vec2(0., ${AZ.toFixed(1)}))));
          reflectedLight.indirectDiffuse *= 0.; reflectedLight.indirectSpecular *= 0.;`);
    };
    m.customProgramCacheKey = () => 'hallB2-' + kind;
    return m;
  };
  const MAT = { rock: mk('rock', baked.tex.shell, 'shell'), floor: mk('floor', baked.tex.floor, 'floor'), column: mk('column', baked.tex.columns, 'columns', { tGlyph: { value: baked.tex.glyphs } }) };
  // ---------------------------------------------------------------- the geometry
  const byName = {}; baked.gltf.scene.traverse(o => { if (o.isMesh) byName[o.name] = o; });
  const casters = [];
  const place = (name, mat, lmAttr) => { const src = byName[name]; const g = src.geometry; g.setAttribute('lmuv', g.getAttribute(lmAttr));
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = false; group.add(m); return m; };
  // the shell in pieces down the hall, so what is behind the camera is not drawn
  { const src = byName.shell.geometry, pos = src.getAttribute('position'), idx = src.index.array, NCH = 6, parts = Array.from({ length: NCH }, () => []);
    const zc = i => (pos.getZ(idx[i]) + pos.getZ(idx[i + 1]) + pos.getZ(idx[i + 2])) / 3;
    for (let i = 0; i < idx.length; i += 3) { const k = Math.max(0, Math.min(NCH - 1, Math.floor((zc(i) + 14) / ((L + 48) / NCH)))); parts[k].push(idx[i], idx[i + 1], idx[i + 2]); }
    src.setAttribute('lmuv', src.getAttribute('uv'));
    for (const p of parts) { if (!p.length) continue; const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'lmuv']) g.setAttribute(k, src.getAttribute(k));
      g.setIndex(new THREE.BufferAttribute(pos.count > 65535 ? new Uint32Array(p) : new Uint16Array(p), 1)); g.computeBoundingSphere(); g.computeBoundingBox();
      // (a tight sphere for this piece only: the shared vertex buffer would give the whole hall's)
      const bb = new THREE.Box3(), v = new THREE.Vector3(); for (let i = 0; i < p.length; i += 7) bb.expandByPoint(v.fromBufferAttribute(pos, p[i])); bb.getBoundingSphere(g.boundingSphere);
      g.boundingSphere.radius += 2;
      const m = new THREE.Mesh(g, MAT.rock); m.receiveShadow = true; group.add(m); } }
  place('floor', MAT.floor, 'uv');
  { const src = byName.columns.geometry; src.setAttribute('gluv', src.getAttribute('uv')); const cm = place('columns', MAT.column, 'uv1'); casters.push(cm); }
  // ---------------------------------------------------------------- the probes: the baked light at any point in the air
  const PR = baked.lm.probes, PD = new Uint16Array(baked.probes), [PNX, PNY, PNZ] = PR.dims;
  const h2f = (() => { const t = new Float32Array(65536); for (let i = 0; i < 65536; i++) { const s = (i & 0x8000) ? -1 : 1, e = (i >> 10) & 31, m = i & 1023;
    t[i] = s * (e === 0 ? m * Math.pow(2, -24) : e === 31 ? (m ? NaN : Infinity) : Math.pow(2, e - 15) * (1 + m / 1024)); } return t; })();
  const cube = new Float32Array(18);
  // the ambient cube at (x, y, z) in the hall's frame: +x -x +y -y +z -z, rgb each (trilinear between the grid's points)
  const sampleCube = (x, y, z, out = cube) => {
    const fx = Math.min(PNX - 1.001, Math.max(0, (x - PR.x0) / PR.step)), fz = Math.min(PNZ - 1.001, Math.max(0, (z - PR.z0) / PR.step));
    let iy = 0; while (iy < PNY - 2 && y > PR.ys[iy + 1]) iy++; const ty = Math.min(1, Math.max(0, (y - PR.ys[iy]) / (PR.ys[iy + 1] - PR.ys[iy])));
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz; out.fill(0);
    for (let c = 0; c < 8; c++) { const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2, w = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz); if (w <= 0) continue;
      const o = (((iz + dz) * PNY + (iy + dy)) * PNX + (ix + dx)) * 18; for (let k = 0; k < 18; k++) out[k] += h2f[PD[o + k]] * w; }
    return out; };
  // ---------------------------------------------------------------- the fallen stones, lit by the probes
  { const R = rocks, lists = new Map(), q = new THREE.Quaternion(), e = new THREE.Euler(), cub = new Float32Array(18);
    for (const r of baked.rocks) { const lod = r.sz[0] > 0.9 ? 'hi' : r.sz[0] > 0.3 ? 'mid' : r.sz[0] > 0.14 ? 'lo' : (R[r.s].tiny ? 'tiny' : 'lo'), key = r.s + lod; if (!lists.has(key)) lists.set(key, { geo: R[r.s][lod], ms: [], E: [] });
      const l = lists.get(key); e.set(r.r[0], r.r[1], r.r[2]); q.setFromEuler(e);
      l.ms.push(new THREE.Matrix4().compose(new THREE.Vector3(r.x, r.y - r.sz[1] * R[r.s].hn * 0.25, r.z), q, new THREE.Vector3(...r.sz)));
      sampleCube(r.x, Math.max(0.5, r.y + r.sz[1] * 0.5), r.z, cub); l.E.push(...cub); }
    const rockM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    rockM.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { lmPow: LMP, hallRot, tRock: { value: T.rock_wall_10.d }, tRockN: { value: T.rock_wall_10.n }, lmGain: LMK, glow, time, tLm: { value: null }, lmK: { value: new THREE.Vector2(1, 1) } });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
          attribute vec3 aPX, aNX, aPY, aNY, aPZ, aNZ; varying vec3 vPX, vNX, vPY, vNY, vPZ, vNZ; varying vec3 vRP, vRN;`)
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          vPX = aPX; vNX = aNX; vPY = aPY; vNY = aNY; vPZ = aPZ; vNZ = aNZ;
          vRP = (instanceMatrix * vec4(transformed, 1.)).xyz; vRN = normalize(mat3(instanceMatrix) * objectNormal);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          ${COMMON}
          uniform sampler2D tRock, tRockN; varying vec3 vPX, vNX, vPY, vNY, vPZ, vNZ; varying vec3 vRP, vRN;
          vec3 ambCube(vec3 n){ vec3 s = n * n; return s.x * (n.x > 0. ? vPX : vNX) + s.y * (n.y > 0. ? vPY : vNY) + s.z * (n.z > 0. ? vPZ : vNZ); }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          { vec3 n = normalize(vRN), p = vRP; vec3 w8 = pow(abs(n), vec3(6.)); w8 /= dot(w8, vec3(1.));
            vec4 ra = tri(tRock, p * .9, w8); vec3 c = rust(ra.rgb) * (.3 + .5 * ra.a);
            vec3 nn = triN(tRockN, p * .9, n, w8);
            diffuseColor.rgb = c; gN = nn; gLight = c * pow(ambCube(nn), vec3(lmPow)) * lmGain; }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = .92;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(hallRot * gN, 0.)).xyz);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gLight;');
    };
    rockM.customProgramCacheKey = () => 'hallB-rock';
    lists.forEach(({ geo, ms, E }) => { const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(geo.index);
      ['aPX', 'aNX', 'aPY', 'aNY', 'aPZ', 'aNZ'].forEach((nm, k) => { const a = new Float32Array(ms.length * 3); for (let i = 0; i < ms.length; i++) a.set(E.slice(i * 18 + k * 3, i * 18 + k * 3 + 3), i * 3); g.setAttribute(nm, new THREE.InstancedBufferAttribute(a, 3)); });
      const im = new THREE.InstancedMesh(g, rockM, ms.length); ms.forEach((m, i) => im.setMatrixAt(i, m)); im.receiveShadow = true; im.computeBoundingSphere(); group.add(im);
      if (geo === R[0].hi || geo === R[1].hi || geo === R[2].hi || geo === R[3].hi) casters.push(im); });
  }
  // ---------------------------------------------------------------- the floor's height (for setting things on it)
  const FHH = new Float32Array(baked.floorH, 0, 4), FHD = new Uint32Array(baked.floorH, 16, 2), FHV = new Uint16Array(baked.floorH, 24);
  const duneY = (x, z) => { const fx = Math.min(FHD[0] - 1.001, Math.max(0, (x - FHH[0]) / FHH[2])), fz = Math.min(FHD[1] - 1.001, Math.max(0, (z - FHH[1]) / FHH[2])), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const at = (a, b) => h2f[FHV[b * FHD[0] + a]]; return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v; };
  // ---------------------------------------------------------------- the sky at the top of each shaft, and over the leader
  const ceilTop = SKY_Y - 0.4;
  { const lm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.95, 0.5).multiplyScalar(HP_('hskyd', 1)), side: THREE.DoubleSide, fog: false });
    PILLARS.forEach(([x, z], i) => { const r = LAY.SHAFT_R[i], m = new THREE.Mesh(new THREE.RingGeometry(CR * PSC[i] * 0.98, r * 1.05, 40).rotateX(Math.PI / 2), lm); m.position.set(x, ceilTop, z); group.add(m); }); }
  const oculusDisc = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.0, 0.6), side: THREE.DoubleSide, fog: false });
  { const od = new THREE.Mesh(new THREE.CircleGeometry(OC.r * 1.05, 40).rotateX(Math.PI / 2), oculusDisc); od.position.set(OC.x, SKY_Y - 2.2, OC.z); group.add(od); }
  const ocTop = new THREE.Vector3(OC.x, SKY_Y - 3, OC.z);
  const oculus = new THREE.SpotLight(0xfff1e0, 0, 90, 0.05, 0.8, 1.1); oculus.position.copy(ocTop); oculus.target.position.set(0, 0, AZ); group.add(oculus, oculus.target);
  const altarTop = new THREE.Vector3(0, duneY(0, AZ), AZ);
  // ---------------------------------------------------------------- beams of daylight (for the haze and the dust in them)
  const SUN = new THREE.Vector3(...LAY.SUN).normalize(), D = SUN.clone().negate(), sh = new THREE.Vector2(SUN.x, SUN.z).normalize();
  const beams = [], beam = (top, bot, r0, r1, tint, gain) => beams.push({ top, bot, r0, r1, tint, gain });
  PILLARS.forEach(([x, z], i) => { if (z > L) return; const off = CR * PSC[i] + 0.75;
    const top = new THREE.Vector3(x - sh.x * off, BAY_TOP + 6, z - sh.y * off), t = top.y / -D.y, bot = top.clone().addScaledVector(D, t);
    beam(top, bot, 0.8, 1.2, new THREE.Color(1, 0.62, 0.36), { value: 1 }); });
  const oculusMat = { uniforms: { gainA: { value: 0 } } };
  beam(ocTop.clone(), altarTop.clone(), OC.r * 0.92, OC.r * 1.12, new THREE.Color(1, 0.9, 0.8), oculusMat.uniforms.gainA);
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  // dust hanging in the beams: motes that catch the light, drifting slowly
  {
    const cnt = beams.map((b, k) => k === beams.length - 1 ? 3200 : 750), off = cnt.map((_, k) => cnt.slice(0, k).reduce((a, b) => a + b, 0)), n = cnt.reduce((a, b) => a + b, 0), pos = new Float32Array(n * 3), sd = new Float32Array(n);
    beams.forEach((b, k) => { const per = cnt[k]; for (let i = 0; i < per; i++) { const t = Math.pow(rnd(), 0.8), a = rnd() * 6.283, r = Math.sqrt(rnd()) * (b.r0 + (b.r1 - b.r0) * t) * 0.95;
      const c = b.top.clone().lerp(b.bot, t), ax = b.bot.clone().sub(b.top).normalize(), u = new THREE.Vector3(1, 0, 0).cross(ax).normalize(), w = ax.clone().cross(u);
      c.addScaledVector(u, Math.cos(a) * r).addScaledVector(w, Math.sin(a) * r); pos.set(c.toArray(), (off[k] + i) * 3); sd[off[k] + i] = rnd() + (k === beams.length - 1 ? 10 : 0); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    const motes = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, // (additive, leaving the frame's alpha: the leader's mark)
    uniforms: { time, ocu: oculusMat.uniforms.gainA },
      vertexShader: `attribute float seed; uniform float time, ocu; varying float vB, vBk;
        void main(){ float s = fract(seed), s2 = fract(s * 7.31), s3 = fract(s * 13.7);
          vec3 p = position + vec3(sin(time * .13 + s * 40.) * .3 + sin(time * .47 + s * 90.) * .06, sin(time * .09 + s * 70.) * .35 - mod(time * .025 + s * 3., 1.) * .4, cos(time * .11 + s * 20.) * .3 + cos(time * .53 + s * 60.) * .06);
          vec4 wp = modelMatrix * vec4(p, 1.), mv = viewMatrix * wp; float d = -mv.z; vec3 v = normalize(wp.xyz - cameraPosition);
          float glint = pow(.5 + .5 * sin(time * (1.1 + s2 * 2.2) + s * 60.), 6.), fwd = .35 + 2.2 * pow(max(v.y, 0.), 2.);
          float px = (s3 < .08 ? 24. : 12.) / max(d, .1);
          float bk = step(.82, s2); vBk = smoothstep(1.7, 1., d) * bk;
          float size = mix(max(px, 1.), clamp(26. / d, 6., 20.), vBk);
          vB = (seed > 9. ? (.3 + .35 * glint) * min(ocu, 2.) * .55 : (.25 + 1.6 * glint)) * fwd * smoothstep(70., 20., d) * mix(min(1., px * px), .07, vBk) * smoothstep(.3, .6, d) * mix(smoothstep(.9, 1.7, d), 1., bk);
          gl_PointSize = size; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vB, vBk; void main(){ vec2 c = gl_PointCoord - .5; float r = length(c);
        float a = mix(smoothstep(.5, .05, r), smoothstep(.5, .43, r) * (.7 + .3 * smoothstep(.2, .45, r)), vBk);
        gl_FragColor = vec4(vec3(1., .93, .8) * a * vB * .32, 1.); }` }));
    motes.frustumCulled = false; group.add(motes);
  }
  // ---------------------------------------------------------------- volumetric light, ray-marched (as hall.js): the shafts, and
  // the light from the gate in rays cut by the crowd's shadows
  const gateP = new THREE.Vector3(0, 30, L - 4), gateT = new THREE.Vector3(0, 0, AZ - 16);
  const gate = new THREE.SpotLight(0xffa260, 0, 190, 0.5, 0.55, 1.0); gate.position.copy(gateP); gate.target.position.copy(gateT);
  gate.castShadow = true; gate.shadow.mapSize.set(2048, 2048); gate.shadow.bias = -0.0004; gate.shadow.normalBias = 0.04; gate.shadow.camera.near = 8; gate.shadow.camera.far = 180; gate.shadow.autoUpdate = false;
  group.add(gate, gate.target);
  const fill = new THREE.HemisphereLight(0x8a6a52, 0x2a1c12, 0); group.add(fill);
  const NB = beams.length;
  const volMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { tDepth: { value: null }, projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, hallInv: { value: new THREE.Matrix4() }, hallM: { value: new THREE.Matrix4() },
      camL: { value: new THREE.Vector3() }, time, strength: { value: 0.05 * HP_('hvol', 0.3) }, ocK: { value: HP_('hbeamv', 4.5) },
      tShadow: { value: null }, shadowM: { value: new THREE.Matrix4() }, shOn: { value: 0 },
      gP: { value: gateP.clone() }, gD: { value: gateT.clone().sub(gateP).normalize() }, gCos: { value: new THREE.Vector2(Math.cos(0.5), Math.cos(0.5 * 0.45)) }, gK: { value: 0 }, gC: { value: new THREE.Color(0.95, 0.46, 0.22) },
      bT: { value: beams.map(b => new THREE.Vector4(b.top.x, b.top.y, b.top.z, b.top.distanceTo(b.bot))) },
      bD: { value: beams.map(b => { const d = b.bot.clone().sub(b.top).normalize(); return new THREE.Vector4(d.x, d.y, d.z, b.r0); }) },
      bR: { value: beams.map(b => new THREE.Vector2(b.r1, 1)) }, bC: { value: beams.map(b => b.tint) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `#include <packing>
      uniform sampler2D tDepth, tShadow; uniform mat4 projInv, camWorld, hallInv, hallM, shadowM; uniform vec3 camL, gP, gD, gC; uniform vec2 gCos; uniform float time, strength, gK, shOn, ocK;
      uniform vec4 bT[${NB}], bD[${NB}]; uniform vec2 bR[${NB}]; uniform vec3 bC[${NB}]; varying vec2 vUv;
      ${GLSL_NOISE}
      void main(){
        float d = texture2D(tDepth, vUv).x;
        vec4 v = projInv * vec4(vUv * 2. - 1., d * 2. - 1., 1.); v /= v.w;
        vec3 lp = (hallInv * (camWorld * vec4(v.xyz, 1.))).xyz;
        vec3 o = camL, rd = lp - o; float hit = min(length(rd), 240.); rd = normalize(rd);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + time * 7.13);
        vec3 acc = vec3(0.);
        for (int i = 0; i < ${NB}; i++) {
          float g = bR[i].y; if (g <= .001) continue;
          vec3 T = bT[i].xyz, D = bD[i].xyz; float len = bT[i].w, r0 = bD[i].w, r1 = bR[i].x, Rm = max(r0, r1) * 1.02;
          vec3 w = o - T; float dd = dot(rd, D), wd = dot(w, D);
          float a = max(1. - dd * dd, 1e-5), b = 2. * (dot(w, rd) - wd * dd), c = dot(w, w) - wd * wd - Rm * Rm;
          float disc = b * b - 4. * a * c; if (disc < 0.) continue;
          float sq = sqrt(disc), t0 = (-b - sq) / (2. * a), t1 = (-b + sq) / (2. * a);
          if (abs(dd) > 1e-4) { float ta = -wd / dd, tb = (len - wd) / dd; t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb)); }
          t0 = max(t0, 0.); t1 = min(t1, hit); if (t1 <= t0) continue;
          vec3 U = normalize(cross(D, vec3(0., 0., 1.))), W2 = cross(D, U);
          bool oc = i == ${NB - 1}; // the shaft of daylight over the leader: finely sampled, with the dust swirling in it
          float NS = oc ? 28. : 8., dt = (t1 - t0) / NS, s = 0.;
          for (int k = 0; k < 28; k++) { if (float(k) >= NS) break;
            vec3 p = o + rd * (t0 + (float(k) + jit) * dt), q = p - T; float ax = dot(q, D), f = ax / len;
            vec3 rad = q - D * ax; float r = length(rad), ang = atan(dot(rad, U), dot(rad, W2));
            float en = vn3(vec3(cos(ang) * 2.2, sin(ang) * 2.2, ax * .04 + float(i) * 7. + time * .02));
            float R = mix(r0, r1, f) * (1. + .5 * (en - .5));
            float inb = smoothstep(R, R * .3, r);
            float streak = .45 + 1.1 * en;
            vec3 pw = p * .2 + vec3(time * .015, time * .04, time * .01);
            float bill = vn3(pw), wisp = vn3(p * vec3(.8, .22, .8) + vec3(0., time * .1, 0.) + bill * 2.5);
            float dust = .15 + 1.6 * bill * bill + .7 * smoothstep(.5, .85, wisp);
            if (oc) { // close up: fine curling dust, slowly sinking and turning in the light, and a brighter core
              vec3 pf = p * 1.9 + vec3(sin(p.y * .7 + time * .23) * .6, -time * .12, cos(p.y * .6 + time * .19) * .6);
              float fine = vn3(pf + vn3(p * .9 + time * .05) * 1.8), fine2 = vn3(p * 5.3 + vec3(time * .1, -time * .3, 0.));
              dust = (.25 + 1.5 * fine * fine + .6 * smoothstep(.6, .85, fine2)) * (.6 + .7 * bill);
              inb = smoothstep(R, R * .82, r) * (.6 + .6 * smoothstep(R * .8, 0., r)); }
            float att = mix(1.35, .4, f) + 1.3 * exp(-(len - ax) / 1.1);
            s += inb * streak * dust * att * smoothstep(0., .04, f) * smoothstep(.5, 2.4, t0 + (float(k) + jit) * dt);
          }
          float ct = dot(rd, -D), g2 = .3, ph = (1. - g2 * g2) / pow(max(1. + g2 * g2 - 2. * g2 * ct, .05), 1.5) * .6 + .25;
          acc += bC[i] * s * dt * g * ph * (oc ? ocK : 1.);
        }
        acc *= strength;
        if (gK > 0.) {
          float tm = min(hit, 170.), dt = tm / 20., s = 0.;
          for (int k = 0; k < 20; k++) {
            vec3 p = o + rd * ((float(k) + jit) * dt), lv = p - gP; float ld = length(lv);
            float cone = smoothstep(gCos.x, gCos.y, dot(lv / ld, gD));
            if (cone <= 0.) continue;
            float lit = 1.;
            if (shOn > .5) { vec4 sc = shadowM * (hallM * vec4(p, 1.)); sc.xyz /= sc.w;
              if (sc.x > 0. && sc.x < 1. && sc.y > 0. && sc.y < 1. && sc.z < 1.) lit = step(sc.z - .0008, unpackRGBAToDepth(texture2D(tShadow, sc.xy))); }
            float dens = (.5 + .9 * vn3(p * .14 + vec3(time * .03, 0., time * .05))) * (1. + 1.8 * exp(-p.y * .3));
            s += cone * lit * dens / (1. + ld * ld * .0003);
          }
          float ct = dot(rd, -gD), g2 = .55, ph = (1. - g2 * g2) / pow(max(1. + g2 * g2 - 2. * g2 * ct, .02), 1.5) * .25 + .15;
          acc += gC * s * dt * ph * gK;
        }
        gl_FragColor = vec4(acc, hit);
      }`,
  });
  const vol = { material: volMat, gate, gateW: new THREE.Vector3(),
    sync(camera, depthTex) { const u = volMat.uniforms; u.tDepth.value = depthTex; u.projInv.value.copy(camera.projectionMatrixInverse); u.camWorld.value.copy(camera.matrixWorld);
      u.hallM.value.copy(group.matrixWorld); u.hallInv.value.copy(group.matrixWorld).invert(); u.camL.value.copy(camera.position).applyMatrix4(u.hallInv.value);
      beams.forEach((b, i) => { u.bR.value[i].y = b.gain.value; });
      if (gate.shadow.map) { u.tShadow.value = gate.shadow.map.texture; u.shadowM.value.copy(gate.shadow.matrix); u.shOn.value = 1; } } };
  // ---------------------------------------------------------------- the crowd's light, from the probes
  // (a point in the hall's frame -> the light's mean direction (world) times its share, and its strength)
  const PROBEK = HP_('hprobe', 0.8);
  const pc = new Float32Array(18), pa = new Float32Array(18);
  const softCube = (x, y, z) => { pa.fill(0); const OFF = [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5], [1.8, 1.8], [-1.8, 1.8], [1.8, -1.8], [-1.8, -1.8]]; for (const [dx, dz] of OFF) { sampleCube(x + dx, y, z + dz, pc); for (let k = 0; k < 18; k++) pa[k] += pc[k] / OFF.length; } return pa; };
  const probe = (x, y, z) => { const c = softCube(x, y, z), lum = k => c[k * 3] * 0.3 + c[k * 3 + 1] * 0.55 + c[k * 3 + 2] * 0.15;
    const px = lum(0), nx = lum(1), py = lum(2), ny = lum(3), pz = lum(4), nz = lum(5), S = (px + nx + py + ny + pz + nz) / 6 + 1e-6;
    const d = new THREE.Vector3(px - nx, py - ny, pz - nz).divideScalar(2 * S * 1.2); if (d.length() > 1) d.normalize();
    d.applyQuaternion(group.quaternion); if (d.lengthSq() < 1e-8) d.set(0, 1e-3, 0); return [d.x, d.y, d.z, Math.pow(S, 0.7) * PROBEK]; };
  const toW = v => v.clone().applyMatrix4(group.matrixWorld);
  vol.gateW.copy(toW(GLOWP)); glowW.value.copy(vol.gateW);
  function update(t, reveal) {
    time.value = t;
    const on = Math.min(1, Math.max(0, (t - reveal + 3) / 4)); glow.value = 0.6 + 0.4 * on;
    // the beam on the leader opens as the drone comes in
    const oc = Math.min(1, Math.max(0, (t - reveal + 6) / 5)); const ocE = oc * oc * (3 - 2 * oc);
    oculus.intensity = HP_('hocu', 430) * ocE; fill.intensity = HP_('hfill', 0.12); oculusMat.uniforms.gainA.value = HP_('hbeam', 2.6) * ocE;
    oculusDisc.color.setRGB(1.6, 1.0, 0.6).multiplyScalar(0.15 + 0.85 * ocE);
    gate.intensity = HP_('hgate', 6); volMat.uniforms.gK.value = 0.0022 * HP_('hgk', 0.3);
  }
  const TIERS = { x0: W - 1.5, z0: 3, z1: L - 3 };
  return { probe, sampleCube, ocuGain: oculusMat.uniforms.gainA, pools: [], group, vol, statueMat: new THREE.MeshStandardMaterial(), W, L, AZ, PILLARS, PILLAR_R: CR + 1.0, TIERS, GALLERIES: [], casters,
    altarTop: toW(altarTop), statues: [], duneY, quat: group.quaternion.clone(), toW, update, baked: true };
}
