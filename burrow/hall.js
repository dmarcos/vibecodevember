// The hall at the end of the burrow: a cathedral hollowed out of the living rock of Mars, 52 m wide and 112 m long, its
// raw walls rising out of sight. Monoliths of a dark close-grained stone, cut dead square and every face covered in
// script, stand in rows down it and in great round-headed bays cut into the walls; they rise into the dark of the vault
// and through openings up there an amber light falls on them, a bright sliver down an arris, a wash across a face, a glow
// at the foot. Orange dust has drifted in for ages: dunes slope up both side walls, heaped round the stones, rubble
// fallen among them. At the crossing the leader stands inside rings cut in the floor, in a thin beam; behind him, filling
// the hall and climbing the dunes, his people; beyond the round gate at the far end, more of them, in a deep amber haze.
// Local frame: x across (-W..W), y up from the floor, z from the entrance wall (0) to the back wall (L).
// This is the hall as it was built procedurally, kept behind ?hallproc for comparison; the film uses the hall sculpted and
// path-traced offline (hall-baked.js, tools/hall-*.py).
import { createHallBaked, loadHallAssets } from './hall-baked.js?v=16';
export { loadHallAssets };
export function createHall(o) { return o.baked ? createHallBaked(o) : createHallProc(o); }
function createHallProc({ THREE, noise3, GLSL_NOISE, T, origin, dir, floorY, openingY, rocks }) {
  const W = 26, L = 84, HW = 46, HV = 72, AZ = 70, DAIS = 0.36; // the leader stands at the far end, on a low step of rock before the gate
  const group = new THREE.Group();
  const f = dir.clone().setY(0).normalize();
  group.position.set(origin.x, floorY, origin.z);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), f);
  const glow = { value: 0 }, time = { value: 0 }, monoK = { value: 1 }, glowW = { value: new THREE.Vector3() };
  const hallInvM = { value: new THREE.Matrix4().compose(group.position, group.quaternion, new THREE.Vector3(1, 1, 1)).invert() }; // world -> the hall's frame
  const QP = new URLSearchParams(location.search), HP_ = (k, d) => +(QP.get(k) ?? d);
  const AMBK = HP_('hamb', 1), SHK = HP_('hshaft', 1), POOLK = HP_('hpool', 1), GLOWK = HP_('hglow', 0.45);
  // ---------------------------------------------------------------- the plan
  // four rows of monoliths, ten metres apart down the hall, one row left out at the crossing where the leader stands;
  // round-headed bays cut deep into the side walls between them, each with a monolith of its own; the gate at the far end
  // massive hexagonal columns, 5.4 m across the corners, standing irregularly about the hall; each rises through a round
  // hole in the rock roof, and the light comes down through the gap round it
  const CR = 2.95, FHW = 2.1, RH = CR + 3.2, CEIL0 = 44, SHAFT = 14, MW = CR * 2; // (CR: the square columns' half-diagonal; FHW: half a face)
  const PILLARS = [[-11, 11], [11.5, 15.5], [-20.5, 24], [10.5, 28.5], [-12, 35], [20.5, 39], [-10.5, 46.5], [12, 51.5], [-21, 56], [21, 63], [-10, 64.5], [10.5, 66.5], [-18, 77.5], [17.5, 78.5], [-8.5, 81.2], [9, 81.6], [-17, L + 5], [17.5, L + 5.5], [-4.5, L + 9], [5, L + 11.5]];
  const PROT = PILLARS.map(([x, z]) => (((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1 + 1) % 1 - 0.5) * 0.06), PSC = PILLARS.map(([x, z]) => 0.88 + (((Math.sin(x * 39.3 + z * 11.1) * 9631.7) % 1 + 1) % 1) * 0.22);
  // where each stone is lit: the face (0 -z, 1 +x, 2 -x, 3 +z) and which arris carries the bright sliver
  let lseed = 3; const lr = () => { lseed = (lseed * 16807) % 2147483647; return (lseed - 1) / 2147483646; };
  const LIT = PILLARS.map(([x]) => [Math.atan2(-0.8, -Math.sign(x) * 0.6) + (lr() - 0.5) * 1.2, 1]);
  const PIL = PILLARS.map(([x, z]) => new THREE.Vector3(x, z, 1));
  // where each shaft of daylight comes down beside its column and lands on the floor: a bright pool there
  const POOL = PILLARS.map(([x, z], i) => new THREE.Vector3(x + Math.cos(LIT[i][0]) * (CR + 1.15), z + Math.sin(LIT[i][0]) * (CR + 1.15), 1));
  const OC = { x: 0, z: AZ + 1.4, r: 1.7 }; // the hole straight over the leader
  const GLOWP = new THREE.Vector3(0, 8, L + 10); // deep in the passage at the far end, the source of the glow
  // the shafts' and the holes' light on the static rock, gathered once at build (per vertex, or per instance for the
  // scattered stones) instead of every frame: aSh (side light from the shafts, bounce off their pools, the pool itself),
  // aShD (the shafts' mean direction), aKey (the light from the roof: mean direction times strength, strength)
  // (the light itself is baked at the end, once all the rock is built: see 'the baked light' below)
  const BAKE = [], bakeLight = (g, m, wall = false) => { BAKE.push({ g, m, wall }); return g; }, bakeLightInst = (g, mats) => { BAKE.push({ g, mats }); return g; };
  // ---------------------------------------------------------------- materials
  // stone sampled from the rock scans in world space (triplanar), greyed, with carving cut into it per kind
  const VLK = ['wall', 'block', 'floor', 'sand', 'ceil'];
  const stone = (kind, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: opts.side ?? THREE.FrontSide });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { monoK, glowW, hallInvM, pools: { value: POOL }, pil: { value: PIL }, tRock: { value: T.rock_wall_10.d }, tRockN: { value: T.rock_wall_10.n }, tSlab: { value: T.gray_rocks.d }, tSlabN: { value: T.gray_rocks.n }, glow, time,
        tFlag: { value: T.large_sandstone_blocks_01.d }, tFlagN: { value: T.large_sandstone_blocks_01.n }, tFlagA: { value: T.large_sandstone_blocks_01.a }, tTrail: { value: T.rocky_trail.d }, tTrailN: { value: T.rocky_trail.n } });
      const CAV = ['column', 'ashlar', 'mpillar', 'wall'].includes(kind);
      const VL = VLK.includes(kind); // these gather the shafts' light per vertex (the loop is too dear per pixel)
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP, vWN, vLP, vLN, vInst;' + (kind === 'mono' ? '\nattribute vec2 aLit; varying vec2 vLit;' : '') + (CAV ? '\nattribute float cav; varying float vCav;' : '')
          + (VL ? `\nattribute vec3 aE, aL; varying vec3 vE, vL;` : ''))
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          { mat4 im = mat4(1.);
            #ifdef USE_INSTANCING
            im = instanceMatrix;
            #endif
            vWP = (modelMatrix * im * vec4(transformed, 1.)).xyz; vInst = (im * vec4(0., 0., 0., 1.)).xyz; vWN = normalize(mat3(modelMatrix) * mat3(im) * objectNormal); }
          vLP = position; vLN = objectNormal;` + (CAV ? ' vCav = cav;' : '') + (kind === 'mono' ? ' vLit = aLit;' : '')
          + (VL ? `
          vE = aE; vL = aL;` : ''));
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          varying vec3 vWP, vWN, vLP, vLN, vInst; ${CAV ? 'varying float vCav;' : ''} ${kind === 'mono' ? 'varying vec2 vLit;' : ''} uniform sampler2D tRock, tRockN, tSlab, tSlabN, tFlag, tFlagN, tFlagA, tTrail, tTrailN; uniform float glow, time, monoK; uniform vec3 pil[${PIL.length}], pools[${POOL.length}]; uniform vec3 glowW; uniform mat4 hallInvM;
          // the cavern's own light, painted (no lamps down here): a dim red bounce everywhere, darker in the hollows; the
          // daylight down each shaft scattering onto what faces it, and thrown up off the bright pool where it lands; the
          // glow from the deep passage at the far end. In: the point and its normal in the hall's frame. Out: irradiance.
          vec3 caveAmb(vec3 P, vec3 N, float ao){
            vec3 acc = vec3(.46, .27, .15) * ${(0.42 * AMBK).toFixed(3)} * (.55 + .45 * clamp(N.y * .5 + .5, 0., 1.)) * ao;
            vec3 gv = vec3(${GLOWP.x.toFixed(1)}, ${GLOWP.y.toFixed(1)}, ${GLOWP.z.toFixed(1)}) - P; float gd = length(gv);
            return acc + vec3(1., .45, .2) * exp(-gd / 9.) * (.2 + .8 * max(dot(N, gv / gd), 0.)) * ${(2.4 * GLOWK).toFixed(3)}; }
          ${VLK.includes(kind) ? `varying vec3 vE, vL;
          // the baked light (irradiance gathered at load: the openings, the sky through the arches, the bounce off the pools,
          // the glow at the far end, all occluded), and the fine relief of the rock answering the direction it comes from
          vec3 caveLightV(vec3 P, vec3 N, float ao){
            vec3 Ng = normalize(mat3(hallInvM) * normalize(vWN)); float dl = length(vL); vec3 Ld = vL / max(dl, 1e-4);
            float k = clamp((dot(N, Ld) + .1) / max(dot(Ng, Ld) + .1, .12), .25, 2.);
            return vE * mix(1., k, clamp(dl, 0., 1.)) * ${HP_('hbake', 1).toFixed(3)} * mix(.65, 1., ao); }` : ''}
          vec3 caveLight(vec3 P, vec3 N, float ao){
            vec3 warm = vec3(1., .55, .3), acc = caveAmb(P, N, ao);
            float sh = 0.;
            for (int i = 0; i < ${POOL.length}; i++) { vec2 dv = pools[i].xy - P.xz; float d2 = dot(dv, dv); if (d2 > 225.) continue; float dh = sqrt(d2); vec2 dir = dv / max(dh, 1e-3);
              float face = .25 + .75 * max(dot(N.xz, dir), 0.);
              sh += exp(-dh / 5.) * face * (.7 + .3 * ao) + exp(-dh / 3.2) * exp(-P.y / 2.6) * (.35 + .65 * max(N.y, 0.)) * 1.4; }
            return acc + warm * sh * ${(0.9 * SHK).toFixed(3)} * mix(.4, 1., ao); }
          // what a mirror-dark surface reflects down here: a dim red cavern, and the warm glow from the far end
          vec3 caveEnv(vec3 R, vec3 P){ vec3 dg = normalize(glowW - P); float a = max(dot(R, dg), 0.);
            return vec3(.09, .028, .014) * (.5 + .5 * R.y) + vec3(1., .42, .18) * (pow(a, 40.) * 3. + pow(a, 6.) * .35); }
          ${GLSL_NOISE}
          vec3 gN; float gRough = .9, gEm = 0.; vec3 gEmC = vec3(1., .6, .3); vec3 totalLight0 = vec3(0.);
          vec3 rust(vec3 c){ float l = dot(c, vec3(.3, .55, .15)); return mix(c, l * vec3(1.42, .84, .5), .88); }
          vec3 unpackN(vec4 t){ return t.xyz * 2. - 1.; }
          vec3 triN(sampler2D t, vec3 p, vec3 n, vec3 w){
            vec3 nx = unpackN(texture2D(t, p.zy)), ny = unpackN(texture2D(t, p.xz)), nz = unpackN(texture2D(t, p.xy));
            return normalize(n + vec3(0., nx.y, nx.x) * w.x * sign(n.x) + vec3(ny.x, 0., ny.y) * w.y * sign(n.y) + vec3(nz.x, nz.y, 0.) * w.z * sign(n.z));
          }
          vec4 tri(sampler2D t, vec3 p, vec3 w){ return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z; }
          vec3 grey(vec3 c, float k){ float l = dot(c, vec3(.3, .55, .15)); return mix(c, l * vec3(1.04, 1., .94), k); }
          // a register of carved glyphs: each cell a sign of three to six strokes on a 3x4 grid
          float glyphs(vec2 g){ vec2 id = floor(g), fq = fract(g), sid = floor(fq * vec2(3., 4.)), sf = fract(fq * vec2(3., 4.));
            float hv = h13(vec3(id, sid.x + sid.y * 3. + 1.)), on = step(.42, h13(vec3(id * 1.7, sid.x * 5. + sid.y)));
            float inside = step(.1, fq.x) * step(fq.x, .9) * step(.1, fq.y) * step(fq.y, .9);
            return on * inside * (hv > .5 ? smoothstep(.22, .1, abs(sf.x - .5)) : smoothstep(.2, .08, abs(sf.y - .5))); }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec3 n = normalize(vWN), w = pow(abs(n), vec3(4.)); w /= dot(w, vec3(1.));
            vec3 p = vWP; float sc = ${opts.scale ?? '1. / 2.4'};
            ${['floor', 'ashlar', 'parapet', 'mono', 'sand', 'wall', 'block'].includes(kind) ? `
            vec4 r = vec4(.5); vec3 c = vec3(.3), nn = n; // these sample their own stone below` : `
            vec4 r = tri(tRock, p * sc, w), r2 = tri(tRock, p * sc * .23 + 3.1, w);
            vec3 c = rust(mix(r.rgb, r2.rgb, .4)) * (.3 + .45 * r.a);
            vec3 nn = triN(tRockN, p * sc, n, w);`}
            // soot and age: darker up high and in streaks, as if smoke had risen here for a very long time
            ${kind === 'wall' || kind === 'block' ? '' : 'c *= 1. - .3 * smoothstep(.5, .8, fbm3(vec3(vWP.x * .3, vWP.y * .05, vWP.z * .3)));'}
            ${kind === 'wall' || kind === 'block' ? `
            // the cavern's rock, from the scans: rock_wall_10 at two scales (a hand's breadth of grain, a metre of crag) and
            // gray_rocks in patches, projected sharply (so the scans do not smear where the faces turn), their normals at
            // full strength; laid in strata with dark partings, fractured, the hollows dark and redder with dust gathered
            // in them, the broken edges catching the light
            vec3 Pl = (hallInvM * vec4(vWP, 1.)).xyz;
            vec3 w8 = pow(abs(n), vec3(8.)); w8 /= dot(w8, vec3(1.));
            float cavS = ${kind === 'wall' ? 'vCav' : '0.'};
            vec4 ra = tri(tRock, p * .42, w8), rb = tri(tRock, p * .1 + 3.1, w8);
            vec3 alb = mix(ra.rgb, rb.rgb, .4);
            float hgt = mix(ra.a, rb.a, .4), big = vn3(Pl * vec3(.06, .2, .06));
            c = rust(alb) * (.3 + .45 * hgt) * (.75 + .5 * big);
            vec3 nA = triN(tRockN, p * .42, n, w8), nB = triN(tRockN, p * .1 + 3.1, n, w8);
            nn = normalize(n + (nA - n) * .75 + (nB - n) * .55); // the chisel marks: fine relief that shows under grazing light
            c *= .8 + .35 * vn3(Pl * .04 + 5.);  // broad, soft variation of the stone's tone
            float cav = smoothstep(.0, .5, cavS) + .5 * smoothstep(.45, .15, hgt), edge = smoothstep(.0, .35, -cavS) + .35 * smoothstep(.6, .85, hgt);
            float ao = 1. - .75 * clamp(cav, 0., 1.);
            c = mix(c, c * vec3(1.12, .72, .55) * .75, clamp(cav, 0., 1.));                                 // the hollows darker and redder
            c = mix(c, vec3(.34, .17, .09) * (.8 + .4 * vn3(vWP * 4.)), smoothstep(.25, .8, cavS) * smoothstep(-.3, .4, nn.y) * .55); // dust in them
            c = mix(c, vec3(.36, .2, .12) * (.8 + .4 * vn3(vWP * 3.)), smoothstep(.6, .92, nn.y) * .45);    // and on the ledges
            c *= 1. + .4 * clamp(edge, 0., 1.);                                                               // the broken edges paler
            c *= mix(.55, 1., smoothstep(0., 2.5, Pl.y)) * mix(1., .7, smoothstep(14., 40., Pl.y));
            gRough = .9 - .12 * clamp(edge, 0., 1.);
            c *= ao;
            totalLight0 = c * caveLightV(Pl, normalize(mat3(hallInvM) * nn), ao);` : ''}
            ${kind === 'floor' ? `
            // the floor: great ashlar slabs, from a photographic scan of weathered limestone blocks (Poly Haven), laid at
            // twice the scan's size so each slab is a metre and a half. Greyed to the hall's stone; its own occlusion in
            // the joints and pits; sand settled into every low place and drifted against the walls; a path worn smooth up
            // the middle; large slow stains so the repeat of the scan is not seen.
            vec2 P = vLP.xz, ap = P - vec2(0., ${AZ.toFixed(1)}); float ar = length(ap), aa = atan(ap.y, ap.x);
            vec2 fuv = P / 6. + vec2(.37, .11);
            vec4 fd = texture2D(tFlag, fuv); vec3 fa = texture2D(tFlagA, fuv).rgb, fnm = unpackN(texture2D(tFlagN, fuv));
            float hgt0 = fd.a;
            vec3 st = rust(fd.rgb) * .3 * mix(1., fa.r, .85);
            vec3 st2 = rust(texture2D(tFlag, P / 23. + .5).rgb);
            st *= (.75 + .45 * fbm3(vec3(P * .09, 6.))) * mix(vec3(1.), st2 * 1.6, .3);
            st = st / (1. + st * 1.6); // the palest blocks compressed: no slab glares under the lamps
            st = mix(st, st * vec3(1.08, .98, .86), smoothstep(.5, .75, fbm3(vec3(P * .13, 9.))) * .5); // iron stain
            float worn = smoothstep(4.5, 1., abs(P.x)) * step(9.5, ar);
            vec3 sand = vec3(.5, .26, .14) * (.8 + .35 * vn3(vec3(P * 5., 1.)) + .15 * vn3(vec3(P * 40., 2.)));
            float low = smoothstep(.42, .12, hgt0) * smoothstep(.3, .65, vn3(vec3(P * 1.3, 8.)) + .15);
            float sk = smoothstep(.02, .35, vLP.y), drift = clamp(smoothstep(.45, .75, fbm3(vec3(P * .2, 12.))) * .5 + sk, 0., 1.)
              * smoothstep(.25, .6, vn3(vec3(P * 3., 5.)) + .2);
            // the bedrock shows through the slabs in places: rough natural rock (rocky_trail), dust in its pits
            vec4 tr = texture2D(tTrail, P / 3.2 + .3); vec3 trn = unpackN(texture2D(tTrailN, P / 3.2 + .3));
            float nat = 0.;
            st = mix(st, rust(tr.rgb) * .16 * (.5 + .8 * tr.a), nat * .7); fnm = mix(fnm, trn, nat); hgt0 = mix(hgt0, tr.a, nat);
            c = mix(st, sand * .8, low * .75);
            c = mix(c, sand, drift * .75 * (1. - worn * .6));
            float sm = 1. - max(drift, low * .6);
            nn = normalize(n + vec3(fnm.x, 0., fnm.y) * .35 * sm); c *= .72;
            // on the sand: fine grain under the grazing light (fading out with distance), darker damp or packed patches,
            // gravel denser toward the toe of each slope
            { float fwp = length(fwidth(P)), gF = 1. - smoothstep(.01, .05, fwp);
              vec3 gr = vec3(vn3(vec3(P * 38., 1.)), 0., vn3(vec3(P * 38., 7.))) - .5;
              vec3 sc = vec3(.27, .155, .09) * (.78 + .32 * fbm3(vec3(P * .25, 3.)));
              sc *= 1. - .28 * smoothstep(.55, .8, vn3(vec3(P * .12, 17.)));
              float grav = smoothstep(.45, .8, vn3(vec3(P * 6., 23.))) * smoothstep(.9, .1, vLP.y) * sk;
              sc = mix(sc, vec3(.16, .11, .08), grav * .6);
              c = mix(c, sc, sk); nn = normalize(nn + (gr * .45 * gF + vec3(grav * gr.x, 0., grav * gr.z) * .6) * sk); gRough = mix(gRough, .97, sk); }
            gRough = mix(.6 + .15 * fa.g, .98, max(low, drift));
            // rings cut round the place where the leader stands, spokes between the inner two, two channels from the door
            float rings = smoothstep(.05, .02, abs(ar - 3.)) + smoothstep(.04, .018, abs(ar - 3.7)) + smoothstep(.04, .018, abs(ar - 5.2));
            float spokes = step(3., ar) * step(ar, 3.7) * smoothstep(.05, .02, abs(fract(aa / 6.2831853 * 36.) - .5) * ar * .17);
            float lane = step(P.y, ${(AZ - 5.2).toFixed(1)}) * smoothstep(.05, .02, abs(abs(P.x) - 2.));
            float inl = clamp(rings + spokes + lane, 0., 1.) * (1. - drift * .7);
            c = mix(c, vec3(.03, .03, .035), inl * .45); gRough = mix(gRough, .7, inl);
            gEm = smoothstep(.03, .0, abs(ar - 3.)) * glow * (.45 + .55 * sin(time * .6 - aa * 2.)) * .2;
            // dusty rock, no polish: lit only by the cavern, and by the pool where each shaft of daylight lands, warm and
            // soft-edged, with a fainter halo of it round about
            float ao = 1. - .35 * low, pool = smoothstep(.15, 1.2, dot(vE, vec3(.3, .5, .2)));
            totalLight0 = c * caveLightV(vec3(P.x, 0., P.y), normalize(mat3(hallInvM) * nn), ao);
            // a faint warm sheen on the worn stone, the glow of the far end and the light in it
            { vec3 V = normalize(cameraPosition - vWP), Rr = reflect(-V, nn); float fres = .04 + .96 * pow(1. - max(dot(nn, V), 0.), 5.);
              totalLight0 += caveEnv(Rr, vWP) * fres * (1. - max(drift, low)) * .45 * pool; }` : ''}
            ${kind === 'ashlar' ? `
            // dressed stone of the altar and the stair: the same scan, at its own size, wrapped on every face
            vec3 pa = vWP / 3.;
            vec4 a1 = tri(tFlag, pa, w); vec3 am = tri(tFlagA, pa, w).rgb;
            c = grey(a1.rgb, .6) * .52 * mix(1., am.r, .8) * (.8 + .4 * fbm3(vWP * .15));
            nn = triN(tFlagN, pa, n, w);
            gRough = mix(.62, 1., am.g);
            c *= 1. - .62 * smoothstep(0., .8, vCav);
            float sandM = smoothstep(.45, .95, vCav) * smoothstep(.35, .85, n.y) * smoothstep(.25, .6, vn3(vWP * 2.3) + .15);
            c = mix(c, vec3(.32, .26, .21) * (.8 + .4 * vn3(vWP * 9.)), sandM * .85);
            gEm = ${opts.glyphGlow ? 'smoothstep(.94, 1., vCav) * glow * .14' : '0.'};` : ''}
            ${kind === 'pillar' ? `
            // the pillars: each of the eight faces fluted with three channels, carved bands at the tier breaks
            float ang = atan(vLP.z, vLP.x), face = fract(ang / 6.2831853 * 8. + .5), ch = cos(face * 6.2831853 * 3.);
            float shaft = step(3.04, vLP.y) * step(vLP.y, 26.6);
            c *= 1. - shaft * smoothstep(.3, -.9, ch) * .35;
            vec3 tg = normalize(cross(vec3(0., 1., 0.), n) + 1e-4);
            nn = normalize(nn - tg * sin(face * 6.2831853 * 3.) * .45 * shaft);
            float band = (step(2.2, vLP.y) * step(vLP.y, 3.04) + step(26.6, vLP.y) * step(vLP.y, 27.9)) * smoothstep(.3, .7, fract(vLP.y * 4.));
            c *= 1. - band * .3; nn = normalize(nn + vec3(0., (band - .5) * .2, 0.));
            // the plinth carved round with two registers of glyphs
            float pg = step(.3, vLP.y) * step(vLP.y, 1.25) * step(abs(n.y), .5) * glyphs(vec2((ang / 6.2831853 + .5) * 22. * 3.5, (vLP.y - .3) / .47));
            c *= 1. - pg * .6; gRough = mix(gRough, 1., pg);` : ''}
            ${kind === 'parapet' ? `
            // the same dressed ashlar as the stair, and a band of glyphs climbing with the slope, framed by two cut lines
            { vec3 pa = vWP / 3.; vec4 a1 = tri(tFlag, pa, w); vec3 am = tri(tFlagA, pa, w).rgb;
              c = grey(a1.rgb, .6) * .5 * mix(1., am.r, .8) * (.8 + .4 * fbm3(vWP * .15)); nn = triN(tFlagN, pa, n, w); gRough = mix(.62, 1., am.g); }
            float base = max(0., (vLP.x - ${opts.z0 ?? 0}) * ${opts.slope ?? 0}), v = vLP.y - base;
            float side = step(.5, abs(vLN.z));
            float band = side * step(.28, v) * step(v, .9);
            float gl = band * glyphs(vec2(vLP.x / .5, (v - .3) / .58));
            float frame = side * (smoothstep(.02, .0, abs(v - .24)) + smoothstep(.02, .0, abs(v - .94)));
            c *= 1. - .6 * max(gl, frame); gRough = mix(gRough, 1., max(gl, frame));` : ''}
            ${kind === 'mono' ? `
            // the columns: square prisms of a dark umber stone with a bronze cast, dressed smooth, satin; every face carved up
            // its height with lines of signs. Daylight comes down the gap between the column and its arch and grazes one face,
            // a warm wash brightest along one arris and high up, fading lower down, the cut signs catching it
            float side = step(abs(vLN.y), .5), y = vLP.y;
            float sd = fract(sin(dot(vInst.xz, vec2(12.9898, 78.233))) * 43758.5453);
            c = vec3(.016, .011, .0075) * (.85 + .3 * vn3(vec3(vWP.x * .7, vWP.y * .08, vWP.z * .7)));
            nn = n; gRough = .5 + .08 * vn3(vWP * 2.);
            float apo = dot(vLP.xz, vLN.xz), u = dot(vLP.xz, vec2(-vLN.z, vLN.x)), fid = floor(atan(vLN.z, vLN.x) / 1.5707963 + 4.5);
            float mainF = step(apo, ${(FHW * 1.15).toFixed(3)}) * side, inU = smoothstep(${(FHW - 0.2).toFixed(3)}, ${(FHW - 0.24).toFixed(3)}, abs(u));
            // inscriptions: vertical columns of signs, each column its own spacing and offset, broken into runs with blank
            // stretches between, some columns left empty: carved by hand, never a grid
            float ci = floor(u / .36 + 50.), cs = .26 + .12 * h13(vec3(ci, fid, sd * 9.)), co = h13(vec3(ci, 3., sd));
            vec2 g = vec2(fract(u / .36) * .999 + ci + fid * 17. + sd * 40., y / cs + co * 7.);
            float run = floor((y + co * 9.) / (1.6 + 2.4 * h13(vec3(ci, 5., sd)))), keepC = step(.3, h13(vec3(ci, 9., sd * 3.))) * step(.38, h13(vec3(ci, run, sd + fid)));
            float band = step(1.2, y) * step(y, ${(CEIL0 - 6).toFixed(1)}) * mainF * inU * keepC;
            float frame = 0.;
            float fwG = length(fwidth(g)), aaG = 1. - smoothstep(.12, .35, fwG);
            float gl = glyphs(g) * band * aaG;
            vec3 tg = normalize(cross(vec3(0., 1., 0.), n) + 1e-4);
            float gx = glyphs(g + vec2(.08, 0.)) - glyphs(g - vec2(.08, 0.)), gy = glyphs(g + vec2(0., .08)) - glyphs(g - vec2(0., .08));
            nn = normalize(n + (tg * gx + vec3(0., 1., 0.) * gy) * .35 * band * aaG);
            c = mix(c, vec3(.03, .02, .013), gl * .5); gRough = mix(gRough, .9, gl);
            vec3 V = normalize(cameraPosition - vWP), Rr = reflect(-V, nn);
            float fres = .03 + .4 * pow(1. - max(dot(nn, V), 0.), 5.);
            vec3 refl = caveEnv(Rr, vWP) * fres * (1. - max(gl, frame * .5) * .85);
            vec3 Pl = (hallInvM * vec4(vWP, 1.)).xyz, Lnh = normalize(mat3(hallInvM) * vWN);
            vec2 ld = vec2(cos(vLit.x), sin(vLit.x)); float facing = dot(normalize(Lnh.xz + 1e-5), ld);
            float lit = smoothstep(-.1, .8, facing) * side;
            // the light: a narrow warm strip down one edge of the lit face, soft-edged, brightest high up, fading lower down
            float sg = sd > .5 ? 1. : -1., edge = smoothstep(.35, 1., sg * u / ${FHW.toFixed(2)});
            float vfall = pow(smoothstep(0., ${(CEIL0 + 4).toFixed(1)}, y), .7);
            float wash = lit * (.025 + edge * edge * 1.3) * (.25 + .75 * vfall) * (.85 + .3 * vn3(vec3(u * 2., y * .3, sd * 9.)));
            float base = exp(-y / 1.6) * (.3 + .7 * smoothstep(-.3, .8, facing)) * side;
            gEm = 0.; totalLight0 = refl * .25 + vec3(1., .6, .34) * (wash * (1. + gl * 3.) * ${(0.5 * SHK).toFixed(3)} + base * .1) * monoK * 2.5
              + c * caveAmb(Pl, Lnh, 1.) * .5;` : ''}
            ${kind === 'ceil' ? `
            // the roof: raw rock; round each hole the light comes through the rim and the throat glow with it
            c *= (.75 + .4 * vn3(vec3(vWP.x * .02, vWP.y * .4, vWP.z * .02))) * (.8 + .35 * fbm3(vWP * .3));
            float hg = 0.;
            for (int i = 0; i < ${PIL.length}; i++) { float d = max(length(vLP.xz - pil[i].xy) - ${RH.toFixed(2)}, 0.); hg += exp(-d * .5); }
            float throat = smoothstep(${CEIL0 - 2}., ${CEIL0 + 8}., vLP.y);
            gEm = hg * (.1 + 2.2 * throat * throat) * monoK;
            { vec3 Pl = (hallInvM * vec4(vWP, 1.)).xyz; float og = exp(-max(length(Pl.xz - vec2(${OC.x.toFixed(1)}, ${OC.z.toFixed(1)})) - ${OC.r.toFixed(2)}, 0.) * .6);
              gEm += og * (.4 + 2. * throat * throat) * .6; totalLight0 = c * caveLightV(Pl, normalize(mat3(hallInvM) * nn), 1.); }` : ''}
            ${kind === 'sand' ? `
            // drifted dust, fine and orange, combed by the draughts into ripples; darker in its own hollows
            vec2 P = vWP.xz; float fwp = length(fwidth(P));
            float rip = sin(dot(P, vec2(.6, 2.1)) * 2.6 + vn3(vec3(P * .35, 1.)) * 7.) * (1. - smoothstep(.04, .18, fwp));
            c = vec3(.27, .155, .09) * (.75 + .35 * fbm3(vec3(P * .25, 3.))) * (.9 + .1 * rip);
            float gF = 1. - smoothstep(.01, .05, fwp); vec3 gr = vec3(vn3(vWP * 38.), vn3(vWP * 38. + 7.), vn3(vWP * 38. + 13.)) - .5;
            nn = normalize(n + vec3(rip * .14, 0., rip * .07) + gr * .35 * gF);
            c *= 1. - .25 * smoothstep(.4, 0., (hallInvM * vec4(vWP, 1.)).y); // settling into the floor at its foot
            c *= mix(.6, 1., smoothstep(-.3, .7, n.y)); gRough = .96;
            { vec3 Pl = (hallInvM * vec4(vWP, 1.)).xyz; totalLight0 = c * caveLightV(Pl, normalize(mat3(hallInvM) * nn), 1.) * .65; }` : ''}
            ${kind === 'mpillar' ? `
            // the great pillars: square, their arrises cut back; fine lines incised up each face of the shaft beside the
            // central channel; the hollows (baked into cav) hold dust and shadow
            float ang = atan(vLP.z, vLP.x), ca = cos(ang), sa = sin(ang);
            float tf = (abs(ca) > abs(sa) ? vLP.z : vLP.x) / 1.85;
            float shaft = step(3.3, vLP.y) * step(vLP.y, 29.);
            float ln = (smoothstep(.022, .0, abs(abs(tf) - .44)) + smoothstep(.018, .0, abs(abs(tf) - .56)) + smoothstep(.018, .0, abs(abs(tf) - .7))) * shaft;
            c *= 1. - .45 * ln; gRough = mix(gRough, 1., ln);
            vec3 tg = normalize(cross(vec3(0., 1., 0.), n) + 1e-4);
            nn = normalize(nn + tg * ln * .4 * sign(tf));
            c *= 1. - .62 * smoothstep(0., .8, vCav); c = mix(c, vec3(.2, .17, .14) * (.4 + .6 * r.a), smoothstep(.5, 1., vCav) * .25); gRough = mix(gRough, 1., vCav);` : ''}
            ${kind === 'column' ? `
            // hollows hold dust and shadow: the carving reads even where no light rakes it
            c *= 1. - .62 * smoothstep(0., .8, vCav); c = mix(c, vec3(.2, .17, .14) * (.4 + .6 * r.a), smoothstep(.5, 1., vCav) * .25); gRough = mix(gRough, 1., vCav);` : ''}
            ${kind === 'rib' ? `
            // ribs: a moulding of three rolls along their length
            float rr = fract(length(vLP.xy) * 2.2);
            c *= .8 + .25 * smoothstep(.2, .5, rr) * smoothstep(.9, .6, rr);` : ''}
            ${kind === 'altar' ? `
            float rr = length(vLP.xz), a = atan(vLP.z, vLP.x) / 6.2831853 + .5;
            float tread = step(.9, n.y);
            float ring = smoothstep(.025, .008, abs(abs(fract(rr / .9 + .5) - .5) * .9 - .08));
            float k = floor(rr * 7. + 8.), cell = floor(a * k), gl = step(.45, h13(vec3(cell, floor(rr / .9), 7.)));
            float glyph = tread * ring * gl * step(.3, fract(a * k)) * step(fract(a * k), .8);
            c *= 1. - glyph * .7;
            gEm = glyph * (.55 + .45 * sin(time * 1.3 + rr * 3.)) * glow * .4;` : ''}
            ${kind === 'obelisk' ? `
            // a column of glyphs down the middle of each face, cut deep, with a cold light in the cuts
            float hz = abs(vLN.x) > abs(vLN.z) ? vLP.z : vLP.x, hw = mix(.55, .36, clamp(vLP.y / 6.4, 0., 1.)), u = hz / hw;
            float side = step(.2, abs(vLN.y - 1.)) * step(abs(u), .3) * step(.5, vLP.y) * step(vLP.y, 5.6);
            vec2 g = vec2(u / .3 * 2. + 2., vLP.y / .19), id = floor(g), fq = fract(g);
            float on = step(.45, h13(vec3(id, 3.))), hv = h13(vec3(id, 9.));
            float glyph = side * on * (hv > .5 ? smoothstep(.22, .1, abs(fq.x - .5)) : smoothstep(.22, .1, abs(fq.y - .5))) * step(.12, fq.x) * step(fq.x, .88) * step(.15, fq.y) * step(fq.y, .85);
            c *= 1. - glyph * .7;
            gEm = glyph * (.5 + .5 * sin(time * .5 + vLP.y * .9)) * glow * .22;` : ''}
            ${['pillar', 'rib', 'statue', 'obelisk', 'column', 'parapet', 'ashlar', 'mpillar'].includes(kind) ? `
            // age: mineral streaks run down from every ledge, pale where water left salts, dark where it seeped;
            // hairline cracks wander across the stone
            float hx = dot(vWP.xz, vec2(.71, .7)) * 1.6;
            float strk = vn3(vec3(hx, vWP.y * .07, 3.)) * .65 + vn3(vec3(hx * 3.1, vWP.y * .2, 7.)) * .35;
            c *= 1. - .22 * smoothstep(.55, .85, strk) * smoothstep(.0, .3, abs(n.y - 1.));
            c = mix(c, c * vec3(1.25, 1.2, 1.12) + .015, smoothstep(.62, .9, vn3(vec3(hx * 1.7, vWP.y * .05, 11.))) * .45);
            float hc = smoothstep(.008, .0, abs(vn3(vWP * .55 + 13.) - .5)) * step(.45, vn3(vWP * .2 + 4.));
            c *= 1. - hc * .55;` : ''}
            diffuseColor.rgb = c;
            gN = nn;
          }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace('#include <normal_fragment_maps>', kind === 'statue' ? '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(gN - normalize(vWN), 0.)).xyz * .7);' : 'normal = normalize((viewMatrix * vec4(gN, 0.)).xyz);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmC * gEm * .3 + totalLight0;');
    };
    m.customProgramCacheKey = () => 'hall5-' + kind + (opts.slope ?? '') + (opts.glyphGlow ? 'g' : '');
    return m;
  };
  const M = { statue: stone('statue', { scale: '1. / 1.6' }), wall: stone('wall', { side: THREE.DoubleSide }), floor: stone('floor'), pillar: stone('pillar', { scale: '1. / 1.8' }),
    rib: stone('rib', { scale: '1. / 1.8' }), block: stone('block', { scale: '1. / 1.8' }), mpillar: stone('mpillar', { scale: '1. / 2.2' }), mono: stone('mono'), sand: stone('sand'), ceil: stone('ceil', { side: THREE.DoubleSide }) };
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const flat = g => { const n = g.toNonIndexed(); n.computeVertexNormals(); return n; };
  const add = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; group.add(m); return m; };
  const casters = []; // what throws shadows in the light from the gate (its shadow map is drawn once)
  const inst = (geo, mat, mats) => { const im = new THREE.InstancedMesh(geo, mat, mats.length); mats.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = false; im.receiveShadow = true; im.computeBoundingSphere(); group.add(im); return im; };
  const mat4 = (x, y, z, ry = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(s, s, s));

  const HALL_BAY = +(new URLSearchParams(location.search).get('hbay') ?? 110), HALL_MONO = +(new URLSearchParams(location.search).get('hmono') ?? 0.4), HALL_SCAT = +(new URLSearchParams(location.search).get('hscat') ?? 5), HALL_GATE = +(new URLSearchParams(location.search).get('hgate') ?? 10), HALL_GK = +(new URLSearchParams(location.search).get('hgk') ?? 0.3), HALL_WALLG = +(new URLSearchParams(location.search).get('hwallg') ?? 0.7);
  // ---------------------------------------------------------------- the shell: raw rock, and the bays cut into it
  const rough = (x, y, z) => { // carved out of one body of rock: great smooth swellings and hollows flowing into each other
    const big = noise3(x * 0.03, y * 0.035, z * 0.03) * 5 + noise3(x * 0.075, y * 0.09, z * 0.075) * 2.2;
    const mid = noise3(x * 0.2, y * 0.2, z * 0.2) * 0.45 + noise3(x * 0.55, y * 0.55, z * 0.55) * 0.1;
    return Math.max(0.4, big + 4.6 + mid) * Math.min(1, 0.35 + y / 5);
  };
  // recesses the water and the wind wore into the walls: irregular, round-headed, deep, never two alike
  const RECESS = [[1, 7, 3.5, 7, 3], [-1, 19, 5, 10, 4.5], [1, 31, 6, 12, 5], [-1, 44, 4.5, 8, 3.5], [1, 55, 5.5, 11, 4.5], [-1, 67, 6, 13, 5.5], [1, 76, 4, 9, 4]];
  const nicheDepth = (x, y, z) => {
    let d = 0; for (const [sd, zc, hw, h, dep] of RECESS) { if (Math.sign(x) !== sd) continue;
      const e = Math.hypot((z - zc) / hw, y / h) * (1 + noise3(z * 0.18, y * 0.18, zc) * 0.22);
      if (e < 1.15) { const k = Math.min(1, Math.max(0, (1.15 - e) / 0.6)); d = Math.max(d, dep * k * k * (3 - 2 * k)); } }
    return d;
  };
  // the far end: a natural passage going on into the rock, a deep throat narrowing as it goes, the glow somewhere down it
  const passD = (x, y) => { const e = Math.hypot(x / 12, y / 24) * (1 + noise3(x * 0.16, y * 0.16, 4.2) * 0.2 + noise3(x * 0.6, y * 0.6, 1.3) * 0.05);
    const k = Math.min(1, Math.max(0, (1.1 - e) / 0.45)); return 40 * k * k * (3 - 2 * k); };
  // the back wall: three great round-headed arches carved deep into it, the middle one behind the leader, opening on further
  // bays with more columns standing in them, the glow somewhere back there
  const ARCH = [[0, 9.5, 21, 16], [-17, 6, 15, 10], [17, 6, 15, 10]];
  const backArch = (x, y) => { let d = 0; for (const [xc, hw, h, dep] of ARCH) { const e = Math.hypot((x - xc) / hw, y / h) * (1 + noise3(x * 0.15, y * 0.15, xc) * 0.08);
      const k = Math.min(1, Math.max(0, (1.15 - e) / 0.5)); d = Math.max(d, dep * k * k * (3 - 2 * k)); } return d; };
  // cavities: how much deeper a point lies than the rock round it, at two scales (for the shading's occlusion)
  const cavity = (D, nx, ny, get) => { const out = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let a1 = 0, a2 = 0, n1 = 0, n2 = 0;
      for (const [di, dj] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) { const I = i + di, J = j + dj; if (I >= 0 && J >= 0 && I < nx && J < ny) { a1 += D[J * nx + I]; n1++; } }
      for (const [di, dj] of [[7, 0], [-7, 0], [0, 7], [0, -7], [5, 5], [-5, -5], [5, -5], [-5, 5]]) { const I = i + di, J = j + dj; if (I >= 0 && J >= 0 && I < nx && J < ny) { a2 += D[J * nx + I]; n2++; } }
      const d = D[j * nx + i]; out[j * nx + i] = Math.min(1, Math.max(-1, (d - a1 / n1) * 1.4 + (d - a2 / n2) * 0.45)); }
    return out; };
  {
    const prof = [];
    // (dense where it is seen, low down; coarser up in the dark of the vault)
    const ys = i => 56 * Math.pow(i / 170, 1.35);
    for (let i = 0; i <= 170; i++) prof.push([-W, ys(i)]);
    for (let i = 1; i < 40; i++) prof.push([-W + 2 * W * i / 40, 56]);
    for (let i = 170; i >= 0; i--) prof.push([W, ys(i)]);
    const NZ = 420, P = prof.length, pos = new Float32Array(P * (NZ + 1) * 3), D = new Float32Array(P * (NZ + 1));
    for (let k = 0; k <= NZ; k++) for (let i = 0; i < P; i++) {
      const z = L * k / NZ, [x, y] = prof[i];
      const cx = x, cy = y - HW * 0.5, l = Math.hypot(cx, cy) || 1, d = 0.2 + rough(x, y, z) + (Math.abs(x) >= W - 1e-3 ? nicheDepth(x, y, z) : 0);
      pos.set([x + cx / l * d, y + Math.max(0, cy / l) * d * 0.6, z], (k * P + i) * 3); D[k * P + i] = d;
    }
    const idx = []; for (let k = 0; k < NZ; k++) for (let i = 0; i < P - 1; i++) { const a = k * P + i, b = a + P; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    g.setAttribute('cav', new THREE.BufferAttribute(cavity(D, P, NZ + 1), 1)); bakeLight(g, null, true); const shellBake = BAKE[BAKE.length - 1]; shellBake.parts = [];
    // in pieces down the hall, so what is behind the camera is not drawn
    const CH = 40; for (let k0 = 0; k0 < NZ; k0 += CH) { const k1 = Math.min(NZ, k0 + CH), part = new THREE.BufferGeometry(); shellBake.parts.push({ part, off: k0 * P, n: (k1 - k0 + 1) * P });
      for (const name in g.attributes) { const at = g.attributes[name], sz = at.itemSize; part.setAttribute(name, new THREE.BufferAttribute(at.array.slice(k0 * P * sz, (k1 + 1) * P * sz), sz)); }
      const pi = []; for (let k = 0; k < k1 - k0; k++) for (let i = 0; i < P - 1; i++) { const a = k * P + i, b = a + P; pi.push(a, a + 1, b, a + 1, b + 1, b); }
      part.setIndex(pi); part.computeBoundingSphere(); const sh = new THREE.Mesh(part, M.wall); sh.receiveShadow = true; group.add(sh); }
  }
  const topAt = x => 56;
  for (const [z0, sgn] of [[0, 1], [L, -1]]) {
    const NX = 200, NY = 220, pos = [], keep = [], D = new Float32Array((NX + 1) * (NY + 1));
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const x = -W + 2 * W * i / NX, y = topAt(x) * j / NY;
      const d = 0.2 + rough(x, y, z0 + 50) * (sgn > 0 ? 0.4 : 1.1) + (sgn < 0 ? backArch(x, y) : 0); D[j * (NX + 1) + i] = d;
      pos.push(x, y, z0 - sgn * d);
      keep.push(sgn > 0 ? !(Math.hypot(x, y - openingY) < 1.9) : true);
    }
    const idx = [];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + NX + 1;
      if (!(keep[a] && keep[a + 1] && keep[b] && keep[b + 1])) continue;
      if (sgn > 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    g.setAttribute('cav', new THREE.BufferAttribute(cavity(D, NX + 1, NY + 1), 1)); bakeLight(g, null, true);
    const m = new THREE.Mesh(g, M.wall); m.receiveShadow = true; group.add(m); if (sgn < 0) casters.push(m);
  }
  // the door the burrow comes through: a tall cut portal, deep jambs and a heavy lintel
  // (the burrow comes out high in the entrance wall: a ragged hole in the rock, a broken lip of stone under it)
  { const lip = new THREE.IcosahedronGeometry(1, 2), lp = lip.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < lp.count; i++) { v.fromBufferAttribute(lp, i); v.multiplyScalar(1 + noise3(v.x * 1.7, v.y * 1.7, v.z * 1.7) * 0.3); lp.setXYZ(i, v.x, v.y, v.z); }
    lip.computeVertexNormals(); bakeLight(lip, new THREE.Matrix4().makeTranslation(0, openingY - 2.3, 0.6)); const m = add(lip, M.block, 0, openingY - 2.3, 0.6); m.scale.set(3.2, 1.1, 1.6); }
  // sand and dirt blown in over ages, part of the floor itself: long slopes heaped against both walls at the angle of
  // repose, soft-crested; uneven heaps round the foot of every column; drifts along the far end (clear behind the leader).
  // Their faces scalloped by the draughts, slumped, cut by little runnels down the slope; feathering out into the floor
  const tanR = Math.tan(32 * Math.PI / 180);
  const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; }, smin = (a, b, k) => -smax(-a, -b, k);
  const sandH = (x, z) => {
    const ax = Math.abs(x), sx = x < 0 ? -1 : 1;
    const reach = 6.5 + 3.2 * noise3(z * 0.055, sx * 3, 1) + 1.8 * noise3(z * 0.16, sx * 5, 2);
    let h = smin((reach * (0.35 + 0.65 * sst0(-1, 9, z)) - (W + 3.5 - ax)) * tanR, 9 + 3 * noise3(z * 0.05, sx * 7, 3), 3); // (running on up into the wall, thinning out at the ends)
    PILLARS.forEach(([cx, cz], i) => { const hw = FHW * PSC[i], ex = Math.max(Math.abs(x - cx) - hw, 0), ez = Math.max(Math.abs(z - cz) - hw, 0), d = Math.hypot(ex, ez); if (d > 3) return;
      const a = Math.atan2(z - cz, x - cx), rc = 0.25 + 1.4 * Math.max(0, 0.35 + noise3(Math.cos(a) * 1.2 + cx, Math.sin(a) * 1.2 + cz, 5));
      h = smax(h, smin((rc - d) * tanR * 1.15, 1.7, 0.5), 0.35); });
    if (z > L - 9) h = smax(h, smin((z - (L - 5.5 - 2 * noise3(x * 0.1, 0, 9))) * tanR * 0.9, 2.2 + noise3(x * 0.07, 1, 3), 1) * sst0(6, 11, ax), 0.6);
    if (h <= 0) return 0;
    const k = Math.min(1, h / 0.5), ridge = Math.pow(1 - Math.abs(noise3(x * 1.3, 3.1, z * 0.42)), 3);
    const det = noise3(x * 0.45, 1.7, z * 0.45) * 0.2 + ridge * 0.09 + noise3(x * 0.3, 5.3, z * 2.3) * 0.06 + noise3(x * 2.6, 7.7, z * 2.6) * 0.025 + noise3(x * 7, 9.1, z * 7) * 0.008;
    return Math.max(0, h + det * k);
  };
  function sst0(a, b, v) { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); }
  // the floor, and beyond the gate more of it, running on into the haze
  { const g = new THREE.PlaneGeometry(2 * W + 30, L + 2, 340, 500); g.rotateX(-Math.PI / 2); g.translate(0, 0, L / 2);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, noise3(p.getX(i) * 0.25, 0, p.getZ(i) * 0.25) * 0.05 + sandH(p.getX(i), p.getZ(i)));
    g.computeVertexNormals(); bakeLight(g); const fl = new THREE.Mesh(g, M.floor); fl.receiveShadow = true; group.add(fl);
    const g2 = new THREE.PlaneGeometry(160, 90, 40, 24); g2.rotateX(-Math.PI / 2); g2.translate(0, 0.02, L + 45); bakeLight(g2); const f2 = new THREE.Mesh(g2, M.floor); f2.receiveShadow = true; group.add(f2); }

  // ---------------------------------------------------------------- the columns
  const COL_H = CEIL0 + SHAFT + 12, CH = 0.035, hexG = () => {
    // a hexagonal prism of black stone, cut dead flat on every face, the arrises sharp (a hair of chamfer on each, so the
    // edge can catch the light); no base, no capital: it stands straight out of the floor and goes up into the rock
    const ring = [];
    for (let k = 0; k < 4; k++) { const a0 = (k + 0.5) / 4 * Math.PI * 2, R0 = FHW * Math.SQRT2, c = new THREE.Vector2(Math.cos(a0), Math.sin(a0)).multiplyScalar(R0);
      const prev = new THREE.Vector2(Math.cos(a0 - Math.PI / 2), Math.sin(a0 - Math.PI / 2)).multiplyScalar(R0), next = new THREE.Vector2(Math.cos(a0 + Math.PI / 2), Math.sin(a0 + Math.PI / 2)).multiplyScalar(R0);
      ring.push(c.clone().lerp(prev, 0.012), c.clone().lerp(next, 0.012)); }
    const YS = [0, 3, 8, 16, 28, 42, COL_H], pos = [];
    for (let i = 0; i < ring.length; i++) { const p0 = ring[i], p1 = ring[(i + 1) % ring.length];
      for (let j = 0; j < YS.length - 1; j++) { const y0 = YS[j], y1 = YS[j + 1];
        pos.push(p0.x, y0, p0.y, p0.x, y1, p0.y, p1.x, y0, p1.y, p1.x, y0, p1.y, p0.x, y1, p0.y, p1.x, y1, p1.y); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g; };
  const colG = hexG(); colG.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(LIT.flat()), 2));
  const colMesh = inst(colG, M.mono, PILLARS.map(([x, z], i) => new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, PROT[i], 0)), new THREE.Vector3(PSC[i], 1, PSC[i])))); casters.push(colMesh);
  // ---------------------------------------------------------------- the roof: raw rock, a round hole round every column, the
  // hole a throat going up into the rock, the light coming down it
  const ceilY = (x, z) => CEIL0 + noise3(x * 0.05, 7.1, z * 0.05) * 3.5 + noise3(x * 0.18, 9.3, z * 0.18) * 0.9 + noise3(x * 0.7, 2.2, z * 0.7) * 0.2;
  { const X0 = -W - 14, X1 = W + 14, Z0 = -2, Z1 = L + 2, st = 0.55, nx = Math.round((X1 - X0) / st), nz = Math.round((Z1 - Z0) / st), pos = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      let x = X0 + (X1 - X0) * i / nx, z = Z0 + (Z1 - Z0) * j / nz, y = ceilY(x, z), best = 1e9, bc = null;
      for (const c of PILLARS) { if (c[1] > L) continue; const d = Math.hypot(x - c[0], z - c[1]); if (d < best) { best = d; bc = c; } }
      const dO = Math.hypot(x - OC.x, z - OC.z);
      if (dO < OC.r * 1.8 && dO - OC.r < best - RH) { // the hole over the leader: a narrow throat, the light straight down it
        if (dO < OC.r) { const a = dO > 1e-4 ? Math.atan2(z - OC.z, x - OC.x) : 0, rr = OC.r * (1 + noise3(Math.cos(a) * 2, 5, Math.sin(a) * 2) * 0.1), k = (OC.r - dO) / OC.r;
          x = OC.x + Math.cos(a) * rr; z = OC.z + Math.sin(a) * rr; y = ceilY(OC.x, OC.z) + Math.pow(k, 0.8) * SHAFT; }
        else y -= 0.8 * Math.exp(-(dO - OC.r) * 0.9);
      } else if (best < RH) { const a = best > 1e-4 ? Math.atan2(z - bc[1], x - bc[0]) : 0, rr = RH * (1 + noise3(Math.cos(a) * 2 + bc[0], 3, Math.sin(a) * 2 + bc[1]) * 0.08);
        // a round-arched vault rising into the rock round the column, narrowing to the opening the light comes through
        const k = (RH - best) / RH, rk = rr * (1 - 0.42 * k); x = bc[0] + Math.cos(a) * rk; z = bc[1] + Math.sin(a) * rk; y = ceilY(bc[0], bc[1]) + Math.sqrt(1 - (1 - k) * (1 - k)) * SHAFT; }
      else y -= 2.2 * Math.exp(-(best - RH) * 0.35); // the vault curving down between the arches
      pos.push(x, y, z);
    }
    const idx = []; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    bakeLight(g); const m = new THREE.Mesh(g, M.ceil); m.receiveShadow = true; group.add(m); }
  // up each throat, round the column, the open light itself
  { const ring = new THREE.RingGeometry(CR * 0.98, RH * 0.6, 48).rotateX(Math.PI / 2), lm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.95, 0.5), side: THREE.DoubleSide, fog: false });
    for (const [x, z] of PILLARS) { const m = new THREE.Mesh(ring, lm); m.position.set(x, ceilY(x, z) + SHAFT - 0.4, z); group.add(m); }
    const od = new THREE.Mesh(new THREE.CircleGeometry(OC.r * 1.05, 40).rotateX(Math.PI / 2), lm); od.position.set(OC.x, ceilY(OC.x, OC.z) + SHAFT - 0.4, OC.z); group.add(od); }
  // ---------------------------------------------------------------- dust: orange sand heaped at the foot of each column and against the
  // walls, broken rock fallen among it; the floor itself flat
  const DUNE0 = W - 1.5;
  const duneY = (x, z) => 0;
  // (the sand is part of the floor: see sandH)
  // the cavern's own rock, from four photographic scans of real stones (the boulder at 14k triangles for the great masses):
  // great masses of it standing out from the foot of the walls and piled round the passage at the far end, some high up as
  // outcrops; fallen blocks heaped below them, rubble scattered round the columns. Many sizes, every one turned and
  // squashed differently, so no two read alike
  {
    const R = rocks, lists = new Map(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const push = (set, lod, m, cast) => { const k = set + lod; if (!lists.has(k)) lists.set(k, { geo: R[set][lod], ms: [], cast: false }); const l = lists.get(k); l.ms.push(m); l.cast ||= cast; };
    const rockAt = (x, y, z, sz, set, lod, tilt, sy = 1, cast = false) => { e.set((rnd() - 0.5) * tilt, rnd() * 6.3, (rnd() - 0.5) * tilt); q.setFromEuler(e);
      const v = new THREE.Vector3(sz * (0.8 + rnd() * 0.4), sz * sy * (0.75 + rnd() * 0.5), sz * (0.8 + rnd() * 0.4));
      push(set, lod, new THREE.Matrix4().compose(new THREE.Vector3(x, y + sandH(x, z) - v.y * R[set].hn * 0.25, z), q, v), cast); };
    const pick = () => Math.floor(rnd() * R.length), small = s => s > 1.1 ? 'mid' : 'lo';
    for (let i = 0; i < 420; i++) { const sx = rnd() < 0.5 ? -1 : 1, sz = 0.06 + Math.pow(rnd(), 3) * 0.7; rockAt(sx * (W - 5.5 + Math.pow(rnd(), 1.5) * 6), 0, 1 + rnd() * (L - 2), sz, pick(), 'lo', 1.4); }
    for (const [x, z] of PILLARS) for (let i = 0; i < 22; i++) { const a = rnd() * 6.3, r = CR + 0.4 + Math.pow(rnd(), 1.6) * 3.5, sz = 0.12 + Math.pow(rnd(), 3) * 1.1; rockAt(x + Math.cos(a) * r, 0, z + Math.sin(a) * r, sz, pick(), small(sz), 1.4); }
    for (let i = 0; i < 150; i++) { const sx = rnd() < 0.5 ? -1 : 1, sz = 0.15 + Math.pow(rnd(), 2.5) * 1.5; rockAt(sx * (W - 3.5 + rnd() * 2.5), 0, 1 + rnd() * (L - 2), sz, pick(), small(sz), 1.2); }
    for (let i = 0; i < 40; i++) { const sx = rnd() < 0.5 ? -1 : 1, sz = 0.15 + Math.pow(rnd(), 2.5) * 1.3; rockAt(sx * (8 + rnd() * (W - 10)), 0, L - 4.5 + rnd() * 4, sz, pick(), small(sz), 1.2); }
    lists.forEach(({ geo, ms, cast }) => { const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(geo.index); const im = inst(bakeLightInst(g, ms), M.block, ms); if (cast) casters.push(im); });
  }
  const TIERS = { x0: DUNE0, z0: 3, z1: L - 3 }, GALLERIES = [], STATUES = [];

  // ---------------------------------------------------------------- the crossing: nothing raised, only the rings cut in the floor,
  // and the leader standing at their centre in the thin beam from the crown of the vault
  const altarTop = new THREE.Vector3(0, DAIS, AZ);
  // the dais: no work of hands, a low shelf of the bedrock left standing when the floor was cut down round it, its top worn
  // flat, its edge broken and irregular; and below it a wider, lower step of the same
  { const shelf = (r0, h, k) => { const g = new THREE.CylinderGeometry(r0, r0 * 1.08, h, 96, 3, false), p = g.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const a = Math.atan2(v.z, v.x), r = Math.hypot(v.x, v.z); if (r < 1e-3) { p.setY(i, v.y + h / 2); continue; }
        const top = v.y > h / 2 - 1e-3, rim = 1 + noise3(Math.cos(a) * 1.3 + k, Math.sin(a) * 1.3, k) * 0.22 + noise3(Math.cos(a) * 5 + k, Math.sin(a) * 5, k) * 0.05;
        const rr = r * rim; v.x = Math.cos(a) * rr; v.z = Math.sin(a) * rr * 0.86; // a little longer across the hall than down it
        if (!top) { v.y += noise3(v.x * 1.4, v.y * 3 + k, v.z * 1.4) * 0.03; v.x += noise3(v.x, v.y * 6, v.z + k) * 0.05; }
        else v.y -= Math.max(0, r / r0 - 0.8) * 0.06; // the top's edge worn down a little
        p.setXYZ(i, v.x, v.y + h / 2, v.z); }
      return flat(g); };
    add(bakeLight(shelf(2.2, DAIS, 3), new THREE.Matrix4().makeTranslation(0, 0, AZ + 0.15)), M.block, 0, 0, AZ + 0.15); add(bakeLight(shelf(3.2, DAIS * 0.42, 9), new THREE.Matrix4().makeTranslation(0, 0, AZ + 0.4)), M.block, 0, 0, AZ + 0.4); }
  const oculus = new THREE.SpotLight(0xfff1e0, 0, 90, 0.05, 0.8, 1.1); oculus.position.set(OC.x, ceilY(OC.x, OC.z) + SHAFT - 1, OC.z); oculus.target.position.set(0, 0, AZ); group.add(oculus, oculus.target);

  // ---------------------------------------------------------------- light
  // No daylight, no cold: an amber light comes down through openings in the vault and over the bays, as if from a furnace
  // sky, grazing the stones; from beyond the gate a deep amber glow, throwing the shadows of stones and crowd toward the door.
  const beams = [], scatter = [];
  const beam = (top, bot, r0, r1, tint, gain) => { beams.push({ top, bot, r0, r1, tint, gain }); };
  // down each throat, onto one side of its column: the light that grazes it, pools at its foot, catches the dust
  const bayL = [];
  PILLARS.forEach(([x, z], i) => { const th = LIT[i][0], ca = Math.cos(th), sa = Math.sin(th), cy = ceilY(x, z);
    const top = new THREE.Vector3(x + ca * (CR + 0.85), cy + 4, z + sa * (CR + 0.85)), bot = new THREE.Vector3(POOL[i].x, 0, POOL[i].y);
    beam(top, bot, 1.0, 1.55, new THREE.Color(1, 0.6, 0.34), { value: 1 });
    // (no real light here: twelve spotlights cost every lit surface in the hall, the crowd above all, ~200 ms a frame; the slivers
    // on the columns, the pools at their feet and the glow round the holes are painted by the stone shaders instead)
  });
  const gateP = new THREE.Vector3(0, 36, L - 4), gateT = new THREE.Vector3(0, 0, AZ - 16);
  const gate = new THREE.SpotLight(0xffa260, 0, 190, 0.5, 0.55, 1.0); gate.position.copy(gateP); gate.target.position.copy(gateT);
  gate.castShadow = true; gate.shadow.mapSize.set(2048, 2048); gate.shadow.bias = -0.0004; gate.shadow.normalBias = 0.04; gate.shadow.camera.near = 8; gate.shadow.camera.far = 180; gate.shadow.autoUpdate = false;
  group.add(gate, gate.target);
  // the dust in the shafts scatters a little of their light everywhere, so the pillars and arches loom out of the dark
  // (no point lights: every one costs the whole crowd's shading; the dust's scattered light is in the haze instead)
  const fill = new THREE.HemisphereLight(0x8a6a52, 0x2a1c12, 0); group.add(fill); // the red of the rock itself, faintly everywhere
  const oculusMat = { uniforms: { gainA: { value: 0 } } }; // how far open the shaft over the leader is
  beam(new THREE.Vector3(OC.x, ceilY(OC.x, OC.z) + SHAFT - 1, OC.z), new THREE.Vector3(0, DAIS, AZ), OC.r * 0.92, OC.r * 1.12, new THREE.Color(1, 0.8, 0.58), oculusMat.uniforms.gainA);
  // dust hanging in the beams: motes that catch the light, drifting slowly
  {
    const cnt = beams.map((b, k) => k === beams.length - 1 ? 3200 : 750), off = cnt.map((_, k) => cnt.slice(0, k).reduce((a, b) => a + b, 0)), n = cnt.reduce((a, b) => a + b, 0), pos = new Float32Array(n * 3), sd = new Float32Array(n);
    beams.forEach((b, k) => { const per = cnt[k]; for (let i = 0; i < per; i++) { const t = Math.pow(rnd(), 0.8), a = rnd() * 6.283, r = Math.sqrt(rnd()) * (b.r0 + (b.r1 - b.r0) * t) * 0.95;
      const c = b.top.clone().lerp(b.bot, t), ax = b.bot.clone().sub(b.top).normalize(), u = new THREE.Vector3(1, 0, 0).cross(ax).normalize(), w = ax.clone().cross(u);
      c.addScaledVector(u, Math.cos(a) * r).addScaledVector(w, Math.sin(a) * r); pos.set(c.toArray(), (off[k] + i) * 3); sd[off[k] + i] = rnd() + (k === beams.length - 1 ? 10 : 0); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    const motes = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, // (additive, leaving the frame's alpha: the leader's mark)
    uniforms: { time, ocu: oculusMat.uniforms.gainA },
      // each a flake of dust tumbling in the light: wandering slowly, settling, now and then turning a face to the light and
      // glinting; brightest looking up toward the light (it scatters forward); sub-pixel ones dimmed rather than flickering;
      // right at the lens, out of focus, soft discs
      vertexShader: `attribute float seed; uniform float time, ocu; varying float vB, vBk;
        void main(){ float s = fract(seed), s2 = fract(s * 7.31), s3 = fract(s * 13.7);
          vec3 p = position + vec3(sin(time * .13 + s * 40.) * .3 + sin(time * .47 + s * 90.) * .06, sin(time * .09 + s * 70.) * .35 - mod(time * .025 + s * 3., 1.) * .4, cos(time * .11 + s * 20.) * .3 + cos(time * .53 + s * 60.) * .06);
          vec4 wp = modelMatrix * vec4(p, 1.), mv = viewMatrix * wp; float d = -mv.z; vec3 v = normalize(wp.xyz - cameraPosition);
          float glint = pow(.5 + .5 * sin(time * (1.1 + s2 * 2.2) + s * 60.), 6.), fwd = .35 + 2.2 * pow(max(v.y, 0.), 2.);
          float px = (s3 < .08 ? 24. : 12.) / max(d, .1);
          float bk = step(.82, s2); vBk = smoothstep(1.7, 1., d) * bk; // (only a few become discs; the rest just fade at the lens)
          float size = mix(max(px, 1.), clamp(26. / d, 6., 20.), vBk);
          vB = (.25 + 1.6 * glint) * fwd * (seed > 9. ? ocu : 1.) * smoothstep(70., 20., d) * mix(min(1., px * px), .07, vBk) * smoothstep(.3, .6, d) * mix(smoothstep(.9, 1.7, d), 1., bk);
          gl_PointSize = size; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vB, vBk; void main(){ vec2 c = gl_PointCoord - .5; float r = length(c);
        float a = mix(smoothstep(.5, .05, r), smoothstep(.5, .43, r) * (.7 + .3 * smoothstep(.2, .45, r)), vBk);
        gl_FragColor = vec4(vec3(1., .93, .8) * a * vB * .32, 1.); }` }));
    motes.frustumCulled = false; group.add(motes);
  }
  // ---------------------------------------------------------------- volumetric light, ray-marched
  // A full-screen pass at half resolution reads the scene's depth. For each pixel it intersects the view ray with each
  // shaft's cylinder and marches only the stretch inside it (clipped to the first surface), gathering dust density weighted
  // by a forward-scattering phase. Then it marches the whole ray once more through the cone of light from the gate, looking
  // each step up in that light's shadow map: the light comes down the hall in rays, cut by every pillar and every one of
  // the crowd. Out: the light gathered, and in alpha the distance to the surface (for a depth-aware upsample).
  const NB = beams.length;
  const volMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { tDepth: { value: null }, projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, hallInv: { value: new THREE.Matrix4() }, hallM: { value: new THREE.Matrix4() },
      camL: { value: new THREE.Vector3() }, time, strength: { value: 0.05 * HP_('hvol', 0.3) },
      tShadow: { value: null }, shadowM: { value: new THREE.Matrix4() }, shOn: { value: 0 },
      gP: { value: gateP.clone() }, gD: { value: gateT.clone().sub(gateP).normalize() }, gCos: { value: new THREE.Vector2(Math.cos(0.5), Math.cos(0.5 * 0.45)) }, gK: { value: 0 }, gC: { value: new THREE.Color(0.95, 0.46, 0.22) },
      bT: { value: beams.map(b => new THREE.Vector4(b.top.x, b.top.y, b.top.z, b.top.distanceTo(b.bot))) },
      bD: { value: beams.map(b => { const d = b.bot.clone().sub(b.top).normalize(); return new THREE.Vector4(d.x, d.y, d.z, b.r0); }) },
      bR: { value: beams.map(b => new THREE.Vector2(b.r1, 1)) }, bC: { value: beams.map(b => b.tint) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `#include <packing>
      uniform sampler2D tDepth, tShadow; uniform mat4 projInv, camWorld, hallInv, hallM, shadowM; uniform vec3 camL, gP, gD, gC; uniform vec2 gCos; uniform float time, strength, gK, shOn;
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
          float dt = (t1 - t0) / 8., s = 0.;
          for (int k = 0; k < 8; k++) {
            vec3 p = o + rd * (t0 + (float(k) + jit) * dt), q = p - T; float ax = dot(q, D), f = ax / len;
            vec3 rad = q - D * ax; float r = length(rad), ang = atan(dot(rad, U), dot(rad, W2));
            // a ragged soft edge, wandering along the shaft and slowly in time
            float en = vn3(vec3(cos(ang) * 2.2, sin(ang) * 2.2, ax * .04 + float(i) * 7. + time * .02));
            float R = mix(r0, r1, f) * (1. + .5 * (en - .5));
            float inb = smoothstep(R, R * .3, r);
            // fainter rays through it where the rim of the hole and the column cut the light
            float streak = .45 + 1.1 * en;
            // the dust in it: slow billows and finer wisps, drifting down and across
            vec3 pw = p * .2 + vec3(time * .015, time * .04, time * .01);
            float bill = vn3(pw), wisp = vn3(p * vec3(.8, .22, .8) + vec3(0., time * .1, 0.) + bill * 2.5);
            float dust = .15 + 1.6 * bill * bill + .7 * smoothstep(.5, .85, wisp);
            // brightest near the hole, spreading and fading toward the floor, and a glow where it lands
            float att = mix(1.35, .4, f) + 1.3 * exp(-(len - ax) / 1.1);
            s += inb * streak * dust * att * smoothstep(0., .04, f) * smoothstep(.5, 2.4, t0 + (float(k) + jit) * dt); // (the air right at the lens adds nothing)
          }
          float ct = dot(rd, -D), g2 = .3, ph = (1. - g2 * g2) / pow(max(1. + g2 * g2 - 2. * g2 * ct, .05), 1.5) * .6 + .25;
          acc += bC[i] * s * dt * g * ph;
        }
        acc *= strength;
        if (gK > 0.) { // the light from the gate, in rays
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
  // ---------------------------------------------------------------- the baked light
  // Gathered once at load for every vertex of the static rock (walls, vault, floor, sand, stones), in the hall's frame:
  //  - the openings: daylight down through the ring between each column and its arch, nearly vertical, leaning a touch
  //    toward the column's lit face; soft-edged (the sky is broad), and shadowed by the column itself where it passes it
  //  - the sky seen through each arch: a soft glow on the vault and the walls round the opening
  //  - the light thrown back up off the pool where each shaft lands (one bounce, warm with the rock's colour)
  //  - the warm glow deep in the far arch
  //  - a dim warm fill for all the further bounces, darkened in the hollows, at the foot of the columns and of the walls
  // Out: aE (irradiance, rgb) and aL (where the direct light comes from, its length the direct share): the fragment shader
  // multiplies the rock's colour by it and lets the fine relief answer aL. The same solution lights the crowd (probe()).
  const bakeT0 = performance.now();
  const sst = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const SR = [];
  PILLARS.forEach(([x, z], i) => { if (z > L) return; const lx = Math.cos(LIT[i][0]), lz = Math.sin(LIT[i][0]), t = 0.025, dl = Math.hypot(t, 1);
    SR.push({ x, z, y: ceilY(x, z) + SHAFT, ym: ceilY(x, z), r0: FHW * PSC[i] * 1.02, r1: RH * 0.58, dx: -lx * t / dl, dy: -1 / dl, dz: -lz * t / dl, I: 1, col: i }); });
  { const dl = Math.hypot(0.03, 1); SR.push({ x: OC.x, z: OC.z, y: ceilY(OC.x, OC.z) + SHAFT, ym: ceilY(OC.x, OC.z), r0: 0, r1: OC.r, dx: 0, dy: -1 / dl, dz: -0.03 / dl, I: 1.1, col: -1 }); }
  for (const s of SR) { const t0 = s.y / -s.dy; s.bx = s.x + s.dx * t0; s.bz = s.z + s.dz * t0; s.A = Math.PI * (s.r1 * s.r1 - s.r0 * s.r0); }
  const COLS = PILLARS.map(([x, z], i) => [x, z, FHW * PSC[i]]);
  const segBox = (ax, az, bx, bz, c) => { let t0 = 0, t1 = 1; const dx = bx - ax, dz = bz - az;
    for (const [o, d, lo, hi] of [[ax, dx, c[0] - c[2], c[0] + c[2]], [az, dz, c[1] - c[2], c[1] + c[2]]]) {
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return false; continue; } let ta = (lo - o) / d, tb = (hi - o) / d; if (ta > tb) [ta, tb] = [tb, ta]; t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) return false; }
    return true; };
  const BEAM = 1.25 * HP_('hbeamk', 1), SKY = 20 * HP_('hsky', 1), BOUNCE = 2 * HP_('hbounce2', 1), AMB = 0.12 * HP_('hamb2', 1), GLW = 1.4 * GLOWK;
  const bakeAt = (px, py, pz, nx, ny, nz, cav, wall, out, o) => {
    const probe = nx === null; let r = 0, g = 0, b = 0, lx = 0, ly = 0, lz = 0, dir = 0;
    const add = (e, cr, cg, cb, ux, uy, uz) => { r += e * cr; g += e * cg; b += e * cb; lx += ux * e; ly += uy * e; lz += uz * e; dir += e; };
    for (const s of SR) {
      const dyTop = s.y - py, hx = px - s.x, hz = pz - s.z;
      if (dyTop > 0 && hx * hx + hz * hz < 80) { const t = dyTop / -s.dy, qx = px - s.dx * t, qz = pz - s.dz * t, rho = Math.hypot(qx - s.x, qz - s.z), w = 0.18 + 0.014 * t;
        if (rho < s.r1 + w) { let vis = sst(s.r1 + w, s.r1 - w, rho) * (s.r0 > 0 ? sst(s.r0 - w, s.r0 + w, rho) : 1);
          if (vis > 0 && s.col >= 0 && segBox(px, pz, qx, qz, COLS[s.col])) vis = 0;
          if (vis > 0) { const c = probe ? 1 : Math.max(0, -(nx * s.dx + ny * s.dy + nz * s.dz)); add(BEAM * s.I * vis * c, 1, 0.8, 0.6, -s.dx, -s.dy, -s.dz); } } }
      const vx = px - s.x, vy = py - s.y, vz = pz - s.z, d2 = vx * vx + vy * vy + vz * vz;
      if (vy < -0.5 && d2 < 4000) { const d = Math.sqrt(d2), cs = -vy / d, cp = probe ? 1 : Math.max(0, -(nx * vx + ny * vy + nz * vz) / d);
        if (cp > 0) { const hor = Math.hypot(vx, vz) * (s.y - s.ym) / (s.y - py), vis = sst(RH * 1.1, RH * 0.7, hor);
          if (vis > 0) add(SKY * s.I * s.A * cs * cp * vis / (Math.PI * d2 + s.A), 1, 0.74, 0.52, -vx / d, -vy / d, -vz / d); } }
      const ux = px - s.bx, uy = py, uz = pz - s.bz, e2 = ux * ux + uy * uy + uz * uz;
      if (e2 < 1200 && uy > -0.05) { const d = Math.sqrt(e2) + 1e-3, cb = Math.max(0.05, uy / d), cp = probe ? 1 : Math.max(0, -(nx * ux + ny * uy + nz * uz) / d) + (ny > 0.9 ? 0.15 : 0);
        add(BOUNCE * s.I * s.A * cb * cp / (Math.PI * (e2 + s.r1 * s.r1 * 2.5)), 1, 0.6, 0.38, -ux / d, -uy / d, -uz / d); }
    }
    { const vx = GLOWP.x - px, vy = GLOWP.y - py, vz = GLOWP.z - pz, d2 = vx * vx + vy * vy + vz * vz, d = Math.sqrt(d2), cp = probe ? 1 : Math.max(0, (nx * vx + ny * vy + nz * vz) / d);
      add(GLW * (0.25 + 0.75 * cp) / (1 + d2 / 40), 1, 0.55, 0.3, vx / d, vy / d, vz / d); }
    // occlusion: the hollows, the foot of every column, the foot of the walls
    let ao = 1 - 0.75 * Math.max(0, cav || 0);
    for (const c of COLS) { const ex = Math.max(Math.abs(px - c[0]) - c[2], 0), ez = Math.max(Math.abs(pz - c[1]) - c[2], 0), dd = Math.hypot(ex, ez); if (dd < 3.5 && py < 6) ao *= 1 - 0.5 * Math.exp(-dd / 0.7) * Math.exp(-Math.max(py, 0) / 1.8); }
    if (wall) ao *= 0.5 + 0.5 * sst(0, 3, py); else if (!probe && ny > 0.9 && py < 0.5) ao *= 1 - 0.35 * sst(W - 7, W - 1, Math.abs(px));
    const dirE = dir; r *= Math.sqrt(ao); g *= Math.sqrt(ao); b *= Math.sqrt(ao);
    const amb = AMB * ao * (probe ? 1 : 0.6 + 0.4 * Math.max(0, ny)); r += amb * 0.95; g += amb * 0.72; b += amb * 0.52;
    const ll = Math.hypot(lx, ly, lz) || 1, share = dirE / (dirE + amb * 3 + 1e-4);
    out[o] = r; out[o + 1] = g; out[o + 2] = b; return [lx / ll * share, ly / ll * share, lz / ll * share, dirE];
  };
  let nBaked = 0;
  for (const e of BAKE) {
    const g = e.g, p = g.attributes.position, nr = g.attributes.normal, cv = g.attributes.cav, v = new THREE.Vector3(), nn = new THREE.Vector3(), nm = e.m ? new THREE.Matrix3().getNormalMatrix(e.m) : null;
    if (e.mats) { const n = e.mats.length, E = new Float32Array(n * 3), Ld = new Float32Array(n * 3);
      e.mats.forEach((m, i) => { v.setFromMatrixPosition(m); const sy = new THREE.Vector3().setFromMatrixColumn(m, 1).length(); const l = bakeAt(v.x, v.y + sy * 0.3, v.z, 0, 1, 0, 0, false, E, i * 3); Ld.set(l.slice(0, 3), i * 3); });
      g.setAttribute('aE', new THREE.InstancedBufferAttribute(E, 3)); g.setAttribute('aL', new THREE.InstancedBufferAttribute(Ld, 3)); nBaked += n; continue; }
    const n = p.count, E = new Float32Array(n * 3), Ld = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, i); nn.fromBufferAttribute(nr, i); if (e.m) { v.applyMatrix4(e.m); nn.applyMatrix3(nm).normalize(); }
      const l = bakeAt(v.x, v.y, v.z, nn.x, nn.y, nn.z, cv ? cv.getX(i) : 0, e.wall, E, i * 3); Ld[i * 3] = l[0]; Ld[i * 3 + 1] = l[1]; Ld[i * 3 + 2] = l[2]; }
    g.setAttribute('aE', new THREE.BufferAttribute(E, 3)); g.setAttribute('aL', new THREE.BufferAttribute(Ld, 3)); nBaked += n;
    if (e.parts) for (const { part, off, n: pn } of e.parts) { part.setAttribute('aE', new THREE.BufferAttribute(E.slice(off * 3, (off + pn) * 3), 3)); part.setAttribute('aL', new THREE.BufferAttribute(Ld.slice(off * 3, (off + pn) * 3), 3)); }
  }
  console.log(`hall: light baked for ${nBaked} vertices in ${Math.round(performance.now() - bakeT0)} ms`);
  // the crowd's light from the same solution, at a point (hall frame): direction (world) times strength, and strength
  const probeBuf = new Float32Array(3);
  const probe = (x, y, z) => { const l = bakeAt(x, y, z, null, null, null, 0, false, probeBuf, 0), w = probeBuf[0] * 0.3 + probeBuf[1] * 0.5 + probeBuf[2] * 0.2;
    const d = new THREE.Vector3(l[0], l[1], l[2]).applyQuaternion(group.quaternion); if (d.lengthSq() < 1e-8) d.set(0, 1, 0); return [d.x, d.y, d.z, w]; };
  group.updateMatrixWorld(true);
  const toW = v => v.clone().applyMatrix4(group.matrixWorld);
  vol.gateW.copy(toW(GLOWP)); glowW.value.copy(vol.gateW);
  function update(t, reveal) {
    time.value = t;
    const on = Math.min(1, Math.max(0, (t - reveal + 3) / 4));
    glow.value = 0.6 + 0.4 * on;
    // the beam on the leader opens as the drone comes in, as if something above had turned to let the light through
    const oc = Math.min(1, Math.max(0, (t - reveal + 6) / 5)); const ocE = oc * oc * (3 - 2 * oc);
    oculus.intensity = HP_('hocu', 300) * ocE; for (const l of scatter) l.intensity = HALL_SCAT; fill.intensity = HP_('hfill', 0.3); oculusMat.uniforms.gainA.value = HP_('hbeam', 2.6) * ocE;
    gate.intensity = HALL_GATE; volMat.uniforms.gK.value = 0.0022 * HALL_GK; for (const l of bayL) l.intensity = HALL_BAY; monoK.value = HALL_MONO;
  }
  return { probe, ocuGain: oculusMat.uniforms.gainA, pools: POOL.map(q => toW(new THREE.Vector3(q.x, 0, q.y))), group, vol, statueMat: M.statue, W, L, AZ, PILLARS, PILLAR_R: CR + 1.0, TIERS, GALLERIES, casters, altarTop: toW(altarTop),
    statues: STATUES, duneY, quat: group.quaternion.clone(), toW, update };
}

