# Packs the hall's baked light (tools/hall-blender.py ... bake) for the web:
#   python3 tools/hall-encode.py <build-dir>
# lm_<name>.npy (float, Blender's rows bottom-up) -> assets/hall/lm-<name>.webp: each channel log-encoded,
#   w = log2(1 + a v) / log2(1 + a vmax), so the dark (most of the hall) keeps its gradations in 8 bits; decoded in hall.js as
#   v = (exp2(w * log2(1 + a vmax)) - 1) / a. Lightly filtered first (the bake's last noise), within the charts only.
# lm_probes.npy -> assets/hall/probes.bin: the irradiance probe grid (an ambient cube per point, float16).
# The numbers needed to decode go into assets/hall/lightmaps.json.
import os, sys, json
import numpy as np
from PIL import Image
from scipy import ndimage

BUILD = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'hall')
meta = {}
A_K = 2000.0   # (vmax / the smallest value kept apart from black)

for name in ('shell', 'floor', 'columns'):
    p = os.path.join(BUILD, f'lm_{name}.npy')
    if not os.path.exists(p): continue
    v = np.load(p).astype(np.float32)[::-1]                    # top row first
    cov = v.max(2) > 0                                            # texels some chart covers (or the bake's margin)
    # normalised convolution inside the charts: a light 1.2 px blur that does not pull black in from outside them
    sig = float(os.environ.get('LMBLUR', '1.0'))
    if sig > 0:
        wgt = ndimage.gaussian_filter(cov.astype(np.float32), sig)
        v = np.stack([ndimage.gaussian_filter(v[:, :, c] * cov, sig) for c in range(3)], -1) / np.maximum(wgt, 1e-4)[:, :, None]
        v *= cov[:, :, None]
        # (and grow the charts by a few texels, for the mip levels)
        for _ in range(4):
            m = v.max(2) > 0; g = ndimage.grey_dilation(v, size=(3, 3, 1)); v = np.where(m[:, :, None], v, g)
    # (the floor's light is soft, its pools' edges a metre wide: half resolution is plenty)
    if name == 'floor':
        h2, w2 = v.shape[0] // 2 * 2, v.shape[1] // 2 * 2
        v = v[:h2, :w2].reshape(h2 // 2, 2, w2 // 2, 2, 3).mean((1, 3)); cov = v.max(2) > 0
    vmax = float(np.percentile(v[cov], 99.97)) * 1.15
    a = A_K / vmax; K = np.log2(1 + a * vmax)
    w = np.log2(1 + a * np.clip(v, 0, vmax)) / K
    img = (np.clip(w, 0, 1) * 255 + 0.5).astype(np.uint8)
    q = int(os.environ.get('LMQ', '90'))
    Image.fromarray(img, 'RGB').save(os.path.join(OUT, f'lm-{name}.webp'), quality=q, method=6)
    meta[name] = dict(a=a, K=float(K), vmax=vmax, size=[v.shape[1], v.shape[0]])
    print(name, v.shape, 'vmax', round(vmax, 3), 'mean', v[cov].mean(0).round(4), os.path.getsize(os.path.join(OUT, f'lm-{name}.webp')) // 1024, 'KB')

pp = os.path.join(BUILD, 'lm_probes.npy')
if os.path.exists(pp):
    img = np.load(pp).astype(np.float32)   # Blender rows bottom-up, as baked
    Pz = np.load(os.path.join(BUILD, 'probes.npz')); P, ok, dims = Pz['pos'], Pz['ok'], Pz['dims']
    n = len(P); CELL = 4; G = 1024 // CELL
    cells = np.arange(n * 6); cx, cy = cells % G, cells // G
    vals = np.zeros((n * 6, 3), np.float32)
    for dx in (1, 2):
        for dy in (1, 2): vals += img[cy * CELL + dy, cx * CELL + dx]
    vals = (vals / 4).reshape(n, 6, 3)
    # the probes inside the rock or the sand: filled in from their neighbours
    grid = vals.reshape(dims[0], dims[1], dims[2], 6, 3); okg = ok.reshape(dims[0], dims[1], dims[2]).copy()
    for it in range(40):
        if okg.all(): break
        acc = np.zeros_like(grid); cnt = np.zeros(okg.shape, np.float32)
        for ax in range(3):
            for sgn in (-1, 1):
                sh_ok = np.roll(okg, sgn, ax); sh_v = np.roll(grid, sgn, ax)
                # (no wrap-around)
                edge = [slice(None)] * 3; edge[ax] = 0 if sgn == 1 else -1; sh_ok[tuple(edge)] = False
                acc += sh_v * sh_ok[..., None, None]; cnt += sh_ok
        fill = (~okg) & (cnt > 0)
        grid[fill] = acc[fill] / cnt[fill][:, None, None]; okg |= fill
    hdr = dict(dims=[int(d) for d in dims], x0=float(Pz['x0'][0]), z0=float(Pz['x0'][1]), step=float(Pz['step'][0]), ys=[float(y) for y in Pz['ys']])
    # layout: x fastest? -> [z][y][x][face][rgb] so hall.js indexes ((iz * ny + iy) * nx + ix) * 18
    out = grid.transpose(2, 1, 0, 3, 4).astype(np.float16)
    out.tofile(os.path.join(OUT, 'probes.bin'))
    meta['probes'] = hdr
    print('probes', grid.shape, 'mean', grid.mean((0, 1, 2, 3)).round(4), 'max', grid.max().round(3))

mp = os.path.join(OUT, 'lightmaps.json')
old = json.load(open(mp)) if os.path.exists(mp) else {}
old.update(meta); json.dump(old, open(mp, 'w'), indent=1)
