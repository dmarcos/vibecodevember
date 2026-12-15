# The hall, lit and baked in Cycles (step 2 of 2; step 1, tools/hall-sculpt.py, sculpts the geometry).
#
#   Blender -b -P tools/hall-blender.py -- <build-dir> <what> [samples]
#     what: preview[:x,y,z,dx,dy,dz[:WxH]]  a path-traced still from a camera in the hall's frame (to judge the look)
#           bake                             the lightmaps (shell, floor, columns) and the probe grid, as float .npy in build-dir
#           export                           assets/hall/hall.glb (Draco), the geometry with its lightmap UVs
#   then: python3 tools/hall-encode.py <build-dir>  packs the lightmaps and the probes into assets/hall/
#
# The light: daylight down the shaft round every column (a sun a few degrees off the vertical, and the bright sky at the mouth
# of each shaft as a disc of light), the glow deep in the passage beyond the middle arch, and the bounce of all of it off the
# red rock, as many times as it takes (Cycles). Baked as the diffuse light (direct + indirect, no albedo): three.js multiplies
# its own albedo by it.
import bpy, bmesh, sys, os, json, math, time
import numpy as np
from mathutils import Vector, Matrix, Euler

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
BUILD = argv[0]; WHAT = argv[1] if len(argv) > 1 else 'preview'; SAMPLES = int(argv[2]) if len(argv) > 2 else 0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'hall')
LAY = json.load(open(os.path.join(OUT, 'layout.json')))
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:7.1f}s]', *a, flush=True)
H2B = lambda p: (p[0], -p[2], p[1])   # the hall's frame (y up) to Blender's (z up); the glTF export turns it back

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'; prefs.get_devices()
for d in prefs.devices: d.use = d.type == 'METAL'
sc.render.engine = 'CYCLES'; sc.cycles.device = 'GPU'
sc.cycles.max_bounces = 6; sc.cycles.diffuse_bounces = 5; sc.cycles.glossy_bounces = 1; sc.cycles.transmission_bounces = 0; sc.cycles.transparent_max_bounces = 0
sc.cycles.sample_clamp_indirect = 4.0
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'None'

# ---------------------------------------------------------------- materials
def tex_img(path, srgb=True):
    im = bpy.data.images.load(path, check_existing=True); im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'; return im
TEX = os.path.join(ROOT, 'assets', 'tex')
def material(name, kind, bake=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; N = nt.nodes; Lk = nt.links
    N.clear(); out = N.new('ShaderNodeOutputMaterial'); bs = N.new('ShaderNodeBsdfPrincipled'); Lk.new(bs.outputs[0], out.inputs[0])
    bs.inputs['Roughness'].default_value = 0.92
    if kind in ('rock', 'sand'):
        # the scans, box-projected in the hall's frame (as three.js does), tinted to the red of Mars
        tc = N.new('ShaderNodeTexCoord'); mp = N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / 2.4,) * 3 if kind == 'rock' else (1 / 9.0,) * 3
        Lk.new(tc.outputs['Object'], mp.inputs[0])
        d = N.new('ShaderNodeTexImage'); d.image = tex_img(os.path.join(TEX, 'rock_wall_10' if kind == 'rock' else 'coast_sand_01', 'dh.webp'))
        d.projection = 'BOX'; d.projection_blend = 0.3; Lk.new(mp.outputs[0], d.inputs[0])
        tint = N.new('ShaderNodeMix'); tint.data_type = 'RGBA'; tint.blend_type = 'MULTIPLY'; tint.inputs['Factor'].default_value = 1.0
        tint.inputs[7].default_value = (1.05, 0.52, 0.3, 1) if kind == 'rock' else (1.25, 0.62, 0.36, 1)
        Lk.new(d.outputs['Color'], tint.inputs[6]); Lk.new(tint.outputs[2], bs.inputs['Base Color'])
        if not bake:
            nm = N.new('ShaderNodeTexImage'); nm.image = tex_img(os.path.join(TEX, 'rock_wall_10' if kind == 'rock' else 'coast_sand_01', 'nor.jpg'), False)
            nm.projection = 'BOX'; nm.projection_blend = 0.3; Lk.new(mp.outputs[0], nm.inputs[0])
            nmap = N.new('ShaderNodeNormalMap'); nmap.inputs['Strength'].default_value = 1.0; Lk.new(nm.outputs['Color'], nmap.inputs['Color']); Lk.new(nmap.outputs[0], bs.inputs['Normal'])
    elif kind == 'column':
        bs.inputs['Base Color'].default_value = (0.05, 0.034, 0.024, 1); bs.inputs['Roughness'].default_value = 0.5
        if not bake:
            uv = N.new('ShaderNodeUVMap'); uv.uv_map = 'glyph'
            sep = N.new('ShaderNodeSeparateXYZ'); Lk.new(uv.outputs[0], sep.inputs[0])
            fr = N.new('ShaderNodeMath'); fr.operation = 'FRACT'; Lk.new(sep.outputs[0], fr.inputs[0])
            vy = N.new('ShaderNodeMath'); vy.operation = 'DIVIDE'; vy.inputs[1].default_value = 16.8; Lk.new(sep.outputs[1], vy.inputs[0])
            com = N.new('ShaderNodeCombineXYZ'); Lk.new(fr.outputs[0], com.inputs[0]); Lk.new(vy.outputs[0], com.inputs[1])
            g = N.new('ShaderNodeTexImage'); g.image = tex_img(os.path.join(OUT, 'glyphs.png'), False); Lk.new(com.outputs[0], g.inputs[0])
            nmap = N.new('ShaderNodeNormalMap'); nmap.uv_map = 'glyph'; nmap.inputs['Strength'].default_value = 1.0
            Lk.new(g.outputs['Color'], nmap.inputs['Color']); Lk.new(nmap.outputs[0], bs.inputs['Normal'])
    elif kind == 'probe':
        bs.inputs['Base Color'].default_value = (0.5, 0.5, 0.5, 1)
    return m

def mesh_obj(name, pos, idx, uvs, mat, normals=None):
    me = bpy.data.meshes.new(name)
    P = np.array([H2B(p) for p in []], np.float32) if False else np.stack([pos[:, 0], -pos[:, 2], pos[:, 1]], -1).astype(np.float32)
    me.vertices.add(len(P)); me.vertices.foreach_set('co', P.ravel())
    me.loops.add(idx.size); me.loops.foreach_set('vertex_index', idx.ravel().astype(np.int32))
    me.polygons.add(len(idx)); me.polygons.foreach_set('loop_start', np.arange(0, idx.size, 3, dtype=np.int32))
    for un, uv in uvs:
        l = me.uv_layers.new(name=un); l.data.foreach_set('uv', uv[idx.ravel()].ravel().astype(np.float32))
    me.update(calc_edges=True); me.validate(clean_customdata=False)
    me.polygons.foreach_set('use_smooth', np.ones(len(idx), bool))
    if normals is not None:
        n = np.stack([normals[:, 0], -normals[:, 2], normals[:, 1]], -1)
        me.normals_split_custom_set_from_vertices([tuple(v) for v in n])
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); return ob

BAKE = WHAT == 'bake'
M = {k: material(k, k, BAKE) for k in ('rock', 'sand', 'column', 'probe')}

# ---------------------------------------------------------------- the geometry
S = np.load(os.path.join(BUILD, 'shell.npz')); shell = mesh_obj('shell', S['pos'], S['idx'], [('lm', S['uv'] / S['size'][None, :].astype(np.float32))], M['rock'])
F = np.load(os.path.join(BUILD, 'floor.npz')); floor = mesh_obj('floor', F['pos'], F['idx'], [('lm', F['uv'])], M['sand'])
C = np.load(os.path.join(BUILD, 'columns.npz')); cols = mesh_obj('columns', C['pos'], C['idx'], [('glyph', C['uv0']), ('lm', C['uv1'])], M['column'], C['nrm'])
cols.data.uv_layers.active = cols.data.uv_layers['lm']
log('meshes', len(S['idx']), len(F['idx']), len(C['idx']))

# the fallen stones (they shadow the sand; their own light comes from the probes in three.js)
rocks = json.load(open(os.path.join(BUILD, 'rocks.json')))
names = ['moon_rock_01', 'moon_rock_03', 'moon_rock_07', 'namaqualand_boulder_02']; rmesh, rhn = [], []
for n in names:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, 'assets', 'models', n, n + '_1k.gltf'))
    new = [o for o in bpy.data.objects if o not in before and o.type == 'MESH'][0]
    me = new.data.copy(); me.transform(new.matrix_world)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    lo, hi = co.min(0), co.max(0); c = (lo + hi) / 2; s = 1 / (hi - lo).max()
    # (as index.html: centred, its base at 0, its largest side 1; Blender z up)
    me.transform(Matrix.Scale(s, 4) @ Matrix.Translation((-c[0], -c[1], -lo[2])))
    me.materials.clear(); me.materials.append(M['rock'])
    for o in [o for o in bpy.data.objects if o not in before]: bpy.data.objects.remove(o)
    rmesh.append(me); rhn.append(float((hi[2] - lo[2]) * s))
rc = bpy.data.collections.new('rocks'); sc.collection.children.link(rc)
for i, r in enumerate(rocks):
    o = bpy.data.objects.new(f'r{i}', rmesh[r['s']]); rc.objects.link(o)
    # three.js: compose(position, quaternion from Euler(rx, ry, rz) XYZ, scale), y up; position y = ground - height*hn*0.25
    q = Euler((r['r'][0], r['r'][1], r['r'][2]), 'XYZ').to_matrix().to_4x4()
    Mh = Matrix.Translation((r['x'], r['y'] - r['sz'][1] * 0.25 * rhn[r['s']], r['z'])) @ q @ Matrix.Diagonal((r['sz'][0], r['sz'][1], r['sz'][2], 1))
    Ch = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))   # hall -> Blender
    o.matrix_world = Ch @ Mh @ Ch.inverted()
log('rocks', len(rocks))

# ---------------------------------------------------------------- the light
sun_h = Vector(LAY['SUN']).normalized(); sun_b = Vector(H2B(sun_h))
ld = bpy.data.lights.new('sun', 'SUN'); ld.energy = 7.0 * float(os.environ.get('SUNE', '4')); ld.angle = math.radians(2.5); ld.color = (1.0, 0.76, 0.5)
so = bpy.data.objects.new('sun', ld); sc.collection.objects.link(so); so.rotation_euler = (-sun_b).to_track_quat('-Z', 'Y').to_euler()
# the bright sky at the mouth of each shaft: a disc of light facing down
for (cx, cz), r in zip(LAY['PILLARS'], LAY['SHAFT_R']):
    la = bpy.data.lights.new('sky', 'AREA'); la.shape = 'DISK'; la.size = 2 * r; la.color = (1.0, 0.8, 0.6)
    la.energy = 2.2 * math.pi * r * r * 40 * float(os.environ.get('SKYE', '0.8'))   # (W: radiance times area)
    lo = bpy.data.objects.new('sky', la); sc.collection.objects.link(lo); lo.location = H2B((cx, LAY['SKY_Y'] - 0.3, cz))
# the glow deep in the passage: a warm light round the bend, and the passage's end wall glowing
g = LAY['GLOWP']
lp = bpy.data.lights.new('glow', 'POINT'); lp.energy = 26000 * float(os.environ.get('GLOWE', '0.5')); lp.shadow_soft_size = 2.5; lp.color = (1.0, 0.5, 0.22)
gp = bpy.data.objects.new('glow', lp); sc.collection.objects.link(gp); gp.location = H2B(g)
lg = bpy.data.lights.new('glow2', 'AREA'); lg.shape = 'RECTANGLE'; lg.size = 9; lg.size_y = 9; lg.energy = 30000 * float(os.environ.get('GLOWE', '0.5')); lg.color = (1.0, 0.48, 0.2)
go = bpy.data.objects.new('glow2', lg); sc.collection.objects.link(go); go.location = H2B((0, 6, LAY['L'] + 29)); go.rotation_euler = Vector(H2B((0, 0, -1))).to_track_quat('-Z', 'Y').to_euler()
# the hole over the leader is shut to the bake (its beam is a live light in three.js, opening as the drone comes in)
bpy.ops.mesh.primitive_circle_add(vertices=32, radius=LAY['OC']['r'] * 1.6, fill_type='NGON', location=H2B((LAY['OC']['x'], LAY['SKY_Y'] - 2, LAY['OC']['z'])))
cap = bpy.context.object; cap.name = 'cap'; cap.visible_camera = False
wd = bpy.data.worlds.new('w'); wd.use_nodes = True; wd.node_tree.nodes['Background'].inputs[0].default_value = (0, 0, 0, 1); sc.world = wd

# ---------------------------------------------------------------- what to do
if WHAT.startswith('preview'):
    parts = WHAT.split(':')
    cam = [float(v) for v in parts[1].split(',')] if len(parts) > 1 else [-0.91, 1.97, 26.06, 0.022, -0.081, 0.996]
    res = [int(v) for v in parts[2].split('x')] if len(parts) > 2 else [960, 540]
    cd = bpy.data.cameras.new('cam'); cd.sensor_fit = 'VERTICAL'; cd.angle_y = math.radians(78); cd.clip_start = 0.05; cd.clip_end = 400
    co = bpy.data.objects.new('cam', cd); sc.collection.objects.link(co); sc.camera = co
    co.location = H2B(cam[:3]); co.rotation_euler = Vector(H2B(cam[3:6])).to_track_quat('-Z', 'Y').to_euler()
    sc.render.resolution_x, sc.render.resolution_y = res; sc.render.resolution_percentage = 100
    sc.cycles.samples = SAMPLES or 96; sc.cycles.use_denoising = True
    sc.view_settings.exposure = float(os.environ.get('EXPO', '0'))
    out = os.environ.get('OUTPNG', os.path.join(BUILD, 'preview.png'))
    sc.render.filepath = out; sc.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True); log('preview', out)

def bake_obj(ob, w, h, samples, name):
    img = bpy.data.images.new(name, w, h, float_buffer=True, alpha=False)
    for m in ob.data.materials:
        nt = m.node_tree; n = nt.nodes.new('ShaderNodeTexImage'); n.image = img
        for k in nt.nodes: k.select = False
        n.select = True; nt.nodes.active = n
    ob.data.uv_layers.active = ob.data.uv_layers['lm']
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    sc.cycles.samples = samples
    t = time.time()
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=6, margin_type='EXTEND', use_clear=True, target='IMAGE_TEXTURES')
    a = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(h, w, 4)[:, :, :3]
    np.save(os.path.join(BUILD, f'lm_{name}.npy'), a.astype(np.float16))
    log('baked', name, w, h, samples, 'spp', f'{time.time() - t:.0f}s', 'mean', a.mean(0).mean(0))
    for m in ob.data.materials: m.node_tree.nodes.remove(m.node_tree.nodes.active)

if WHAT == 'bake':
    sel = os.environ.get('ONLY', 'probes,columns,floor,shell').split(',')
    spp = SAMPLES or 512
    if 'probes' in sel:
        # a tiny cube at every point of the grid, seen by nothing; each face's light is the irradiance from that direction
        Pz = np.load(os.path.join(BUILD, 'probes.npz')); P = Pz['pos']; n = len(P); CELL = 4; G = 1024 // CELL
        s = 0.06; dirs = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]
        pos, idx, uv = [], [], []
        for i, p in enumerate(P):
            for k, d in enumerate(dirs):
                d = np.array(d, np.float32); a = np.array([d[1], d[2], d[0]]); b = np.cross(d, a)
                c0 = p + d * s; base = len(pos)
                for (u, v) in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    pos.append(c0 + (a * u + b * v) * s)
                cell = i * 6 + k; cx, cy = cell % G, cell // G
                for (u, v) in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    uv.append(((cx * CELL + 2 + u * 1.0) / 1024, (cy * CELL + 2 + v * 1.0) / 1024))
                idx += [(base, base + 1, base + 2), (base, base + 2, base + 3)]
        pos, idx, uv = np.array(pos, np.float32), np.array(idx, np.int64), np.array(uv, np.float32)
        fn = np.cross(pos[idx[:, 1]] - pos[idx[:, 0]], pos[idx[:, 2]] - pos[idx[:, 0]])
        cen = pos[idx].mean(1); pc = P[np.arange(len(idx)) // 12]
        flip = (fn * (cen - pc)).sum(1) < 0; idx[flip] = idx[flip][:, [0, 2, 1]]
        po = mesh_obj('probes', pos, idx, [('lm', uv)], M['probe'])
        po.data.polygons.foreach_set('use_smooth', np.zeros(len(idx), bool))
        for k in ('visible_diffuse', 'visible_glossy', 'visible_transmission', 'visible_volume_scatter', 'visible_shadow'): setattr(po, k, False)
        rows = int(math.ceil(n * 6 / G)) * CELL; hh = 1 << max(6, (rows - 1).bit_length())
        img_h = hh
        # (the image is 1024 x img_h)
        bake_obj(po, 1024, img_h, spp, 'probes')
        bpy.data.objects.remove(po)
    if 'columns' in sel: bake_obj(cols, int(C['size'][0]), int(C['size'][1]), spp, 'columns')
    if 'floor' in sel: bake_obj(floor, 2048, 3584, spp, 'floor')
    if 'shell' in sel: bake_obj(shell, 4096, 4096, spp, 'shell')   # (xatlas's atlas, whatever its size, scaled to 4k)

if WHAT == 'export':
    for o in list(bpy.data.objects):
        if o.name not in ('shell', 'floor', 'columns'): bpy.data.objects.remove(o)
    for o in (shell, floor, cols): o.data.materials.clear()
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'hall.glb'), export_format='GLB', export_materials='NONE', export_texcoords=True, export_normals=True,
                              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7, export_draco_position_quantization=16,
                              export_draco_normal_quantization=10, export_draco_texcoord_quantization=16, export_apply=False, export_yup=True)
    log('exported', os.path.getsize(os.path.join(OUT, 'hall.glb')) // 1024, 'KB')
