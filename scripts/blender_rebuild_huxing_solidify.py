"""
Blender 内运行（清晰墙体：不经过曲线 convert / Solidify）

  从 SVG 读取 polyline 毫米坐标 → 每相邻两点建一条「薄长方体」墙段（墙厚 SOLIDIFY_TH，
  高度 WALL_Z）。毫米坐标须先按图框线性映射到 (SX0,SX1)×(SY_TOP,SY_BOT)（与旧版曲线
  导入一致）；禁止直接用 sx*0.001，否则平面只有几十厘米、相对层高会像柱子/一团。

  窗洞：huxing_window_markers_only.svg → 边线挤出（薄示意）
  墙体生成后：shade_flat + 锐棱小倒角（Bevel 角度限制），减轻「体素块」观感且保持硬边
  视口：平面实体 + 关阴影/场景光 + FXAA；墙体漫反射材质（低高光）减轻颗粒
  凸包顶板：ENABLE_CONVEX_TOP_SLAB，默认关
"""
from __future__ import annotations

import os
import re
import xml.etree.ElementTree as ET

_DIR = r"e:\wangye\three-big-screen-model-manager"
WALLS_SVG = os.path.join(_DIR, "huxing_walls_for_blender.svg")
PLAN_SVG = os.path.join(_DIR, "huxing_plan_only.svg")
MARKERS_SVG = os.path.join(_DIR, "huxing_window_markers_only.svg")

# 与旧版 curve 脚本一致：内容 bbox（毫米）线性映射到图纸外框再换米
SX0, SX1 = 62.9152, 961.085
SY_TOP, SY_BOT = 125.336, 760.471
TITLE_SVG_X = 874.0
WALL_Z = 2.8
SOLIDIFY_TH = 0.12
# 设 0 不焊；若需收口再改极小值（勿用大阈值）
MERGE_DUPLICATE_VERTS = 0.0
TOP_SLAB_TH = 0.012
ENABLE_CONVEX_TOP_SLAB = False
MARKER_EXTRUDE_Z = 0.025
MIN_SEGMENT_M = 1e-6
# 仅对「够尖」的内棱角倒角，软化棱柱拼接的阶梯感；过大会糊掉墙棱
WALL_BEVEL_MAX_M = 0.005
WALL_BEVEL_THICK_RATIO = 0.12
WALL_BEVEL_SEGMENTS = 2
WALL_BEVEL_ANGLE_DEG = 52.0


def _local_tag(tag: str) -> str:
    return tag.split("}")[-1] if "}" in tag else tag


def _parse_polyline_mm(pts: str) -> list[tuple[float, float]]:
    nums = [float(x) for x in re.split(r"[\s,]+", pts.strip()) if x]
    return [(nums[i], nums[i + 1]) for i in range(0, len(nums), 2)]


def _mm_bounds_from_chains(
    chains: list[list[tuple[float, float]]],
) -> tuple[float, float, float, float]:
    xs = [x for ch in chains for x, _ in ch]
    ys = [y for ch in chains for _, y in ch]
    return min(xs), max(xs), min(ys), max(ys)


def _svg_mm_to_world_m(
    sx_mm: float,
    sy_mm: float,
    sx_lo: float,
    sx_hi: float,
    sy_lo: float,
    sy_hi: float,
) -> tuple[float, float]:
    """与 Blender 导入曲线后 bxy_to_world_m 等价：墙线内容 bbox → 图框 (SX0,SX1)×(SY_TOP,SY_BOT)。"""
    span_x = max(sx_hi - sx_lo, 1e-9)
    span_y = max(sy_hi - sy_lo, 1e-9)
    svg_x = SX0 + (sx_mm - sx_lo) / span_x * (SX1 - SX0)
    svg_y = SY_TOP + (sy_mm - sy_lo) / span_y * (SY_BOT - SY_TOP)
    return svg_x * 0.001, (SY_BOT - svg_y) * 0.001


def _parent_map(root: ET.Element) -> dict[ET.Element, ET.Element | None]:
    m: dict[ET.Element, ET.Element | None] = {root: None}
    for p in root.iter():
        for c in p:
            m[c] = p
    return m


def _under_green_stroke(elem: ET.Element, parents: dict[ET.Element, ET.Element | None]) -> bool:
    e: ET.Element | None = elem
    while e is not None:
        if _local_tag(e.tag) == "g" and "191,255,0" in e.attrib.get("stroke", ""):
            return True
        e = parents.get(e)
    return False


def _iter_wall_polylines_points_mm(
    root: ET.Element, skip_green_layers: bool
) -> list[list[tuple[float, float]]]:
    parents = _parent_map(root)
    out: list[list[tuple[float, float]]] = []
    for elem in root.iter():
        if _local_tag(elem.tag) != "polyline":
            continue
        if skip_green_layers and _under_green_stroke(elem, parents):
            continue
        pairs = _parse_polyline_mm(elem.attrib.get("points", ""))
        if len(pairs) < 2:
            continue
        xs = [p[0] for p in pairs]
        if xs and min(xs) >= TITLE_SVG_X:
            continue
        out.append(pairs)
    return out


def _bm_add_polyline_chain(bm, coords: list, Vector) -> None:
    if len(coords) < 2:
        return
    vs = [bm.verts.new(Vector(c)) for c in coords]
    for i in range(len(vs) - 1):
        try:
            bm.edges.new((vs[i], vs[i + 1]))
        except ValueError:
            pass


def _bm_add_wall_segment_prism(
    bm,
    ax: float,
    ay: float,
    bx: float,
    by: float,
    z0: float,
    z1: float,
    half_thick: float,
    Vector,
) -> None:
    dx, dy = bx - ax, by - ay
    L = (dx * dx + dy * dy) ** 0.5
    if L < MIN_SEGMENT_M:
        return
    nx, ny = -dy / L, dx / L
    px, py = nx * half_thick, ny * half_thick
    b0 = Vector((ax + px, ay + py, z0))
    b1 = Vector((ax - px, ay - py, z0))
    b2 = Vector((bx - px, by - py, z0))
    b3 = Vector((bx + px, by + py, z0))
    t0 = Vector((b0.x, b0.y, z1))
    t1 = Vector((b1.x, b1.y, z1))
    t2 = Vector((b2.x, b2.y, z1))
    t3 = Vector((b3.x, b3.y, z1))
    vs = [bm.verts.new(c) for c in (b0, b1, b2, b3, t0, t1, t2, t3)]
    try:
        bm.faces.new((vs[0], vs[1], vs[2], vs[3]))
        bm.faces.new((vs[4], vs[7], vs[6], vs[5]))
        bm.faces.new((vs[0], vs[4], vs[5], vs[1]))
        bm.faces.new((vs[1], vs[5], vs[6], vs[2]))
        bm.faces.new((vs[2], vs[6], vs[7], vs[3]))
        bm.faces.new((vs[3], vs[7], vs[4], vs[0]))
    except ValueError:
        pass


def _apply_wall_crease_bevel(wob, bpy, wall_thickness: float) -> bool:
    """平面着色 + 锐棱小倒角：比 shade_smooth 更接近 SVG 的硬边，又减轻体素块感。"""
    import math

    bpy.ops.object.select_all(action="DESELECT")
    wob.select_set(True)
    bpy.context.view_layer.objects.active = wob
    try:
        bpy.ops.object.shade_flat()
    except RuntimeError:
        pass
    w = min(WALL_BEVEL_MAX_M, wall_thickness * WALL_BEVEL_THICK_RATIO)
    if w < 1e-6:
        return False
    bev = wob.modifiers.new(name="WallCreaseBevel", type="BEVEL")
    bev.affect = "EDGES"
    bev.offset_type = "WIDTH"
    bev.width = w
    bev.segments = WALL_BEVEL_SEGMENTS
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(WALL_BEVEL_ANGLE_DEG)
    bev.use_clamp_overlap = True
    try:
        bpy.ops.object.modifier_apply(modifier=bev.name)
        return True
    except RuntimeError:
        try:
            wob.modifiers.remove(bev)
        except Exception:
            pass
        return False


def _apply_viewport_schematic_look(bpy) -> str:
    """实体视口：平面光、关阴影/腔体/场景光，减轻颗粒与脏边；系统抗锯齿。"""
    parts: list[str] = []
    sy = bpy.context.preferences.system
    for attr, val in (("viewport_aa", "FXAA"),):
        if hasattr(sy, attr):
            try:
                setattr(sy, attr, val)
                parts.append("viewport_aa=FXAA")
            except Exception:
                pass
    if hasattr(sy, "viewport_gl_sampling"):
        for val in ("16", "8", "5"):
            try:
                sy.viewport_gl_sampling = val
                parts.append(f"gl_sampling={val}")
                break
            except Exception:
                continue

    n3d = 0
    for win in bpy.context.window_manager.windows:
        for area in win.screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type != "VIEW_3D":
                    continue
                sh = space.shading
                sh.type = "SOLID"
                sh.light = "FLAT"
                try:
                    sh.color_type = "SINGLE"
                    sh.single_color = (0.94, 0.94, 0.94)
                except Exception:
                    try:
                        sh.color_type = "MATERIAL"
                    except Exception:
                        pass
                if hasattr(sh, "show_shadows"):
                    sh.show_shadows = False
                for nm in ("show_cavity", "show_curvature", "use_scene_lights", "use_scene_world"):
                    if hasattr(sh, nm):
                        try:
                            setattr(sh, nm, False)
                        except Exception:
                            pass
                n3d += 1
    vs = bpy.context.scene.view_settings
    if vs:
        try:
            vs.view_transform = "Standard"
            vs.look = "None"
            parts.append("色彩管理=Standard")
        except Exception:
            pass
    parts.append(f"VIEW_3D×{n3d}")
    return " ".join(parts)


def _assign_schematic_materials(bpy) -> int:
    """漫反射白墙 + 黄窗线，Roughness=1、Specular≈0，减轻材质预览噪点。"""
    n = 0

    def make_mat(mat_id: str, rgb: tuple[float, float, float]) -> None:
        mat = bpy.data.materials.get(mat_id)
        if not mat:
            mat = bpy.data.materials.new(mat_id)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        pr = nt.nodes.new("ShaderNodeBsdfPrincipled")
        pr.inputs["Base Color"].default_value = (*rgb, 1.0)
        pr.inputs["Roughness"].default_value = 1.0
        for key in ("Specular IOR Level", "Specular", "IOR Level"):
            if key in pr.inputs:
                try:
                    pr.inputs[key].default_value = 0.0
                except Exception:
                    pass
        nt.links.new(pr.outputs["BSDF"], out.inputs["Surface"])

    for ob_name, mid, rgb in (
        ("Huxing_Walls", "Huxing_Walls_SchematicMat", (0.96, 0.96, 0.96)),
        ("Huxing_WindowMarkers", "Huxing_Window_SchematicMat", (191.0 / 255.0, 1.0, 0.0)),
    ):
        ob = bpy.data.objects.get(ob_name)
        if not ob or ob.type != "MESH":
            continue
        make_mat(mid, rgb)
        mat = bpy.data.materials[mid]
        ob.data.materials.clear()
        ob.data.materials.append(mat)
        n += 1
    return n


def run_rebuild() -> str:
    import bpy
    import bmesh
    from mathutils import Vector

    walls_path = WALLS_SVG if os.path.isfile(WALLS_SVG) else PLAN_SVG
    if not os.path.isfile(walls_path):
        raise FileNotFoundError(walls_path)
    skip_green = walls_path == PLAN_SVG

    kill = (
        "Ceiling_Cap_户型顶板",
        "Huxing_Walls_初版",
        "Huxing_TopOutline",
        "Huxing_Walls",
        "Huxing_WindowMarkers",
    )
    for name in kill:
        o = bpy.data.objects.get(name)
        if o:
            bpy.data.objects.remove(o, do_unlink=True)
    for o in list(bpy.data.objects):
        if o.type == "MESH" and "Ceiling" in o.name:
            bpy.data.objects.remove(o, do_unlink=True)

    root = ET.parse(walls_path).getroot()
    chains_mm = _iter_wall_polylines_points_mm(root, skip_green_layers=skip_green)
    if not chains_mm:
        raise RuntimeError("SVG 中无可用墙线 polyline")

    sx_lo, sx_hi, sy_lo, sy_hi = _mm_bounds_from_chains(chains_mm)

    half_th = SOLIDIFY_TH * 0.5
    bm = bmesh.new()
    n_seg = 0
    for chain in chains_mm:
        wpts = [
            _svg_mm_to_world_m(sx, sy, sx_lo, sx_hi, sy_lo, sy_hi) for sx, sy in chain
        ]
        for i in range(len(wpts) - 1):
            ax, ay = wpts[i]
            bx, by = wpts[i + 1]
            _bm_add_wall_segment_prism(bm, ax, ay, bx, by, 0.0, WALL_Z, half_th, Vector)
            n_seg += 1

    if not bm.verts:
        bm.free()
        raise RuntimeError("墙段网格为空")

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if MERGE_DUPLICATE_VERTS > 1e-9:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=MERGE_DUPLICATE_VERTS)

    min_x = min(v.co.x for v in bm.verts)
    min_y = min(v.co.y for v in bm.verts)
    min_z = min(v.co.z for v in bm.verts)
    d = Vector((min_x, min_y, min_z))
    for v in bm.verts:
        v.co -= d

    mesh = bpy.data.meshes.new("Huxing_Walls_mesh")
    bm.to_mesh(mesh)
    bm.free()
    wall = bpy.data.objects.new("Huxing_Walls", mesh)
    bpy.context.scene.collection.objects.link(wall)

    bev_ok = _apply_wall_crease_bevel(wall, bpy, SOLIDIFY_TH)

    mark = None
    if os.path.isfile(MARKERS_SVG):
        mroot = ET.parse(MARKERS_SVG).getroot()
        bm_m = bmesh.new()
        n_ch = 0
        for elem in mroot.iter():
            if _local_tag(elem.tag) != "polyline":
                continue
            pairs = _parse_polyline_mm(elem.attrib.get("points", ""))
            if len(pairs) < 2:
                continue
            coords = []
            for sx_mm, sy_mm in pairs:
                wx, wy = _svg_mm_to_world_m(
                    sx_mm, sy_mm, sx_lo, sx_hi, sy_lo, sy_hi
                )
                coords.append((wx - min_x, wy - min_y, 0.0))
            _bm_add_polyline_chain(bm_m, coords, Vector)
            n_ch += 1
        if n_ch and bm_m.verts:
            mm = bpy.data.meshes.new("Huxing_WindowMarkers_mesh")
            bm_m.to_mesh(mm)
            mark = bpy.data.objects.new("Huxing_WindowMarkers", mm)
            bpy.context.scene.collection.objects.link(mark)
            mat_name = "Huxing_WindowMarkerMat"
            mat = bpy.data.materials.get(mat_name)
            if not mat:
                mat = bpy.data.materials.new(mat_name)
                mat.diffuse_color = (191.0 / 255.0, 1.0, 0.0, 1.0)
            mark.data.materials.append(mat)
        bm_m.free()

    if mark is not None:
        bpy.ops.object.select_all(action="DESELECT")
        mark.select_set(True)
        bpy.context.view_layer.objects.active = mark
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.extrude_region_move(
            TRANSFORM_OT_translate={"value": (0.0, 0.0, MARKER_EXTRUDE_Z)}
        )
        bpy.ops.object.mode_set(mode="OBJECT")

    me = wall.data
    if ENABLE_CONVEX_TOP_SLAB:
        zs = [v.co.z for v in me.vertices]
        ztop = max(zs)
        eps = 0.05
        coords: dict[tuple[float, float], tuple[float, float]] = {}
        for v in me.vertices:
            if v.co.z >= ztop - eps:
                key = (round(v.co.x, 3), round(v.co.y, 3))
                coords[key] = (v.co.x, v.co.y)

        bm2 = bmesh.new()
        z_plate = ztop + 0.002
        for x, y in coords.values():
            bm2.verts.new((x, y, z_plate))
        bm2.verts.ensure_lookup_table()
        if len(bm2.verts) >= 3:
            bmesh.ops.convex_hull(bm2, input=bm2.verts)
            for f in list(bm2.faces):
                if abs(f.normal.z) < 0.45:
                    bmesh.ops.delete(bm2, geom=[f], context="FACES_ONLY")
            if bm2.faces:
                z_cent = [(f.calc_center_median().z, f) for f in bm2.faces]
                z_max = max(z for z, _ in z_cent)
                to_del = [f for z, f in z_cent if z < z_max - 0.002]
                if to_del:
                    bmesh.ops.delete(bm2, geom=to_del, context="FACES_ONLY")
            bmesh.ops.recalc_face_normals(bm2, faces=bm2.faces)
            top_mesh = bpy.data.meshes.new("Huxing_TopOutline_mesh")
            bm2.to_mesh(top_mesh)
            top_obj = bpy.data.objects.new("Huxing_TopOutline", top_mesh)
            bpy.context.scene.collection.objects.link(top_obj)
            m = top_obj.modifiers.new(name="Slab", type="SOLIDIFY")
            m.thickness = TOP_SLAB_TH
            m.offset = 0.0
            bpy.ops.object.select_all(action="DESELECT")
            top_obj.select_set(True)
            bpy.context.view_layer.objects.active = top_obj
            bpy.ops.object.modifier_apply(modifier=m.name)
        bm2.free()

    src = os.path.basename(walls_path)
    mk = "有" if mark else "无"
    top = "开" if ENABLE_CONVEX_TOP_SLAB else "关"
    plan_x_m = (SX1 - SX0) * 0.001
    plan_y_m = (SY_BOT - SY_TOP) * 0.001
    bv = "锐棱倒角=开" if bev_ok else "锐棱倒角=跳过"
    vp = _apply_viewport_schematic_look(bpy)
    nm = _assign_schematic_materials(bpy)
    return (
        f"OK 墙=棱柱{n_seg}段 源={src} 墙厚={SOLIDIFY_TH}m 层高={WALL_Z}m "
        f"图框平面≈{plan_x_m:.2f}×{plan_y_m:.2f}m {bv} 材质×{nm} | {vp} | "
        f"凸包顶板={top} 窗洞线={mk}"
    )


if __name__ == "__main__":
    print(run_rebuild())
