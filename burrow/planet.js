// Mars from orbit down to a few kilometres: real topography and imagery, and a ray-marched dusty atmosphere.
//
// Terrain: one polar grid centred on the landing site, rings spaced geometrically from metres to the antipode,
// so detail is densest where the descent ends. Each vertex is displaced by the finest elevation data that covers it:
//   MOLA 8 px/deg (global) -> MOLA 64 px/deg (region) -> MOLA 128 px/deg (Jezero region) -> Mars 2020 TRN CTX DEM, 20 m,
//   and MOLA 64 px/deg over Olympus Mons for the opening shot (setSite re-centres the grid there).
// Normals come per pixel from the same data, so craters and the delta are lit by the real sun direction.
// Colour: Viking MDIM 2.1 (global, then a 230 m regional crop), with CTX detail (80 m regional, 6 m over Jezero)
// laid in as luminance detail over the Viking colour.
//
// Atmosphere: single scattering, ray-marched per pixel through a CO2 + dust atmosphere (dust scale height 11 km,
// optical depth ~0.6, red-scattering / blue-absorbing grains with a stronger forward peak in blue, which gives the
// butterscotch sky and the bluish glow around the sun), a thin detached ice haze at ~55 km seen on the limb from orbit,
// sun transmittance from a lookup table computed at start, and a cheap multiple-scattering term.

export async function loadMarsData(THREE, base = 'assets/nasa/', v = '2') {
  const meta = await (await fetch(base + 'mars_data.json?v=' + v)).json();
  const half = new Float32Array(65536); for (let i = 0; i < 65536; i++) half[i] = THREE.DataUtils.fromHalfFloat(i);
  const heights = await Promise.all(meta.heights.map(async m => {
    const r = await fetch(base + m.file + '?v=' + v); if (!r.ok) throw new Error('could not load ' + m.file);
    let buf = await r.arrayBuffer(); const b = new Uint8Array(buf, 0, 2);
    if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const h16 = new Uint16Array(buf), f = new Float32Array(h16.length);
    for (let i = 0; i < f.length; i++) f[i] = half[h16[i]];
    // box-filtered mip chain, so per-pixel normals far away read the averaged terrain instead of aliasing
    const mips = [{ data: f, width: m.w, height: m.h }];
    for (let w = m.w, h = m.h, src = f; w > 1 || h > 1;) {
      const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), d = new Float32Array(nw * nh);
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
        const x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1), y0 = Math.min(h - 1, y * 2), y1 = Math.min(h - 1, y * 2 + 1);
        d[y * nw + x] = (src[y0 * w + x0] + src[y0 * w + x1] + src[y1 * w + x0] + src[y1 * w + x1]) * 0.25;
      }
      mips.push({ data: d, width: nw, height: nh }); w = nw; h = nh; src = d;
    }
    const t = new THREE.DataTexture(f, m.w, m.h, THREE.RedFormat, THREE.FloatType);
    t.mipmaps = mips; t.generateMipmaps = false;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = m.box[1] - m.box[0] >= 360 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return { ...m, tex: t, data: f };
  }));
  const loader = new THREE.TextureLoader();
  const colours = await Promise.all(meta.colours.map(m => new Promise((res, rej) => loader.load(base + m.file + '?v=' + v, t => {
    t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 8; res({ ...m, tex: t });
  }, undefined, () => rej(new Error('could not load ' + m.file))))));
  return { heights, colours };
}

export function createPlanet({ THREE, data, globalColour, SUN_DIR, site }) {
  const R = 3389.5, TOP = 130; // datum radius and top of the modelled atmosphere, km
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const H = data.heights, C = data.colours;

  // ---------------------------------------------------------------- CPU height lookup (same blend as the shader)
  const boxUV = (lon, lat, b) => [(lon - b[0]) / (b[1] - b[0]), (lat - b[2]) / (b[3] - b[2])];
  const edgeW = (u, v, m) => { const e = Math.min(u, 1 - u, v, 1 - v); return e <= 0 ? 0 : e >= m ? 1 : (t => t * t * (3 - 2 * t))(e / m); };
  const bil = (L, u, v) => {
    const x = Math.min(Math.max(u * L.w - 0.5, 0), L.w - 1.001), y = Math.min(Math.max(v * L.h - 0.5, 0), L.h - 1.001), xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, d = L.data, w = L.w;
    return (d[yi * w + xi] * (1 - fx) + d[yi * w + xi + 1] * fx) * (1 - fy) + (d[(yi + 1) * w + xi] * (1 - fx) + d[(yi + 1) * w + xi + 1] * fx) * fy;
  };
  const heightAt = (lon, lat) => {
    lon = ((lon % 360) + 360) % 360;
    let h = bil(H[0], lon / 360, (lat + 90) / 180);
    for (let i = 1; i < H.length; i++) { const [u, v] = boxUV(lon, lat, H[i].box), w = edgeW(u, v, 0.08); if (w > 0) h += (bil(H[i], u, v) - h) * w; }
    return h;
  };
  // local frame at a site: +y up, -z north, +x east; the site is the origin and the planet's centre sits below it
  const toPlanet = new THREE.Matrix3(), centre = V3();
  const frame = (lat, lon) => {
    const a = lat * Math.PI / 180, b = lon * Math.PI / 180, S = V3(Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b));
    const north = V3(0, 1, 0).addScaledVector(S, -S.y).normalize(), east = north.clone().cross(S).normalize();
    return new THREE.Matrix3().set(east.x, S.x, -north.x, east.y, S.y, -north.y, east.z, S.z, -north.z);
  };

  // ---------------------------------------------------------------- dusty atmosphere
  // per-km coefficients at the datum
  const DUST_H = 11, CO2_H = 11.1;
  const dustExt = [0.032, 0.037, 0.044], dustAlb = [0.95, 0.79, 0.55], dustG = [0.6, 0.63, 0.67];
  const co2Sca = [0.00035, 0.0009, 0.0021];
  const iceSca = 0.0011; // detached limb haze
  const dens = h => { h = Math.max(h, -9); return [Math.exp(-h / DUST_H), Math.exp(-h / CO2_H), Math.exp(-(((h - 55) / 4.5) ** 2)) + 0.6 * Math.exp(-(((h - 38) / 3.5) ** 2))]; };
  // transmittance to the sun, indexed by altitude above the datum and cosine of the sun's zenith angle
  const LW = 256, LH = 64, lut = new Float32Array(LW * LH * 4);
  const hOf = j => -9 + (TOP + 9) * (j / (LH - 1)) ** 2, muOf = i => -1 + 2 * i / (LW - 1);
  for (let j = 0; j < LH; j++) for (let i = 0; i < LW; i++) {
    const h = hOf(j), mu = muOf(i), r = R + h;
    // distance to the top of the atmosphere, or to the ground
    const b = r * mu, cT = r * r - (R + TOP) ** 2, cG = r * r - (R - 9) ** 2;
    const dG = b * b - cG, tTop = -b + Math.sqrt(Math.max(b * b - cT, 0));
    const ground = dG > 0 && -b - Math.sqrt(dG) > 0;
    const o = (j * LW + i) * 4;
    if (ground) { lut[o] = lut[o + 1] = lut[o + 2] = 0; lut[o + 3] = 1; continue; }
    const N = 48, dt = tTop / N; const od = [0, 0, 0];
    for (let k = 0; k < N; k++) {
      const t = (k + 0.5) * dt, x = r + 0, py = b + t, rr = Math.sqrt(x * x - b * b + py * py), [dd, dc, di] = dens(rr - R);
      for (let c = 0; c < 3; c++) od[c] += (dd * dustExt[c] + dc * co2Sca[c] + di * iceSca) * dt;
    }
    for (let c = 0; c < 3; c++) lut[o + c] = Math.exp(-od[c]); lut[o + 3] = 1;
  }
  const lutTex = new THREE.DataTexture(lut, LW, LH, THREE.RGBAFormat, THREE.FloatType);
  lutTex.minFilter = lutTex.magFilter = THREE.LinearFilter; lutTex.needsUpdate = true;
  const sunTrans = (h, mu) => { // CPU lookup for lighting the spacecraft
    const i = Math.min(LW - 1, Math.max(0, Math.round((mu + 1) / 2 * (LW - 1)))), j = Math.min(LH - 1, Math.max(0, Math.round(Math.sqrt(Math.max(0, (h + 9) / (TOP + 9))) * (LH - 1))));
    const o = (j * LW + i) * 4; return [lut[o], lut[o + 1], lut[o + 2]];
  };

  const sunW = SUN_DIR.clone().normalize();
  const U = {
    R: { value: R }, TOP: { value: TOP }, centre: { value: centre }, hSite: { value: 0 }, sunW: { value: sunW }, toPlanet: { value: toPlanet },
    lut: { value: lutTex }, time: { value: 0 }, Esun: { value: 3.4 }, relief: { value: 2.2 }, dbg: { value: 0 }, msK: { value: 0.35 },
    dustExt: { value: V3(...dustExt) }, dustSca: { value: V3(...dustExt.map((e, i) => e * dustAlb[i])) }, dustG: { value: V3(...dustG) },
    co2Sca: { value: V3(...co2Sca) }, iceSca: { value: iceSca }, dustMul: { value: 1.0 },
    gCol: { value: globalColour },
  };
  H.forEach((L, i) => { U['hT' + i] = { value: L.tex }; U['hB' + i] = { value: new THREE.Vector4(...L.box) }; });
  const cMd = C.filter(c => !c.gray), cX = C.find(c => c.file.startsWith('ctx_region')), cJ = C.find(c => c.file.startsWith('ctx_jezero'));
  cMd.forEach((c, i) => { U['cM' + i] = { value: c.tex }; U['cBM' + i] = { value: new THREE.Vector4(...c.box) }; });
  U.cX = { value: cX.tex }; U.cBX = { value: new THREE.Vector4(...cX.box) };
  U.cJ = { value: cJ.tex }; U.cBJ = { value: new THREE.Vector4(...cJ.box) };

  const COMMON = /* glsl */`
    uniform float R, TOP, hSite, time, Esun, relief, iceSca, msK, dustMul;
    uniform vec3 centre, sunW, dustExt, dustSca, dustG, co2Sca;
    uniform mat3 toPlanet; uniform sampler2D lut;
    vec2 LL(vec3 pd){ float lon = degrees(atan(-pd.z, pd.x)); lon += lon < 0. ? 360. : 0.; return vec2(lon, degrees(asin(clamp(pd.y, -1., 1.)))); }
    vec2 boxUV(vec2 ll, vec4 b){ return (ll - b.xz) / (b.yw - b.xz); }
    float boxW(vec2 uv, float m){ float e = min(min(uv.x, 1. - uv.x), min(uv.y, 1. - uv.y)); return smoothstep(0., m, e); }
    vec3 Tsun(float h, float mu){ return texture2D(lut, vec2(mu * .5 + .5, sqrt(clamp((h + 9.) / (TOP + 9.), 0., 1.)))).rgb; }
    vec3 densAt(float h){ h = max(h, -9.); return vec3(exp(-h / 11.) * dustMul, exp(-h / 11.1), exp(-pow((h - 55.) / 4.5, 2.)) + .6 * exp(-pow((h - 38.) / 3.5, 2.))); }
    vec3 hg(float c, vec3 g){ vec3 g2 = g * g; return (1. - g2) / (12.566 * pow(1. + g2 - 2. * g * c, vec3(1.5))); }
  `;
  const MARCH = /* glsl */`
    float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
    vec2 sph(vec3 o, vec3 d, float r){ float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; if (h < 0.) return vec2(-1.); h = sqrt(h); return vec2(-b - h, -b + h); }
    // single scattering along o + d t, t in [t0, t1] (planet-centred km); returns in-scattered light, transmittance in Tr
    vec3 march(vec3 o, vec3 d, float t0, float t1, out vec3 Tr){
      const int N = 30;
      float dt = (t1 - t0) / float(N), j = fract(ign(gl_FragCoord.xy) + time * 7.13);
      float c = dot(d, sunW);
      vec3 phD = .8 * hg(c, dustG) + .2 * hg(c, vec3(-.2)), phI = hg(c, vec3(.3));
      float phR = .0597 * (1. + c * c);
      vec3 od = vec3(0.), L = vec3(0.);
      for (int i = 0; i < N; i++){
        float t = t0 + (float(i) + j) * dt; vec3 p = o + d * t; float r = length(p), h = r - R;
        vec3 dn = densAt(h);
        vec3 ext = dn.x * dustExt + dn.y * co2Sca + dn.z * iceSca;
        vec3 Tc = exp(-(od + ext * dt * .5));
        vec3 Ts = Tsun(h, dot(p / r, sunW));
        vec3 sca = dn.x * dustSca, scaR = dn.y * co2Sca; float scaI = dn.z * iceSca;
        vec3 S = Ts * (sca * phD + scaR * phR + scaI * phI);
        // multiple scattering, roughly: light already scattered once, spread evenly, stronger where the air column is thick
        S += (sca + scaR) * msK * .07 * Ts * smoothstep(-.25, .35, dot(p / r, sunW)) * vec3(1., .82, .62);
        L += Tc * S * dt; od += ext * dt;
      }
      Tr = exp(-od); return L * Esun;
    }
  `;

  // ---------------------------------------------------------------- terrain mesh: polar grid around the site
  const NR = 800, NA = 352, thMin = 0.004 / R;
  const k = Math.pow(Math.PI / thMin, 1 / (NR - 1));
  const pos = new Float32Array((NR + 1) * (NA + 1) * 3);
  for (let i = 0; i <= NR; i++) {
    const th = i === 0 ? 0 : Math.min(Math.PI, thMin * Math.pow(k, i - 1));
    for (let a = 0; a <= NA; a++) { const o = (i * (NA + 1) + a) * 3; pos[o] = th; pos[o + 1] = a / NA * Math.PI * 2; }
  }
  const idx = new Uint32Array(NR * NA * 6); let n = 0;
  for (let i = 0; i < NR; i++) for (let a = 0; a < NA; a++) {
    const p0 = i * (NA + 1) + a, p1 = p0 + 1, p2 = p0 + NA + 1, p3 = p2 + 1;
    idx[n++] = p0; idx[n++] = p1; idx[n++] = p2; idx[n++] = p1; idx[n++] = p3; idx[n++] = p2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));

  // texel size of each elevation grid in km, so vertices far from the site read a coarser mip instead of aliasing
  U.hK = { value: H.map(L => (L.box[1] - L.box[0]) / L.w * Math.PI / 180 * R) };
  const HEIGHT = lodFn => /* glsl */`
    uniform sampler2D ${H.map((_, i) => 'hT' + i).join(', ')}; uniform vec4 ${H.map((_, i) => 'hB' + i).join(', ')}; uniform float hK[${H.length}];
    float Hgt(vec2 ll){
      float h = ${lodFn('hT0', 'vec2(ll.x / 360., (ll.y + 90.) / 180.)', 0)};
      vec2 u; float w;
${H.slice(1).map((_, j) => `      u = boxUV(ll, hB${j + 1}); w = boxW(u, .08); if (w > 0.) h = mix(h, ${lodFn('hT' + (j + 1), 'u', j + 1)}, w);`).join('\n')}
      return h;
    }`;

  const terrainMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: COMMON + 'float vSpacing;' + HEIGHT((t, uv, c) => `textureLod(${t}, ${uv}, max(log2(vSpacing / hK[${c}]), 0.)).r`) + /* glsl */`
      varying vec3 vPd, vW;
      void main(){
        float th = position.x, ph = position.y, st = sin(th), s2 = sin(th * .5);
        vec3 dl = vec3(st * sin(ph), cos(th), -st * cos(ph));
        vec3 pd = toPlanet * dl;
        vSpacing = th * R * ${(k - 1).toFixed(5)};
        float h = Hgt(LL(pd)), r = R + h;
        vec3 w = vec3(r * st * sin(ph), (h - hSite) - r * 2. * s2 * s2, -r * st * cos(ph));
        vPd = pd; vW = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: COMMON + MARCH + HEIGHT((t, uv) => `texture2D(${t}, ${uv}).r`) + /* glsl */`
      uniform sampler2D gCol, ${cMd.map((_, i) => 'cM' + i).join(', ')}, cX, cJ; uniform vec4 ${cMd.map((_, i) => 'cBM' + i).join(', ')}, cBX, cBJ;
      uniform float dbg;
      varying vec3 vPd, vW;
      float h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(mix(h13(i), h13(i+vec3(1,0,0)), f.x), mix(h13(i+vec3(0,1,0)), h13(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(h13(i+vec3(0,0,1)), h13(i+vec3(1,0,1)), f.x), mix(h13(i+vec3(0,1,1)), h13(i+vec3(1,1,1)), f.x), f.y), f.z); }
      vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
      vec3 marsify(vec3 c){ float l = dot(c, vec3(.3, .55, .15)); return mix(c, l * vec3(1.75, .86, .5), .7); }
      // ---- detail below the data (metres, in the flat local frame): rolling relief, wind ridges and two sizes of small craters,
      // each scale fading in once a pixel is small enough to hold it. x: height (m), y: albedo shift
      float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float vn2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y); }
      vec2 craters(vec2 m, float C, float fpM){
        vec2 b = floor(m / C - .5), acc = vec2(0.);
        for (int j = 0; j < 4; j++) { vec2 cc = b + vec2(float(j - (j / 2) * 2), float(j / 2));
          float e = h12(cc + 3.1); if (e < .45) continue;
          vec2 ctr = (cc + .2 + .6 * vec2(h12(cc), h12(cc + 7.7))) * C; float rad = C * (.1 + .25 * pow(h12(cc + 1.3), 2.));
          float q = length(m - ctr) / rad, fresh = h12(cc + 5.5);
          float bowl = -(1. - q * q) * step(q, 1.) * .2 * rad, rim = exp(-pow((q - 1.05) / .18, 2.)) * .05 * rad;
          float ej = exp(-max(q - 1., 0.) * 2.2) * step(1., q) * fresh;
          acc += vec2((bowl + rim) * mix(.5, 1., fresh), step(q, 1.) * -.12 * (1. - q) + ej * .1 * fresh); }
        return acc * smoothstep(C * .06, C * .015, fpM);
      }
      vec2 detail(vec2 m, float fpM){
        vec2 o = vec2(0.); float L = 900.;
        for (int i = 0; i < 6; i++) { float w = smoothstep(L * .25, L * .06, fpM); if (w > 0.) { float n = vn2(m / L + float(i) * 7.3) - .5; o += vec2(n * L * .035, n * .14) * w; } L *= .33; }
        // transverse aeolian ridges: short crests across the wind, in patches
        vec2 wd = normalize(vec2(.8, .6)); float ph = dot(m, wd) / 38. + vn2(m / 120.) * 3.;
        float tar = pow(abs(sin(ph * 3.14159)), 3.) * smoothstep(.55, .7, vn2(m / 700. + 4.)) * smoothstep(8., 2., fpM);
        o += vec2(tar * 1.4, tar * .08);
        o += craters(m, 420., fpM) + craters(m + 97., 95., fpM);
        return o;
      }
      void main(){
        vec3 pd = normalize(vPd); vec2 ll = LL(pd);
        float lat = radians(ll.y), lon = radians(ll.x);
        // ---- shading normal from the elevation data, sampled at about the pixel's footprint
        float fp = length(fwidth(vW)) / R * 57.29578;
        float d = max(fp * 1.2, .00034);
        float h0 = Hgt(ll), hE = Hgt(ll + vec2(d / max(cos(lat), .05), 0.)), hN = Hgt(ll + vec2(0., d));
        float dk = radians(d) * R;
        float gE = (hE - h0) / dk * relief, gN = (hN - h0) / dk * relief;
        vec3 east = vec3(-sin(lon), 0., -cos(lon)), north = vec3(-sin(lat) * cos(lon), cos(lat), sin(lat) * sin(lon));
        vec3 nP = normalize(pd - gE * east - gN * north);
        vec3 nW = nP * toPlanet;               // planet frame -> local frame (transpose)
        float fpM = fp * 59166.;                 // metres per pixel
        vec2 det = vec2(0.);
        if (fpM < 60.) {
          // one evaluation; the slope comes from screen-space derivatives (three's perturbNormalArb), in metres
          det = detail(vW.xz * 1000., fpM);
          vec3 dpx = dFdx(vW * 1000.), dpy = dFdy(vW * 1000.); float dhx = dFdx(det.x), dhy = dFdy(det.x);
          vec3 r1 = cross(dpy, nW), r2 = cross(nW, dpx); float dt = dot(dpx, r1);
          nW = normalize(mix(nW, normalize(abs(dt) * nW - sign(dt) * (dhx * r1 + dhy * r2) * relief * .6), step(1e-9, abs(dt))));
        }
        // ---- albedo: Viking colour, CTX luminance detail on top
        vec3 alb = lin(texture2D(gCol, vec2(ll.x / 360., (ll.y + 90.) / 180.)).rgb);
        vec2 u; float w;
${cMd.map((_, i) => `        u = boxUV(ll, cBM${i}); w = boxW(u, .07); if (w > 0.) alb = mix(alb, lin(texture2D(cM${i}, u).rgb), w);`).join('\n')}
        alb = marsify(alb);
        float ctxW = 0.;
        u = boxUV(ll, cBX); w = boxW(u, .06);
        if (w > 0.) { float x = texture2D(cX, u).r, xl = textureLod(cX, u, 5.5).r; alb *= mix(1., clamp((x + .03) / (xl + .03), .45, 1.9), w); ctxW = w; }
        u = boxUV(ll, cBJ); w = boxW(u, .05);
        if (w > 0.) { float x = texture2D(cJ, u).r, xl = textureLod(cJ, u, 6.).r; alb *= mix(1., clamp(pow((x + .03) / (xl + .03), 2.), .35, 2.2), w); ctxW = max(ctxW, w); }
        // fine grit below the data, fading in only when very close
        float near = smoothstep(.002, .0002, fp);
        alb *= 1. + near * (vn3(pd * 9e5) - .5) * .25;
        alb *= 1.55 * (1. + det.y);
        // ---- light
        vec3 P = vW - centre; float r = length(P); vec3 up = P / r; float hA = r - R;
        float mu = dot(up, sunW);
        vec3 Ts = Tsun(hA, mu);
        float ndl = max(dot(nW, sunW), 0.), flatL = max(mu, 0.);
        float sh = mix(ndl, flatL * mix(.85, 1.1, ndl / max(flatL, .05)), ctxW * .35); // the CTX photos carry some of their own shading
        vec3 amb = vec3(.62, .44, .3) * .22 * smoothstep(-.2, .35, mu) * exp(-max(hA, 0.) / 14.) * (.6 + .4 * dot(nW, up));
        vec3 col = alb * Esun * (Ts * sh + amb);
        // ---- aerial perspective: march the air between the camera and this point
        vec3 o = cameraPosition - centre, dir = vW - cameraPosition; float tEnd = length(dir); dir /= tEnd;
        vec2 s = sph(o, dir, R + TOP);
        float t0 = max(s.x, 0.), t1 = min(s.y, tEnd);
        if (t1 > t0) { vec3 Tr; vec3 L = march(o, dir, t0, t1, Tr); col = col * Tr + L; }
        if (dbg > .5) { vec2 uj = boxUV(ll, cBJ); col = dbg < 1.5 ? vec3(texture2D(cJ, uj).r) : vec3(fract(uj * 10.), 0.); }
        gl_FragColor = vec4(col, 1.);
      }`,
  });
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.frustumCulled = false;

  // ---------------------------------------------------------------- sky: the same air, seen against space
  const skyMat = new THREE.ShaderMaterial({
    uniforms: U, side: THREE.BackSide, depthWrite: false, depthTest: false,
    vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position.z = gl_Position.w; }`,
    fragmentShader: COMMON + MARCH + /* glsl */`
      varying vec3 vD;
      float h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      void main(){
        vec3 d = normalize(vD), o = cameraPosition - centre;
        vec2 a = sph(o, d, R + TOP), g = sph(o, d, R - 6.);
        vec3 col = vec3(0.), Tr = vec3(1.);
        float t0 = max(a.x, 0.), t1 = a.y;
        if (g.x > 0. && g.x < t1) t1 = g.x;
        if (t1 > t0) col = march(o, d, t0, t1, Tr);
        bool sees = !(g.x > 0.);
        // the sun: smaller than from Earth, its glare mostly the dust's forward scattering
        float c = dot(d, sunW);
        if (sees) col += Tr * Esun * 900. * smoothstep(.99997, .999985, c);
        // stars, only where little air is in the way
        vec3 q = d * 520.; float st = step(.9968, h13(floor(q))) * smoothstep(.3, 0., length(fract(q) - .5));
        if (sees) col += vec3(.85, .88, 1.) * st * .5 * Tr.b * Tr.b;
        gl_FragColor = vec4(col, 1.);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 64, 32), skyMat);
  sky.frustumCulled = false; sky.renderOrder = -2;

  const group = new THREE.Group(); group.add(sky, terrain);
  // centre the grid (and the local frame) on a site; the finest detail is always there
  const P = { hSite: 0, site: null };
  function setSite(lat, lon) {
    if (P.site && P.site[0] === lat && P.site[1] === lon) return;
    P.site = [lat, lon]; P.hSite = heightAt(lon, lat);
    toPlanet.copy(frame(lat, lon)); centre.set(0, -(R + P.hSite), 0); U.hSite.value = P.hSite;
  }
  setSite(site[0], site[1]);
  // keep the depth range sensible for the camera's altitude (km)
  function update(cam, alt, time) {
    U.time.value = time;
    sky.position.copy(cam.position);
    const r = R + P.hSite + alt, horizon = Math.sqrt(Math.max(r * r - (R - 8) ** 2, 1));
    cam.near = Math.max(0.002, alt * 0.0006); cam.far = horizon + 400; cam.updateProjectionMatrix();
  }
  // the sun's colour at a given altitude above the site, for lighting the spacecraft
  function sunColour(alt) { const mu = U.sunW.value.y; return sunTrans(alt + P.hSite, mu); }
  return { group, terrain, sky, update, sunColour, heightAt, setSite, get hSite() { return P.hSite; }, centre, uniforms: U, R };
}
