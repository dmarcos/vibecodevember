# Repacks the rigged grey alien (assets/grey_alien.glb, from Fab) for the web: 4K textures down to 2K JPEG, its one
# animation take dropped (the film poses the skeleton itself). Mesh, skin weights and skeleton are kept as they are.
#   python3 tools/prepare-grey-alien.py
import json, struct, io
from PIL import Image
SRC = 'assets/grey_alien.glb'; DST = 'assets/models/aliens/grey.glb'
b = open(SRC, 'rb').read()
jl = struct.unpack_from('<I', b, 12)[0]; J = json.loads(b[20:20 + jl]); binc = b[20 + jl + 8:]
views = [binc[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in J['bufferViews']]
def jpeg(data, size, q):
    im = Image.open(io.BytesIO(data)).convert('RGB').resize((size, size), Image.LANCZOS)
    o = io.BytesIO(); im.save(o, 'JPEG', quality=q, optimize=True); return o.getvalue()
sizes = {0: (2048, 88), 1: (1024, 85), 2: (2048, 92)}   # base colour, metal/roughness, normal
for i, im in enumerate(J['images']):
    v = im['bufferView']; views[v] = jpeg(views[v], *sizes[i]); im['mimeType'] = 'image/jpeg'
# drop the animation and the bytes only it used
used = set()
for a in J.pop('animations', []):
    for s in a['samplers']: used |= {s['input'], s['output']}
keep_acc = [i for i in range(len(J['accessors'])) if i not in used]
remap_acc = {o: n for n, o in enumerate(keep_acc)}
dead_views = {J['accessors'][i]['bufferView'] for i in used} - {J['accessors'][i].get('bufferView') for i in keep_acc}
J['accessors'] = [J['accessors'][i] for i in keep_acc]
def fix_acc(o):
    if isinstance(o, dict):
        for k, v in o.items():
            if k in ('POSITION', 'NORMAL', 'TANGENT', 'TEXCOORD_0', 'COLOR_0', 'JOINTS_0', 'WEIGHTS_0', 'indices', 'inverseBindMatrices') and isinstance(v, int): o[k] = remap_acc[v]
            else: fix_acc(v)
    elif isinstance(o, list):
        for v in o: fix_acc(v)
fix_acc(J['meshes']); fix_acc(J['skins'])
keep_v = [i for i in range(len(J['bufferViews'])) if i not in dead_views]; remap_v = {o: n for n, o in enumerate(keep_v)}
J['bufferViews'] = [J['bufferViews'][i] for i in keep_v]; views = [views[i] for i in keep_v]
for a in J['accessors']: a['bufferView'] = remap_v[a['bufferView']]
for im in J['images']: im['bufferView'] = remap_v[im['bufferView']]
out = bytearray()
for i, v in enumerate(J['bufferViews']):
    while len(out) % 4: out.append(0)
    v['byteOffset'] = len(out); v['byteLength'] = len(views[i]); out += views[i]
while len(out) % 4: out.append(0)
J['buffers'][0]['byteLength'] = len(out)
js = json.dumps(J, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
glb = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(out)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(out), 0x004E4942) + out
open(DST, 'wb').write(glb); print('wrote', DST, round(len(glb) / 1e6, 2), 'MB')
