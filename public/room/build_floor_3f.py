"""
Blender 5.0 ArchViz Generator for 3F (三层顶层：星空泡池露台 · 屋顶花园篝火 · 空中鸡尾酒廊 · 阳光全景健身房)
Footprint: 11.0m x 11.0m stepped-back penthouse (~50% enclosed glass pavilion NE/NW + ~50% wrap-around rooftop terrace & spa S).
Reuses packed PBR textures from 室内.blend + 室内_2F.blend, adds 3F signature PBR maps (rooftop lawn,
gym rubber, glowing jacuzzi water, outdoor firepit, treadmill console UI, bar backlight),
bakes 2048x2048 Cycles OptiX AO, saves 室内_3F.blend & exports Draco+WebP 室内_3F.glb.
"""
import math
import os
import random
import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = r"e:\wangye\three-big-screen-model-manager\public\room"
SRC_1F_BLEND = os.path.join(HERE, "室内.blend")
SRC_2F_BLEND = os.path.join(HERE, "室内_2F.blend")
OUT_BLEND = os.path.join(HERE, "室内_3F.blend")
OUT_GLB = os.path.join(HERE, "室内_3F.glb")
PREVIEW_PNG = r"C:\Users\32707\.gemini\antigravity\brain\a5d786d0-08dc-48fc-93fa-1cf55e8f9ece\scratch\preview_3f_blender.png"

WALL_H = 2.65
WALL_T = 0.14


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


def add_box_to_bm(bm, cx, cy, cz, sx, sy, sz, mat_idx=0, rot_z=0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Diagonal((sx, sy, sz, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    vset = set(res["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
    return res["verts"]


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
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth, matrix=m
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
                bm, geom=sharp_edges, offset=bevel_width, segments=bevel_segs,
                profile=0.5, affect='EDGES', clamp_overlap=True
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


def strip_ao_nodes(mat):
    if not mat or not mat.node_tree:
        return
    nt = mat.node_tree
    for n in list(nt.nodes):
        if n.name.startswith("_AO_"):
            nt.nodes.remove(n)


def find_bsdf(mat):
    if not mat or not mat.node_tree:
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


def make_pbr_mat(name, col_img=None, rough_img=None, norm_img=None, base_col=(0.5, 0.5, 0.5),
                 metal=0.0, rough_val=0.5, norm_strength=0.35, emit_color=None,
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
    else:
        bsdf.inputs['Base Color'].default_value = (*base_col, 1.0)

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
    if alpha < 0.999 and 'Alpha' in bsdf.inputs:
        bsdf.inputs['Alpha'].default_value = alpha
        mat.blend_method = 'BLEND'
    if sheen > 0.0 and 'Sheen Weight' in bsdf.inputs:
        bsdf.inputs['Sheen Weight'].default_value = sheen
    if clearcoat > 0.0 and 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = clearcoat
    if emit_strength > 0.0 and 'Emission Strength' in bsdf.inputs:
        if emit_color is not None:
            bsdf.inputs['Emission Color'].default_value = (*emit_color, 1.0)
        elif col_img is not None:
            t_em = nt.nodes.new('ShaderNodeTexImage')
            t_em.image = col_img
            t_em.location = (-260, 440)
            nt.links.new(uv.outputs['UV'], t_em.inputs['Vector'])
            nt.links.new(t_em.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = emit_strength
    return mat


def build_seamless_walls(name, wall_defs, mats, col, height=WALL_H, thick=WALL_T, tile_m=2.6):
    """Build seamless Boolean-unioned walls with clean planar wall tops and zero segment notches."""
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

        ex0 = max(0.0, min(11.0, x0 - ux * half_t))
        ey0 = max(0.0, min(11.0, y0 - uy * half_t))
        ex1 = max(0.0, min(11.0, x1 + ux * half_t))
        ey1 = max(0.0, min(11.0, y1 + uy * half_t))
        ext_len = math.hypot(ex1 - ex0, ey1 - ey0)
        bars.append(make_box_obj(
            f"_tmp_w3_{idx}", (ex0 + ex1) * 0.5, (ey0 + ey1) * 0.5, height * 0.5,
            ext_len, thick, height, angle
        ))

        for a, b, zb, zt in (openings or []):
            a = max(0.0, min(length, a))
            b = max(a, min(length, b))
            if b - a < 0.02 or zt - zb < 0.02:
                continue
            cut_zb = zb - 0.04 if zb < 0.02 else zb
            mid = (a + b) * 0.5
            add_box_to_bm(
                bm_cut,
                x0 + ux * mid, y0 + uy * mid, (cut_zb + zt) * 0.5,
                b - a, thick + 0.28, zt - cut_zb, 0, angle
            )
            has_cuts = True

    base_obj = bars[0]
    base_obj.name = name
    temp_objs.extend(bars[1:])

    for other in bars[1:]:
        bpy.ops.object.select_all(action='DESELECT')
        base_obj.select_set(True)
        vl.objects.active = base_obj
        mod = base_obj.modifiers.new(name="BoolUnion", type='BOOLEAN')
        mod.operation = 'UNION'
        mod.solver = 'EXACT'
        mod.object = other
        bpy.ops.object.modifier_apply(modifier=mod.name)

    if has_cuts:
        bmesh.ops.recalc_face_normals(bm_cut, faces=bm_cut.faces)
        me_cut = bpy.data.meshes.new("_tmp_cut3_Me")
        bm_cut.to_mesh(me_cut)
        bm_cut.free()
        cut_obj = bpy.data.objects.new("_tmp_w3_cutter", me_cut)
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
        f.material_index = 1 if (f.normal.z > 0.85 and mean_z > height - 0.04) else 0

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
    ft, fd = 0.045, 0.075
    add_box_to_bm(bm, cx, cy, zb + ft * 0.5, length, fd, ft, 0, angle)
    add_box_to_bm(bm, cx, cy, zt - ft * 0.5, length, fd, ft, 0, angle)
    ux, uy = dx / length, dy / length
    for k in range(mullions + 2):
        t = (k / (mullions + 1)) * length
        add_box_to_bm(bm, x0 + ux * t, y0 + uy * t, (zb + zt) * 0.5, ft, fd, h, 0, angle)
    finish_bm_object(name + "_Frame", bm, [mats["Mat_Metal_BlackAnod"]], col, bevel_width=0.004, bevel_segs=1, tile_m=1.2)

    bm_g = bmesh.new()
    add_box_to_bm(bm_g, cx, cy, (zb + zt) * 0.5, length - 0.06, 0.018, h - 0.06, 0, angle)
    finish_bm_object(name + "_Glass", bm_g, [mats["Mat_Glass_Clear"]], col, tile_m=2.0)


def build_pleated_curtain(name, x0, y0, x1, y1, z_bot, z_top, mats, col, pleats=22):
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy)
    angle = math.atan2(dy, dx)
    bm_t = bmesh.new()
    add_box_to_bm(bm_t, (x0 + x1) * 0.5, (y0 + y1) * 0.5, z_top + 0.015, length + 0.08, 0.03, 0.025, 0, angle)
    finish_bm_object(name + "_Track", bm_t, [mats["Mat_Metal_BlackAnod"]], col, tile_m=1.0)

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
            row.append(bm.verts.new((frac * length, math.sin(frac * pleats * math.pi * 2.0) * 0.045, zv)))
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


def create_3f_custom_materials(base_mats):
    mats = dict(base_mats)

    # 1. Matte Speckled Rubber Gym Floor
    sz = 256
    rng = random.Random(30301)
    gcol, grgh = [0.0] * (sz * sz * 4), [0.0] * (sz * sz * 4)
    for y in range(sz):
        for x in range(sz):
            i = (y * sz + x) * 4
            sp = 0.08 if rng.random() > 0.965 else rng.uniform(-0.012, 0.012)
            base = 0.095 + sp
            gcol[i], gcol[i + 1], gcol[i + 2], gcol[i + 3] = base, base + 0.004, base + 0.01, 1.0
            rv = 0.78 + rng.uniform(-0.05, 0.05)
            grgh[i], grgh[i + 1], grgh[i + 2], grgh[i + 3] = rv, rv, rv, 1.0
    mats["Mat_3F_GymRubber"] = make_pbr_mat(
        "Mat_3F_GymRubber",
        make_packed_image("Tex_3F_GymRubber_Col", sz, sz, gcol, True),
        make_packed_image("Tex_3F_GymRubber_Rough", sz, sz, grgh, False),
        metal=0.02
    )

    # 2. Lush Rooftop Garden Turf
    tcol, trgh = [0.0] * (sz * sz * 4), [0.0] * (sz * sz * 4)
    for y in range(sz):
        for x in range(sz):
            i = (y * sz + x) * 4
            n = math.sin(x * 0.25) * math.cos(y * 0.25) * 0.025 + rng.uniform(-0.03, 0.03)
            tcol[i] = max(0.04, 0.14 + n * 0.7)
            tcol[i + 1] = max(0.08, 0.27 + n)
            tcol[i + 2] = max(0.03, 0.11 + n * 0.5)
            tcol[i + 3] = 1.0
            trgh[i] = trgh[i + 1] = trgh[i + 2] = 0.92
            trgh[i + 3] = 1.0
    mats["Mat_3F_RoofLawn"] = make_pbr_mat(
        "Mat_3F_RoofLawn",
        make_packed_image("Tex_3F_RoofLawn_Col", sz, sz, tcol, True),
        make_packed_image("Tex_3F_RoofLawn_Rough", sz, sz, trgh, False),
        sheen=0.45
    )

    # 3. Illuminated Jacuzzi Turquoise Spa Water (Controllable glow!)
    wcol = [0.0] * (sz * sz * 4)
    for y in range(sz):
        for x in range(sz):
            i = (y * sz + x) * 4
            rip = (math.sin(x * 0.16 + math.sin(y * 0.11) * 2.0) + math.cos(y * 0.19)) * 0.5
            c_caustic = max(0.0, rip) ** 2.0 * 0.35
            wcol[i] = min(1.0, 0.09 + c_caustic * 0.7)
            wcol[i + 1] = min(1.0, 0.56 + c_caustic)
            wcol[i + 2] = min(1.0, 0.68 + c_caustic * 0.9)
            wcol[i + 3] = 0.86
    mats["Mat_3F_JacuzziWater"] = make_pbr_mat(
        "Mat_3F_JacuzziWater",
        make_packed_image("Tex_3F_JacuzziWater", sz, sz, wcol, True),
        rough_val=0.06, clearcoat=1.0, alpha=0.84, emit_strength=1.45
    )

    # 4. Controllable Bar Backlight & Treadmill Screen & Outdoor Firepit
    mats["Mat_3F_BarBacklight"] = make_pbr_mat(
        "Mat_3F_BarBacklight", base_col=(1.0, 0.76, 0.40), rough_val=0.25,
        emit_color=(1.0, 0.74, 0.36), emit_strength=2.6
    )
    mats["Mat_3F_TreadmillScreen"] = make_pbr_mat(
        "Mat_3F_TreadmillScreen", base_col=(0.15, 0.78, 0.95), rough_val=0.14,
        emit_color=(0.25, 0.84, 1.0), emit_strength=1.8, clearcoat=0.9
    )
    mats["Mat_3F_FirepitFlame"] = make_pbr_mat(
        "Mat_3F_FirepitFlame", base_col=(1.0, 0.45, 0.10), rough_val=0.2,
        emit_color=(1.0, 0.46, 0.12), emit_strength=3.6, alpha=0.9
    )
    mats["Mat_3F_BottleAmber"] = make_pbr_mat(
        "Mat_3F_BottleAmber", base_col=(0.68, 0.34, 0.08), rough_val=0.12, clearcoat=0.9, alpha=0.78
    )
    mats["Mat_3F_BottleEmerald"] = make_pbr_mat(
        "Mat_3F_BottleEmerald", base_col=(0.12, 0.48, 0.28), rough_val=0.12, clearcoat=0.9, alpha=0.78
    )
    return mats


def build_3f_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    needed_1f = [
        "Mat_Arch_WallPlaster", "Mat_Arch_WallTopCap", "Mat_Floor_Oak",
        "Mat_Floor_BalconyDeck", "Mat_Walnut_Wood", "Mat_Oak_Wood",
        "Mat_Stone_Travertine", "Mat_Metal_BlackAnod", "Mat_Metal_Brass",
        "Mat_Metal_Steel", "Mat_Appliance_Slate", "Mat_Fabric_Oatmeal",
        "Mat_Fabric_Terracotta", "Mat_Fabric_Sage", "Mat_Leather_Cognac",
        "Mat_Curtain_Linen", "Mat_Rug_Cream", "Mat_Ceramic_Cream",
        "Mat_Glass_Clear", "Mat_Glass_Smoked", "Mat_Mirror_Glass",
        "Mat_Plant_Leaf", "Mat_Soil", "MCP_Label",
    ]
    with bpy.data.libraries.load(SRC_1F_BLEND, link=False) as (df, dt):
        dt.materials = [m for m in needed_1f if m in df.materials]

    if os.path.exists(SRC_2F_BLEND):
        with bpy.data.libraries.load(SRC_2F_BLEND, link=False) as (df, dt):
            dt.materials = [m for m in ("Mat_2F_SmokedOak", "Mat_2F_PietraMarble", "Mat_2F_VelvetEmerald") if m in df.materials]

    base_mats = {}
    for m in bpy.data.materials:
        strip_ao_nodes(m)
        base_mats[m.name] = m
    mats = create_3f_custom_materials(base_mats)

    col_arch = get_col("F3_FloorPlan_Arch")
    col_open = get_col("F3_Openings_Arch")
    col_furn = get_col("F3_Furniture_ArchViz")
    col_dev = get_col("F3_SmartDevices")
    col_lbl = get_col("F3_Labels_MCP")

    # =========================================================================
    # 1. STEPPED-BACK PENTHOUSE FLOOR ZONES (11m x 11m)
    #   SW (0.0..6.2, 0.0..5.2)   : 屋顶花园篝火露台 (Teak deck + Lawn strips + Firepit)
    #   SE (6.2..11.0, 0.0..5.2)  : 星空户外泡池甲板 (Jacuzzi Spa Deck + Loungers)
    #   NW (0.0..4.8, 5.2..11.0)  : 阳光全景健身房 (Sunroom Gym)
    #   NE (4.8..11.0, 5.2..11.0) : 空中鸡尾酒廊 (Sky Cocktail Bar & Vinyl Lounge)
    # =========================================================================
    smoked_oak = mats.get("Mat_2F_SmokedOak", mats["Mat_Floor_Oak"])
    pietra = mats.get("Mat_2F_PietraMarble", mats["Mat_Stone_Travertine"])
    emerald = mats.get("Mat_2F_VelvetEmerald", mats["Mat_Fabric_Sage"])

    floor_specs = [
        ("F3_Floor_Terrace_Deck", 0.0, 0.0, 11.0, 5.2, mats["Mat_Floor_BalconyDeck"], 1.8),
        ("F3_Floor_Gym_Rubber", 0.0, 5.2, 4.8, 11.0, mats["Mat_3F_GymRubber"], 1.6),
        ("F3_Floor_SkyBar_Wood", 4.8, 5.2, 11.0, 11.0, smoked_oak, 2.4),
    ]
    floor_objs = []
    for fname, x0, y0, x1, y1, fmat, tile in floor_specs:
        bm = bmesh.new()
        add_box_to_bm(bm, (x0 + x1) * 0.5, (y0 + y1) * 0.5, -0.03, x1 - x0, y1 - y0, 0.06, 0)
        floor_objs.append(finish_bm_object(fname, bm, [fmat], col_arch, tile_m=tile))

    # Rooftop Garden Lawn Planter Borders along South & West Terrace Edge
    bm_ln = bmesh.new()
    add_box_to_bm(bm_ln, 2.8, 0.58, 0.06, 5.0, 0.86, 0.12, 0)
    add_box_to_bm(bm_ln, 0.58, 2.7, 0.06, 0.86, 3.8, 0.12, 0)
    # Travertine planter curbing
    add_box_to_bm(bm_ln, 2.8, 1.04, 0.08, 5.1, 0.08, 0.16, 1)
    add_box_to_bm(bm_ln, 1.04, 2.7, 0.08, 0.08, 3.8, 0.16, 1)
    finish_bm_object("F3_Garden_LawnBeds", bm_ln, [mats["Mat_3F_RoofLawn"], mats["Mat_Stone_Travertine"]], col_arch, bevel_width=0.008, bevel_segs=1, tile_m=1.4)

    bm_base = bmesh.new()
    add_box_to_bm(bm_base, 5.5, 5.5, -0.12, 11.24, 11.24, 0.12, 0)
    finish_bm_object("F3_Floor_BaseSlab", bm_base, [mats["Mat_Arch_WallTopCap"]], col_arch, bevel_width=0.015, bevel_segs=2, tile_m=3.0)

    # =========================================================================
    # 2. SEAMLESS MONOLITHIC PENTHOUSE PAVILION WALLS (Only North half enclosed!)
    # =========================================================================
    wall_defs_3f = [
        # North main back wall (0..11.0)
        (0.0, 10.93, 11.0, 10.93, [(0.8, 4.0, 0.4, 2.38), (5.5, 10.0, 0.65, 2.38)]),
        # West wall of Gym (y=5.2..11.0)
        (0.07, 5.2, 0.07, 11.0, [(0.8, 4.8, 0.15, 2.38)]),
        # East wall of Sky Bar (y=5.2..11.0)
        (10.93, 5.2, 10.93, 11.0, [(0.8, 4.8, 0.15, 2.38)]),
        # South glass-pavilion facade at y=5.2 (huge panoramic sliding glass doors!)
        (0.07, 5.2, 10.93, 5.2, [(0.6, 4.2, 0.0, 2.38), (5.4, 10.2, 0.0, 2.38)]),
        # Interior partition between Gym (0..4.8) and Sky Bar (4.8..11.0) with open portal
        (4.8, 5.2, 4.8, 10.93, [(1.0, 2.6, 0.0, 2.32)]),
    ]
    build_seamless_walls(
        "F3_Walls_Union", wall_defs_3f,
        [mats["Mat_Arch_WallPlaster"], mats["Mat_Arch_WallTopCap"]],
        col_arch, height=WALL_H, thick=WALL_T, tile_m=2.6
    )

    # Glass Curtain Walls & Frameless Rooftop Perimeter Balustrade
    build_window_unit("F3_Glass_GymSouth", 0.6, 5.2, 4.2, 5.2, 0.02, 2.38, mats, col_open, mullions=2)
    build_window_unit("F3_Glass_BarSouth", 5.4, 5.2, 10.2, 5.2, 0.02, 2.38, mats, col_open, mullions=3)
    build_window_unit("F3_Glass_GymWest", 0.07, 6.0, 0.07, 10.0, 0.15, 2.38, mats, col_open, mullions=2)
    build_window_unit("F3_Glass_BarEast", 10.93, 6.0, 10.93, 10.0, 0.15, 2.38, mats, col_open, mullions=2)
    build_window_unit("F3_Glass_GymNorth", 0.8, 10.93, 4.0, 10.93, 0.4, 2.38, mats, col_open, mullions=2)
    build_window_unit("F3_Glass_BarNorth", 5.5, 10.93, 10.0, 10.93, 0.65, 2.38, mats, col_open, mullions=2)

    # Controllable Sunroom Glass Curtains
    build_pleated_curtain("F3_Dev_Curtain_BarSouth", 5.45, 5.42, 10.15, 5.42, 0.04, 2.42, mats, col_dev, pleats=26)
    build_pleated_curtain("F3_Dev_Curtain_GymSouth", 0.65, 5.42, 4.15, 5.42, 0.04, 2.42, mats, col_dev, pleats=20)

    # Perimeter Glass Balustrade around Entire South & Side Terrace
    bm_r = bmesh.new()
    add_box_to_bm(bm_r, 5.5, 0.08, 0.10, 11.0, 0.16, 0.20, 0)
    add_box_to_bm(bm_r, 0.08, 2.6, 0.10, 0.16, 5.2, 0.20, 0)
    add_box_to_bm(bm_r, 10.92, 2.6, 0.10, 0.16, 5.2, 0.20, 0)
    add_box_to_bm(bm_r, 5.5, 0.08, 1.12, 10.96, 0.045, 0.045, 1)
    add_box_to_bm(bm_r, 0.08, 2.6, 1.12, 0.045, 5.16, 0.045, 1)
    add_box_to_bm(bm_r, 10.92, 2.6, 1.12, 0.045, 5.16, 0.045, 1)
    for px in (0.12, 2.8, 5.5, 8.2, 10.88):
        add_box_to_bm(bm_r, px, 0.08, 0.66, 0.04, 0.04, 0.90, 1)
    finish_bm_object("F3_Terrace_Railing", bm_r, [mats["Mat_Stone_Travertine"], mats["Mat_Metal_BlackAnod"]], col_open, bevel_width=0.004, bevel_segs=1, tile_m=1.6)

    bm_rg = bmesh.new()
    add_box_to_bm(bm_rg, 5.5, 0.08, 0.66, 10.84, 0.018, 0.86, 0)
    add_box_to_bm(bm_rg, 0.08, 2.6, 0.66, 0.018, 5.04, 0.86, 0)
    add_box_to_bm(bm_rg, 10.92, 2.6, 0.66, 0.018, 5.04, 0.86, 0)
    finish_bm_object("F3_Terrace_RailingGlass", bm_rg, [mats["Mat_Glass_Clear"]], col_open, tile_m=2.0)

    # =========================================================================
    # 3. SE OUTDOOR JACUZZI SPA DECK (x:6.2..11.0, y:0.0..5.2)
    # =========================================================================
    bm_j = bmesh.new()
    # Elevated timber spa deck + wide entry step
    add_box_to_bm(bm_j, 8.75, 2.35, 0.14, 3.85, 3.65, 0.28, 0)
    add_box_to_bm(bm_j, 6.65, 2.35, 0.07, 0.38, 2.8, 0.14, 0)
    # Travertine Jacuzzi surround walls (hollow square spa pool)
    cx_j, cy_j = 8.95, 2.35
    add_box_to_bm(bm_j, cx_j, cy_j - 1.02, 0.48, 2.45, 0.24, 0.44, 1)
    add_box_to_bm(bm_j, cx_j, cy_j + 1.02, 0.48, 2.45, 0.24, 0.44, 1)
    add_box_to_bm(bm_j, cx_j - 1.10, cy_j, 0.48, 0.24, 1.82, 0.44, 1)
    add_box_to_bm(bm_j, cx_j + 1.10, cy_j, 0.48, 0.24, 1.82, 0.44, 1)
    # Twin sun loungers on the deck border
    for ly in (4.55,):
        for lx in (7.45, 9.65):
            add_box_to_bm(bm_j, lx, ly, 0.20, 1.65, 0.68, 0.12, 0)
            add_box_to_bm(bm_j, lx, ly, 0.30, 1.56, 0.62, 0.10, 2)
            add_box_to_bm(bm_j, lx + 0.56, ly, 0.44, 0.44, 0.62, 0.10, 2, 0.0)
    finish_bm_object(
        "F3_Furn_JacuzziDeck", bm_j,
        [mats["Mat_Walnut_Wood"], mats["Mat_Stone_Travertine"], mats["Mat_Fabric_Oatmeal"]],
        col_furn, bevel_width=0.012, bevel_segs=2, tile_m=1.4, smooth=True
    )

    # Controllable Illuminated Jacuzzi Water Surface
    bm_jw = bmesh.new()
    add_box_to_bm(bm_jw, 8.95, 2.35, 0.62, 2.02, 1.82, 0.04, 0)
    finish_bm_object("F3_Dev_JacuzziWater", bm_jw, [mats["Mat_3F_JacuzziWater"]], col_dev, tile_m=1.2)

    # =========================================================================
    # 4. SW ROOFTOP GARDEN FIRE-PIT LOUNGE (x:0.0..6.2, y:0.0..5.2)
    # =========================================================================
    bm_fp = bmesh.new()
    # Circular dark-marble firepit table
    add_cyl_to_bm(bm_fp, 3.65, 2.95, 0.22, 0.72, 0.64, 0.44, 28, 0)
    add_cyl_to_bm(bm_fp, 3.65, 2.95, 0.45, 0.42, 0.42, 0.04, 24, 1)
    # Outdoor L-sofa facing firepit
    add_box_to_bm(bm_fp, 2.25, 2.95, 0.24, 0.84, 2.35, 0.34, 2)
    add_box_to_bm(bm_fp, 1.88, 2.95, 0.54, 0.20, 2.35, 0.42, 2)
    add_box_to_bm(bm_fp, 3.65, 1.55, 0.24, 2.25, 0.84, 0.34, 2)
    add_box_to_bm(bm_fp, 3.65, 1.18, 0.54, 2.25, 0.20, 0.42, 2)
    for cx_p, cy_p in [(2.15, 2.35), (2.15, 3.55), (3.1, 1.45), (4.2, 1.45)]:
        add_box_to_bm(bm_fp, cx_p, cy_p, 0.50, 0.24, 0.42, 0.30, 3, 0.2)
    # Lush rooftop ornamental shrubs & olive trees in lawn beds
    for tx, ty, h_t in [(0.58, 0.58, 1.45), (0.58, 2.5, 1.15), (0.58, 4.3, 1.35), (2.5, 0.58, 1.05), (4.8, 0.58, 1.35)]:
        add_cyl_to_bm(bm_fp, tx, ty, h_t * 0.45, 0.04, 0.025, h_t * 0.75, 10, 4)
        for lf in range(8):
            ang = lf * 0.785
            add_box_to_bm(bm_fp, tx + math.cos(ang) * 0.24, ty + math.sin(ang) * 0.24,
                          h_t * 0.8 + (lf % 3) * 0.14, 0.32, 0.22, 0.14, 5, ang)
    finish_bm_object(
        "F3_Furn_FirepitLounge", bm_fp,
        [pietra, mats["Mat_Metal_BlackAnod"], mats["Mat_Fabric_Oatmeal"],
         mats["Mat_Fabric_Terracotta"], mats["Mat_Walnut_Wood"], mats["Mat_Plant_Leaf"]],
        col_furn, bevel_width=0.014, bevel_segs=2, tile_m=1.3, smooth=True
    )

    bm_ff = bmesh.new()
    add_cyl_to_bm(bm_ff, 3.65, 2.95, 0.58, 0.28, 0.06, 0.32, 16, 0)
    add_cyl_to_bm(bm_ff, 3.52, 2.90, 0.56, 0.16, 0.04, 0.26, 12, 0)
    add_cyl_to_bm(bm_ff, 3.78, 3.00, 0.55, 0.15, 0.04, 0.24, 12, 0)
    finish_bm_object("F3_Dev_FirepitFlame", bm_ff, [mats["Mat_3F_FirepitFlame"]], col_dev, smooth=True, tile_m=1.0)

    # =========================================================================
    # 5. NE SKY COCKTAIL BAR & VINYL LOUNGE (x:4.8..11.0, y:5.2..11.0)
    # =========================================================================
    bm_bar = bmesh.new()
    # Sculptural Pietra Marble + Fluted Walnut Cocktail Bar Counter (x=6.8..10.2, y=8.55)
    add_box_to_bm(bm_bar, 8.5, 8.65, 0.50, 3.25, 0.76, 1.00, 0)
    add_box_to_bm(bm_bar, 8.5, 8.65, 1.03, 3.35, 0.86, 0.06, 1)
    for bi in range(18):
        add_box_to_bm(bm_bar, 6.96 + bi * 0.18, 8.26, 0.50, 0.06, 0.03, 0.96, 2)
    # 4 Brass + Cognac Leather Bar Stools
    for sx in (7.35, 8.12, 8.88, 9.65):
        add_cyl_to_bm(bm_bar, sx, 7.82, 0.36, 0.025, 0.025, 0.70, 12, 2)
        add_cyl_to_bm(bm_bar, sx, 7.82, 0.02, 0.18, 0.18, 0.03, 18, 2)
        add_cyl_to_bm(bm_bar, sx, 7.82, 0.74, 0.19, 0.19, 0.08, 20, 3)
    # Backlit Display Shelving & Liquor Bottles against North Wall (y=10.52)
    add_box_to_bm(bm_bar, 8.5, 10.56, 0.45, 3.3, 0.56, 0.90, 0)
    for sz_s in (1.35, 1.78, 2.20):
        add_box_to_bm(bm_bar, 8.5, 10.66, sz_s, 3.1, 0.32, 0.035, 0)
        for bx in range(7):
            b_x = 7.2 + bx * 0.42
            add_cyl_to_bm(bm_bar, b_x, 10.64, sz_s + 0.14, 0.042, 0.036, 0.24, 12, 5 if bx % 2 == 0 else 6)
    # Velvet Lounge Armchairs + Round Brass Table (SW corner of Sky Bar)
    add_box_to_bm(bm_bar, 6.25, 6.55, 0.30, 0.86, 0.84, 0.32, 4, 0.45)
    add_box_to_bm(bm_bar, 5.95, 6.35, 0.62, 0.86, 0.22, 0.44, 4, 0.45)
    add_box_to_bm(bm_bar, 8.65, 6.45, 0.30, 0.86, 0.84, 0.32, 4, -0.5)
    add_box_to_bm(bm_bar, 8.95, 6.28, 0.62, 0.86, 0.22, 0.44, 4, -0.5)
    add_cyl_to_bm(bm_bar, 7.45, 6.45, 0.22, 0.42, 0.38, 0.40, 24, 1)
    add_cyl_to_bm(bm_bar, 7.45, 6.45, 0.44, 0.46, 0.46, 0.03, 24, 2)
    finish_bm_object(
        "F3_Furn_SkyBarLounge", bm_bar,
        [mats["Mat_Walnut_Wood"], pietra, mats["Mat_Metal_Brass"], mats["Mat_Leather_Cognac"],
         emerald, mats["Mat_3F_BottleAmber"], mats["Mat_3F_BottleEmerald"]],
        col_furn, bevel_width=0.008, bevel_segs=2, tile_m=1.3, smooth=True
    )

    bm_bl = bmesh.new()
    for sz_s in (1.32, 1.75, 2.17):
        add_box_to_bm(bm_bl, 8.5, 10.78, sz_s, 3.05, 0.025, 0.02, 0)
    add_box_to_bm(bm_bl, 8.5, 8.24, 0.04, 3.15, 0.03, 0.03, 0)
    finish_bm_object("F3_Dev_BarBacklight", bm_bl, [mats["Mat_3F_BarBacklight"]], col_dev, tile_m=1.0)

    # =========================================================================
    # 6. NW PANORAMIC SUNROOM GYM (x:0.0..4.8, y:5.2..11.0)
    # =========================================================================
    bm_gym = bmesh.new()
    # Smart Treadmill facing South terrace glass (x=1.55, y=7.6)
    add_box_to_bm(bm_gym, 1.55, 7.75, 0.10, 0.88, 1.95, 0.16, 0)
    add_box_to_bm(bm_gym, 1.55, 7.82, 0.19, 0.62, 1.55, 0.03, 1)
    for tx in (1.16, 1.94):
        add_box_to_bm(bm_gym, tx, 6.92, 0.66, 0.06, 0.08, 1.12, 0)
    add_box_to_bm(bm_gym, 1.55, 6.92, 1.18, 0.88, 0.28, 0.08, 0)
    # Weight Bench & 2-Tier Chrome Dumbbell Rack (x=3.55, y=9.2)
    add_box_to_bm(bm_gym, 3.45, 8.25, 0.42, 0.38, 1.32, 0.10, 2)
    add_box_to_bm(bm_gym, 3.45, 7.75, 0.20, 0.34, 0.08, 0.38, 0)
    add_box_to_bm(bm_gym, 3.45, 8.75, 0.20, 0.34, 0.08, 0.38, 0)
    # Rack against East gym wall (x=4.35, y=9.45)
    add_box_to_bm(bm_gym, 4.38, 9.45, 0.38, 0.42, 1.65, 0.72, 0)
    for dy_i in range(5):
        wy = 8.85 + dy_i * 0.30
        add_cyl_to_bm(bm_gym, 4.35, wy, 0.78, 0.07, 0.07, 0.22, 14, 3, (0.0, math.pi * 0.5, 0.0))
    # Yoga Mat (Sage Green)
    add_box_to_bm(bm_gym, 2.35, 9.55, 0.012, 0.72, 1.85, 0.02, 4)
    # Full-height Gym Mirror on East wall
    add_box_to_bm(bm_gym, 4.71, 9.2, 1.25, 0.025, 2.5, 2.1, 5)
    finish_bm_object(
        "F3_Furn_GymEquipment", bm_gym,
        [mats["Mat_Metal_BlackAnod"], mats["Mat_Appliance_Slate"], mats["Mat_Leather_Cognac"],
         mats["Mat_Metal_Steel"], mats["Mat_Fabric_Sage"], mats["Mat_Mirror_Glass"]],
        col_furn, bevel_width=0.008, bevel_segs=2, tile_m=1.2
    )

    bm_ts = bmesh.new()
    add_box_to_bm(bm_ts, 1.55, 6.95, 1.34, 0.58, 0.05, 0.34, 0)
    finish_bm_object("F3_Dev_TreadmillScreen", bm_ts, [mats["Mat_3F_TreadmillScreen"]], col_dev, tile_m=1.0)

    # =========================================================================
    # 7. 3F ROOM CENTER ANCHORS
    # =========================================================================
    for lname, lx, ly in [
        ("F3_Label_空中酒廊", 8.1, 7.8),
        ("F3_Label_阳光健身房", 2.4, 8.2),
        ("F3_Label_星空泡池", 8.8, 2.5),
        ("F3_Label_屋顶火塘", 3.5, 2.8),
    ]:
        bm_l = bmesh.new()
        add_box_to_bm(bm_l, lx, ly, 0.12, 0.12, 0.12, 0.04, 0)
        finish_bm_object(lname, bm_l, [mats["MCP_Label"]], col_lbl, tile_m=1.0)

    # =========================================================================
    # 8. CYCLES GPU OPTIX 2048x2048 AO BAKING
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
                break
        except Exception:
            pass
    if not gpu_ready:
        scene.cycles.device = 'CPU'
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.bake.margin = 8
    scene.render.bake.use_selected_to_active = False

    ng = bpy.data.node_groups.get("glTF Material Output")
    if not ng:
        ng = bpy.data.node_groups.new("glTF Material Output", 'ShaderNodeTree')
        ng.interface.new_socket(name="Occlusion", in_out='INPUT', socket_type='NodeSocketFloat')

    def wire_and_bake(objs, img_name, suffix, res=2048):
        img = bpy.data.images.new(img_name, width=res, height=res)
        img.colorspace_settings.name = 'Non-Color'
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
                if not m or any(k in m.name for k in ("Glass", "Water", "Flame", "Backlight", "Screen", "Bottle", "Glow")):
                    continue
                if m.name not in mat_map:
                    mc = m.copy()
                    mc.name = f"{m.name}__{suffix}"
                    nt = mc.node_tree
                    gltf_n = nt.nodes.new('ShaderNodeGroup')
                    gltf_n.name = "_AO_glTF_Out"
                    gltf_n.node_tree = ng
                    uv_n = nt.nodes.new('ShaderNodeUVMap')
                    uv_n.name = "_AO_UV2"
                    uv_n.uv_map = "UVMap_Bake"
                    tex_n = nt.nodes.new('ShaderNodeTexImage')
                    tex_n.name = "_AO_Tex"
                    tex_n.image = img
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
        for o in valid:
            if "UVMap" in o.data.uv_layers:
                o.data.uv_layers["UVMap"].active_render = True
            o.data.uv_layers["UVMap_Bake"].active = True
        bpy.ops.object.bake(type='AO')
        img.pack()
        print(f"[3F Bake] Finished {img_name}")

    hidden = []
    for o in bpy.data.objects:
        if any(k in o.name for k in ("Glass", "Label_", "Flame", "Water")):
            o.hide_render = True
            hidden.append(o)

    wire_and_bake(floor_objs, "Baked_3F_Floors_AO", "AO_3F_Floor", res=2048)
    wire_and_bake([o for o in col_arch.objects if o not in floor_objs and "BaseSlab" not in o.name], "Baked_3F_Walls_AO", "AO_3F_Wall", res=2048)
    wire_and_bake(list(col_furn.objects), "Baked_3F_Furn_AO", "AO_3F_Furn", res=2048)

    for o in hidden:
        o.hide_render = False

    for o in bpy.data.objects:
        if o.type == 'MESH' and "UVMap" in o.data.uv_layers:
            o.data.uv_layers["UVMap"].active = True
            o.data.uv_layers["UVMap"].active_render = True

    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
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
    print(f"[3F] Exported {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024:.1f} KiB)")


if __name__ == "__main__":
    build_3f_scene()
