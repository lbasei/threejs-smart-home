"""
Blender 5.0 ArchViz Generator for 2F (二层：全景主卧套房 · 玻璃衣帽间 · 浴缸主卫 SPA · 家庭影音电竞房 · 挑空楼梯廊 · 西南空中茶室露台)
Footprint: 11.0m x 11.0m (aligned cleanly over 1F 室内.blend), Ceiling Height: 2.8m.
Reuses packed PBR textures from 室内.blend + generates custom 2F PBR maps (smoked oak, dark marble,
emerald velvet, cinematic projector screen, dual-monitor UI, fireplace flame), appends real 空气净化器.blend,
bakes 2048x2048 Cycles OptiX AO onto UVMap_Bake (glTF Occlusion), saves 室内_2F.blend & exports Draco+WebP 室内_2F.glb.
"""
import math
import os
import random
import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = r"e:\wangye\three-big-screen-model-manager\public\room"
SRC_1F_BLEND = os.path.join(HERE, "室内.blend")
PURIFIER_BLEND = os.path.join(HERE, "空气净化器.blend")
OUT_BLEND = os.path.join(HERE, "室内_2F.blend")
OUT_GLB = os.path.join(HERE, "室内_2F.glb")
PREVIEW_PNG = r"C:\Users\32707\.gemini\antigravity\brain\a5d786d0-08dc-48fc-93fa-1cf55e8f9ece\scratch\preview_2f_blender.png"

WALL_H = 2.8
WALL_T = 0.14


# ---------------------------------------------------------------------------
# Helpers: Collection, Geometry, Box UV, Bevel
# ---------------------------------------------------------------------------
def get_col(name, parent=None):
    col = bpy.data.collections.get(name)
    if not col:
        col = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(col)
    return col


def apply_box_uv(mesh, tile_m=2.0, uv_name="UVMap"):
    uv_layer = mesh.uv_layers.get(uv_name) or mesh.uv_layers.new(name=uv_name)
    inv = 1.0 / max(0.05, tile_m)
    verts = mesh.vertices
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = verts[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer.data[li].uv = (v.x * inv, v.y * inv)
            elif ax >= ay:
                uv_layer.data[li].uv = (v.y * inv, v.z * inv)
            else:
                uv_layer.data[li].uv = (v.x * inv, v.z * inv)


def ensure_mat_slot(obj, mat):
    if mat is None:
        return 0
    for i, m in enumerate(obj.data.materials):
        if m == mat:
            return i
    obj.data.materials.append(mat)
    return len(obj.data.materials) - 1


def add_box_to_bm(bm, cx, cy, cz, sx, sy, sz, mat_idx=0, rot_z=0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Diagonal((sx, sy, sz, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    verts = res["verts"]
    vset = set(verts)
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
    return verts


def add_cyl_to_bm(bm, cx, cy, cz, r1, r2, depth, segs=24, mat_idx=0, rot_euler=(0.0, 0.0, 0.0)):
    rot = Matrix.Identity(4)
    if rot_euler[0]:
        rot = rot @ Matrix.Rotation(rot_euler[0], 4, 'X')
    if rot_euler[1]:
        rot = rot @ Matrix.Rotation(rot_euler[1], 4, 'Y')
    if rot_euler[2]:
        rot = rot @ Matrix.Rotation(rot_euler[2], 4, 'Z')
    m = Matrix.Translation((cx, cy, cz)) @ rot
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r1,
        radius2=r2,
        depth=depth,
        matrix=m,
    )
    vset = set(res["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
    return res["verts"]


def finish_bm_object(name, bm, mats, col, bevel_width=0.0, bevel_segs=2, tile_m=1.6, smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel_width > 0.0 and len(bm.edges) > 0:
        sharp_edges = [
            e for e in bm.edges
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(28)
        ]
        if sharp_edges:
            bmesh.ops.bevel(
                bm,
                geom=sharp_edges,
                offset=bevel_width,
                segments=bevel_segs,
                profile=0.5,
                affect='EDGES',
                clamp_overlap=True,
            )
    me = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    apply_box_uv(me, tile_m=tile_m, uv_name="UVMap")
    obj = bpy.data.objects.new(name, me)
    col.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Material Library (Reuse 1F packed textures + craft 2F signature PBR maps)
# ---------------------------------------------------------------------------
def strip_ao_nodes(mat):
    """Remove old 1F AO nodes from cloned materials so 2F can bake its own fresh AO."""
    if not mat or not mat.use_nodes:
        return
    nt = mat.node_tree
    for n in list(nt.nodes):
        if n.name.startswith("_AO_"):
            nt.nodes.remove(n)


def find_bsdf(mat):
    if not mat or not mat.use_nodes:
        return None
    for n in mat.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            return n
    return None


def make_packed_image(name, width, height, pixels_rgba, is_color=True):
    img = bpy.data.images.new(name, width=width, height=height, alpha=True)
    img.pixels.foreach_set(pixels_rgba)
    img.colorspace_settings.name = 'sRGB' if is_color else 'Non-Color'
    img.pack()
    return img


def make_pbr_mat_from_images(name, col_img, rough_img=None, norm_img=None, metal=0.0,
                             rough_val=0.5, norm_strength=0.4, emit_color=None,
                             emit_strength=0.0, alpha=1.0, sheen=0.0, clearcoat=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    out.location = (520, 0)
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.location = (220, 0)
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    uv = nt.nodes.new('ShaderNodeUVMap')
    uv.uv_map = "UVMap"
    uv.location = (-560, 0)

    if col_img is not None:
        t_col = nt.nodes.new('ShaderNodeTexImage')
        t_col.image = col_img
        t_col.location = (-260, 220)
        nt.links.new(uv.outputs['UV'], t_col.inputs['Vector'])
        nt.links.new(t_col.outputs['Color'], bsdf.inputs['Base Color'])

    if rough_img is not None:
        t_r = nt.nodes.new('ShaderNodeTexImage')
        t_r.image = rough_img
        t_r.location = (-260, -40)
        nt.links.new(uv.outputs['UV'], t_r.inputs['Vector'])
        nt.links.new(t_r.outputs['Color'], bsdf.inputs['Roughness'])
    else:
        bsdf.inputs['Roughness'].default_value = rough_val

    if norm_img is not None:
        t_n = nt.nodes.new('ShaderNodeTexImage')
        t_n.image = norm_img
        t_n.location = (-260, -300)
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = norm_strength
        nmap.location = (10, -280)
        nt.links.new(uv.outputs['UV'], t_n.inputs['Vector'])
        nt.links.new(t_n.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    bsdf.inputs['Metallic'].default_value = metal
    if 'Alpha' in bsdf.inputs and alpha < 0.999:
        bsdf.inputs['Alpha'].default_value = alpha
        mat.blend_method = 'BLEND'
    if sheen > 0.0 and 'Sheen Weight' in bsdf.inputs:
        bsdf.inputs['Sheen Weight'].default_value = sheen
        if 'Sheen Roughness' in bsdf.inputs:
            bsdf.inputs['Sheen Roughness'].default_value = 0.72
    if clearcoat > 0.0 and 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = clearcoat
        if 'Coat Roughness' in bsdf.inputs:
            bsdf.inputs['Coat Roughness'].default_value = 0.25
    if emit_strength > 0.0 and 'Emission Strength' in bsdf.inputs:
        if emit_color is not None:
            bsdf.inputs['Emission Color'].default_value = (*emit_color, 1.0)
        elif col_img is not None:
            t_em = nt.nodes.new('ShaderNodeTexImage')
            t_em.image = col_img
            t_em.location = (-260, 460)
            nt.links.new(uv.outputs['UV'], t_em.inputs['Vector'])
            nt.links.new(t_em.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = emit_strength

    return mat


def create_custom_2f_materials(base_mats):
    mats = dict(base_mats)

    # 1. Smoked Walnut Wide-Plank Luxury Flooring (2F suite signature — darker, richer than 1F)
    sz = 512
    rng = random.Random(2026202)
    col_px = [0.0] * (sz * sz * 4)
    rgh_px = [0.0] * (sz * sz * 4)
    rows = 8
    rh = sz // rows
    row_meta = []
    for r in range(rows):
        sx = int(((r * 0.41 + 0.17 + rng.random() * 0.12) % 1.0) * sz)
        segs = [(rng.uniform(-0.045, 0.045), rng.uniform(0, 6.28), rng.uniform(2.0, 3.6)) for _ in range(2)]
        row_meta.append((sx, segs))
    for y in range(sz):
        row = min(rows - 1, y // rh)
        ly = y - row * rh
        dy = min(ly, rh - 1 - ly)
        sx, segs = row_meta[row]
        for x in range(sz):
            seg = segs[0 if x < sx else 1]
            dx = min(abs(x - sx), x, sz - 1 - x)
            grain = math.sin((ly / rh) * 6.28 * seg[2] + seg[1] + math.sin(x * 0.03) * 1.4) * 0.03
            fine = math.sin(ly * 1.7 + math.sin(x * 0.08) * 3.0) * 0.018
            seam = 0.52 if (dy < 2 or dx < 2) else 1.0
            r_v = max(0.14, min(0.95, (0.58 + seg[0] * 1.4 + grain * 1.3 + fine * 1.2) * seam))
            g_v = max(0.10, min(0.95, (0.44 + seg[0] * 1.1 + grain * 1.0 + fine * 1.0) * seam))
            b_v = max(0.07, min(0.95, (0.31 + seg[0] * 0.8 + grain * 0.8 + fine * 0.8) * seam))
            i = (y * sz + x) * 4
            col_px[i] = r_v
            col_px[i + 1] = g_v
            col_px[i + 2] = b_v
            col_px[i + 3] = 1.0
            rv = 0.88 if (dy < 2 or dx < 2) else max(0.52, min(0.72, 0.60 - grain * 1.4))
            rgh_px[i] = rv
            rgh_px[i + 1] = rv
            rgh_px[i + 2] = rv
            rgh_px[i + 3] = 1.0
    smoked_col = make_packed_image("Tex_2F_SmokedOak_Col", sz, sz, col_px, True)
    smoked_rgh = make_packed_image("Tex_2F_SmokedOak_Rough", sz, sz, rgh_px, False)
    oak_norm = bpy.data.images.get("Tex_FloorOak_Norm")
    mats["Mat_2F_SmokedOak"] = make_pbr_mat_from_images(
        "Mat_2F_SmokedOak", smoked_col, smoked_rgh, oak_norm,
        metal=0.02, norm_strength=0.32, clearcoat=0.0
    )

    # 2. Veined Pietra Grey Architectural Marble (2F Spa Floor + Podium + Island)
    msz = 512
    mcol = [0.0] * (msz * msz * 4)
    mrgh = [0.0] * (msz * msz * 4)
    for y in range(msz):
        ty = y % 128
        dy = min(ty, 127 - ty)
        for x in range(msz):
            tx = x % 128
            dx = min(tx, 127 - tx)
            grout = dy < 2 or dx < 2
            vein = abs(math.sin((x * 0.022 + y * 0.017) + math.sin(x * 0.011 - y * 0.019) * 2.4))
            vein_line = math.pow(max(0.0, 1.0 - vein * 4.5), 2.2)
            cloud = (math.sin(x * 0.018) * math.cos(y * 0.021)) * 0.035
            if grout:
                c = (0.17, 0.17, 0.18)
                rv = 0.88
            else:
                base = 0.28 + cloud
                c = (
                    min(0.9, base + vein_line * 0.38),
                    min(0.9, base + 0.005 + vein_line * 0.36),
                    min(0.9, base + 0.015 + vein_line * 0.33),
                )
                rv = max(0.24, min(0.55, 0.34 + (1.0 - vein_line) * 0.08))
            i = (y * msz + x) * 4
            mcol[i], mcol[i + 1], mcol[i + 2], mcol[i + 3] = c[0], c[1], c[2], 1.0
            mrgh[i], mrgh[i + 1], mrgh[i + 2], mrgh[i + 3] = rv, rv, rv, 1.0
    marb_col = make_packed_image("Tex_2F_PietraMarble_Col", msz, msz, mcol, True)
    marb_rgh = make_packed_image("Tex_2F_PietraMarble_Rough", msz, msz, mrgh, False)
    trav_norm = bpy.data.images.get("Tex_Travertine_Norm")
    mats["Mat_2F_PietraMarble"] = make_pbr_mat_from_images(
        "Mat_2F_PietraMarble", marb_col, marb_rgh, trav_norm,
        metal=0.02, norm_strength=0.22, clearcoat=0.32
    )

    # 3. Deep Muted Velvet Emerald (2F Home Cinema L-Sofa)
    fsz = 256
    fcol = [0.0] * (fsz * fsz * 4)
    frgh = [0.0] * (fsz * fsz * 4)
    for y in range(fsz):
        for x in range(fsz):
            w = (math.sin(x * 1.4) * math.sin(y * 1.4)) * 0.018
            i = (y * fsz + x) * 4
            fcol[i] = max(0.04, 0.12 + w)
            fcol[i + 1] = max(0.06, 0.24 + w * 1.2)
            fcol[i + 2] = max(0.05, 0.21 + w)
            fcol[i + 3] = 1.0
            rv = 0.88 + w * 1.2
            frgh[i], frgh[i + 1], frgh[i + 2], frgh[i + 3] = rv, rv, rv, 1.0
    vel_col = make_packed_image("Tex_2F_VelvetEmerald_Col", fsz, fsz, fcol, True)
    vel_rgh = make_packed_image("Tex_2F_VelvetEmerald_Rough", fsz, fsz, frgh, False)
    fab_norm = bpy.data.images.get("Tex_FabOatmeal_Norm")
    mats["Mat_2F_VelvetEmerald"] = make_pbr_mat_from_images(
        "Mat_2F_VelvetEmerald", vel_col, vel_rgh, fab_norm,
        metal=0.0, norm_strength=0.35, sheen=0.72
    )

    # 4. Cinematic Projector Screen Texture (warm alpine twilight movie still)
    pw, ph = 512, 288
    ppx = [0.0] * (pw * ph * 4)
    for y in range(ph):
        v = y / ph
        for x in range(pw):
            u = x / pw
            # Cinema letterbox bars
            if v < 0.08 or v > 0.92:
                r, g, b = 0.02, 0.025, 0.035
            else:
                horizon = 0.42 + 0.09 * math.sin(u * 5.2) + 0.04 * math.cos(u * 13.0)
                if v > horizon:
                    # Twilight golden-indigo sky + glowing sun disc
                    dist_sun = math.hypot((u - 0.62) * 1.6, v - 0.56)
                    sun = max(0.0, 1.0 - dist_sun * 3.8) ** 2.2
                    t = (v - horizon) / max(0.01, 0.92 - horizon)
                    r = 0.14 + (1 - t) * 0.58 + sun * 0.95
                    g = 0.16 + (1 - t) * 0.34 + sun * 0.72
                    b = 0.34 + t * 0.12 + (1 - t) * 0.22 + sun * 0.35
                else:
                    # Mountain ridge silhouette + golden water reflection
                    water_v = 0.26
                    if v > water_v:
                        r, g, b = 0.06, 0.08, 0.13
                    else:
                        shimmer = max(0.0, 1.0 - abs(u - 0.62) * 3.5) * (0.6 + 0.4 * math.sin(v * 90 + u * 18))
                        r = 0.07 + shimmer * 0.65
                        g = 0.10 + shimmer * 0.42
                        b = 0.17 + shimmer * 0.18
            i = (y * pw + x) * 4
            ppx[i] = min(1.0, r)
            ppx[i + 1] = min(1.0, g)
            ppx[i + 2] = min(1.0, b)
            ppx[i + 3] = 1.0
    proj_img = make_packed_image("Tex_2F_CinemaFrame", pw, ph, ppx, True)
    mats["Mat_2F_ProjectorScreen"] = make_pbr_mat_from_images(
        "Mat_2F_ProjectorScreen", proj_img, rough_val=0.45, emit_strength=1.55
    )

    # 5. Smart Mist Fireplace Warm Flame Glow
    fw, fh = 256, 128
    fpx = [0.0] * (fw * fh * 4)
    for y in range(fh):
        v = y / fh
        for x in range(fw):
            u = x / fw
            wave = 0.55 + 0.28 * math.sin(u * 22.0) + 0.17 * math.cos(u * 41.0 + 1.2)
            edge = max(0.0, 1.0 - abs(u - 0.5) * 2.15)
            flame = max(0.0, (wave * edge - v * 0.95) * 2.2)
            r = min(1.0, flame * 1.45)
            g = min(1.0, (flame ** 1.45) * 0.78)
            b = min(1.0, (flame ** 2.6) * 0.22)
            i = (y * fw + x) * 4
            fpx[i], fpx[i + 1], fpx[i + 2], fpx[i + 3] = r, g, b, min(1.0, flame * 1.35)
    flame_img = make_packed_image("Tex_2F_FireplaceFlame", fw, fh, fpx, True)
    mats["Mat_2F_FireplaceFlame"] = make_pbr_mat_from_images(
        "Mat_2F_FireplaceFlame", flame_img, rough_val=0.2,
        emit_strength=3.2, alpha=0.88
    )

    # 6. Executive Dual-Monitor Dashboard UI Texture
    mw, mh = 256, 128
    mpx = [0.0] * (mw * mh * 4)
    for y in range(mh):
        v = y / mh
        for x in range(mw):
            u = x / mw
            r, g, b = 0.04, 0.07, 0.12
            # Left sidebar + top bar + glowing chart cards
            if u < 0.16:
                r, g, b = 0.06, 0.10, 0.17
            elif 0.20 < u < 0.58 and 0.18 < v < 0.78:
                curve = 0.35 + 0.22 * math.sin(u * 18.0) + 0.1 * math.cos(u * 35.0)
                if abs(v - curve) < 0.03:
                    r, g, b = 0.32, 0.82, 0.98
                elif v < curve:
                    r, g, b = 0.08, 0.22, 0.32
                else:
                    r, g, b = 0.07, 0.11, 0.18
            elif 0.62 < u < 0.94 and 0.18 < v < 0.78:
                bar = 0.22 + 0.45 * ((int(u * 25) % 4) / 3.0)
                if v < bar and int(u * 50) % 2 == 0:
                    r, g, b = 0.96, 0.72, 0.32
                else:
                    r, g, b = 0.07, 0.11, 0.18
            i = (y * mw + x) * 4
            mpx[i], mpx[i + 1], mpx[i + 2], mpx[i + 3] = r, g, b, 1.0
    mon_img = make_packed_image("Tex_2F_MonitorUI", mw, mh, mpx, True)
    mats["Mat_2F_MonitorUI"] = make_pbr_mat_from_images(
        "Mat_2F_MonitorUI", mon_img, rough_val=0.15, emit_strength=1.4, clearcoat=0.8
    )

    # 7. Dedicated controllable LED materials (separate names so frontend can toggle independently!)
    for mat_name, col_rgb, strength in [
        ("Mat_2F_LED_Wardrobe", (1.0, 0.76, 0.42), 2.4),
        ("Mat_2F_LED_Spa", (1.0, 0.88, 0.72), 2.3),
        ("Mat_2F_LED_Stair", (1.0, 0.78, 0.46), 2.1),
        ("Mat_2F_LED_MasterCove", (1.0, 0.75, 0.40), 2.2),
    ]:
        m = make_pbr_mat_from_images(
            mat_name, None, rough_val=0.3, emit_color=col_rgb, emit_strength=strength
        )
        bsdf = find_bsdf(m)
        if bsdf:
            bsdf.inputs['Base Color'].default_value = (*col_rgb, 1.0)
        mats[mat_name] = m

    return mats


# ---------------------------------------------------------------------------
# Architectural Wall Builder with Exact Openings (Doors & Panoramic Windows)
# ---------------------------------------------------------------------------
def build_seamless_walls(name, wall_defs, mats, col, height=WALL_H, thick=WALL_T, tile_m=2.6):
    """
    Build a 100% continuous monolithic wall mesh via Blender Exact Boolean UNION + DIFFERENCE
    followed by planar dissolve_limit so wall tops and faces have ZERO segment notches or seams.
    wall_defs: [(x0, y0, x1, y1, openings), ...]
    """
    vl = bpy.context.view_layer
    temp_objs = []

    def make_box_obj(bname, cx, cy, cz, sx, sy, sz, rot_z=0.0):
        bm = bmesh.new()
        add_box_to_bm(bm, cx, cy, cz, sx, sy, sz, 0, rot_z)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(bname + "_Me")
        bm.to_mesh(me)
        bm.free()
        o = bpy.data.objects.new(bname, me)
        col.objects.link(o)
        return o

    # 1. Create continuous solid wall bars with half-thickness overlap at corners/T-junctions
    bars = []
    bm_cut = bmesh.new()
    has_cuts = False
    half_t = thick * 0.5

    for idx, (x0, y0, x1, y1, openings) in enumerate(wall_defs):
        dx, dy = x1 - x0, y1 - y0
        length = math.hypot(dx, dy)
        if length < 1e-4:
            continue
        ux, uy = dx / length, dy / length
        angle = math.atan2(dy, dx)

        # Extend endpoints by half wall thickness so corners & T-junctions fuse seamlessly, clamped to [0, 11]
        ex0 = max(0.0, min(11.0, x0 - ux * half_t))
        ey0 = max(0.0, min(11.0, y0 - uy * half_t))
        ex1 = max(0.0, min(11.0, x1 + ux * half_t))
        ey1 = max(0.0, min(11.0, y1 + uy * half_t))
        ext_len = math.hypot(ex1 - ex0, ey1 - ey0)
        bars.append(make_box_obj(
            f"_tmp_wall_{idx}", (ex0 + ex1) * 0.5, (ey0 + ey1) * 0.5, height * 0.5,
            ext_len, thick, height, angle
        ))

        for a, b, zb, zt in (openings or []):
            a = max(0.0, min(length, a))
            b = max(a, min(length, b))
            if b - a < 0.02 or zt - zb < 0.02:
                continue
            cut_zb = zb - 0.04 if zb < 0.02 else zb
            cut_zt = zt
            mid = (a + b) * 0.5
            add_box_to_bm(
                bm_cut,
                x0 + ux * mid, y0 + uy * mid, (cut_zb + cut_zt) * 0.5,
                b - a, thick + 0.28, cut_zt - cut_zb, 0, angle
            )
            has_cuts = True

    base_obj = bars[0]
    base_obj.name = name
    temp_objs.extend(bars[1:])

    # 2. Exact Boolean UNION across all wall runs
    for other in bars[1:]:
        bpy.ops.object.select_all(action='DESELECT')
        base_obj.select_set(True)
        vl.objects.active = base_obj
        mod = base_obj.modifiers.new(name="BoolUnion", type='BOOLEAN')
        mod.operation = 'UNION'
        mod.solver = 'EXACT'
        mod.object = other
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # 3. Exact Boolean DIFFERENCE for all door & window openings
    if has_cuts:
        bmesh.ops.recalc_face_normals(bm_cut, faces=bm_cut.faces)
        me_cut = bpy.data.meshes.new("_tmp_cut_Me")
        bm_cut.to_mesh(me_cut)
        bm_cut.free()
        cut_obj = bpy.data.objects.new("_tmp_wall_cutter", me_cut)
        col.objects.link(cut_obj)
        temp_objs.append(cut_obj)

        bpy.ops.object.select_all(action='DESELECT')
        base_obj.select_set(True)
        vl.objects.active = base_obj
        mod = base_obj.modifiers.new(name="BoolDiff", type='BOOLEAN')
        mod.operation = 'DIFFERENCE'
        mod.solver = 'EXACT'
        mod.object = cut_obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    else:
        bm_cut.free()

    for t in temp_objs:
        mesh_data = t.data
        bpy.data.objects.remove(t, do_unlink=True)
        if mesh_data and mesh_data.users == 0:
            bpy.data.meshes.remove(mesh_data)

    # 4. Planar dissolve to remove ALL internal segment seams on wall faces and wall top
    bm = bmesh.new()
    bm.from_mesh(base_obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0008)
    bmesh.ops.dissolve_limit(
        bm,
        angle_limit=math.radians(1.5),
        verts=bm.verts,
        edges=bm.edges,
        delimit={'NORMAL'},
    )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    for f in bm.faces:
        mean_z = sum(v.co.z for v in f.verts) / max(1, len(f.verts))
        if f.normal.z > 0.85 and mean_z > height - 0.04:
            f.material_index = 1
        else:
            f.material_index = 0

    bm.to_mesh(base_obj.data)
    bm.free()

    base_obj.data.materials.clear()
    for m in mats:
        base_obj.data.materials.append(m)
    for p in base_obj.data.polygons:
        p.use_smooth = False
    apply_box_uv(base_obj.data, tile_m=tile_m, uv_name="UVMap")
    return base_obj


def build_window_unit(name, x0, y0, x1, y1, zb, zt, mats, col, mullions=2):
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy)
    angle = math.atan2(dy, dx)
    cx, cy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
    h = zt - zb

    bm = bmesh.new()
    # Travertine sill (unless floor-to-ceiling)
    if zb > 0.12:
        add_box_to_bm(bm, cx, cy, zb - 0.02, length + 0.08, WALL_T + 0.08, 0.04, 0, angle)
    # Slim black anodized perimeter frame
    ft = 0.045
    fd = 0.08
    add_box_to_bm(bm, cx, cy, zb + ft * 0.5, length, fd, ft, 1, angle)
    add_box_to_bm(bm, cx, cy, zt - ft * 0.5, length, fd, ft, 1, angle)
    ux, uy = dx / length, dy / length
    for k in range(mullions + 2):
        t = (k / (mullions + 1)) * length
        mx = x0 + ux * t
        my = y0 + uy * t
        add_box_to_bm(bm, mx, my, (zb + zt) * 0.5, ft, fd, h, 1, angle)
    finish_bm_object(
        name + "_Frame", bm, [mats["Mat_Stone_Travertine"], mats["Mat_Metal_BlackAnod"]],
        col, bevel_width=0.004, bevel_segs=1, tile_m=1.2
    )

    bm_g = bmesh.new()
    add_box_to_bm(bm_g, cx, cy, (zb + zt) * 0.5, length - 0.06, 0.018, h - 0.06, 0, angle)
    finish_bm_object(name + "_Glass", bm_g, [mats["Mat_Glass_Clear"]], col, tile_m=2.0)


def build_pleated_curtain(name, x0, y0, x1, y1, z_bot, z_top, mats, col, pleats=22):
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy)
    angle = math.atan2(dy, dx)
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux

    # Track
    bm_t = bmesh.new()
    add_box_to_bm(bm_t, (x0 + x1) * 0.5, (y0 + y1) * 0.5, z_top + 0.015, length + 0.1, 0.03, 0.025, 0, angle)
    finish_bm_object(name + "_Track", bm_t, [mats["Mat_Metal_BlackAnod"]], col, tile_m=1.0)

    # Curtain fabric wave (origin centered at left anchor so scaling X smoothly opens/closes curtain!)
    bm = bmesh.new()
    steps = pleats * 4
    h = z_top - z_bot
    rings = 6
    grid = []
    for r in range(rings + 1):
        zv = z_bot + (r / rings) * h
        row = []
        for s in range(steps + 1):
            frac = s / steps
            t = frac * length
            wave = math.sin(frac * pleats * math.pi * 2.0) * 0.048
            # Local coordinates relative to (x0, y0, 0) along +X then rotated by angle
            v = bm.verts.new((t, wave, zv))
            row.append(v)
        grid.append(row)
    for r in range(rings):
        for s in range(steps):
            bm.faces.new((grid[r][s], grid[r][s + 1], grid[r + 1][s + 1], grid[r + 1][s]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mats["Mat_Curtain_Linen"])
    for p in me.polygons:
        p.use_smooth = True
    apply_box_uv(me, tile_m=1.2, uv_name="UVMap")
    obj = bpy.data.objects.new(name, me)
    obj.location = (x0, y0, 0.0)
    obj.rotation_euler = (0.0, 0.0, angle)
    col.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Main 2F Scene Builder
# ---------------------------------------------------------------------------
def build_2f_scene():
    # Start fresh scene
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Load all materials & packed textures from 1F 室内.blend so visual fidelity matches 100%
    needed_mats = [
        "Mat_Arch_WallPlaster", "Mat_Arch_WallTopCap", "Mat_Floor_Oak",
        "Mat_Floor_BalconyDeck", "Mat_Floor_BathTile", "Mat_Walnut_Wood",
        "Mat_Oak_Wood", "Mat_Walnut_Trim", "Mat_Stone_Travertine",
        "Mat_Metal_BlackAnod", "Mat_Metal_Brass", "Mat_Metal_Steel",
        "Mat_Cabinet_Greige", "Mat_Appliance_Slate", "Mat_Fabric_Oatmeal",
        "Mat_Fabric_Terracotta", "Mat_Fabric_Sage", "Mat_Fabric_SlateBlue",
        "Mat_Linen_Ivory", "Mat_Leather_Cognac", "Mat_Curtain_Linen",
        "Mat_Rug_Cream", "Mat_Rug_Taupe", "Mat_Ceramic_Cream",
        "Mat_Ceramic_White", "Mat_Glass_Clear", "Mat_Glass_Frosted",
        "Mat_Glass_Smoked", "Mat_Mirror_Glass", "Mat_TV_OLED",
        "Mat_LED_Warm", "Mat_Lamp_OpalGlow", "Mat_Smart_CyanGlow",
        "Mat_Wall_Art", "Mat_Plant_Leaf", "Mat_Soil", "Mat_Door_Wood",
        "Mat_Book_Navy", "Mat_Book_Taupe", "MCP_Label",
    ]
    with bpy.data.libraries.load(SRC_1F_BLEND, link=False) as (df, dt):
        dt.materials = [m for m in needed_mats if m in df.materials]

    base_mats = {}
    for m in bpy.data.materials:
        strip_ao_nodes(m)
        base_mats[m.name] = m

    mats = create_custom_2f_materials(base_mats)

    col_arch = get_col("F2_FloorPlan_Arch")
    col_open = get_col("F2_Openings_Arch")
    col_furn = get_col("F2_Furniture_ArchViz")
    col_dev = get_col("F2_SmartDevices")
    col_lbl = get_col("F2_Labels_MCP")

    # =========================================================================
    # 1. FLOOR SLABS (Differentiated zones across 11m x 11m)
    # Layout map (Blender XY, 0..11 x 0..11):
    #   SW (0.0..4.8, 0.0..4.0)   : 空中茶室露台 (Open Cantilevered Sky Tea Terrace)
    #   SE (4.8..11.0, 0.0..5.8)  : 全景主卧大套房 (Panoramic Corner Master Suite)
    #   CW (0.0..3.6, 4.0..7.2)   : 挑空悬浮楼梯廊 (Floating Staircase Atrium)
    #   NW (0.0..5.6, 7.2..11.0)  : 家庭影音电竞房 (Home Cinema & Dual-Screen Studio)
    #   NC (5.6..8.4, 5.8..11.0)  : 观景浴缸主卫 SPA (Luxury Oval-Tub Spa Bathroom)
    #   NE (8.4..11.0, 5.8..11.0) : 步入式玻璃衣帽间 (Smoked-Glass Walk-in Wardrobe)
    #   Center link (3.6..4.8, 4.0..7.2) & (4.8..5.6, 5.8..7.2): Atrium gallery hallway
    # =========================================================================
    floor_specs = [
        ("F2_Floor_Master_Wood", 4.8, 0.0, 11.0, 5.8, mats["Mat_2F_SmokedOak"], 2.4),
        ("F2_Floor_Wardrobe_Wood", 8.4, 5.8, 11.0, 11.0, mats["Mat_2F_SmokedOak"], 2.4),
        ("F2_Floor_Cinema_Wood", 0.0, 7.2, 5.6, 11.0, mats["Mat_2F_SmokedOak"], 2.4),
        ("F2_Floor_Atrium_Wood", 0.0, 4.0, 5.6, 7.2, mats["Mat_Floor_Oak"], 2.4),
        ("F2_Floor_Spa_Marble", 5.6, 5.8, 8.4, 11.0, mats["Mat_2F_PietraMarble"], 2.0),
        ("F2_Floor_Terrace_Deck", 0.0, 0.0, 4.8, 4.0, mats["Mat_Floor_BalconyDeck"], 1.8),
    ]
    floor_objs = []
    for fname, x0, y0, x1, y1, fmat, tile in floor_specs:
        bm = bmesh.new()
        add_box_to_bm(bm, (x0 + x1) * 0.5, (y0 + y1) * 0.5, -0.03, x1 - x0, y1 - y0, 0.06, 0)
        obj = finish_bm_object(fname, bm, [fmat], col_arch, tile_m=tile)
        floor_objs.append(obj)

    # Structural Base Slab with crisp chamfered architectural edge (cleanly separates 2F from 1F)
    bm_base = bmesh.new()
    add_box_to_bm(bm_base, 5.5, 5.5, -0.12, 11.24, 11.24, 0.12, 0)
    finish_bm_object("F2_Floor_BaseSlab", bm_base, [mats["Mat_Arch_WallTopCap"]], col_arch, bevel_width=0.015, bevel_segs=2, tile_m=3.0)

    # =========================================================================
    # 2. SEAMLESS MONOLITHIC WALLS (Boolean Union + Boolean Difference Openings)
    # =========================================================================
    wall_defs_2f = [
        # South exterior wall (East half 4.8..11.0 is enclosed Master Suite; 0..4.8 is OPEN sky terrace!)
        (4.8, 0.07, 11.0, 0.07, [(1.0, 5.2, 0.25, 2.48)]),
        # East exterior wall (0..11.0): panoramic Master window + Wardrobe vertical narrow window
        (10.93, 0.0, 10.93, 11.0, [(1.1, 4.7, 0.25, 2.48), (7.2, 9.6, 0.55, 2.42)]),
        # North exterior wall (0..11.0): Cinema studio wide window + Spa frosted view window
        (0.0, 10.93, 11.0, 10.93, [(1.0, 4.4, 0.65, 2.42), (6.1, 8.0, 0.85, 2.42)]),
        # West exterior wall (4.0..11.0 enclosed Atrium + Cinema; 0..4.0 is OPEN terrace railing!)
        (0.07, 4.0, 0.07, 11.0, [(0.6, 2.8, 0.45, 2.45)]),
        # Interior wall separating SW Sky Terrace from Atrium (y = 4.0, x = 0..4.8) with wide sliding glass door
        (0.07, 4.0, 4.8, 4.0, [(1.1, 3.8, 0.0, 2.38)]),
        # Interior wall separating SW Terrace & Master Suite (x = 4.8, y = 0..5.8)
        (4.8, 0.07, 4.8, 5.8, [(1.1, 2.8, 0.0, 2.35), (4.2, 5.4, 0.0, 2.28)]),
        # Interior wall separating Master Suite (y=0..5.8) from Spa & Wardrobe (y=5.8..11.0)
        (4.8, 5.8, 10.93, 5.8, [(1.2, 2.3, 0.0, 2.25), (4.1, 5.5, 0.0, 2.35)]),
        # Interior wall separating Cinema (x=0..5.6, y=7.2..11.0) from Atrium (y=4.0..7.2)
        (0.07, 7.2, 5.6, 7.2, [(3.5, 4.8, 0.0, 2.25)]),
        # Interior wall separating Cinema (x=0..5.6) from Spa (x=5.6..8.4)
        (5.6, 5.8, 5.6, 10.93, []),
        # Interior partition between Spa (x=5.6..8.4) and Wardrobe (x=8.4..11.0)
        (8.4, 5.8, 8.4, 10.93, [(0.6, 1.8, 0.0, 2.28)]),
    ]
    walls_obj = build_seamless_walls(
        "F2_Walls_Union", wall_defs_2f,
        [mats["Mat_Arch_WallPlaster"], mats["Mat_Arch_WallTopCap"]],
        col_arch, height=WALL_H, thick=WALL_T, tile_m=2.6
    )

    # Continuous Walnut Baseboards & Brass Door Thresholds
    bm_bb = bmesh.new()
    bb_segs = [
        (4.9, 0.16, 10.84, 0.16), (10.84, 0.16, 10.84, 5.72),
        (4.89, 5.71, 5.95, 5.71), (7.15, 5.71, 8.85, 5.71),
        (0.16, 7.29, 3.55, 7.29), (0.16, 7.29, 0.16, 10.84),
        (0.16, 10.84, 5.51, 10.84), (5.51, 7.29, 5.51, 10.84),
        (8.49, 7.65, 8.49, 10.84), (8.49, 10.84, 10.84, 10.84),
    ]
    for a, b, c, d in bb_segs:
        l = math.hypot(c - a, d - b)
        ang = math.atan2(d - b, c - a)
        add_box_to_bm(bm_bb, (a + c) * 0.5, (b + d) * 0.5, 0.045, l, 0.018, 0.09, 0, ang)
    finish_bm_object("F2_Arch_Baseboards", bm_bb, [mats["Mat_Walnut_Trim"]], col_arch, bevel_width=0.003, bevel_segs=1, tile_m=1.4)

    # =========================================================================
    # 3. WINDOWS, GLASS RAILINGS, PERGOLA & MOTORIZED CURTAINS
    # =========================================================================
    build_window_unit("F2_Window_MasterSouth", 5.8, 0.07, 10.0, 0.07, 0.25, 2.48, mats, col_open, mullions=3)
    build_window_unit("F2_Window_MasterEast", 10.93, 1.1, 10.93, 4.7, 0.25, 2.48, mats, col_open, mullions=2)
    build_window_unit("F2_Window_WardrobeEast", 10.93, 7.2, 10.93, 9.6, 0.55, 2.42, mats, col_open, mullions=1)
    build_window_unit("F2_Window_CinemaNorth", 1.0, 10.93, 4.4, 10.93, 0.65, 2.42, mats, col_open, mullions=2)
    build_window_unit("F2_Window_SpaNorth", 6.1, 10.93, 8.0, 10.93, 0.85, 2.42, mats, col_open, mullions=1)
    build_window_unit("F2_Window_AtriumWest", 0.07, 4.6, 0.07, 6.8, 0.45, 2.45, mats, col_open, mullions=1)
    # Sliding glass doors to SW Sky Terrace
    build_window_unit("F2_Door_TerraceAtrium", 1.1, 4.0, 3.8, 4.0, 0.02, 2.38, mats, col_open, mullions=2)
    build_window_unit("F2_Door_TerraceMaster", 4.8, 1.1, 4.8, 2.8, 0.02, 2.35, mats, col_open, mullions=1)

    # SW Sky Terrace Frameless Glass Balustrade + Coping + Open Timber Pergola
    bm_rail = bmesh.new()
    # Low perimeter coping curb
    add_box_to_bm(bm_rail, 2.4, 0.08, 0.12, 4.8, 0.16, 0.24, 0)
    add_box_to_bm(bm_rail, 0.08, 2.0, 0.12, 0.16, 4.0, 0.24, 0)
    # Black steel posts & top handrail
    add_box_to_bm(bm_rail, 2.4, 0.08, 1.12, 4.76, 0.045, 0.045, 1)
    add_box_to_bm(bm_rail, 0.08, 2.0, 1.12, 0.045, 3.96, 0.045, 1)
    for px in (0.12, 1.6, 3.2, 4.72):
        add_box_to_bm(bm_rail, px, 0.08, 0.68, 0.04, 0.04, 0.88, 1)
    for py in (1.35, 2.65, 3.92):
        add_box_to_bm(bm_rail, 0.08, py, 0.68, 0.04, 0.04, 0.88, 1)
    # Corner architectural pergola beam framing along terrace rim (keeps center wide open for top-down view!)
    add_box_to_bm(bm_rail, 0.16, 0.16, 1.38, 0.11, 0.11, 2.76, 2)
    add_box_to_bm(bm_rail, 4.7, 0.16, 1.38, 0.11, 0.11, 2.76, 2)
    add_box_to_bm(bm_rail, 0.16, 3.9, 1.38, 0.11, 0.11, 2.76, 2)
    add_box_to_bm(bm_rail, 2.43, 0.16, 2.72, 4.65, 0.10, 0.12, 2)
    add_box_to_bm(bm_rail, 0.16, 2.03, 2.72, 0.10, 3.85, 0.12, 2)
    for lx in (0.65, 1.15, 1.65):
        add_box_to_bm(bm_rail, lx, 0.55, 2.70, 0.06, 0.82, 0.08, 2)
    finish_bm_object(
        "F2_Terrace_RailingPergola", bm_rail,
        [mats["Mat_Stone_Travertine"], mats["Mat_Metal_BlackAnod"], mats["Mat_Walnut_Wood"]],
        col_open, bevel_width=0.005, bevel_segs=1, tile_m=1.6
    )

    bm_rg = bmesh.new()
    add_box_to_bm(bm_rg, 2.4, 0.08, 0.68, 4.64, 0.018, 0.84, 0)
    add_box_to_bm(bm_rg, 0.08, 2.0, 0.68, 0.018, 3.84, 0.84, 0)
    finish_bm_object("F2_Terrace_RailingGlass", bm_rg, [mats["Mat_Glass_Clear"]], col_open, tile_m=2.0)

    # Motorized Smart Curtains (Controllable Device: F2_Dev_Curtain_*)
    build_pleated_curtain("F2_Dev_Curtain_MasterSouth", 5.65, 0.25, 10.15, 0.25, 0.04, 2.55, mats, col_dev, pleats=26)
    build_pleated_curtain("F2_Dev_Curtain_MasterEast", 10.74, 1.0, 10.74, 4.8, 0.04, 2.55, mats, col_dev, pleats=22)
    build_pleated_curtain("F2_Dev_Curtain_CinemaNorth", 0.9, 10.74, 4.5, 10.74, 0.04, 2.52, mats, col_dev, pleats=20)

    # =========================================================================
    # 4. FLOATING STAIRCASE ATRIUM (x:0.0..4.8, y:4.0..7.2)
    # =========================================================================
    bm_st = bmesh.new()
    # Clean floating walnut treads along y=5.55 (x=0.65..2.85), angled handrail + glass guard, zero overlap!
    steps_n = 10
    slope_ang = math.atan2(0.22, 0.23)
    for i in range(steps_n):
        tx = 0.68 + i * 0.23
        tz = 0.16 + i * 0.22
        add_box_to_bm(bm_st, tx, 5.55, tz, 0.26, 1.06, 0.055, 0)
        add_box_to_bm(bm_st, tx, 5.20, tz - 0.075, 0.22, 0.055, 0.10, 1)
        add_box_to_bm(bm_st, tx, 5.90, tz - 0.075, 0.22, 0.055, 0.10, 1)
        # Vertical slim brass balusters on south open edge
        if i in (0, 3, 6, 9):
            add_cyl_to_bm(bm_st, tx, 5.02, tz + 0.44, 0.014, 0.014, 0.86, 10, 2)
    # Angled continuous brass handrail following exact stair slope
    rail_len = math.hypot(9 * 0.23, 9 * 0.22) + 0.18
    m_rail = (
        Matrix.Translation((0.68 + 4.5 * 0.23, 5.02, 0.16 + 4.5 * 0.22 + 0.86))
        @ Matrix.Rotation(-slope_ang, 4, 'Y')
        @ Matrix.Diagonal((rail_len, 0.036, 0.036, 1.0))
    )
    res_r = bmesh.ops.create_cube(bm_st, size=1.0, matrix=m_rail)
    rset = set(res_r["verts"])
    for f in bm_st.faces:
        if all(v in rset for v in f.verts):
            f.material_index = 2
    # Art console table safely positioned on East-North Atrium Gallery wall (x=3.85..4.65, y=6.88)
    add_box_to_bm(bm_st, 4.10, 6.86, 0.76, 1.08, 0.34, 0.048, 0)
    add_box_to_bm(bm_st, 3.68, 6.86, 0.38, 0.045, 0.30, 0.74, 1)
    add_box_to_bm(bm_st, 4.52, 6.86, 0.38, 0.045, 0.30, 0.74, 1)
    add_cyl_to_bm(bm_st, 3.96, 6.86, 0.94, 0.085, 0.055, 0.32, 20, 3)
    add_box_to_bm(bm_st, 4.10, 7.11, 1.65, 1.05, 0.03, 0.82, 4)
    finish_bm_object(
        "F2_Arch_StaircaseAtrium", bm_st,
        [mats["Mat_Walnut_Wood"], mats["Mat_Metal_BlackAnod"], mats["Mat_Metal_Brass"],
         mats["Mat_Ceramic_Cream"], mats["Mat_Wall_Art"]],
        col_furn, bevel_width=0.006, bevel_segs=2, tile_m=1.4
    )

    bm_st_led = bmesh.new()
    for i in range(steps_n):
        tx = 0.68 + i * 0.23
        tz = 0.125 + i * 0.22
        add_box_to_bm(bm_st_led, tx + 0.10, 5.55, tz, 0.018, 0.96, 0.014, 0)
    finish_bm_object("F2_Dev_StairLED", bm_st_led, [mats["Mat_2F_LED_Stair"]], col_dev, tile_m=1.0)

    # =========================================================================
    # 5. PANORAMIC MASTER SUITE (x:4.8..11.0, y:0.0..5.8)
    # =========================================================================
    # Fluted walnut + travertine backlit headboard feature wall on North wall of Master (y=5.65)
    bm_fw = bmesh.new()
    add_box_to_bm(bm_fw, 7.8, 5.69, 1.38, 4.2, 0.06, 2.56, 0)
    for sx_i in range(28):
        slat_x = 5.82 + sx_i * 0.145
        add_box_to_bm(bm_fw, slat_x, 5.64, 1.38, 0.055, 0.04, 2.52, 1)
    # Central upholstered fabric headboard panel
    add_box_to_bm(bm_fw, 7.8, 5.61, 0.78, 2.55, 0.08, 1.25, 2)
    finish_bm_object(
        "F2_Arch_FeatureWall_Master", bm_fw,
        [mats["Mat_Stone_Travertine"], mats["Mat_Walnut_Wood"], mats["Mat_Fabric_Oatmeal"]],
        col_arch, bevel_width=0.005, bevel_segs=1, tile_m=1.6
    )

    # Backlit warm cove LED on master feature wall
    bm_mc = bmesh.new()
    add_box_to_bm(bm_mc, 7.8, 5.66, 2.66, 4.15, 0.03, 0.025, 0)
    add_box_to_bm(bm_mc, 5.71, 5.66, 1.38, 0.025, 0.03, 2.52, 0)
    add_box_to_bm(bm_mc, 9.89, 5.66, 1.38, 0.025, 0.03, 2.52, 0)
    finish_bm_object("F2_Dev_MasterCoveLED", bm_mc, [mats["Mat_2F_LED_MasterCove"]], col_dev, tile_m=1.0)

    # Plush Rug under Master King Bed
    bm_mr = bmesh.new()
    add_box_to_bm(bm_mr, 7.8, 3.85, 0.012, 3.6, 3.0, 0.024, 0)
    finish_bm_object("F2_Furn_MasterRug", bm_mr, [mats["Mat_Rug_Cream"]], col_furn, bevel_width=0.008, bevel_segs=2, tile_m=1.5)

    # Luxury King Platform Bed + Quilted Duvet + 4 Pillows + Draped Throw + End Bench
    bm_bed = bmesh.new()
    # Walnut floating plinth + upholstered surround frame
    add_box_to_bm(bm_bed, 7.8, 4.25, 0.14, 2.28, 2.38, 0.24, 0)
    add_box_to_bm(bm_bed, 7.8, 4.25, 0.26, 2.18, 2.26, 0.14, 1)
    # Thick plush mattress
    add_box_to_bm(bm_bed, 7.8, 4.22, 0.44, 2.02, 2.10, 0.24, 2)
    # Layered folded duvet
    add_box_to_bm(bm_bed, 7.8, 3.92, 0.56, 2.08, 1.56, 0.12, 2)
    # Terracotta accent throw runner across foot of bed
    add_box_to_bm(bm_bed, 7.8, 3.36, 0.62, 2.12, 0.52, 0.045, 3)
    # 4 Layered Pillows
    add_box_to_bm(bm_bed, 7.28, 5.04, 0.68, 0.78, 0.42, 0.22, 2, 0.05)
    add_box_to_bm(bm_bed, 8.32, 5.04, 0.68, 0.78, 0.42, 0.22, 2, -0.05)
    add_box_to_bm(bm_bed, 7.36, 4.78, 0.64, 0.56, 0.30, 0.18, 4, 0.08)
    add_box_to_bm(bm_bed, 8.24, 4.78, 0.64, 0.56, 0.30, 0.18, 3, -0.08)
    # End-of-bed upholstered bench
    add_box_to_bm(bm_bed, 7.8, 2.68, 0.40, 1.75, 0.46, 0.14, 1)
    for bx in (7.08, 8.52):
        add_box_to_bm(bm_bed, bx, 2.68, 0.18, 0.05, 0.40, 0.34, 5)
    # Floating marble nightstands + pendant opal globes on both sides
    for nx in (6.22, 9.38):
        add_box_to_bm(bm_bed, nx, 5.26, 0.42, 0.62, 0.44, 0.22, 0)
        add_box_to_bm(bm_bed, nx, 5.26, 0.54, 0.64, 0.46, 0.03, 6)
        add_cyl_to_bm(bm_bed, nx, 5.22, 1.58, 0.008, 0.008, 1.45, 8, 5)
        add_cyl_to_bm(bm_bed, nx, 5.22, 0.84, 0.09, 0.09, 0.16, 18, 7)
    finish_bm_object(
        "F2_Furn_MasterBed", bm_bed,
        [mats["Mat_Walnut_Wood"], mats["Mat_Fabric_Oatmeal"], mats["Mat_Linen_Ivory"],
         mats["Mat_Fabric_Terracotta"], mats["Mat_Fabric_Sage"], mats["Mat_Metal_Brass"],
         mats["Mat_Stone_Travertine"], mats["Mat_Lamp_OpalGlow"]],
        col_furn, bevel_width=0.018, bevel_segs=2, tile_m=1.2, smooth=True
    )

    # Panoramic Window Reading Lounge Chair + Side Table + Potted Plant (SE corner)
    bm_ml = bmesh.new()
    add_box_to_bm(bm_ml, 9.65, 1.35, 0.36, 0.86, 0.84, 0.24, 0, -0.55)
    add_box_to_bm(bm_ml, 9.85, 1.15, 0.68, 0.86, 0.22, 0.54, 0, -0.55)
    add_box_to_bm(bm_ml, 9.65, 1.35, 0.14, 0.72, 0.72, 0.22, 1, -0.55)
    # Round travertine side table
    add_cyl_to_bm(bm_ml, 8.78, 1.25, 0.24, 0.22, 0.18, 0.46, 24, 2)
    add_cyl_to_bm(bm_ml, 8.78, 1.25, 0.49, 0.32, 0.32, 0.04, 24, 2)
    # Corner sculptural plant
    add_cyl_to_bm(bm_ml, 5.35, 0.65, 0.22, 0.20, 0.24, 0.44, 20, 3)
    add_cyl_to_bm(bm_ml, 5.35, 0.65, 0.78, 0.03, 0.02, 0.78, 10, 1)
    for lf in range(8):
        ang = lf * 0.785
        add_box_to_bm(bm_ml, 5.35 + math.cos(ang) * 0.22, 0.65 + math.sin(ang) * 0.22,
                      1.15 + (lf % 3) * 0.16, 0.30, 0.18, 0.08, 4, ang)
    finish_bm_object(
        "F2_Furn_MasterLounge", bm_ml,
        [mats["Mat_Leather_Cognac"], mats["Mat_Walnut_Wood"], mats["Mat_Stone_Travertine"],
         mats["Mat_Ceramic_Cream"], mats["Mat_Plant_Leaf"]],
        col_furn, bevel_width=0.012, bevel_segs=2, tile_m=1.2, smooth=True
    )

    # Append real 空气净化器.blend into Master Suite (Controllable Smart Device!)
    if os.path.exists(PURIFIER_BLEND):
        with bpy.data.libraries.load(PURIFIER_BLEND, link=False) as (df, dt):
            dt.objects = list(df.objects)
        for p_obj in dt.objects:
            if p_obj is None:
                continue
            p_obj.name = "F2_Dev_Purifier_" + p_obj.name
            col_dev.objects.link(p_obj)
            p_obj.location = (
                p_obj.location.x + 5.35,
                p_obj.location.y + 4.95,
                max(0.0, p_obj.location.z),
            )
            if p_obj.type == 'MESH':
                lower_n = p_obj.name.lower()
                if "ring" in lower_n or "glow" in lower_n:
                    p_obj.data.materials.clear()
                    p_obj.data.materials.append(mats["Mat_Smart_CyanGlow"])
                elif "vent" in lower_n or "cap" in lower_n:
                    p_obj.data.materials.clear()
                    p_obj.data.materials.append(mats["Mat_Metal_BlackAnod"])
                else:
                    p_obj.data.materials.clear()
                    p_obj.data.materials.append(mats["Mat_Ceramic_Cream"])

    # =========================================================================
    # 6. WALK-IN SMOKED-GLASS WARDROBE & JEWELRY ISLAND (x:8.4..11.0, y:5.8..11.0)
    # =========================================================================
    bm_wd = bmesh.new()
    # Full-height walnut carcass cabinets along North wall (y=10.45) and West wall (x=8.75, y=7.8..10.4)
    add_box_to_bm(bm_wd, 9.75, 10.52, 1.24, 2.25, 0.62, 2.48, 0)
    add_box_to_bm(bm_wd, 8.76, 9.10, 1.24, 0.56, 2.20, 2.48, 0)
    # Slim black aluminum vertical showcase frame dividers
    for gx in (8.66, 9.22, 9.78, 10.34, 10.84):
        add_box_to_bm(bm_wd, gx, 10.20, 1.24, 0.032, 0.04, 2.46, 1)
    for gy in (8.02, 8.74, 9.46, 10.18):
        add_box_to_bm(bm_wd, 9.05, gy, 1.24, 0.04, 0.032, 2.46, 1)
    # Central Jewelry & Watch Display Island (Pietra Marble + Walnut + Brass trim)
    add_box_to_bm(bm_wd, 9.95, 7.65, 0.44, 0.92, 1.55, 0.84, 0)
    add_box_to_bm(bm_wd, 9.95, 7.65, 0.88, 0.96, 1.59, 0.05, 2)
    add_box_to_bm(bm_wd, 9.95, 7.65, 0.03, 0.94, 1.57, 0.04, 3)
    finish_bm_object(
        "F2_Furn_Wardrobe", bm_wd,
        [mats["Mat_Walnut_Wood"], mats["Mat_Metal_BlackAnod"], mats["Mat_2F_PietraMarble"], mats["Mat_Metal_Brass"]],
        col_furn, bevel_width=0.006, bevel_segs=1, tile_m=1.3
    )

    bm_wg = bmesh.new()
    add_box_to_bm(bm_wg, 9.75, 10.20, 1.24, 2.18, 0.015, 2.40, 0)
    add_box_to_bm(bm_wg, 9.05, 9.10, 1.24, 0.015, 2.12, 2.40, 0)
    finish_bm_object("F2_Furn_WardrobeGlass", bm_wg, [mats["Mat_Glass_Smoked"]], col_furn, tile_m=1.5)

    # Controllable Vertical Warm LED Showcase Strips inside Wardrobe (prominent warm boutique glow!)
    bm_wl = bmesh.new()
    for gx in (8.82, 9.38, 9.94, 10.50):
        add_box_to_bm(bm_wl, gx, 10.17, 1.24, 0.03, 0.024, 2.34, 0)
    for gy in (8.22, 8.94, 9.66):
        add_box_to_bm(bm_wl, 9.07, gy, 1.24, 0.024, 0.03, 2.34, 0)
    # Top cornice & jewelry island warm showcase trim
    add_box_to_bm(bm_wl, 9.75, 10.17, 2.42, 2.15, 0.03, 0.028, 0)
    add_box_to_bm(bm_wl, 9.95, 7.65, 0.915, 0.82, 1.44, 0.022, 0)
    finish_bm_object("F2_Dev_WardrobeLED", bm_wl, [mats["Mat_2F_LED_Wardrobe"]], col_dev, tile_m=1.0)

    # =========================================================================
    # 7. LUXURY SPA MASTER BATHROOM (x:5.6..8.4, y:5.8..11.0)
    # =========================================================================
    bm_spa = bmesh.new()
    # Raised marble soaking-tub podium along North panoramic window (y=9.05..10.85)
    add_box_to_bm(bm_spa, 7.0, 9.95, 0.09, 2.66, 1.72, 0.18, 0)
    # Sculptural Freestanding Oval Soaking Bathtub (hollow shell)
    outer_pts = 32
    rx, ry = 0.88, 0.44
    z0, z1 = 0.18, 0.74
    ring_b, ring_t, ring_ti, ring_bi = [], [], [], []
    for i in range(outer_pts):
        ang = (i / outer_pts) * math.pi * 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        ring_b.append(bm_spa.verts.new((7.0 + ca * rx * 0.88, 10.0 + sa * ry * 0.88, z0)))
        ring_t.append(bm_spa.verts.new((7.0 + ca * rx, 10.0 + sa * ry, z1)))
        ring_ti.append(bm_spa.verts.new((7.0 + ca * (rx - 0.065), 10.0 + sa * (ry - 0.065), z1)))
        ring_bi.append(bm_spa.verts.new((7.0 + ca * (rx - 0.12), 10.0 + sa * (ry - 0.12), z0 + 0.08)))
    for i in range(outer_pts):
        j = (i + 1) % outer_pts
        for quad in (
            (ring_b[i], ring_b[j], ring_t[j], ring_t[i]),
            (ring_t[i], ring_t[j], ring_ti[j], ring_ti[i]),
            (ring_ti[i], ring_ti[j], ring_bi[j], ring_bi[i]),
        ):
            f = bm_spa.faces.new(quad)
            f.material_index = 1
    f_bot = bm_spa.faces.new(list(reversed(ring_bi)))
    f_bot.material_index = 1
    # Floor-standing brushed brass tub filler faucet
    add_cyl_to_bm(bm_spa, 6.02, 10.0, 0.60, 0.022, 0.022, 0.84, 14, 2)
    add_box_to_bm(bm_spa, 6.14, 10.0, 0.98, 0.24, 0.03, 0.03, 2)
    # Walnut bath caddy across tub
    add_box_to_bm(bm_spa, 7.18, 10.0, 0.755, 0.24, 0.92, 0.024, 3)

    # Double Vanity along West Spa Wall (x=5.95, y=6.55..8.55)
    add_box_to_bm(bm_spa, 5.98, 7.55, 0.56, 0.56, 1.88, 0.48, 3)
    add_box_to_bm(bm_spa, 5.98, 7.55, 0.82, 0.58, 1.92, 0.045, 4)
    for vy in (7.05, 8.05):
        add_cyl_to_bm(bm_spa, 6.02, vy, 0.88, 0.22, 0.20, 0.11, 20, 1)
        add_cyl_to_bm(bm_spa, 5.80, vy, 0.94, 0.015, 0.015, 0.18, 12, 2)
        # Twin Oval Smart Mirrors
        add_cyl_to_bm(bm_spa, 5.72, vy, 1.56, 0.28, 0.28, 0.025, 24, 5, (0.0, math.pi * 0.5, 0.0))

    # Smart Toilet (East-South corner of Spa)
    add_box_to_bm(bm_spa, 8.02, 7.85, 0.22, 0.62, 0.42, 0.42, 1)
    add_box_to_bm(bm_spa, 8.20, 7.85, 0.52, 0.24, 0.40, 0.34, 1)

    finish_bm_object(
        "F2_Furn_SpaFixtures", bm_spa,
        [mats["Mat_2F_PietraMarble"], mats["Mat_Ceramic_White"], mats["Mat_Metal_Brass"],
         mats["Mat_Walnut_Wood"], mats["Mat_Stone_Travertine"], mats["Mat_Mirror_Glass"]],
        col_furn, bevel_width=0.008, bevel_segs=2, tile_m=1.4, smooth=True
    )

    # Controllable Spa Backlit Oval Mirrors & Raised Tub Podium Underglow!
    bm_sg = bmesh.new()
    for vy in (7.05, 8.05):
        add_cyl_to_bm(bm_sg, 5.70, vy, 1.56, 0.31, 0.31, 0.018, 24, 0, (0.0, math.pi * 0.5, 0.0))
    add_box_to_bm(bm_sg, 7.0, 9.08, 0.025, 2.60, 0.03, 0.025, 0)
    finish_bm_object("F2_Dev_SpaGlow", bm_sg, [mats["Mat_2F_LED_Spa"]], col_dev, tile_m=1.0)

    # =========================================================================
    # 8. HOME CINEMA & EXECUTIVE DUAL-SCREEN STUDIO (x:0.0..5.6, y:7.2..11.0)
    # =========================================================================
    # Acoustic walnut slat wall along East wall of Cinema (x=5.50, y=7.4..10.8)
    bm_cw = bmesh.new()
    add_box_to_bm(bm_cw, 5.50, 9.1, 1.38, 0.05, 3.25, 2.55, 0)
    for cy_i in range(22):
        add_box_to_bm(bm_cw, 5.45, 7.52 + cy_i * 0.148, 1.38, 0.04, 0.055, 2.50, 1)
    # Recessed black cinema projector screen ceiling housing
    add_box_to_bm(bm_cw, 5.34, 9.1, 2.48, 0.14, 2.72, 0.12, 0)
    # Twin tall Hi-Fi floorstanding speakers flanking screen
    for sy in (7.55, 10.62):
        add_box_to_bm(bm_cw, 5.22, sy, 0.58, 0.32, 0.28, 1.16, 1)
        add_cyl_to_bm(bm_cw, 5.05, sy, 0.78, 0.08, 0.08, 0.02, 18, 2, (0.0, math.pi * 0.5, 0.0))
        add_cyl_to_bm(bm_cw, 5.05, sy, 0.54, 0.09, 0.09, 0.02, 18, 2, (0.0, math.pi * 0.5, 0.0))
    finish_bm_object(
        "F2_Arch_CinemaWall", bm_cw,
        [mats["Mat_Metal_BlackAnod"], mats["Mat_Walnut_Wood"], mats["Mat_Metal_Brass"]],
        col_arch, bevel_width=0.005, bevel_segs=1, tile_m=1.5
    )

    # Controllable Motorized 100" Projector Screen (origin at top z=2.42 so scaling Z smoothly retracts/drops!)
    bm_ps = bmesh.new()
    # Screen height = 1.48m hanging down from z=0 to z=-1.48 in local space; width = 2.56m along Y
    add_box_to_bm(bm_ps, 0.0, 0.0, -0.74, 0.025, 2.56, 1.48, 0)
    add_box_to_bm(bm_ps, 0.0, 0.0, -1.49, 0.04, 2.62, 0.04, 1)
    bmesh.ops.recalc_face_normals(bm_ps, faces=bm_ps.faces)
    me_ps = bpy.data.meshes.new("F2_Dev_ProjectorScreen_Mesh")
    bm_ps.to_mesh(me_ps)
    bm_ps.free()
    me_ps.materials.append(mats["Mat_2F_ProjectorScreen"])
    me_ps.materials.append(mats["Mat_Metal_BlackAnod"])
    # Map exact 0..1 planar UVs to the screen face so cinematic movie artwork fills 100% cleanly!
    uv_ps = me_ps.uv_layers.new(name="UVMap")
    for poly in me_ps.polygons:
        for li in poly.loop_indices:
            v = me_ps.vertices[me_ps.loops[li].vertex_index].co
            uv_ps.data[li].uv = ((v.y + 1.28) / 2.56, (v.z + 1.48) / 1.48)
    proj_obj = bpy.data.objects.new("F2_Dev_ProjectorScreen", me_ps)
    proj_obj.location = (5.34, 9.1, 2.42)
    col_dev.objects.link(proj_obj)

    # Cinema Rug + Deep L-Shaped Emerald Velvet Cinema Sofa + Low Marble Table
    bm_cs = bmesh.new()
    # Taupe wool rug
    add_box_to_bm(bm_cs, 3.65, 9.1, 0.012, 2.8, 3.0, 0.024, 4)
    # Main cinema sofa facing East screen (x=2.75, y=7.9..10.3)
    add_box_to_bm(bm_cs, 2.75, 9.1, 0.24, 1.05, 2.45, 0.34, 0)
    add_box_to_bm(bm_cs, 2.32, 9.1, 0.56, 0.24, 2.45, 0.48, 0)
    # Chaise lounge extension along South side
    add_box_to_bm(bm_cs, 3.45, 8.15, 0.24, 0.85, 0.82, 0.34, 0)
    # Accent cushions
    for cy_c, m_i in [(8.35, 2), (9.1, 3), (9.85, 2)]:
        add_box_to_bm(bm_cs, 2.56, cy_c, 0.54, 0.22, 0.46, 0.34, m_i, 0.14)
    # Sculptural round dark-marble cinema coffee table
    add_cyl_to_bm(bm_cs, 3.92, 9.35, 0.18, 0.44, 0.36, 0.34, 26, 1)
    add_cyl_to_bm(bm_cs, 3.92, 9.35, 0.37, 0.52, 0.52, 0.04, 26, 5)
    finish_bm_object(
        "F2_Furn_CinemaLounge", bm_cs,
        [mats["Mat_2F_VelvetEmerald"], mats["Mat_Walnut_Wood"], mats["Mat_Fabric_Oatmeal"],
         mats["Mat_Fabric_Terracotta"], mats["Mat_Rug_Taupe"], mats["Mat_2F_PietraMarble"]],
        col_furn, bevel_width=0.02, bevel_segs=2, tile_m=1.2, smooth=True
    )

    # Executive Dual-Monitor Studio Desk along West Wall (x=0.72, y=8.2..10.4)
    bm_dk = bmesh.new()
    add_box_to_bm(bm_dk, 0.72, 9.3, 0.74, 0.82, 2.15, 0.05, 0)
    add_box_to_bm(bm_dk, 0.72, 8.32, 0.36, 0.72, 0.06, 0.72, 1)
    add_box_to_bm(bm_dk, 0.72, 10.28, 0.36, 0.72, 0.06, 0.72, 1)
    # Ergonomic leather studio chair
    add_box_to_bm(bm_dk, 1.48, 9.3, 0.44, 0.54, 0.54, 0.10, 2)
    add_box_to_bm(bm_dk, 1.72, 9.3, 0.78, 0.10, 0.52, 0.62, 2)
    add_cyl_to_bm(bm_dk, 1.48, 9.3, 0.22, 0.04, 0.04, 0.40, 14, 1)
    add_cyl_to_bm(bm_dk, 1.48, 9.3, 0.03, 0.28, 0.28, 0.04, 18, 1)
    # Monitor stands
    for my in (8.88, 9.72):
        add_box_to_bm(bm_dk, 0.46, my, 0.90, 0.05, 0.07, 0.30, 1)
        add_box_to_bm(bm_dk, 0.48, my, 0.77, 0.18, 0.24, 0.02, 1)
    finish_bm_object(
        "F2_Furn_StudioDesk", bm_dk,
        [mats["Mat_Walnut_Wood"], mats["Mat_Metal_BlackAnod"], mats["Mat_Leather_Cognac"]],
        col_furn, bevel_width=0.008, bevel_segs=2, tile_m=1.2
    )

    # Controllable Dual Curved Studio Monitors (F2_Dev_Monitors)
    bm_mn = bmesh.new()
    for my, rz in [(8.86, 0.16), (9.74, -0.16)]:
        add_box_to_bm(bm_mn, 0.54, my, 1.08, 0.035, 0.78, 0.44, 0, rz)
    bmesh.ops.recalc_face_normals(bm_mn, faces=bm_mn.faces)
    me_mn = bpy.data.meshes.new("F2_Dev_Monitors_Mesh")
    bm_mn.to_mesh(me_mn)
    bm_mn.free()
    me_mn.materials.append(mats["Mat_2F_MonitorUI"])
    uv_mn = me_mn.uv_layers.new(name="UVMap")
    for poly in me_mn.polygons:
        for li in poly.loop_indices:
            v = me_mn.vertices[me_mn.loops[li].vertex_index].co
            uv_mn.data[li].uv = (((v.y - 8.45) / 0.8) % 1.0, max(0.0, min(1.0, (v.z - 0.86) / 0.44)))
    mon_obj = bpy.data.objects.new("F2_Dev_Monitors", me_mn)
    col_dev.objects.link(mon_obj)

    # =========================================================================
    # 9. SOUTH-WEST SKY TEA TERRACE & SMART MIST FIREPLACE (x:0.0..4.8, y:0.0..4.0)
    # =========================================================================
    bm_tr = bmesh.new()
    # Raised Japanese-modern tatami tea platform
    add_box_to_bm(bm_tr, 2.35, 1.85, 0.07, 2.75, 2.35, 0.14, 0)
    # Low sculptural walnut tea table + ceramic teapot & cups
    add_box_to_bm(bm_tr, 2.35, 1.85, 0.40, 1.32, 0.78, 0.055, 1)
    add_box_to_bm(bm_tr, 1.85, 1.85, 0.26, 0.08, 0.64, 0.24, 1)
    add_box_to_bm(bm_tr, 2.85, 1.85, 0.26, 0.08, 0.64, 0.24, 1)
    add_cyl_to_bm(bm_tr, 2.35, 1.85, 0.49, 0.09, 0.07, 0.12, 18, 2)
    for cx_c, cy_c in [(2.12, 1.72), (2.58, 1.98), (2.15, 2.0), (2.55, 1.70)]:
        add_cyl_to_bm(bm_tr, cx_c, cy_c, 0.46, 0.035, 0.04, 0.055, 14, 2)
    # 4 Floor linen zaisu cushions around tea table
    for fx, fy in [(1.85, 1.12), (2.85, 1.12), (1.85, 2.58), (2.85, 2.58)]:
        add_box_to_bm(bm_tr, fx, fy, 0.19, 0.56, 0.56, 0.10, 3)
    # Architectural Dark-Stone Smart Mist Fireplace Hearth (against East terrace wall x=4.42, y=2.95)
    add_box_to_bm(bm_tr, 4.35, 3.15, 0.28, 0.52, 1.48, 0.54, 4)
    add_box_to_bm(bm_tr, 4.35, 3.15, 0.56, 0.56, 1.52, 0.04, 5)
    # Terrace sculptural olive tree planters (nudged cleanly inside glass railing!)
    for tx, ty in [(0.86, 0.86), (0.86, 3.22)]:
        add_box_to_bm(bm_tr, tx, ty, 0.24, 0.52, 0.52, 0.48, 4)
        add_cyl_to_bm(bm_tr, tx, ty, 0.88, 0.04, 0.025, 0.82, 12, 1)
        for lf in range(8):
            ang = lf * 0.785
            add_box_to_bm(bm_tr, tx + math.cos(ang) * 0.20, ty + math.sin(ang) * 0.20,
                          1.18 + (lf % 3) * 0.15, 0.26, 0.18, 0.09, 6, ang)
    finish_bm_object(
        "F2_Furn_TerraceTeaLounge", bm_tr,
        [mats["Mat_Oak_Wood"], mats["Mat_Walnut_Wood"], mats["Mat_Ceramic_Cream"],
         mats["Mat_Fabric_Oatmeal"], mats["Mat_2F_PietraMarble"], mats["Mat_Metal_BlackAnod"],
         mats["Mat_Plant_Leaf"]],
        col_furn, bevel_width=0.01, bevel_segs=2, tile_m=1.2, smooth=True
    )

    # Controllable Smart Mist Fireplace Glowing Flame (3D ember trough + sculpted glowing flame tongues)
    bm_fl = bmesh.new()
    add_box_to_bm(bm_fl, 4.35, 3.15, 0.61, 0.26, 1.12, 0.06, 0)
    for fi in range(6):
        fy = 2.72 + fi * 0.17
        add_cyl_to_bm(bm_fl, 4.34, fy, 0.78, 0.085, 0.018, 0.34 + (fi % 2) * 0.08, 12, 0)
    finish_bm_object("F2_Dev_FireplaceFlame", bm_fl, [mats["Mat_2F_FireplaceFlame"]], col_dev, smooth=True, tile_m=1.0)

    # =========================================================================
    # 10. 2F ROOM CENTER ANCHORS (Label_* convention)
    # =========================================================================
    label_coords = [
        ("F2_Label_全景主卧", 7.8, 3.1),
        ("F2_Label_玻璃衣帽间", 9.75, 8.2),
        ("F2_Label_观景主卫", 7.0, 8.35),
        ("F2_Label_影音书房", 3.1, 9.15),
        ("F2_Label_空中茶室", 2.35, 1.85),
        ("F2_Label_挑空梯廊", 2.6, 5.65),
    ]
    for lname, lx, ly in label_coords:
        bm_l = bmesh.new()
        add_box_to_bm(bm_l, lx, ly, 0.12, 0.12, 0.12, 0.04, 0)
        finish_bm_object(lname, bm_l, [mats["MCP_Label"]], col_lbl, tile_m=1.0)

    # =========================================================================
    # 11. CYCLES GPU (RTX 4060 OPTIX) 2048x2048 AO BAKING ON UVMap_Bake
    # =========================================================================
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    gpu_ready = False
    for dev_type in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = dev_type
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == dev_type]
            if gpus:
                for d in prefs.devices:
                    d.use = (d.type == dev_type)
                scene.cycles.device = 'GPU'
                gpu_ready = True
                print(f"[2F Bake] Using Cycles GPU: {dev_type} ({gpus[0].name})")
                break
        except Exception:
            pass
    if not gpu_ready:
        scene.cycles.device = 'CPU'
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.bake.margin = 8
    scene.render.bake.use_selected_to_active = False

    # Prepare glTF Material Output node group
    gltf_group_name = "glTF Material Output"
    ng = bpy.data.node_groups.get(gltf_group_name)
    if not ng:
        ng = bpy.data.node_groups.new(gltf_group_name, 'ShaderNodeTree')
        ng.interface.new_socket(name="Occlusion", in_out='INPUT', socket_type='NodeSocketFloat')

    def wire_and_bake_group(objs, img_name, suffix, res=2048):
        img = bpy.data.images.new(img_name, width=res, height=res)
        img.colorspace_settings.name = 'Non-Color'

        # Clone materials per bake group so Walls/Floors/Furn get dedicated AO maps cleanly
        mat_map = {}
        bpy.ops.object.select_all(action='DESELECT')
        valid = [o for o in objs if o and o.type == 'MESH' and len(o.data.polygons) > 0]
        for o in valid:
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            uv2 = o.data.uv_layers.get("UVMap_Bake") or o.data.uv_layers.new(name="UVMap_Bake")
            o.data.uv_layers.active = uv2
            for idx, slot in enumerate(o.material_slots):
                m = slot.material
                if not m or "Glass" in m.name or "LED" in m.name or "Flame" in m.name or "Projector" in m.name or "Monitor" in m.name or "Glow" in m.name:
                    continue
                if m.name not in mat_map:
                    mc = m.copy()
                    mc.name = f"{m.name}__{suffix}"
                    nt = mc.node_tree
                    gltf_n = nt.nodes.new('ShaderNodeGroup')
                    gltf_n.name = "_AO_glTF_Out"
                    gltf_n.node_tree = ng
                    gltf_n.location = (380, -320)
                    uv_n = nt.nodes.new('ShaderNodeUVMap')
                    uv_n.name = "_AO_UV2"
                    uv_n.uv_map = "UVMap_Bake"
                    uv_n.location = (-280, -320)
                    tex_n = nt.nodes.new('ShaderNodeTexImage')
                    tex_n.name = "_AO_Tex"
                    tex_n.image = img
                    tex_n.location = (40, -320)
                    nt.links.new(uv_n.outputs['UV'], tex_n.inputs['Vector'])
                    nt.links.new(tex_n.outputs['Color'], gltf_n.inputs['Occlusion'])
                    for n in nt.nodes:
                        n.select = False
                    tex_n.select = True
                    nt.nodes.active = tex_n
                    mat_map[m.name] = mc
                o.material_slots[idx].material = mat_map[m.name]

        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.018)
        bpy.ops.object.mode_set(mode='OBJECT')

        # Ensure UVMap stays primary render UV while UVMap_Bake is active bake UV
        for o in valid:
            if "UVMap" in o.data.uv_layers:
                o.data.uv_layers["UVMap"].active_render = True
            o.data.uv_layers["UVMap_Bake"].active = True

        bpy.ops.object.bake(type='AO')
        img.pack()
        print(f"[2F Bake] Finished {img_name} ({res}x{res}) for {len(valid)} objects")

    # Hide transparent glass & labels during AO bake so glass doesn't darken interior rooms
    hidden_for_bake = []
    for o in bpy.data.objects:
        if "Glass" in o.name or "Label_" in o.name or "Flame" in o.name:
            o.hide_render = True
            hidden_for_bake.append(o)

    wire_and_bake_group(floor_objs, "Baked_2F_Floors_AO", "AO_2F_Floor", res=2048)
    wire_and_bake_group(
        [o for o in col_arch.objects if o.name not in [f.name for f in floor_objs] and "BaseSlab" not in o.name],
        "Baked_2F_Walls_AO", "AO_2F_Wall", res=2048
    )
    wire_and_bake_group(
        [o for o in col_furn.objects if "Glass" not in o.name],
        "Baked_2F_Furn_AO", "AO_2F_Furn", res=2048
    )

    for o in hidden_for_bake:
        o.hide_render = False

    # Restore UVMap active index on all meshes
    for o in bpy.data.objects:
        if o.type == 'MESH' and "UVMap" in o.data.uv_layers:
            o.data.uv_layers["UVMap"].active = True
            o.data.uv_layers["UVMap"].active_render = True

    # Save .blend and export Draco + WebP .glb
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print(f"[2F] Saved {OUT_BLEND}")

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        use_selection=False,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='WEBP',
        export_image_quality=86,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )
    print(f"[2F] Exported {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024:.1f} KiB)")


if __name__ == "__main__":
    build_2f_scene()
