// Sculpts the cave mouth: a weathered outcrop of layered rock let into the hillside, with the burrow's opening bored through it.
//   node tools/sculpt-cave.mjs [cell size in metres, default 0.04]
// Local frame: origin at the centre of the opening, +z points out of the hill (towards the approaching drone), y up.
// Output assets/cave.bin = [u32 jsonLength][json][padding to 4][f32 pos*3][f32 nrm*3][f32 ao][u32 index]
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { sub, add, mul, lerp, sstep, euler, mtv, noise3, fbm, smin, smax, roundBox, roundCone, ellipsoid, surfaceNets } from './sdf.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const H = +(process.argv[2] || 0.065);

// A lava-tube mouth: the foot of a knobbly slope of rounded, clumpy lava masses (cauliflower lumps of every size, dark
// crevices between), with the tube's arched opening at its base under a thick rounded rim, and beside it a second, smaller
// opening, a short blind tube. The main bore is the burrow's own throat (the tunnel mesh continues it), unchanged.
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const floorY = z => lerp(-0.8, -0.58, sstep(1.2, -5, z));
// the slope: a broad mound rising back into the hill, and the lumps that make it up, packed over its surface
const MOUND = { c: [0, -2.2, -7.5], r: [10.5, 8.2, 9.0] };
const LUMPS = [];
for (let i = 0; i < 320 && LUMPS.length < 170; i++) {
  const th = (rnd() - 0.5) * 2.4, ph = 0.1 + rnd() * 1.3;                      // over the front face of the mound
  const n = [Math.sin(th) * Math.sin(ph), Math.cos(ph), Math.cos(th) * Math.sin(ph)];
  const c = [MOUND.c[0] + n[0] * MOUND.r[0] * 0.92, MOUND.c[1] + n[1] * MOUND.r[1] * 0.92, MOUND.c[2] + n[2] * MOUND.r[2] * 0.92];
  if (c[2] > 2.3 || c[1] < -2.8 || c[0] < -9.6 || c[0] > 9.6 || c[1] > 7.6 || c[2] < -9.8) continue;
  if (Math.hypot(c[0], c[1] - 0.1) < 1.7 && c[2] > -1.5) continue;              // not in the opening itself
  const s0 = 0.5 + Math.pow(rnd(), 1.5) * 1.6;
  LUMPS.push({ c, r: [s0 * (0.9 + rnd() * 0.35), s0 * (0.75 + rnd() * 0.3), s0 * (0.85 + rnd() * 0.35)] });
}
// the rims: thick rounded arches of the same rock round each opening
const torus = (p, c, R, r) => { const q = sub(p, c); return Math.hypot(Math.hypot(q[0], q[1]) - R, q[2]) - r; };
const O2 = [3.05, -0.12, 0.55]; // the second opening, to the right and a little lower
// the burrow's own path through the mound (offsets from the mouth, as in index.html's TUN_PTS): past the throat the bore
// follows it right through, wider than the tunnel, so no rock of the mound is ever left in the way
const TUN = [[0, -0.03, -1.5], [0.4, -0.5, -6], [2.4, -1.5, -13], [3.6, -2.6, -19.5]];
const capsule = (p, a, b, r) => { const pa = sub(p, a), ba = sub(b, a), h = Math.max(0, Math.min(1, (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / (ba[0] * ba[0] + ba[1] * ba[1] + ba[2] * ba[2]))); return Math.hypot(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h) - r; };

function field(p) {
  const [x, y, z] = p;
  let d = ellipsoid(sub(p, MOUND.c), MOUND.r);
  for (const l of LUMPS) d = smin(d, ellipsoid(sub(p, l.c), l.r), 0.32);
  // the main rim: a lumpy torus round the bore, its foot in the ground; the second, smaller
  const rimN = noise3(x * 1.6, y * 1.6, z * 1.6) * 0.16;
  d = smin(d, torus(p, [0, 0.12, 1.35], 1.62, 0.62) + rimN, 0.45);
  d = smin(d, torus(p, [O2[0], O2[1] + 0.05, O2[2] + 0.5], 1.15, 0.48) + rimN, 0.4);
  // cauliflower knobs: lumps on lumps, then a fine knobbly grit, and crevices between the masses
  d += fbm([x * 0.9, y * 0.9, z * 0.9], 3) * 0.2;
  d -= Math.max(0, noise3(x * 2.2, y * 2.2, z * 2.2)) * 0.14 - noise3(x * 6, y * 6, z * 6) * 0.035;
  d += Math.max(0, 0.06 - Math.abs(noise3(x * 0.8, y * 0.8 + 3.1, z * 0.8))) * 1.4;           // dark cracks between masses
  // the openings: the burrow's bored throat (as before), and a short blind tube beside it
  const cavN = noise3(x * 1.7, y * 1.7, z * 1.7) * 0.09 + noise3(x * 5, y * 5, z * 5) * 0.02;
  const cav = Math.max(roundCone(p, [0, 0.12, 2.4], [0, 0.02, -5.4], 1.12, 0.72) + cavN, floorY(z) - y);
  const cav2 = Math.max(roundCone(p, [O2[0], O2[1], O2[2] + 2.2], [O2[0] + 0.3, O2[1] - 0.15, O2[2] - 2.4], 0.8, 0.45) + cavN, -0.75 - y);
  let deep = 1e9; for (let i = 0; i < TUN.length - 1; i++) deep = Math.min(deep, capsule(p, TUN[i], TUN[i + 1], 1.45));
  deep = Math.max(deep, z + 4.6);                                                      // only past the throat
  d = smax(d, -cav, 0.16); d = smax(d, -cav2, 0.14); d = smax(d, -deep, 0.2);
  return d;
}

const out = surfaceNets(field, [-10.4, -3.2, -10.4], [10.4, 8.2, 3.2], H, null, [0.06, 0.15, 0.35, 0.7]);
console.log('cave grid', out.grid.join('x'), 'verts', out.pos.length / 3, 'tris', out.idx.length / 3);
const meta = { cell: H, verts: out.pos.length / 3, indices: out.idx.length };
const js = Buffer.from(JSON.stringify(meta)), head = Buffer.alloc(4); head.writeUInt32LE(js.length);
const pad = Buffer.alloc((4 - ((4 + js.length) % 4)) % 4);
const file = path.join(here, '..', 'assets', 'cave.bin');
fs.writeFileSync(file, Buffer.concat([head, js, pad, ...[out.pos, out.nrm, out.ao, out.idx].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))]));
console.log('wrote', file, (fs.statSync(file).size / 1e6).toFixed(1) + ' MB');
