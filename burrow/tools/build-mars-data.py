# Builds the planet datasets for the EDL prologue from public NASA/USGS products.
#   python3 -I tools/build-mars-data.py <source dir>
# Source files (all public domain):
#   g16.img      MOLA MEGDR 16 px/deg global topography  (PDS: mgs-m-mola-5-megdr-l3-v1/mgsl_300x/meg016/megt90n000eb.img)
#   r128.img     MOLA MEGDR 128 px/deg, 0-44N 0-90E      (PDS: .../meg128/megt44n000hb.img)
#   JEZ_ctx_B_soc_008_DTM_MOLAtopography_DeltaGeoid_20m_Eqc_latTs0_lon0.tif  Mars 2020 TRN CTX DEM of Jezero (USGS, mosaic/mars2020_trn/CTX)
#   JEZ_ctx_B_soc_008_orthoMosaic_6m_Eqc_latTs0_lon0.tif                     Mars 2020 TRN CTX orthomosaic of Jezero
#   ctx_reg.png  Mars Trek "Jezero_CTX_BlockAdj_dd" tiles, level 9, 75.2-78.8E 16-19.4N, stitched
#   mdim_reg.png Mars Trek "Mars_Viking_MDIM21_ClrMosaic_global_232m" tiles, level 7, 67-88E 8-29N, stitched
#   r128_180.img MOLA MEGDR 128 px/deg, 0-44N 180-270E    (PDS: .../meg128/megt44n180hb.img), for Olympus Mons
#   mdim_oly.png the same Viking layer, level 7, 216-236E 9-29N (trek.py ... -144 -124 9 29), for Olympus Mons
# Writes assets/nasa/: heights as gzipped float16 (km) grids + mars_data.json, imagery as jpg.
import sys, os, json, gzip
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
src = sys.argv[1]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'nasa')
meta = {'heights': [], 'colours': []}

def mean2(a):  # 2x2 box downsample
    h, w = a.shape[0] // 2 * 2, a.shape[1] // 2 * 2
    return a[:h, :w].reshape(h // 2, 2, w // 2, 2).mean(axis=(1, 3))

def put_height(name, km, lon0, lon1, lat0, lat1, note):
    # rows run north to south in the sources; flip so row 0 is the south edge (texture v = 0)
    a = np.ascontiguousarray(km[::-1].astype(np.float16))
    with gzip.open(os.path.join(out, name), 'wb', 6) as f: f.write(a.tobytes())
    meta['heights'].append({'file': name, 'w': a.shape[1], 'h': a.shape[0], 'box': [lon0, lon1, lat0, lat1], 'note': note})
    print(name, a.shape, float(km.min()), float(km.max()), os.path.getsize(os.path.join(out, name)) // 1024, 'KB')

def put_colour(name, im, lon0, lon1, lat0, lat1, gray, note, q=88):
    im.save(os.path.join(out, name), quality=q)
    meta['colours'].append({'file': name, 'box': [lon0, lon1, lat0, lat1], 'gray': gray, 'note': note})
    print(name, im.size, os.path.getsize(os.path.join(out, name)) // 1024, 'KB')

# global MOLA, 16 px/deg, lat 90..-90, lon 0..360 east -> 8 px/deg
g = np.fromfile(os.path.join(src, 'g16.img'), dtype='>i2').reshape(2880, 5760).astype(np.float32) / 1000
put_height('mola_global.bin.gz', mean2(g), 0, 360, -90, 90, 'MOLA MEGDR 8 px/deg')

# regional MOLA, 128 px/deg over 0..44N, 0..90E
r = np.fromfile(os.path.join(src, 'r128.img'), dtype='>i2').reshape(5632, 11520).astype(np.float32) / 1000
def crop(lon0, lon1, lat0, lat1):
    return r[int((44 - lat1) * 128):int((44 - lat0) * 128), int(lon0 * 128):int(lon1 * 128)]
put_height('mola_region.bin.gz', mean2(crop(64, 90, 5, 31)), 64, 90, 5, 31, 'MOLA MEGDR 64 px/deg')
put_height('mola_jezero.bin.gz', crop(73.5, 81.5, 14.5, 22.5), 73.5, 81.5, 14.5, 22.5, 'MOLA MEGDR 128 px/deg')

# Mars 2020 TRN CTX DEM (20 m) and orthomosaic (6 m), same footprint
B = [77.1605, 77.6990, 18.2110, 18.7212]
d = np.array(Image.open(os.path.join(src, 'JEZ_ctx_B_soc_008_DTM_MOLAtopography_DeltaGeoid_20m_Eqc_latTs0_lon0.tif')), dtype=np.float32)
bad = ~(d > -1e5)
if bad.any():  # fill no-data from the MOLA grid underneath
    m = crop(*B); mm = np.array(Image.fromarray(m * 1000).resize((d.shape[1], d.shape[0]), Image.BILINEAR)); d[bad] = mm[bad]
print('ctx dem no-data px', int(bad.sum()))
put_height('ctx_dem.bin.gz', d / 1000, *B, 'Mars 2020 TRN CTX DEM 20 m')
o = Image.open(os.path.join(src, 'JEZ_ctx_B_soc_008_orthoMosaic_6m_Eqc_latTs0_lon0.tif')).convert('L')
put_colour('ctx_jezero.jpg', o.resize((4096, round(4096 * o.size[1] / o.size[0])), Image.LANCZOS), 77.1605, 77.6992, 18.2110, 18.7212, True, 'Mars 2020 TRN CTX orthomosaic 6 m', 86)

c = Image.open(os.path.join(src, 'ctx_reg.png')).convert('L')
put_colour('ctx_region.jpg', c, 75.2, 78.8, 16.0, 19.4, True, 'CTX mosaic, Mars Trek, ~80 m')
m = Image.open(os.path.join(src, 'mdim_reg.png')).convert('RGB')
put_colour('mdim_region.jpg', m.resize((3072, 3072), Image.LANCZOS), 67, 88, 8, 29, False, 'Viking MDIM 2.1, Mars Trek, ~230 m')

# Olympus Mons, for the opening shot from space
o = np.fromfile(os.path.join(src, 'r128_180.img'), dtype='>i2').reshape(5632, 11520).astype(np.float32) / 1000
put_height('mola_olympus.bin.gz', mean2(o[int((44 - 29) * 128):int((44 - 9) * 128), int(36 * 128):int(56 * 128)]), 216, 236, 9, 29, 'MOLA MEGDR 64 px/deg, Olympus Mons')
m = Image.open(os.path.join(src, 'mdim_oly.png')).convert('RGB')
put_colour('mdim_olympus.jpg', m.resize((3072, 3072), Image.LANCZOS), 216, 236, 9, 29, False, 'Viking MDIM 2.1, Mars Trek, ~230 m, Olympus Mons')

json.dump(meta, open(os.path.join(out, 'mars_data.json'), 'w'), indent=1)
