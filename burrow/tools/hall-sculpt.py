# The hall's geometry, sculpted offline (step 1 of 2; step 2 is tools/hall-blender.py, which lights and bakes it).
#
#   python3 tools/hall-sculpt.py [build-dir]        (needs numpy, scipy, scikit-image, xatlas, fast-simplification)
#
# Writes, into build-dir (default: $TMPDIR/burrow-hall-build):
#   shell.npz    the cavern's rock: one body carved by a signed distance field (the nave, a round-headed bay rising round every
#                column into the shaft the daylight comes down, the arches in the back wall and the passage beyond them, the
#                burrow's hole in the near wall), displaced by noise at several scales, marching cubes at 25 cm, simplified;
#                lightmap UVs from xatlas
#   floor.npz    the floor, the sand heaped against the walls and round the columns' feet at the angle of repose (scalloped,
#                cut by runnels, slumped), the leader's dais; planar lightmap UVs
#   columns.npz  the square columns: lightmap UVs (one strip per column) and glyph UVs
#   probes.npz   the irradiance probe grid (positions and validity)
#   rocks.json   fallen stones and gravel (scan, matrix)
# and into assets/hall/: layout.json (the plan, shared with hall.js), floor-h.bin (the floor's height, for placing things),
# glyphs.png (the inscriptions' relief).
# Local frame (as hall.js): x across, y up from the floor, z from the entrance wall (0) toward the back wall (L).
import os, sys, json, math, time, tempfile
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), 'burrow-hall-build')
OUT = os.path.join(ROOT, 'assets', 'hall')
os.makedirs(BUILD, exist_ok=True); os.makedirs(OUT, exist_ok=True)
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)

# ---------------------------------------------------------------- the plan (must agree with hall.js)
W, L, AZ = 26.0, 84.0, 70.0
FHW = 2.1                     # half a column's face
CR = FHW * math.sqrt(2)       # half its diagonal
OPENING_Y = 24 + 0.66 * 1.3   # where the burrow comes out of the near wall (HALL_DROP - tunnelFloor at the end)
VAULT = 46.0                  # the nave's ceiling (between the bays)
BAY_R, BAY_TOP = 7.6, 45.0    # the round-headed bay round each column: radius, the centre of its dome
SHAFT_GAP = 3.1                # the gap round each column up its shaft, where the daylight comes down
SKY_Y = 64.0                  # where the shafts open to the sky
COL_TOP = 72.0
PILLARS = [[-11, 11], [11.5, 15.5], [-20.5, 24], [10.5, 28.5], [-12, 35], [20.5, 39], [-10.5, 46.5], [12, 51.5], [-21, 56], [21, 63], [-10, 64.5], [10.5, 66.5],
           [-18, 77.5], [17.5, 78.5], [-8.5, 81.2], [9, 81.6], [-17, L + 5], [17.5, L + 5.5], [-4.5, L + 9], [5, L + 11.5]]
fract = lambda v: v - math.floor(v)
PROT = [(fract(math.sin(x * 12.9898 + z * 78.233) * 43758.5453) - 0.5) * 0.06 for x, z in PILLARS]
PSC = [0.88 + fract(math.sin(x * 39.3 + z * 11.1) * 9631.7) * 0.22 for x, z in PILLARS]
OC = dict(x=0.0, z=AZ + 1.4, r=1.7)          # the hole straight over the leader
ARCH = [[0, 9.5, 21, 16], [-17, 6, 15, 10], [17, 6, 15, 10]]   # the back wall's arches: x, half width, height, depth
GLOWP = [0.0, 6.0, L + 22.0]                  # deep in the passage beyond the middle arch, the glow
SUN_TILT, SUN_AZ = 7.0, 200.0                 # the daylight down the shafts: degrees from the vertical, and the bearing it comes from

# ---------------------------------------------------------------- noise (improved Perlin, vectorised)
_rs = np.random.RandomState(1712)
_p = _rs.permutation(256).astype(np.int32); PERM = np.concatenate([_p, _p])
GR = np.array([[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
               [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1], [1, 1, 0], [-1, 1, 0], [0, -1, 1], [0, -1, -1]], np.float32)
def noise3(x, y, z):
    x = np.asarray(x, np.float32); y = np.asarray(y, np.float32); z = np.asarray(z, np.float32)
    xi, yi, zi = np.floor(x), np.floor(y), np.floor(z)
    xf, yf, zf = x - xi, y - yi, z - zi
    X, Y, Z = xi.astype(np.int32) & 255, yi.astype(np.int32) & 255, zi.astype(np.int32) & 255
    fd = lambda t: t * t * t * (t * (t * 6 - 15) + 10)
    u, v, w = fd(xf), fd(yf), fd(zf)
    A, B = PERM[X] + Y, PERM[X + 1] + Y
    AA, AB, BA, BB = PERM[A] + Z, PERM[A + 1] + Z, PERM[B] + Z, PERM[B + 1] + Z
    def g(h, dx, dy, dz):
        G = GR[PERM[h] & 15]; return G[..., 0] * dx + G[..., 1] * dy + G[..., 2] * dz
    l = lambda a, b, t: a + (b - a) * t
    x1 = l(g(AA, xf, yf, zf), g(BA, xf - 1, yf, zf), u); x2 = l(g(AB, xf, yf - 1, zf), g(BB, xf - 1, yf - 1, zf), u)
    y1 = l(x1, x2, v)
    x1 = l(g(AA + 1, xf, yf, zf - 1), g(BA + 1, xf - 1, yf, zf - 1), u); x2 = l(g(AB + 1, xf, yf - 1, zf - 1), g(BB + 1, xf - 1, yf - 1, zf - 1), u)
    return l(y1, l(x1, x2, v), w)
def sst(a, b, v): t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k * 0.25
def smax(a, b, k): return -smin(-a, -b, k)

# ---------------------------------------------------------------- the cavern: air negative, rock positive
def shape(x, y, z):
    # the nave: a long box of air, its vault rounding over into the walls and the end walls
    def rbox(cx, cy, cz, bx, by, bz, r):
        qx, qy, qz = np.abs(x - cx) - (bx - r), np.abs(y - cy) - (by - r), np.abs(z - cz) - (bz - r)
        return np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2 + np.maximum(qz, 0) ** 2) + np.minimum(np.maximum(qx, np.maximum(qy, qz)), 0) - r
    d = rbox(0, (VAULT - 1.5) / 2, L / 2, W, (VAULT + 1.5) / 2, L / 2, 11.0)
    # round-headed bays rising round every column into its shaft, the shaft itself up to the sky
    for (cx, cz), s in zip(PILLARS, PSC):
        rh = np.sqrt((x - cx) ** 2 + (z - cz) ** 2)
        bay = np.sqrt(rh * rh + (y - np.clip(y, -1.5, BAY_TOP)) ** 2) - BAY_R * (0.9 + 0.1 * s)
        d = smin(d, bay, 8.0)
        shaft = np.maximum(rh - (CR * s + SHAFT_GAP), BAY_TOP - y)
        d = smin(d, shaft, 3.0)
    # a barrel vault down the length of the nave: the roof rises in one smooth sweep between the bays, nothing flat up there
    bar = np.maximum(np.sqrt(x * x + (y - 37.0) ** 2) - 16.5, np.abs(z - L / 2) - (L / 2 - 3))
    d = smin(d, bar, 8.0)
    # over the burrow's mouth the roof lifts away in a broad dome: nothing hangs in front of the drone as it comes out
    ell = np.sqrt((x / 17) ** 2 + ((y - 38) / 16) ** 2 + ((z - 17) / 15) ** 2) - 1
    d = smin(d, ell * 13, 6.0)
    # the hole over the leader: a narrow throat in a shallow dome
    rh = np.sqrt((x - OC['x']) ** 2 + (z - OC['z']) ** 2)
    d = smin(d, np.sqrt(rh * rh + (y - np.clip(y, VAULT - 3, VAULT - 3)) ** 2) - 4.0, 4.0)
    d = smin(d, np.maximum(rh - OC['r'], VAULT - 4 - y), 1.5)
    # the back wall's arches, deep, opening on further bays; the middle one runs on as a passage, the glow down it
    def arch(xc, hw, h, z0, z1):
        ax = np.abs(x - xc)
        box = np.maximum(ax - hw, np.maximum(-1.5 - y, y - (h - hw)))
        circ = np.sqrt(ax * ax + (y - (h - hw)) ** 2) - hw
        a2 = np.minimum(box, circ)
        wz = np.abs(z - (z0 + z1) / 2) - (z1 - z0) / 2
        return np.minimum(np.maximum(a2, wz), 0) + np.sqrt(np.maximum(a2, 0) ** 2 + np.maximum(wz, 0) ** 2)
    for xc, hw, h, dep in ARCH: d = smin(d, arch(xc, hw, h, L - 8, L + dep), 3.0)
    d = smin(d, arch(0, 6.5, 15, L + 8, L + 30), 5.0)
    # the burrow's hole high in the near wall
    rr = np.sqrt(x * x + (y - OPENING_Y) ** 2) - 1.9
    d = smin(d, np.maximum(rr, np.maximum(z - 3, -12 - z)), 0.6)
    return d

def carve(x, y, z, d):
    # cut back into the rock (never out into the hall): great smooth swellings and hollows flowing into each other, sweeping
    # flutes the water and the wind left running down the walls, and finer relief
    band = d > -9
    if not band.any(): return d
    X, Y, Z = x[band], y[band], z[band]
    big = noise3(X * 0.032, Y * 0.04, Z * 0.032) * 2.6 + noise3(X * 0.075, Y * 0.085, Z * 0.075) * 1.3
    flute = noise3(X * 0.16 + 3.1, Y * 0.045, Z * 0.16) * 0.9 + noise3(X * 0.36, Y * 0.11 + 5.0, Z * 0.36) * 0.35
    fine = noise3(X * 0.6 + 7, Y * 0.6, Z * 0.6) * 0.16 + noise3(X * 1.4, Y * 1.4 + 2, Z * 1.4) * 0.06
    ridged = (1 - np.abs(noise3(X * 0.11 + 9, Y * 0.06, Z * 0.11))) ** 3 * 0.9   # sharp ribs between the scoops
    disp = np.maximum(0.25, 2.9 + big + flute + fine - ridged)
    # (less up in the shafts, which must stay round the columns; less in the passage at the far end)
    disp *= 1 - 0.65 * sst(BAY_TOP + 2, BAY_TOP + 8, Y)
    out = d.copy(); out[band] = d[band] - disp
    return out

def clearance(x, y, z, d):
    # air always round each column (a hand's breadth at its corners at least), so the light can come down
    for (cx, cz), s in zip(PILLARS, PSC):
        rh = np.sqrt((x - cx) ** 2 + (z - cz) ** 2)
        d = np.minimum(d, np.maximum(rh - (CR * s + 0.9), -1.5 - y))
    return d

def cavern(x, y, z): return clearance(x, y, z, carve(x, y, z, shape(x, y, z)))

H = 0.25
X0, X1, Y0, Y1, Z0, Z1 = -38.0, 38.0, -2.0, SKY_Y, -14.0, L + 34.0
xs, ys, zs = np.arange(X0, X1 + 1e-6, H, dtype=np.float32), np.arange(Y0, Y1 + 1e-6, H, dtype=np.float32), np.arange(Z0, Z1 + 1e-6, H, dtype=np.float32)

def _atlas(job):
    import xatlas
    v, f, tpu = job
    atlas = xatlas.Atlas(); atlas.add_mesh(v, f)
    co = xatlas.ChartOptions(); co.max_iterations = 1; co.normal_deviation_weight = 2.0; co.max_cost = 4.0
    po = xatlas.PackOptions(); po.texels_per_unit = tpu; po.padding = 3; po.bilinear = True; po.blockAlign = True
    atlas.generate(co, po)
    vmap, ff, uv = atlas[0]
    return v, vmap, ff, uv, (atlas.width, atlas.height)

def build_shell():
    from skimage.measure import marching_cubes
    import fast_simplification, xatlas
    vol = np.empty((len(xs), len(ys), len(zs)), np.float32)
    XX, YY = np.meshgrid(xs, ys, indexing='ij')
    CH = 12
    for k0 in range(0, len(zs), CH):
        zz = zs[k0:k0 + CH]
        x = np.repeat(XX[:, :, None], len(zz), 2); y = np.repeat(YY[:, :, None], len(zz), 2); z = np.broadcast_to(zz, x.shape).copy()
        vol[:, :, k0:k0 + CH] = cavern(x, y, z)
        if k0 % (CH * 10) == 0: log('sdf slab', k0, '/', len(zs))
    # the shafts open to the sky at the top of the volume; everywhere else the rock closes the volume
    vol[0], vol[-1], vol[:, 0], vol[:, :, 0], vol[:, :, -1] = 1, 1, 1, 1, 1
    np.save(os.path.join(BUILD, 'sdf.npy'), vol)
    v, f, n, _ = marching_cubes(vol, 0.0, spacing=(H, H, H), gradient_direction='descent')
    v += np.array([X0, Y0, Z0], np.float32)
    log('marching cubes', len(v), 'verts', len(f), 'tris')
    # what lies under the floor is never seen
    keep = ~(v[f][:, :, 1] < -0.45).all(1); f = f[keep]
    # out of the volume's top only the shafts' walls (nothing up there to see)
    # winding: make the faces face the air (the gradient's descent)
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    if (fn * n[f[:, 0]]).sum() < 0: f = f[:, [0, 2, 1]]
    used = np.unique(f); remap = np.full(len(v), -1, np.int64); remap[used] = np.arange(len(used)); v, f = v[used], remap[f]
    target = 1.0 - 760000 / len(f)
    v2, f2 = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=max(0.0, target), agg=6)
    log('simplified', len(f2), 'tris')
    # lightmap UVs: xatlas on slabs of the hall in parallel (whole, it takes half an hour), all at one texel density, the
    # slabs' atlases then shelf-packed into one 4k map
    tri = v2[f2]; area = 0.5 * np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1).sum()
    tpu = math.sqrt(4096 * 4096 * 0.74 / area)
    zc = tri[:, :, 2].mean(1); NS = 8; cuts = np.quantile(zc, np.linspace(0, 1, NS + 1)); cuts[-1] += 1
    jobs = []
    for k in range(NS):
        sel = np.where((zc >= cuts[k]) & (zc < cuts[k + 1]))[0]; ff = f2[sel]; used = np.unique(ff)
        rm = np.full(len(v2), -1, np.int64); rm[used] = np.arange(len(used)); jobs.append((v2[used].astype(np.float32), rm[ff].astype(np.uint32), tpu))
    from multiprocessing import Pool
    import pickle; cache = os.path.join(BUILD, 'atlas-cache.pkl')
    key = (len(v2), len(f2), float(v2.sum()))
    res = None
    if os.path.exists(cache):
        ck, cres = pickle.load(open(cache, 'rb'))
        if ck == key: res = cres; log('xatlas: cached')
    if res is None:
        with Pool(NS) as pool: res = pool.map(_atlas, jobs)
        pickle.dump((key, res), open(cache, 'wb'))
    log('xatlas slabs done')
    # shelf packing, tallest first; if it overflows 4096, everything is scaled down
    for scale in [1.0, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6]:
        order = sorted(range(NS), key=lambda k: -res[k][4][1]); x = y = rowh = 0; place = {}
        for k in order:
            w, h = [int(math.ceil(d * scale)) + 2 for d in res[k][4]]
            if x + w > 4096: x, y, rowh = 0, y + rowh, 0
            place[k] = (x, y); x += w; rowh = max(rowh, h)
        if y + rowh <= 4096: break
    P, F, U = [], [], []; off = 0
    for k in range(NS):
        pos, vmap, ff, uv, size = res[k]
        ox, oy = place[k]; P.append(pos[vmap]); F.append(ff + off); U.append(uv * np.array(size) * scale + np.array([ox + 1, oy + 1])); off += len(vmap)
    v3, f3, uvp = np.concatenate(P), np.concatenate(F), np.concatenate(U)
    log('xatlas slabs packed: scale', scale, 'texels/m', round(tpu * scale, 1), 'height used', y + rowh)
    np.savez(os.path.join(BUILD, 'shell.npz'), pos=v3.astype(np.float32), idx=f3.astype(np.uint32), uv=uvp.astype(np.float32), size=np.array([4096, 4096]))

# ---------------------------------------------------------------- the floor and the sand
FH = 0.08
fx0, fx1, fz0, fz1 = -36.0, 36.0, -6.0, L + 32.0
def build_floor(vol=None):
    from scipy import ndimage
    import fast_simplification
    gx = np.arange(fx0, fx1 + 1e-6, FH, dtype=np.float32); gz = np.arange(fz0, fz1 + 1e-6, FH, dtype=np.float32)
    PX, PZ = np.meshgrid(gx, gz, indexing='ij')
    # where the rock stands at knee height: the walls (from the cavern itself) and the columns
    wall = cavern(PX, np.full_like(PX, 0.6), PZ) > 0
    col = np.zeros_like(wall)
    for (cx, cz), s, r in zip(PILLARS, PSC, PROT):
        dx, dz = PX - cx, PZ - cz; ca, sa = math.cos(r), math.sin(r)
        u, w = dx * ca - dz * sa, dx * sa + dz * ca
        col |= (np.abs(u) < FHW * s) & (np.abs(w) < FHW * s)
    dW, iW = ndimage.distance_transform_edt(~wall, sampling=FH, return_indices=True)
    dC, iC = ndimage.distance_transform_edt(~col, sampling=FH, return_indices=True)
    tanR = math.tan(math.radians(32))
    # against the walls: the reach of each heap (and so its height) set by the wall point it leans on, so the scallops of the
    # crest, the lobes where it has slumped and the runnels down it all run straight down the slope
    wx, wz = gx[iW[0]], gz[iW[1]]
    reach = 5.2 + 2.6 * noise3(wx * 0.05, wz * 0.05, 1.0) + 1.6 * noise3(wx * 0.14, wz * 0.14, 2.0) + 0.5 * np.abs(noise3(wx * 0.5, wz * 0.5, 3.0))
    reach += 1.3 * noise3(wx * 0.33, wz * 0.33, 21.0) + 0.6 * noise3(wx * 0.8, wz * 0.8, 22.0)   # lobes and bays along the toe
    reach *= 0.35 + 0.65 * sst(-3, 10, PZ)                                       # thin near the entrance
    hw = smin((reach - dW) * tanR, 8.5 + 3 * noise3(wx * 0.04, wz * 0.04, 4.0), 3.0)
    # round the columns' feet: uneven heaps, higher on one side
    # (each heap's reach set by the bearing from its column's centre, so it swells and thins smoothly round the foot)
    hc = np.full_like(PX, -10.0)
    for (cx, cz), sc_, r in zip(PILLARS, PSC, PROT):
        dx, dz = PX - cx, PZ - cz; ca, sa = math.cos(r), math.sin(r); u, w = dx * ca - dz * sa, dx * sa + dz * ca
        d = np.hypot(np.maximum(np.abs(u) - FHW * sc_, 0), np.maximum(np.abs(w) - FHW * sc_, 0))
        a = np.arctan2(dz, dx); ka, kb = np.cos(a), np.sin(a)
        rc = 0.35 + 1.7 * np.maximum(0, 0.3 + noise3(ka * 1.1 + cx, kb * 1.1 + cz, 5.0)) + 0.25 * noise3(ka * 2.6 + cx, kb * 2.6, 6.0)
        top = 1.6 + 0.7 * noise3(ka * 0.8 + cx, kb * 0.8 + cz, 7.0)
        hc = np.maximum(hc, smin((rc - d) * tanR * 1.05, top, 0.8))
    h = smax(hw, hc, 0.4)
    # scree fans: cones of fallen rubble and sand at the foot of the walls, here and there
    rsf = np.random.RandomState(5)
    for i in range(70):
        sx = 1 if rsf.rand() < 0.5 else -1; fz = 3 + rsf.rand() * (L - 6); fx = sx * (W + 1.5 + rsf.rand() * 2.5); fh = 1.2 + rsf.rand() * 2.6
        cone = fh - np.hypot(PX - fx, (PZ - fz) * (0.8 + rsf.rand() * 0.4)) * tanR * (0.85 + rsf.rand() * 0.3)
        h = smax(h, cone + noise3(PX * 0.7 + i, PZ * 0.7, 30.0) * 0.25, 0.8)
    # drifts along the back wall's foot either side of the arches (none in front of the leader)
    h = np.where(np.abs(PX) < 7.5, np.minimum(h, np.maximum(0, (np.abs(PX) - 5.5) * tanR) + np.maximum(0, (PZ - L - 1) * tanR)), h)
    # the crowd stands on the floor: the sand only reaches its edge as a toe
    crowdEdge = W - 3.4 - np.maximum(0, PZ - AZ + 6) * 0.9
    inCrowd = (PZ > 4.2) & (PZ < AZ + 2.5)
    h = np.where(inCrowd, np.minimum(h, np.maximum(0, (np.abs(PX) - crowdEdge + 1.2) * tanR)), h)
    k = sst(0.0, 0.6, h)
    # the slope's own detail: runnels down it (constant along the fall line), scallops and slump scars across it, ripples
    run = (1 - np.abs(noise3(wx * 0.9, wz * 0.9, 8.0))) ** 4 * 0.45 + (1 - np.abs(noise3(wx * 2.2, wz * 2.2, 9.0))) ** 4 * 0.15 + (1 - np.abs(noise3(wx * 0.35, wz * 0.35, 23.0))) ** 3 * 0.5
    scal = np.abs(noise3(PX * 0.35, PZ * 0.35, 10.0)) * 0.35 + noise3(PX * 0.9, PZ * 0.9, 11.0) * 0.1
    slump = np.maximum(0, noise3(wx * 0.25, wz * 0.25 + dW * 0.15, 12.0)) * 0.6 * sst(0.2, 1.5, h) * sst(4, 1.5, h)
    rip = noise3(PX * 3.0, PZ * 3.0, 13.0) * 0.025 + noise3(PX * 7.0, PZ * 7.0, 14.0) * 0.01
    h = h + k * (-run * sst(0.4, 2.0, h) + scal * 0.5 - 0.12 + slump) + rip * k
    h = np.maximum(h, 0)
    # the floor itself: flat, worn, a little uneven
    h += noise3(PX * 0.25, PZ * 0.25, 15.0) * 0.04 + noise3(PX * 1.1, PZ * 1.1, 16.0) * 0.012
    # the dais: a low shelf of the bedrock left standing, its edge broken; a wider lower step below it
    for r0, hh, kk, zc in [(2.2, 0.36, 3.0, AZ + 0.15), (3.2, 0.36 * 0.42, 9.0, AZ + 0.4)]:
        dx, dz = PX, (PZ - zc) / 0.86; a = np.arctan2(dz, dx); rr = np.sqrt(dx * dx + dz * dz)
        rim = r0 * (1 + noise3(np.cos(a) * 1.3 + kk, np.sin(a) * 1.3, kk) * 0.22 + noise3(np.cos(a) * 5 + kk, np.sin(a) * 5, kk) * 0.05)
        top = hh - np.maximum(0, rr / rim - 0.8) * 0.06 + noise3(PX * 2, PZ * 2, kk) * 0.008
        h = np.maximum(h, np.where(rr < rim, top, top * sst(rim + 0.06, rim, rr)))
    # only what lies inside the cavern (a margin under the walls)
    # (judged at the sand's own height: where a drift climbs a wall that leans back, it must not end in the open)
    inside = cavern(PX, np.maximum(h, 0.6), PZ) < 1.0
    inside = ndimage.binary_dilation(inside, iterations=3)
    np.savez(os.path.join(BUILD, 'floor-h.npz'), h=h.astype(np.float32), gx=gx, gz=gz)
    # the height for hall.js (25 cm grid), to set things on the ground
    sub = int(round(0.25 / FH)); hs = h[::3, ::3] if sub == 3 else h[::sub, ::sub]
    hdr = np.array([fx0, fz0, FH * 3, 0], np.float32); dims = np.array(hs.shape, np.uint32)
    with open(os.path.join(OUT, 'floor-h.bin'), 'wb') as fo: fo.write(hdr.tobytes()); fo.write(dims.tobytes()); fo.write(hs.T.astype(np.float16).tobytes())
    # the mesh: the grid, simplified where it is flat
    nx, nz = h.shape
    pos = np.stack([PX, h, PZ], -1).reshape(-1, 3).astype(np.float32)
    ii = np.arange(nx * nz).reshape(nx, nz)
    a, b, c, d = ii[:-1, :-1], ii[1:, :-1], ii[:-1, 1:], ii[1:, 1:]
    keepq = (inside[:-1, :-1] | inside[1:, 1:])
    tri = np.concatenate([np.stack([a, c, b], -1)[keepq], np.stack([b, c, d], -1)[keepq]]).astype(np.int32)
    used = np.unique(tri); remap = np.full(len(pos), -1, np.int64); remap[used] = np.arange(len(used)); pos, tri = pos[used], remap[tri].astype(np.int32)
    log('floor grid', len(tri), 'tris')
    v2, f2 = fast_simplification.simplify(pos, tri, target_reduction=1 - 420000 / len(tri), agg=7)
    log('floor simplified', len(f2))
    uv = np.stack([(v2[:, 0] - fx0) / (fx1 - fx0), (v2[:, 2] - fz0) / (fz1 - fz0)], -1).astype(np.float32)
    np.savez(os.path.join(BUILD, 'floor.npz'), pos=v2.astype(np.float32), idx=f2.astype(np.uint32), uv=uv, rect=np.array([fx0, fz0, fx1, fz1], np.float32))
    return h, gx, gz

# ---------------------------------------------------------------- the columns
def build_columns():
    # square prisms, a hair of chamfer on each arris (so the edge can catch the light), straight up out of the floor into the
    # rock; one lightmap strip per column, wrapped round it; glyph UVs: x = face number + across the face (0..1), y = metres up
    LM_W, LM_H, LMY = 4096, 2048, 64.0   # (the lightmap covers the first 64 m; above, inside the shafts, it clamps)
    YS = [0, 0.5, 1.5, 3, 5, 8, 12, 17, 23, 30, 38, 46, 54, 64, COL_TOP]
    pos, uv0, uv1, nrm, idx = [], [], [], [], []
    n = len(PILLARS); sw = LM_W / n
    for ci, ((cx, cz), s, r) in enumerate(zip(PILLARS, PSC, PROT)):
        hw = FHW * s; ch = 0.03
        ca, sa = math.cos(r), math.sin(r)
        # the ring of corners going round: each face from (corner+chamfer) to (next corner-chamfer), and the chamfer between
        corners = [(hw, hw), (-hw, hw), (-hw, -hw), (hw, -hw)]
        ring = []   # (x, z, face-or-chamfer normal, u along perimeter)
        per = 0.0; pts = []
        for k in range(4):
            (ax, az), (bx, bz) = corners[k], corners[(k + 1) % 4]
            ex, ez = (bx - ax) / (2 * hw), (bz - az) / (2 * hw)
            pts.append(((ax + ex * ch, az + ez * ch), (bx - ex * ch, bz - ez * ch), k))
        segs = []
        for k in range(4):
            p0, p1, f = pts[k]; q0 = pts[(k + 1) % 4][0]
            segs.append((p0, p1, f, True)); segs.append((p1, q0, f, False))
        total = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b, _, _ in segs)
        u = 0.0
        for (p0, p1, f, isface) in segs:
            ln = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
            tx, tz = (p1[0] - p0[0]) / ln, (p1[1] - p0[1]) / ln; nx_, nz_ = tz, -tx
            if nx_ * (p0[0] + p1[0]) + nz_ * (p0[1] + p1[1]) < 0: nx_, nz_ = -nx_, -nz_
            base = len(pos)
            for j, y in enumerate(YS):
                for t, (px, pz) in enumerate((p0, p1)):
                    wx, wz = cx + px * ca - pz * sa, cz + px * sa + pz * ca
                    pos.append((wx, y, wz)); nrm.append((nx_ * ca - nz_ * sa, 0, nx_ * sa + nz_ * ca))
                    uu = (u + (ln if t else 0)) / total
                    uv1.append(((ci * sw + 4 + uu * (sw - 8)) / LM_W, min(y, LMY) / LMY * (LM_H - 8) / LM_H + 4 / LM_H))
                    gu = (ci * 4 + f) + (((px * tx + pz * tz) + hw) / (2 * hw) if isface else (1.0 if t == 0 else 0.0))
                    uv0.append((gu, y))
            for j in range(len(YS) - 1):
                a0 = base + j * 2; idx += [(a0, a0 + 1, a0 + 2), (a0 + 1, a0 + 3, a0 + 2)]
            u += ln
    pos, nrm, uv0, uv1, idx = [np.array(a, np.float32) for a in (pos, nrm, uv0, uv1)] + [np.array(idx, np.uint32)]
    # winding: outward
    fn = np.cross(pos[idx[:, 1]] - pos[idx[:, 0]], pos[idx[:, 2]] - pos[idx[:, 0]])
    if (fn * nrm[idx[:, 0]]).sum() < 0: idx = idx[:, [0, 2, 1]]
    np.savez(os.path.join(BUILD, 'columns.npz'), pos=pos, nrm=nrm, uv0=uv0, uv1=uv1, idx=idx, size=np.array([LM_W, LM_H]))
    log('columns', len(idx), 'tris')

# ---------------------------------------------------------------- the inscriptions
def build_glyphs():
    # one face's worth of carving, 4.2 m across and 16.8 m high (it repeats up the column, each face offset): vertical lines of
    # signs, each line its own spacing, broken into runs with blank stretches between, some lines left empty; each sign three
    # to six strokes (bars, hooks, dots, a ring) on a 3 x 4 lattice, cut a few millimetres into the stone with a V section
    from scipy import ndimage
    GW, GH = 1024, 4096; mpp = 4.2 / GW
    rs = np.random.RandomState(7)
    hgt = np.zeros((GH, GW), np.float32)
    yy, xx = np.mgrid[0:GH, 0:GW].astype(np.float32) * mpp
    def stroke(x0, y0, x1, y1, w):
        # rasterise a bar as a V-cut (depth 1 at the centre line)
        bx0, bx1 = int(max(0, (min(x0, x1) - w) / mpp)), int(min(GW, (max(x0, x1) + w) / mpp + 2))
        by0, by1 = int(max(0, (min(y0, y1) - w) / mpp)), int(min(GH, (max(y0, y1) + w) / mpp + 2))
        if bx1 <= bx0 or by1 <= by0: return
        X, Y = xx[by0:by1, bx0:bx1], yy[by0:by1, bx0:bx1]
        dx, dy = x1 - x0, y1 - y0; ll = dx * dx + dy * dy + 1e-9
        t = np.clip(((X - x0) * dx + (Y - y0) * dy) / ll, 0, 1)
        dd = np.sqrt((X - x0 - t * dx) ** 2 + (Y - y0 - t * dy) ** 2)
        hgt[by0:by1, bx0:bx1] = np.maximum(hgt[by0:by1, bx0:bx1], np.clip(1 - dd / w, 0, 1))
    # blocks of text stacked up the face, blank stretches between; each block rows of rune-like signs (a stem, with
    # branches, bars, hooks or a dot off it), the rows not quite even, the blocks not all the full width
    margin, y = 0.28, 0.6
    while y < 16.8 - 0.5:
        if rs.rand() < 0.28: y += 0.6 + rs.rand() * 1.6; continue          # a blank stretch
        ch = 0.2 + rs.rand() * 0.12; cw = ch * (0.6 + rs.rand() * 0.2); lead = ch * (1.45 + rs.rand() * 0.3)
        nrows = rs.randint(2, 14); bw = 4.2 - 2 * margin if rs.rand() < 0.6 else (4.2 - 2 * margin) * (0.35 + rs.rand() * 0.4)
        bx = margin + (rs.rand() * (4.2 - 2 * margin - bw) if bw < 4.2 - 2 * margin else 0)
        for row in range(nrows):
            if y + ch > 16.6: break
            x = bx + rs.rand() * cw * 0.5; xend = bx + bw - cw * (rs.rand() * 3)
            while x < xend - cw:
                if rs.rand() < 0.1: x += cw * 1.4; continue                  # a space between words
                sw = 0.026 + rs.rand() * 0.01; yb = y + (rs.rand() - 0.5) * ch * 0.06
                stem = rs.rand() < 0.8; sx = x + cw * (0.5 if rs.rand() < 0.6 else rs.choice([0.0, 1.0]))
                if stem: stroke(sx, yb, sx, yb + ch, sw)
                for _ in range(rs.randint(1, 4) if stem else rs.randint(2, 4)):
                    k = rs.rand(); t0 = rs.choice([0.0, 0.33, 0.5, 0.66, 1.0]) * ch
                    if k < 0.4:   # a branch off the stem, up or down
                        side = rs.choice([-1, 1]); stroke(sx, yb + t0, sx + side * cw * 0.5, yb + t0 + rs.choice([-1, 1]) * ch * 0.3, sw)
                    elif k < 0.65: # a bar across
                        stroke(x, yb + t0, x + cw, yb + t0, sw)
                    elif k < 0.85: # a short hook from the top or bottom
                        e = rs.choice([0.0, ch]); stroke(sx, yb + e, sx + rs.choice([-1, 1]) * cw * 0.45, yb + e, sw)
                    else:          # a dot
                        px = x + rs.rand() * cw; py = yb + rs.rand() * ch; stroke(px, py, px + 0.001, py + 0.001, sw * 1.5)
                x += cw * (1.25 + rs.rand() * 0.3)
            y += lead
        y += 0.25 + rs.rand() * 0.5
    # height (carved down), normals from it (y up the face, x across)
    hgt = ndimage.gaussian_filter(hgt, 0.7)
    depth = hgt * 0.012   # metres
    gy, gxx = np.gradient(-depth, mpp)
    nz = np.ones_like(gy); nn = np.sqrt(gxx * gxx + gy * gy + nz * nz)
    nx, ny = -gxx / nn, -gy / nn
    from PIL import Image
    img = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, 1 - hgt, np.ones_like(hgt)], -1)
    img = (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)[::-1]   # row 0 at the top of the image = top of the face
    Image.fromarray(img[:, :, :3], 'RGB').resize((GW // 2, GH // 2), Image.LANCZOS).save(os.path.join(OUT, 'glyphs.png'), optimize=True)   # (2 mm a texel would be wasted: 4 mm)
    log('glyphs', os.path.getsize(os.path.join(OUT, 'glyphs.png')) // 1024, 'KB')

# ---------------------------------------------------------------- the probes, and the stones
def build_probes(h, gx, gz):
    PXS = np.arange(-26, 26.01, 2.0); PZS = np.arange(-2, L + 14.01, 2.0); PYS = np.array([0.5, 1.2, 2.2, 4.0, 8.0])
    P = np.stack(np.meshgrid(PXS, PYS, PZS, indexing='ij'), -1).reshape(-1, 3).astype(np.float32)
    d = cavern(P[:, 0], P[:, 1], P[:, 2])
    hi = np.clip(np.round((P[:, 0] - gx[0]) / FH).astype(int), 0, len(gx) - 1); hj = np.clip(np.round((P[:, 2] - gz[0]) / FH).astype(int), 0, len(gz) - 1)
    ok = (d < -0.15) & (h[hi, hj] < P[:, 1] - 0.08)
    for (cx, cz), s in zip(PILLARS, PSC): ok &= np.hypot(P[:, 0] - cx, P[:, 2] - cz) > FHW * s * 1.45 + 0.1
    np.savez(os.path.join(BUILD, 'probes.npz'), pos=P, ok=ok, dims=np.array([len(PXS), len(PYS), len(PZS)]), x0=np.array([PXS[0], PZS[0]]), step=np.array([2.0, 2.0]), ys=PYS)
    log('probes', len(P), 'valid', int(ok.sum()))

def build_rocks(h, gx, gz):
    # fallen stone: (set, x, z, size, yaw, tilts, y-squash); seated on the sand in hall.js and in Blender alike
    rs = np.random.RandomState(11); out = []
    hat = lambda x, z: float(h[int(np.clip(round((x - gx[0]) / FH), 0, len(gx) - 1)), int(np.clip(round((z - gz[0]) / FH), 0, len(gz) - 1))])
    def rock(x, z, sz, tilt, sy=1.0):
        out.append(dict(s=int(rs.randint(0, 4)), x=round(float(x), 3), z=round(float(z), 3), y=round(hat(x, z), 3), sz=[round(float(sz * (0.8 + rs.rand() * 0.4)), 3), round(float(sz * sy * (0.75 + rs.rand() * 0.5)), 3), round(float(sz * (0.8 + rs.rand() * 0.4)), 3)],
                        r=[round(float((rs.rand() - 0.5) * tilt), 3), round(float(rs.rand() * 6.283), 3), round(float((rs.rand() - 0.5) * tilt), 3)]))
    for i in range(520):   # gravel along the toe of the wall drifts
        sx = 1 if rs.rand() < 0.5 else -1; rock(sx * (W - 7.5 + rs.rand() ** 1.5 * 7), 1 + rs.rand() * (L - 2), 0.05 + rs.rand() ** 3 * 0.6, 1.4)
    for (cx, cz), s in zip(PILLARS, PSC):   # rubble round the columns' feet
        for i in range(26):
            a = rs.rand() * 6.283; r = CR * s + 0.3 + rs.rand() ** 1.6 * 3.5; rock(cx + math.cos(a) * r, cz + math.sin(a) * r, 0.08 + rs.rand() ** 3 * 1.0, 1.4)
    for i in range(170):   # blocks fallen from the walls, half buried in the drifts
        sx = 1 if rs.rand() < 0.5 else -1; rock(sx * (W - 4 + rs.rand() * 4), 1 + rs.rand() * (L - 2), 0.15 + rs.rand() ** 2.5 * 1.6, 1.2)
    for i in range(50):    # along the back wall
        sx = 1 if rs.rand() < 0.5 else -1; rock(sx * (8 + rs.rand() * (W - 10)), L - 5 + rs.rand() * 4, 0.15 + rs.rand() ** 2.5 * 1.3, 1.2)
    # gravel: thousands of small stones strewn on the lower slopes of the drifts and round the columns' feet
    n = 0
    while n < 3400:
        x, z = (rs.rand() * 2 - 1) * (W + 3), 1 + rs.rand() * (L + 8); hh = hat(x, z)
        nearc = min(math.hypot(x - cx, z - cz) - CR * s for (cx, cz), s in zip(PILLARS, PSC))
        if (0.04 < hh < 1.4 and rs.rand() < 0.8) or (nearc < 2.2 and hh < 1.8):
            rock(x, z, 0.025 + rs.rand() ** 2.2 * 0.16, 3.0); n += 1
    # none on the crowd's floor, the path, the dais
    out = [r for r in out if not (abs(r['x']) < W - 4.4 - max(0, r['z'] - AZ + 6) * 0.9 and 4.2 < r['z'] < AZ + 2.5 and r['y'] < 0.15 and r['sz'][0] < 0.5) or r['sz'][0] < 0.12]
    out = [r for r in out if math.hypot(r['x'], (r['z'] - AZ) * 1.12) > 4.6 and abs(r['x']) > 2.2]
    json.dump(out, open(os.path.join(BUILD, 'rocks.json'), 'w'))
    json.dump(out, open(os.path.join(OUT, 'rocks.json'), 'w'), separators=(',', ':'))
    log('rocks', len(out))

def write_layout():
    sd = math.radians(SUN_TILT); sa = math.radians(SUN_AZ)
    sun = [math.sin(sd) * math.sin(sa), math.cos(sd), math.sin(sd) * math.cos(sa)]   # toward the sun
    lay = dict(W=W, L=L, AZ=AZ, FHW=FHW, CR=CR, VAULT=VAULT, BAY_R=BAY_R, BAY_TOP=BAY_TOP, SKY_Y=SKY_Y, COL_TOP=COL_TOP, OPENING_Y=OPENING_Y,
               PILLARS=PILLARS, PROT=PROT, PSC=PSC, OC=OC, ARCH=ARCH, GLOWP=GLOWP, SUN=sun, SHAFT_R=[CR * s + SHAFT_GAP for s in PSC])
    json.dump(lay, open(os.path.join(OUT, 'layout.json'), 'w'), indent=1)

if __name__ == '__main__':
    what = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else {'shell', 'floor', 'columns', 'glyphs'}
    write_layout()
    if 'columns' in what: build_columns()
    if 'glyphs' in what: build_glyphs()
    if 'floor' in what:
        h, gx, gz = build_floor(); build_probes(h, gx, gz); build_rocks(h, gx, gz)
    if 'shell' in what: build_shell()
    log('done')
