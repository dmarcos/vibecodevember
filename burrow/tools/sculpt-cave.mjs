// Sculpts the cave mouth: a weathered outcrop of layered rock let into the hillside, with the burrow's opening bored through it.
//   node tools/sculpt-cave.mjs [cell size in metres, default 0.04]
// Local frame: origin at the centre of the opening, +z points out of the hill (towards the approaching drone), y up.
// Output assets/cave.bin = [u32 jsonLength][json][padding to 4][f32 pos*3][f32 nrm*3][f32 ao][u32 index]
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { sub, add, mul, lerp, sstep, euler, mtv, noise3, fbm, smin, smax, roundBox, roundCone, ellipsoid, surfaceNets } from './sdf.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const H = +(process.argv[2] || 0.04);

// blocks: [centre, half extents, yaw, pitch, roll, rounding]
const BLOCKS = [
  [[0, 0.5, -2.6], [3.3, 2.5, 2.4], 0, 0, 0, 0.7],              // the core of the outcrop, running back into the hill
  [[0.15, 1.72, 0.05], [2.1, 0.42, 1.15], 0.18, -0.06, 0.05, 0.18],  // lintel slab, jutting out over the opening
  [[-0.5, 2.45, -0.9], [2.5, 0.5, 1.4], -0.12, 0.04, -0.04, 0.22],   // the layer above it, set back
  [[-2.05, -0.15, -0.35], [0.95, 1.35, 1.05], 0.35, 0.05, 0.08, 0.25], // left jamb
  [[2.15, -0.25, -0.45], [1.05, 1.25, 1.0], -0.3, -0.04, -0.1, 0.25],  // right jamb
  [[2.9, 1.1, -1.4], [1.2, 0.8, 1.6], 0.2, 0.1, 0.2, 0.3],
  [[-3.1, 1.0, -1.6], [1.1, 0.9, 1.5], -0.25, -0.1, 0.15, 0.3],
  [[1.2, 3.1, -2.4], [1.9, 0.45, 1.3], 0.5, 0.05, 0.03, 0.2],
];
const blk = BLOCKS.map(([c, b, y, p, r, k]) => ({ c, b, M: euler(y, p, r), k }));
const floorY = z => lerp(-0.8, -0.58, sstep(1.2, -5, z));

function field(p) {
  const [x, y, z] = p;
  let d = 1e9;
  for (const b of blk) d = smin(d, roundBox(mtv(b.M, sub(p, b.c)), b.b, b.k), 0.35);
  d = smin(d, ellipsoid(sub(p, [-3.2, -1.2, -0.6]), [1.5, 1.2, 1.7]), 0.4); // buried shoulders
  d = smin(d, ellipsoid(sub(p, [3.3, -1.3, -0.7]), [1.6, 1.2, 1.6]), 0.4);
  // weathering: big lumps, then strata ledges and a gritty surface
  d += fbm([x * 0.55, y * 0.55, z * 0.55], 3) * 0.32;
  const sy = y * (2.2 + noise3(x * 0.2, 7.7, z * 0.2) * 1.2) + noise3(x * 0.4, z * 0.4, 1.7) * 2.2, f = sy - Math.floor(sy);
  d += sstep(0.8, 0.97, f) * 0.05 * (0.5 + noise3(x * 0.7, y * 0.3, z * 0.7)) + noise3(x * 2.6, y * 2.6, z * 2.6) * 0.05 + noise3(x * 9, y * 9, z * 9) * 0.012;
  // vertical joints
  d += Math.max(0, 0.05 - Math.abs(noise3(x * 0.9, 4.2, z * 0.9 + y * 0.1))) * 0.9;
  // the opening: a bored, slightly irregular throat with a level floor, narrowing as it goes in
  const cavN = noise3(x * 1.7, y * 1.7, z * 1.7) * 0.09 + noise3(x * 5, y * 5, z * 5) * 0.02;
  const cav = Math.max(roundCone(p, [0, 0.12, 2.4], [0, 0.02, -5.4], 1.12, 0.72) + cavN, floorY(z) - y);
  d = smax(d, -cav, 0.16);
  return d;
}

const out = surfaceNets(field, [-5.2, -3.2, -5.6], [5.2, 4.4, 2.4], H, null, [0.06, 0.15, 0.35, 0.7]);
console.log('cave grid', out.grid.join('x'), 'verts', out.pos.length / 3, 'tris', out.idx.length / 3);
const meta = { cell: H, verts: out.pos.length / 3, indices: out.idx.length };
const js = Buffer.from(JSON.stringify(meta)), head = Buffer.alloc(4); head.writeUInt32LE(js.length);
const pad = Buffer.alloc((4 - ((4 + js.length) % 4)) % 4);
const file = path.join(here, '..', 'assets', 'cave.bin');
fs.writeFileSync(file, Buffer.concat([head, js, pad, ...[out.pos, out.nrm, out.ao, out.idx].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))]));
console.log('wrote', file, (fs.statSync(file).size / 1e6).toFixed(1) + ' MB');
