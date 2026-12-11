# Repacks the Sketchfab grey alien (Graphetta, CC-BY 4.0) for the web: textures down from 4K PNG to 2K/1K JPEG,
# and, with --probe, prints width profiles of the mesh by height so the skeleton's joints can be placed.
#   python3 tools/prepare-alien.py [--probe]
import json, struct, io, sys, numpy as np
from PIL import Image
SRC = 'assets/models/aliens/realistic_alien_grey_mid_poli.glb'; DST = 'assets/models/aliens/alien.glb'
b = open(SRC, 'rb').read()
jl = struct.unpack_from('<I', b, 12)[0]; J = json.loads(b[20:20 + jl]); binc = b[20 + jl + 8:]
views = [binc[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in J['bufferViews']]

def world_positions(mesh_node):
    # glTF column-major matrices down the node chain
    parent = {c: i for i, n in enumerate(J['nodes']) for c in n.get('children', [])}
    M = np.eye(4); i = mesh_node
    while i is not None:
        n = J['nodes'][i]
        if 'matrix' in n: M = np.array(n['matrix']).reshape(4, 4).T @ M
        i = parent.get(i)
    acc = J['accessors'][J['meshes'][J['nodes'][mesh_node]['mesh']]['primitives'][0]['attributes']['POSITION']]
    bv = J['bufferViews'][acc['bufferView']]
    p = np.frombuffer(binc, dtype=np.float32, count=acc['count'] * 3, offset=bv.get('byteOffset', 0) + acc.get('byteOffset', 0)).reshape(-1, 3)
    return (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]

if '--probe' in sys.argv:
    P = world_positions(5)
    print('bounds', P.min(0).round(3), P.max(0).round(3))
    cx = (P[:, 0].min() + P[:, 0].max()) / 2
    for y in np.arange(0.0, P[:, 1].max(), 0.025):
        s = P[np.abs(P[:, 1] - y) < 0.006]
        if not len(s): continue
        xs = np.sort(s[:, 0] - cx)
        # clusters along x (gaps > 2 cm): limbs vs torso
        cl, st = [], xs[0]
        for a, c in zip(xs[:-1], xs[1:]):
            if c - a > 0.02: cl.append((st, a)); st = c
        cl.append((st, xs[-1]))
        print(f'y {y:.3f} z[{s[:,2].min():.3f},{s[:,2].max():.3f}] ' + ' '.join(f'[{a:+.3f},{c:+.3f}]' for a, c in cl))
    E = world_positions(4); print('eyes', E.min(0).round(3), E.max(0).round(3), 'cx', round(cx, 4))
    sys.exit()

def jpeg(data, size, q):
    im = Image.open(io.BytesIO(data)).convert('RGB'); im = im.resize((size, size), Image.LANCZOS)
    o = io.BytesIO(); im.save(o, 'JPEG', quality=q, optimize=True); return o.getvalue()
sizes = {0: (2048, 86), 1: (1024, 85), 2: (2048, 92)}   # base colour, metal/roughness, normal
for i, im in enumerate(J['images']):
    v = im['bufferView']; views[v] = jpeg(views[v], *sizes[i]); im['mimeType'] = 'image/jpeg'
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
