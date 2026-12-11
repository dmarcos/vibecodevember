// The hall at the end of the burrow: a nave cut out of the rock, 52 m wide and 112 m long, its walls rising 42 m to a vault
// whose crown is lost 64 m up. Four rows of square pillars, thirty-six metres tall, carved in courses and bands, corbel out
// at the top into pointed arches that cross the nave and run down the aisles; one row is left out at the crossing, where
// the leader stands inside rings cut in the floor, in a thin cold beam from the crown. Behind him, filling the hall to the
// far end, his people. In the side walls deep niches hold statues of them fifteen metres tall; at the far end two colossi
// flank a gate, and through it comes a cold light from somewhere deeper, throwing the shadows of pillars and crowd down the
// hall. Warm shafts of daylight slant down from slots high in the east wall through the dust. The rest is darkness.
// Local frame: x across (-W..W), y up from the floor, z from the entrance wall (0) to the back wall (L).
export function createHall({ THREE, noise3, GLSL_NOISE, T, origin, dir, floorY, openingY }) {
  const W = 26, L = 112, HW = 42, HV = 64, AZ = 40;
  const group = new THREE.Group();
  const f = dir.clone().setY(0).normalize();
  group.position.set(origin.x, floorY, origin.z);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), f);
  const glow = { value: 0 }, time = { value: 0 };

  // ---------------------------------------------------------------- materials
  // stone sampled from the rock scans in world space (triplanar), greyed, with carving cut into it per kind
  const stone = (kind, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: opts.side ?? THREE.FrontSide });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { tRock: { value: T.rock_wall_10.d }, tRockN: { value: T.rock_wall_10.n }, tSlab: { value: T.gray_rocks.d }, tSlabN: { value: T.gray_rocks.n }, glow, time,
        tFlag: { value: T.large_sandstone_blocks_01.d }, tFlagN: { value: T.large_sandstone_blocks_01.n }, tFlagA: { value: T.large_sandstone_blocks_01.a } });
      const CAV = ['column', 'ashlar', 'mpillar'].includes(kind);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP, vWN, vLP, vLN;' + (CAV ? '\nattribute float cav; varying float vCav;' : ''))
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          { mat4 im = mat4(1.);
            #ifdef USE_INSTANCING
            im = instanceMatrix;
            #endif
            vWP = (modelMatrix * im * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix) * mat3(im) * objectNormal); }
          vLP = position; vLN = objectNormal;` + (CAV ? ' vCav = cav;' : ''));
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          varying vec3 vWP, vWN, vLP, vLN; ${CAV ? 'varying float vCav;' : ''} uniform sampler2D tRock, tRockN, tSlab, tSlabN, tFlag, tFlagN, tFlagA; uniform float glow, time;
          ${GLSL_NOISE}
          vec3 gN; float gRough = .9, gEm = 0.;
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
            ${['floor', 'ashlar', 'parapet'].includes(kind) ? `
            vec4 r = vec4(.5); vec3 c = vec3(.3), nn = n; // these sample their own stone below` : `
            vec4 r = tri(tRock, p * sc, w), r2 = tri(tRock, p * sc * .23 + 3.1, w);
            vec3 c = grey(mix(r.rgb, r2.rgb, .4), .5) * (.36 + .42 * r.a);
            vec3 nn = triN(tRockN, p * sc, n, w);`}
            // soot and age: darker up high and in streaks, as if smoke had risen here for a very long time
            c *= 1. - .3 * smoothstep(.5, .8, fbm3(vec3(vWP.x * .3, vWP.y * .05, vWP.z * .3)));
            ${kind === 'wall' ? `
            // hewn in courses: parallel tool marks, each course offset
            float course = floor(vLP.y / .7), stroke = fract((vLP.z + vLP.x) * 2.6 + course * .37 + vn3(vec3(vLP.xz * .6, course)) * 1.6);
            float mark = smoothstep(.0, .12, stroke) * smoothstep(1., .55, stroke);
            // dressed stone below the great cornice; above it the vault was never finished: raw, broken rock
            float carved = 1. - smoothstep(${HW - 0.5}, ${HW + 1.5}, vLP.y);
            c *= mix(.62 + .25 * fbm3(vLP * .9), .84 + .2 * mark, carved); c *= mix(.6, 1., smoothstep(0., 1.5, vLP.y));
            nn = normalize(nn + vec3(0., (mark - .5) * .3 * carved, 0.));
            // a frieze of glyphs runs round the hall under the cornice, in four registers
            float hz = abs(vLN.x) > abs(vLN.z) ? vLP.z : vLP.x, fy = (vLP.y - ${(HW - 6.8).toFixed(1)}) / 5.2;
            if (fy > 0. && fy < 1.) {
              vec2 g = vec2(hz / 1.3, fy * 4.), id = floor(g), fq = fract(g);
              vec2 sid = floor(fq * vec2(3., 4.)), sf = fract(fq * vec2(3., 4.));
              float hv = h13(vec3(id, sid.x + sid.y * 3. + 1.)), on = step(.42, h13(vec3(id * 1.7, sid.x * 5. + sid.y)));
              float inside = step(.1, fq.x) * step(fq.x, .9) * step(.1, fq.y) * step(fq.y, .9);
              float groove = on * inside * (hv > .5 ? smoothstep(.22, .1, abs(sf.x - .5)) : smoothstep(.2, .08, abs(sf.y - .5)));
              groove = max(groove, smoothstep(.03, .0, min(fq.y, 1. - fq.y)) * .8);
              c *= 1. - groove * .6; gRough = 1.;
              nn = normalize(nn + vec3(0., (hv - .5) * groove * .5, 0.));
            }` : ''}
            ${kind === 'floor' ? `
            // the floor: great ashlar slabs, from a photographic scan of weathered limestone blocks (Poly Haven), laid at
            // twice the scan's size so each slab is a metre and a half. Greyed to the hall's stone; its own occlusion in
            // the joints and pits; sand settled into every low place and drifted against the walls; a path worn smooth up
            // the middle; large slow stains so the repeat of the scan is not seen.
            vec2 P = vLP.xz, ap = P - vec2(0., ${AZ.toFixed(1)}); float ar = length(ap), aa = atan(ap.y, ap.x);
            vec2 fuv = P / 6. + vec2(.37, .11);
            vec4 fd = texture2D(tFlag, fuv); vec3 fa = texture2D(tFlagA, fuv).rgb, fnm = unpackN(texture2D(tFlagN, fuv));
            float hgt0 = fd.a;
            vec3 st = grey(fd.rgb, .6) * .42 * mix(1., fa.r, .85);
            vec3 st2 = grey(texture2D(tFlag, P / 23. + .5).rgb, .8);
            st *= (.75 + .45 * fbm3(vec3(P * .09, 6.))) * mix(vec3(1.), st2 * 1.6, .3);
            st = st / (1. + st * 1.6); // the palest blocks compressed: no slab glares under the lamps
            st = mix(st, st * vec3(1.08, .98, .86), smoothstep(.5, .75, fbm3(vec3(P * .13, 9.))) * .5); // iron stain
            float worn = smoothstep(4.5, 1., abs(P.x)) * step(9.5, ar);
            vec3 sand = vec3(.34, .28, .22) * (.8 + .35 * vn3(vec3(P * 5., 1.)) + .15 * vn3(vec3(P * 40., 2.)));
            float low = smoothstep(.42, .12, hgt0) * smoothstep(.3, .65, vn3(vec3(P * 1.3, 8.)) + .15);
            float drift = clamp(smoothstep(.5, .78, fbm3(vec3(P * .2, 12.))) * .55 + smoothstep(${(W - 4).toFixed(1)}, ${(W - 0.6).toFixed(1)}, abs(P.x)) * .8, 0., 1.)
              * smoothstep(.25, .6, vn3(vec3(P * 3., 5.)) + .2);
            c = mix(st, sand * .8, low * .75);
            c = mix(c, sand, drift * .75 * (1. - worn * .6));
            float sm = 1. - max(drift, low * .6);
            nn = normalize(vec3(fnm.x * 1.3 * sm, 1., fnm.y * 1.3 * sm));
            gRough = mix(mix(.74 + .22 * fa.g, .66, worn), .98, max(low, drift));
            // rings cut round the place where the leader stands, spokes between the inner two, two channels from the door
            float rings = smoothstep(.05, .02, abs(ar - 3.)) + smoothstep(.04, .018, abs(ar - 3.7)) + smoothstep(.04, .018, abs(ar - 5.2));
            float spokes = step(3., ar) * step(ar, 3.7) * smoothstep(.05, .02, abs(fract(aa / 6.2831853 * 36.) - .5) * ar * .17);
            float lane = step(P.y, ${(AZ - 5.2).toFixed(1)}) * smoothstep(.05, .02, abs(abs(P.x) - 2.));
            float inl = clamp(rings + spokes + lane, 0., 1.) * (1. - drift * .7);
            c = mix(c, vec3(.03, .03, .035), inl * .8); gRough = mix(gRough, .45, inl);
            gEm = smoothstep(.03, .0, abs(ar - 3.)) * glow * (.45 + .55 * sin(time * .6 - aa * 2.)) * .2;` : ''}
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
            ${['wall', 'pillar', 'rib', 'block', 'statue', 'obelisk', 'column', 'parapet', 'ashlar', 'mpillar'].includes(kind) ? `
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
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(.45, .62, 1.) * gEm * .3;');
    };
    m.customProgramCacheKey = () => 'hall3-' + kind + (opts.slope ?? '') + (opts.glyphGlow ? 'g' : '');
    return m;
  };
  const M = { statue: stone('statue', { scale: '1. / 1.6' }), wall: stone('wall', { side: THREE.DoubleSide }), floor: stone('floor'), pillar: stone('pillar', { scale: '1. / 1.8' }),
    rib: stone('rib', { scale: '1. / 1.8' }), block: stone('block', { scale: '1. / 1.8' }), mpillar: stone('mpillar', { scale: '1. / 2.2' }) };
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const flat = g => { const n = g.toNonIndexed(); n.computeVertexNormals(); return n; };
  const add = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; group.add(m); return m; };
  const casters = []; // what throws shadows in the light from the gate (its shadow map is drawn once)
  const inst = (geo, mat, mats) => { const im = new THREE.InstancedMesh(geo, mat, mats.length); mats.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = false; im.receiveShadow = true; im.computeBoundingSphere(); group.add(im); return im; };
  const mat4 = (x, y, z, ry = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(s, s, s));

  // ---------------------------------------------------------------- the plan
  // four rows of great square pillars, ten metres apart down the hall, with one row left out at the crossing where the
  // leader stands; niches in the side walls between them; the gate at the far end
  const PX = [-19, -8.5, 8.5, 19], PZ = [10, 20, 30, 50, 60, 70, 80, 90, 100];
  const PILLARS = []; for (const z of PZ) for (const x of PX) PILLARS.push([x, z]);
  const NICHES = [15, 25, 55, 75, 95];
  const GATE = { hw: 7, spring: 20, R: 11.9 }; // the gate: a pointed arch, 14 m wide, its crown 31 m up
  const inGate = (x, y) => { if (y < GATE.spring) return Math.abs(x) < GATE.hw; const cx = GATE.hw - GATE.R; return Math.hypot(Math.abs(x) - cx, y - GATE.spring) < GATE.R; };

  // ---------------------------------------------------------------- the shell: walls and vault, hewn
  const rough = (x, y, z) => {
    const lo = noise3(x * 0.15, y * 0.15, z * 0.15), mid = noise3(x * 0.6, y * 0.6, z * 0.6), hi = noise3(x * 2.4, y * 2.4, z * 2.4);
    const raw = Math.min(1, Math.max(0, (y - HW + 0.5) / 3));
    const crag = lo * 1.8 + Math.abs(mid) * 1.1 + Math.abs(noise3(x * 1.3, y * 1.3, z * 1.3)) * 0.6 + hi * 0.12;
    return (lo * 0.2 + mid * 0.05 + hi * 0.02) * (1 - raw) + (crag + 0.6) * raw;
  };
  const nicheDepth = (x, y, z) => { // deep arched niches cut into the side walls
    let d = 0; for (const nz of NICHES) { const dz = Math.abs(z - nz); const archTop = 18 + Math.sqrt(Math.max(0, 16 - dz * dz)) * 1.6;
      if (dz < 3.9 && y < archTop) d = Math.max(d, 3.6 * Math.min(1, (3.9 - dz) * 3) * Math.min(1, (archTop - y) * 2)); }
    return d;
  };
  {
    const prof = [];
    for (let i = 0; i <= 130; i++) prof.push([-W, HW * i / 130]);
    for (let i = 1; i < 90; i++) { const th = Math.PI * i / 90; prof.push([-W * Math.cos(th), HW + (HV - HW) * Math.sin(th)]); }
    for (let i = 130; i >= 0; i--) prof.push([W, HW * i / 130]);
    const NZ = 420, P = prof.length, pos = new Float32Array(P * (NZ + 1) * 3);
    for (let k = 0; k <= NZ; k++) for (let i = 0; i < P; i++) {
      const z = L * k / NZ, [x, y] = prof[i];
      const cx = x, cy = y - HW * 0.5, l = Math.hypot(cx, cy) || 1, d = 0.2 + rough(x, y, z) + (Math.abs(x) >= W - 1e-3 ? nicheDepth(x, y, z) : 0);
      pos.set([x + cx / l * d, y + Math.max(0, cy / l) * d * 0.6, z], (k * P + i) * 3);
    }
    const idx = []; for (let k = 0; k < NZ; k++) for (let i = 0; i < P - 1; i++) { const a = k * P + i, b = a + P; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const shell = new THREE.Mesh(g, M.wall); shell.receiveShadow = true; group.add(shell);
  }
  const topAt = x => Math.abs(x) >= W ? HW : HW + (HV - HW) * Math.sin(Math.acos(Math.max(-1, Math.min(1, -x / W))));
  for (const [z0, sgn] of [[0, 1], [L, -1]]) {
    const NX = 180, NY = 240, pos = [], keep = [];
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const x = -W + 2 * W * i / NX, y = topAt(x) * j / NY;
      pos.push(x, y, z0 - sgn * (0.2 + rough(x, y, z0 + 50)));
      keep.push(sgn > 0 ? !(Math.abs(x) < 1.55 && y < openingY + 1.6) : !inGate(x, y));
    }
    const idx = [];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + NX + 1;
      if (!(keep[a] && keep[a + 1] && keep[b] && keep[b + 1])) continue;
      if (sgn > 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, M.wall); m.receiveShadow = true; group.add(m); if (sgn < 0) casters.push(m);
  }
  // the door the burrow comes through: a tall cut portal, deep jambs and a heavy lintel
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(1.2, openingY + 2.4, 1.6), M.block, sx * 2.15, (openingY + 2.4) / 2, 0.5);
  add(new THREE.BoxGeometry(5.6, 1.3, 1.8), M.block, 0, openingY + 2.9, 0.5);
  // the floor, and beyond the gate more of it, running on into the haze
  { const g = new THREE.PlaneGeometry(2 * W + 2, L + 2, 170, 340); g.rotateX(-Math.PI / 2); g.translate(0, 0, L / 2);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, noise3(p.getX(i) * 0.25, 0, p.getZ(i) * 0.25) * 0.05);
    g.computeVertexNormals(); const fl = new THREE.Mesh(g, M.floor); fl.receiveShadow = true; group.add(fl);
    const g2 = new THREE.PlaneGeometry(160, 90, 40, 24); g2.rotateX(-Math.PI / 2); g2.translate(0, 0.02, L + 45); const f2 = new THREE.Mesh(g2, M.floor); f2.receiveShadow = true; group.add(f2); }

  // ---------------------------------------------------------------- the great pillars
  // Square, three and a half metres thick and thirty-six tall, their arrises cut back: a stepped plinth whose die carries a
  // register of glyphs on each face; the shaft, a broad channel up the middle of each face, girdled twice by carved bands
  // and laid in courses whose joints show; at the top a capital corbelled out in four steps to carry the arches. Its
  // surface eaten by time, chipped along the arrises; the hollows baked into a cavity term the shader darkens.
  const hh = (a, b, c) => { const h = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return h - Math.floor(h); };
  const glyphJS = (gx, gy) => { const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
    if (fx < 0.1 || fx > 0.9 || fy < 0.1 || fy > 0.9) return 0;
    const sx = Math.floor(fx * 3), sy = Math.floor(fy * 4), ux = fx * 3 - sx, uy = fy * 4 - sy;
    if (hh(ix * 1.7, iy * 1.7, sx * 5 + sy) < 0.42) return 0;
    const sm = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    return hh(ix, iy, sx + sy * 3 + 1) > 0.5 ? sm(0.24, 0.1, Math.abs(ux - 0.5)) : sm(0.22, 0.08, Math.abs(uy - 0.5)); };
  const torus = (y, c, h, a) => { const u = (y - c) / h; return Math.abs(u) < 1 ? a * Math.sqrt(1 - u * u) : 0; };
  const CT = 36, SH0 = 3.3, SH1 = 29, BANDS = [[11.6, 12.5], [20.2, 21.1]], COURSE = 1.42;
  const sq = a => { const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return Math.pow(Math.pow(c, 7) + Math.pow(s, 7), -1 / 7); };
  let cav = 0;
  const pilR = (a, y, seed) => {
    const base = sq(a), c = Math.cos(a), s = Math.sin(a), xFace = Math.abs(c) > Math.abs(s);
    const t = (xFace ? s : c) * base, face = xFace ? (c > 0 ? 0 : 2) : (s > 0 ? 1 : 3);
    const edge = Math.max(0, (Math.abs(t) - 0.78) / 0.22);
    let hs; cav = 0;
    if (y < 0.55) hs = 2.9 - torus(y, 0.55, 0.06, 0.05);
    else if (y < 1.1) hs = 2.65 + torus(y, 0.83, 0.2, 0.06);
    else if (y < 2.6) { hs = 2.42; // the die, a register of glyphs on each face
      if (y > 1.3 && y < 2.4 && Math.abs(t) < 0.86) { const gv = glyphJS((t + 1) * 6 + face * 13, (y - 1.3) / 1.1 * 2); hs -= gv * 0.06; cav += gv; }
      cav += torus(y, 1.12, 0.06, 1) * 0.7; }
    else if (y < SH0) { const u = (y - 2.6) / (SH0 - 2.6); hs = 2.42 - 0.57 * Math.pow(u, 0.7) + torus(y, 2.72, 0.12, 0.08) + torus(y, 3.1, 0.1, 0.05); cav += torus(y, 2.9, 0.1, 1) * 0.6; }
    else if (y < SH1) {
      const v = (y - SH0) / (SH1 - SH0); hs = 1.85 - 0.07 * v;
      const q = t / 0.27; if (Math.abs(q) < 1) { const end = Math.min(1, (y - SH0) / 0.6, (SH1 - y) / 0.6); const d = Math.sqrt(1 - q * q) * 0.16 * Math.max(0, end); hs -= d; cav += d * 3.5; }
      for (const [b0, b1] of BANDS) if (y > b0 && y < b1) { hs += 0.1 + torus(y, b0 + 0.08, 0.08, 0.05) + torus(y, b1 - 0.08, 0.08, 0.05);
        if (y > b0 + 0.2 && y < b1 - 0.2 && Math.abs(t) < 0.9) { const gv = glyphJS((t + 1) * 7 + face * 17 + b0, (y - b0 - 0.2) / (b1 - b0 - 0.4)); hs -= gv * 0.06; cav += gv; } }
      const cj = (y - SH0) / COURSE, fj = cj - Math.floor(cj); if (Math.min(fj, 1 - fj) * COURSE < 0.018) { hs -= 0.016; cav += 0.7; }
      hs += (hh(Math.floor(cj), seed, face) - 0.5) * 0.025;
    } else { // capital: four corbelled steps
      const u = (y - SH1) / (CT - SH1) * 4, k = Math.min(3, Math.floor(u)), fr = u - k;
      const sm = Math.min(1, fr / 0.22), st = (k + sm * sm * (3 - 2 * sm)) / 4;
      hs = 1.78 + 1.52 * st + torus(fr, 0.6, 0.25, 0.04);
      cav += (fr < 0.22 ? (1 - fr / 0.22) * 0.8 : 0); // under each overhang
      if (k >= 1 && fr > 0.35 && fr < 0.9 && Math.abs(t) < 0.88) { const gv = glyphJS((t + 1) * (5 + k * 2) + face * 11, (fr - 0.35) / 0.55); hs -= gv * 0.05; cav += gv * 0.8; }
    }
    // age: broad weathering, chips along the arrises, here and there a bite out of the stone
    const r0 = hs * base, x = c * 2.2, z = s * 2.2, kk = seed * 17.3;
    let r = r0 + noise3(x * 0.9 + kk, y * 0.35, z * 0.9) * 0.03 + noise3(x * 4 + kk, y * 4, z * 4) * 0.009;
    const chip = Math.max(0, noise3(x * 2.6 + kk, y * 1.4, z * 2.6) - 0.3) * (0.04 + 0.3 * edge); r -= chip; cav += chip * 4;
    if (y > 1.2) { const bite = Math.max(0, noise3(x * 0.7 + kk, y * 0.45 + 9, z * 0.7) - 0.6) * 0.7; r -= bite; cav += bite * 2; }
    return r;
  };
  const pilGeo = (A, rs, seed) => {
    const ys = [], seg = (y0, y1, st) => { const n = Math.max(1, Math.round((y1 - y0) / (st * rs))); for (let i = 0; i < n; i++) ys.push(y0 + (y1 - y0) * i / n); };
    seg(0, SH0, 0.035);
    // the shaft: rows hug the bands and the course joints, sparse between
    const marks = [SH0]; for (const [b0, b1] of BANDS) marks.push(b0, b1); marks.push(SH1); marks.sort((a, b) => a - b);
    for (let i = 0; i < marks.length - 1; i++) { const a = marks[i], b = marks[i + 1];
      if (BANDS.some(([b0]) => b0 === a)) seg(a, b, 0.035);
      else { for (let y = a; y < b - 1e-3;) { const nj = SH0 + (Math.floor((y - SH0) / COURSE + 1e-6) + 1) * COURSE, e = Math.min(b, nj);
          seg(y, e - 0.02, 0.5); if (e < b) ys.push(e - 0.02, e - 0.006, e, e + 0.006); y = e + 0.02; if (e >= b) break; } } }
    seg(SH1, CT, 0.045); ys.push(CT);
    const R = ys.length, pos = new Float32Array((R * A + 1) * 3), cv = new Float32Array(R * A + 1);
    for (let j = 0; j < R; j++) for (let k = 0; k < A; k++) { const a = 2 * Math.PI * k / A, r = pilR(a, ys[j], seed); pos.set([Math.cos(a) * r, ys[j], Math.sin(a) * r], (j * A + k) * 3); cv[j * A + k] = Math.min(1, cav); }
    pos.set([0, CT, 0], R * A * 3);
    const idx = [];
    for (let j = 0; j < R - 1; j++) for (let k = 0; k < A; k++) { const a0 = j * A + k, a1 = j * A + (k + 1) % A, b0 = a0 + A, b1 = a1 + A; idx.push(a0, b0, a1, a1, b0, b1); }
    for (let k = 0; k < A; k++) idx.push((R - 1) * A + k, R * A, (R - 1) * A + (k + 1) % A);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('cav', new THREE.BufferAttribute(cv, 1)); g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
  };
  // two carvings (so neighbours differ), each at two levels of detail
  const PG = [1, 2].map(sd => [pilGeo(128, 1, sd), pilGeo(48, 2.6, sd)]);
  const abacus = new THREE.BoxGeometry(7.4, 0.9, 7.4);
  const pillarObjs = [];
  PILLARS.forEach(([x, z], i) => {
    const [hi, lo] = PG[i % 2], lod = new THREE.LOD();
    for (const [g, d] of [[hi, 0], [lo, 30]]) { const m = new THREE.Mesh(g, M.mpillar); m.castShadow = false; m.receiveShadow = true; lod.addLevel(m, d); casters.push(m); }
    lod.position.set(x, 0, z); lod.rotation.y = (i % 4) * Math.PI / 2; group.add(lod); pillarObjs.push(lod);
  });
  inst(abacus, M.block, PILLARS.map(([x, z]) => mat4(x, CT + 0.45, z)));

  // ---------------------------------------------------------------- pointed arches, springing from the pillar tops
  const pointed = (span, w, h, k = 0.85, N = 40) => { // a pointed arch in its own XY plane, springing at x = ±span/2, y = 0
    const Rr = span * k, c = Rr - span / 2, s = new THREE.Shape();
    // left half: centre at (+c, 0) reaching from x = -span/2 - off up to the crown at x = 0
    const half = off => { const R1 = Rr + off, ta = Math.acos(Math.max(-1, -c / R1)), pts = [];
      for (let i = 0; i <= N; i++) { const th = Math.PI - (Math.PI - ta) * i / N; pts.push([c + Math.cos(th) * R1, Math.sin(th) * R1]); } return pts; };
    const outer = half(h / 2), inner = half(-h / 2);
    const path = [...outer, ...outer.slice(0, -1).reverse().map(([x, y]) => [-x, y]), ...inner.map(([x, y]) => [-x, y]), ...inner.slice(0, -1).reverse()];
    path.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y));
    const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.14, bevelSegments: 2, curveSegments: 4 }); g.translate(0, 0, -w / 2); return g;
  };
  const ARCH = [];
  {
    const nave = pointed(17, 2.4, 1.9), aisle = pointed(10.5, 2.0, 1.6), along = pointed(10, 2.0, 1.6), cross = pointed(20, 2.6, 2.1);
    const yS = CT + 0.9;
    inst(nave, M.rib, PZ.map(z => mat4(0, yS, z)));
    inst(aisle, M.rib, PZ.flatMap(z => [mat4(-13.75, yS, z), mat4(13.75, yS, z)]));
    const al = [], cr = [];
    for (const x of PX) for (let i = 0; i < PZ.length - 1; i++) { const z0 = PZ[i], z1 = PZ[i + 1]; (z1 - z0 > 15 ? cr : al).push(mat4(x, yS, (z0 + z1) / 2, Math.PI / 2)); }
    inst(along, M.rib, al); inst(cross, M.rib, cr);
    // from the outer pillars to the walls, half arches that lean on the rock
    inst(pointed(14, 1.8, 1.5), M.rib, PZ.flatMap(z => [mat4(-W, yS - 2, z), mat4(W, yS - 2, z)]));
  }

  // ---------------------------------------------------------------- dressed architecture on the walls
  const cornice = (steps) => { const sh = new THREE.Shape(); sh.moveTo(0.6, 0); let x = 0.6, y = 0;
    for (const [dx, dy] of steps) { x -= dx; sh.lineTo(x, y); y += dy; sh.lineTo(x, y); } sh.lineTo(0.6, y); sh.lineTo(0.6, 0); return sh; };
  const bigC = cornice([[0.35, 0.45], [0.3, 0.25], [0.45, 0.6], [0.25, 0.3], [0.5, 0.55], [0.15, 0.25]]);
  const smallC = cornice([[0.3, 0.25], [0.25, 0.35], [0.3, 0.2]]);
  const runC = (sh, y, len) => { const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false }); g.translate(0, y, 0); return g; };
  for (const sx of [-1, 1]) for (const [sh, y] of [[bigC, HW - 2.4], [smallC, HW - 7.8]]) { const m = add(runC(sh, y, L), M.rib, sx * W, 0, 0); m.scale.x = sx; m.castShadow = false; }
  for (const [z0, sgn] of [[0, 1], [L, -1]]) { const m = add(runC(bigC, HW - 2.4, 2 * W), M.rib, -W, 0, z0, Math.PI / 2); m.scale.x = sgn; m.castShadow = false;
    const m2 = add(runC(smallC, HW - 7.8, 2 * W), M.rib, -W, 0, z0, Math.PI / 2); m2.scale.x = sgn; m2.castShadow = false; }
  // each niche framed: stepped pilasters up the sides, a moulded pointed arch over the top, a keystone
  { const nicheArch = pointed(8.6, 1.0, 1.1), keystone = new THREE.BoxGeometry(1.2, 2.0, 1.5);
    const pil = flat(new THREE.CylinderGeometry(0.55, 0.62, 18, 4, 1)).rotateY(Math.PI / 4), pilBase = new THREE.BoxGeometry(1.5, 1.6, 1.6), pilCap = new THREE.BoxGeometry(1.6, 0.7, 1.7);
    const mP = [], mB = [], mC = [], mA = [], mK = [];
    for (const sx of [-1, 1]) for (const z of NICHES) { const x = sx * (W - 0.1);
      for (const dz of [-4.55, 4.55]) { mP.push(mat4(x, 9, z + dz)); mB.push(mat4(x, 0.8, z + dz)); mC.push(mat4(x, 18, z + dz)); }
      mA.push(mat4(x, 18.3, z, Math.PI / 2)); mK.push(mat4(x, 18.3 + 8.6 * 0.775 + 0.3, z, Math.PI / 2)); }
    inst(pil, M.pillar, mP); inst(pilBase, M.block, mB); inst(pilCap, M.block, mC); inst(nicheArch, M.rib, mA); inst(keystone, M.block, mK); }
  // the gate: a moulded pointed arch round the opening, deep stepped jambs, and a threshold of three broad steps
  { const off = o => pointed(2 * (GATE.hw + o), o > 1 ? 1.6 : 2.2, o > 1 ? 1.3 : 1.6, (GATE.R + o) / (2 * (GATE.hw + o)));
    add(off(0.8), M.rib, 0, GATE.spring, L - 0.6).castShadow = false; add(off(2.6), M.rib, 0, GATE.spring, L - 0.2).castShadow = false;
    for (const sx of [-1, 1]) { add(new THREE.BoxGeometry(1.6, GATE.spring, 2.6), M.block, sx * (GATE.hw + 0.8), GATE.spring / 2, L - 0.6); add(new THREE.BoxGeometry(1.3, GATE.spring, 2.0), M.block, sx * (GATE.hw + 2.2), GATE.spring / 2, L - 0.3); }
    for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(2 * GATE.hw + 1, 0.22, 2.6 - k * 0.7), M.block, 0, 0.11 + k * 0.22, L + 0.4 - k * 0.35).castShadow = false; }
  // the door: a relieving arch over the lintel, and stepped outer jambs
  { add(pointed(7.2, 1.6, 0.9), M.rib, 0, openingY + 3.6, 0.6).castShadow = false;
    for (const sx of [-1, 1]) add(new THREE.BoxGeometry(1.0, openingY + 3.6, 1.2), M.block, sx * 3.3, (openingY + 3.6) / 2, 0.4); }
  // stone basins on short columns either side of the channels from the door; long dry
  { const col = flat(new THREE.CylinderGeometry(0.3, 0.42, 1.15, 8)), foot = flat(new THREE.CylinderGeometry(0.62, 0.68, 0.22, 8));
    const bowl = new THREE.LatheGeometry([[0, 0], [0.32, 0], [0.62, 0.12], [0.8, 0.34], [0.84, 0.46], [0.74, 0.47], [0.6, 0.3], [0, 0.26]].map(([x, y]) => new THREE.Vector2(x, y)), 16);
    for (const z of [6.5, 14.5]) for (const sx of [-1, 1]) {
      add(foot, M.block, sx * 3.6, 0.11, z); add(col, M.pillar, sx * 3.6, 0.22 + 0.575, z, Math.PI / 8); add(bowl, M.block, sx * 3.6, 1.37, z); } }
  // ---------------------------------------------------------------- fallen rock: rubble along the walls, blocks dropped from the vault
  {
    const rockGeo = k => { const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = 1 + noise3(v.x * 1.3 + k * 7, v.y * 1.3, v.z * 1.3) * 0.35 + noise3(v.x * 4 + k, v.y * 4, v.z * 4) * 0.08;
        v.multiplyScalar(n); v.y *= 0.62; p.setXYZ(i, v.x, v.y, v.z); }
      return flat(g); };
    const geos = [rockGeo(1), rockGeo(2), rockGeo(3)], lists = [[], [], []];
    const put = (x, z, s) => { const m = new THREE.Matrix4().compose(new THREE.Vector3(x, s * 0.3, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.6, rnd() * 6.3, (rnd() - 0.5) * 0.6)), new THREE.Vector3(s * (0.8 + rnd() * 0.5), s, s * (0.8 + rnd() * 0.5)));
      lists[Math.floor(rnd() * 3)].push(m); };
    // along the foot of the walls, on the near side of the crowd
    for (let i = 0; i < 300; i++) { const sx = rnd() < 0.5 ? -1 : 1, z = 1 + rnd() * (AZ - 3);
      put(sx * (W - 0.3 - Math.pow(rnd(), 2) * 3), z, 0.12 + Math.pow(rnd(), 3) * 1.2); }
    // heaped in the far corners either side of the gate
    for (const sx of [-1, 1]) for (let i = 0; i < 90; i++) { const a = rnd() * 6.3, r = Math.pow(rnd(), 1.5) * 6;
      put(sx * (W - 3.5) + Math.cos(a) * r * 0.6, L - 4 + Math.sin(a) * r * 0.5, 0.15 + Math.pow(rnd(), 2) * (2.6 - r * 0.3)); }
    // a few great blocks fallen from the vault, broken on the floor of the aisles
    for (const [x, z, s] of [[-22.5, 16, 1.9], [-21.4, 18.2, 0.9], [23, 27, 2.3], [21.8, 24.6, 0.8], [23.6, 31.3, 0.6], [-23, 34, 1.3]]) put(x, z, s);
    lists.forEach((l, k) => { const im = new THREE.InstancedMesh(geos[k], M.block, l.length); l.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = im.receiveShadow = true; group.add(im); });
  }

  // ---------------------------------------------------------------- where the multitude stands above the floor
  // stepped stone terraces down both side aisles, rising from the outer pillars to the walls, the pillars standing up through
  // them; and two long galleries on corbels high on each wall, under the cornices, with parapets. All of it is crowded.
  const TIERS = { x0: 15.4, x1: 23.6, n: 8, rise: 0.46, z0: 4.5, z1: L - 12 }; TIERS.d = (TIERS.x1 - TIERS.x0) / TIERS.n;
  const GALLERIES = [26.8, 33.4].map(y => ({ y, x0: W - 2.7 }));
  {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), steps = [], len = TIERS.z1 - TIERS.z0;
    for (const sx of [-1, 1]) for (let i = 0; i < TIERS.n; i++) {
      const xa = TIERS.x0 + i * TIERS.d, w = TIERS.x1 + 0.6 - xa, h = (i + 1) * TIERS.rise;
      steps.push(new THREE.Matrix4().compose(new THREE.Vector3(sx * (xa + w / 2), 0, TIERS.z0 + len / 2), new THREE.Quaternion(), new THREE.Vector3(w, h, len)));
    }
    // the end of each flight, squared off with a sloping wall
    for (const sx of [-1, 1]) for (const z of [TIERS.z0 - 0.3, TIERS.z1 + 0.3]) steps.push(new THREE.Matrix4().compose(new THREE.Vector3(sx * (TIERS.x0 + TIERS.x1 + 0.6) / 2, 0, z), new THREE.Quaternion(), new THREE.Vector3(TIERS.x1 + 0.6 - TIERS.x0, TIERS.n * TIERS.rise + 0.5, 0.6)));
    inst(box, M.block, steps).receiveShadow = true;
    const slabs = [], pars = [], corb = [];
    for (const sx of [-1, 1]) for (const g of GALLERIES) {
      slabs.push(new THREE.Matrix4().compose(new THREE.Vector3(sx * (g.x0 + (W + 0.6 - g.x0) / 2), g.y - 0.7, L / 2), new THREE.Quaternion(), new THREE.Vector3(W + 0.6 - g.x0, 0.7, L - 1)));
      pars.push(new THREE.Matrix4().compose(new THREE.Vector3(sx * (g.x0 + 0.15), g.y, L / 2), new THREE.Quaternion(), new THREE.Vector3(0.3, 0.95, L - 1)));
      for (let z = 2.5; z < L - 1; z += 3.2) corb.push(new THREE.Matrix4().compose(new THREE.Vector3(sx * (W - 0.9), g.y - 2.2, z), new THREE.Quaternion(), new THREE.Vector3(1.8 + 0.2, 1.6, 0.8)));
    }
    inst(box, M.block, slabs); inst(box, M.block, pars); inst(flat(new THREE.CylinderGeometry(0.5, 0.05, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0)), M.block, corb);
  }

  // ---------------------------------------------------------------- statues in the niches, and two colossi either side of the gate
  const STATUES = [];
  { const ped = [], cap = [];
    for (const sx of [-1, 1]) for (const z of NICHES) {
      ped.push(mat4(sx * (W + 1.4), 1.3, z)); cap.push(mat4(sx * (W + 1.4), 2.85, z));
      STATUES.push({ local: new THREE.Vector3(sx * (W + 1.4), 3.1, z), yaw: -sx * Math.PI / 2, scale: 11, pose: 'joined' });
    }
    inst(new THREE.BoxGeometry(5.2, 2.6, 5.2), M.block, ped); inst(new THREE.BoxGeometry(5.8, 0.5, 5.8), M.block, cap);
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(8, 4.4, 8), M.block, sx * 15.5, 2.2, L - 6); add(new THREE.BoxGeometry(8.8, 0.7, 8.8), M.block, sx * 15.5, 4.75, L - 6);
      STATUES.push({ local: new THREE.Vector3(sx * 15.5, 5.1, L - 6), yaw: Math.PI, scale: 22, pose: 'crossed' });
    }
  }

  // ---------------------------------------------------------------- the crossing: nothing raised, only the rings cut in the floor,
  // and the leader standing at their centre in the thin beam from the crown of the vault
  const altarTop = new THREE.Vector3(0, noise3(0, 0, AZ * 0.25) * 0.05, AZ);
  const oculus = new THREE.SpotLight(0xdfe6ff, 0, 80, 0.02, 0.6, 1.1); oculus.position.set(0, HV + 2, AZ + 0.4); oculus.target.position.set(0, 0, AZ); group.add(oculus, oculus.target);

  // ---------------------------------------------------------------- light
  // Warm daylight falls slanting through slots high in the east wall, in long shafts across the nave; cold light comes from
  // beyond the gate, from somewhere deeper, throwing the shadows of the pillars and of the crowd down the hall toward the
  // door; the rest is darkness and the drone's lamps.
  const beams = [], scatter = [];
  const beam = (top, bot, r0, r1, tint, gain) => { beams.push({ top, bot, r0, r1, tint, gain }); };
  const SHAFTS = [16, 27, 56, 67, 79, 91];
  { const slotM = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.9, 2.5) }), slot = new THREE.PlaneGeometry(1.5, 5.5);
    for (const z of SHAFTS) {
      const top = new THREE.Vector3(W - 0.4, 40, z), bot = new THREE.Vector3(-3.5 + (z % 7) * 0.6, 0, z - 7);
      beam(top, bot, 0.9, 2.0, new THREE.Color(1, 0.9, 0.78), { value: 1 });
      const sp = new THREE.SpotLight(0xffe8cc, 300, 90, 0.05, 0.45, 1.2); sp.position.copy(top); sp.target.position.copy(bot); group.add(sp, sp.target);
      const sl = new THREE.Mesh(slot, slotM); sl.position.set(W + 0.05, 40.5, z); sl.rotation.y = -Math.PI / 2; group.add(sl);
    } }
  // from beyond the gate: a broad cold light, its shadows drawn once (nothing it lights moves much)
  const gateP = new THREE.Vector3(0, 24, L + 22), gateT = new THREE.Vector3(0, 0, AZ - 12);
  const gate = new THREE.SpotLight(0xbccbe2, 0, 190, 0.5, 0.55, 1.0); gate.position.copy(gateP); gate.target.position.copy(gateT);
  gate.castShadow = true; gate.shadow.mapSize.set(2048, 2048); gate.shadow.bias = -0.0004; gate.shadow.normalBias = 0.04; gate.shadow.camera.near = 8; gate.shadow.camera.far = 180; gate.shadow.autoUpdate = false;
  group.add(gate, gate.target);
  // the haze beyond the gate: far off, a pale glow behind more pillars standing in the mist
  { const bd = new THREE.Mesh(new THREE.PlaneGeometry(260, 140), new THREE.ShaderMaterial({ uniforms: { k: { value: 1 } },
      vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform float k; varying vec2 vP; ${GLSL_NOISE}
        void main(){ float y = vP.y + 70.; float g = exp(-pow((y - 16.) / 26., 2.)) * exp(-pow(vP.x / 70., 2.));
          float n = .8 + .4 * fbm3(vec3(vP * .03, 2.));
          gl_FragColor = vec4(vec3(.5, .58, .7) * g * n * k * .9, 1.); }` }));
    bd.position.set(0, 70 - 0.5, L + 88); bd.rotation.y = Math.PI; group.add(bd);
    const beyond = []; for (const z of [L + 14, L + 30, L + 48, L + 66]) for (const x of [-24, -10, 10, 24]) beyond.push(mat4(x, 0, z, (x + z) * 0.3));
    inst(PG[0][1], M.mpillar, beyond); }
  // the dust in the shafts scatters a little of their light everywhere, so the pillars and arches loom out of the dark
  for (const z of [24, 62]) { const sc = new THREE.PointLight(0xc9c4ba, 0, 80, 1.0); sc.position.set(0, 22, z); group.add(sc); scatter.push(sc); }
  const fill = new THREE.HemisphereLight(0x8a8f99, 0x3a3128, 0); group.add(fill);
  const oculusMat = { uniforms: { gainA: { value: 0 } } }; // how far open the shaft over the leader is
  beam(new THREE.Vector3(0, HV + 1, AZ + 0.4), new THREE.Vector3(0, 0, AZ), 0.3, 0.68, new THREE.Color(0.86, 0.92, 1), oculusMat.uniforms.gainA);
  // dust hanging in the beams: motes that catch the light, drifting slowly
  {
    const per = 380, n = per * beams.length, pos = new Float32Array(n * 3), sd = new Float32Array(n);
    beams.forEach((b, k) => { for (let i = 0; i < per; i++) { const t = Math.pow(rnd(), 0.8), a = rnd() * 6.283, r = Math.sqrt(rnd()) * (b.r0 + (b.r1 - b.r0) * t) * 0.95;
      const c = b.top.clone().lerp(b.bot, t), ax = b.bot.clone().sub(b.top).normalize(), u = new THREE.Vector3(1, 0, 0).cross(ax).normalize(), w = ax.clone().cross(u);
      c.addScaledVector(u, Math.cos(a) * r).addScaledVector(w, Math.sin(a) * r); pos.set(c.toArray(), (k * per + i) * 3); sd[k * per + i] = rnd() + (k === beams.length - 1 ? 10 : 0); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    const motes = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { time, ocu: oculusMat.uniforms.gainA },
      vertexShader: `attribute float seed; uniform float time, ocu; varying float vB;
        void main(){ float s = fract(seed); vec3 p = position + vec3(sin(time * .13 + s * 40.) * .25, sin(time * .09 + s * 70.) * .35 - mod(time * .03 + s * 3., 1.) * .3, cos(time * .11 + s * 20.) * .25);
          vec4 mv = modelViewMatrix * vec4(p, 1.); float d = -mv.z;
          vB = (.5 + .5 * sin(time * (.6 + s) + s * 30.)) * (seed > 9. ? ocu : 1.) * smoothstep(.5, 3., d) * smoothstep(60., 15., d);
          gl_PointSize = clamp(14. / d, 1., 3.5); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vB; void main(){ vec2 c = gl_PointCoord - .5; float a = smoothstep(.5, .1, length(c)); gl_FragColor = vec4(vec3(1., .95, .86) * a * vB * .55, 1.); }` }));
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
      camL: { value: new THREE.Vector3() }, time, strength: { value: 0.05 },
      tShadow: { value: null }, shadowM: { value: new THREE.Matrix4() }, shOn: { value: 0 },
      gP: { value: gateP.clone() }, gD: { value: gateT.clone().sub(gateP).normalize() }, gCos: { value: new THREE.Vector2(Math.cos(0.5), Math.cos(0.5 * 0.45)) }, gK: { value: 0 }, gC: { value: new THREE.Color(0.74, 0.8, 0.9) },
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
          float dt = (t1 - t0) / 12., s = 0.;
          for (int k = 0; k < 12; k++) {
            vec3 p = o + rd * (t0 + (float(k) + jit) * dt), q = p - T; float ax = dot(q, D), f = ax / len;
            vec3 rad = q - D * ax; float r = length(rad), R = mix(r0, r1, f);
            float inb = smoothstep(R, R * .62, r);
            float ang = atan(dot(rad, U), dot(rad, W2));
            float streak = .3 + 1.2 * vn3(vec3(cos(ang) * 3.4, sin(ang) * 3.4, ax * .015 + float(i) * 7.));
            float dust = .45 + .8 * vn3(p * .5 + vec3(0., -time * .07, time * .02));
            s += inb * streak * dust * smoothstep(0., .05, f) * (.3 + .7 * f);
          }
          float ct = dot(rd, -D), g2 = .3, ph = (1. - g2 * g2) / pow(max(1. + g2 * g2 - 2. * g2 * ct, .05), 1.5) * .6 + .25;
          acc += bC[i] * s * dt * g * ph;
        }
        acc *= strength;
        if (gK > 0.) { // the light from the gate, in rays
          float tm = min(hit, 170.), dt = tm / 30., s = 0.;
          for (int k = 0; k < 30; k++) {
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
  group.updateMatrixWorld(true);
  const toW = v => v.clone().applyMatrix4(group.matrixWorld);
  vol.gateW.copy(toW(new THREE.Vector3(0, 16, L + 30)));
  function update(t, reveal) {
    time.value = t;
    const on = Math.min(1, Math.max(0, (t - reveal + 3) / 4));
    glow.value = 0.6 + 0.4 * on;
    // the beam on the leader opens as the drone comes in, as if something above had turned to let the light through
    const oc = Math.min(1, Math.max(0, (t - reveal + 6) / 5)); const ocE = oc * oc * (3 - 2 * oc);
    oculus.intensity = 110 * ocE; for (const l of scatter) l.intensity = 40; fill.intensity = 0.05; oculusMat.uniforms.gainA.value = 1.3 * ocE;
    gate.intensity = 260; volMat.uniforms.gK.value = 0.0035;
  }
  return { group, vol, statueMat: M.statue, W, L, AZ, PILLARS, TIERS, GALLERIES, casters, altarTop: toW(altarTop),
    statues: STATUES.map(s => ({ pos: toW(s.local), yaw: s.yaw, scale: s.scale, pose: s.pose })), quat: group.quaternion.clone(), toW, update };
}
