"""
在 Blender 文本编辑器中运行，或通过 Blender MCP 的 execute_blender_code 执行。
作用：从 huxing_plan_only.svg 重建 Huxing_Walls / Huxing_WindowMarkers；
门窗线截面厚度与墙体一致（0.12 m），并保存到 blend_output_path()（**不再**要求目标 .blend 已存在）。
环境变量 HUXING_BLEND / HUXING_BLEND_ABSOLUTE 与 add_double_window_bottomleft.py 一致。

坐标系（Z_UP=True，默认）：
  地面在 XY，竖直方向为 Z（墙高约 2.8 m），墙厚在水平面内。SVG 的 Y 在曲线顶点处取反，
  勿对墙/窗两个物体分别做 scale.y=-1（会以各自原点镜像，造成门窗相对墙整体平移）。
  若需旧版「地面 XZ、竖直 Y」，将 Z_UP 改为 False。
"""
import os
import re
import xml.etree.ElementTree as ET

import bpy
import bmesh
from mathutils import Vector

# 本文件在 public/room/，SVG 在项目根目录（MCP exec 时可能无 __file__）
try:
    _HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _HERE = r"e:\wangye\three-big-screen-model-manager\public\room"
_ROOT = os.path.dirname(os.path.dirname(_HERE))
SVG_PATH = os.path.join(_ROOT, "huxing_plan_only.svg")
# 保存目标：默认 房间.blend；MCP 可设 HUXING_BLEND=fangjian.blend 或 HUXING_BLEND_ABSOLUTE=绝对路径
def blend_output_path():
    raw = (os.environ.get("HUXING_BLEND_ABSOLUTE") or "").strip()
    if raw:
        return os.path.normpath(os.path.abspath(os.path.expandvars(os.path.expanduser(raw))))
    name = os.environ.get("HUXING_BLEND", "房间.blend")
    return os.path.normpath(os.path.abspath(os.path.join(_HERE, name)))


TARGET = 14.0
WALL_THICK_M = 0.12
WALL_H_M = 2.8
# 与墙同厚度、同高度（门窗标记与墙体竖向齐平，便于对齐/布尔）
MARK_THICK_M = WALL_THICK_M
MARK_H_M = WALL_H_M

# True：地面在 XY、竖直为 Z（墙厚在水平面 X/Y 内，与常见 Three/glTF Z-up 一致）
# False：旧逻辑，竖直为 Y
Z_UP = True


def ln(tag):
    return tag.split("}")[-1] if "}" in tag else tag


def parse_points(attr):
    if not attr:
        return []
    pairs = re.findall(r"([-+]?\d*\.?\d+)\s*,\s*([-+]?\d*\.?\d+)", attr)
    return [(float(a), float(b)) for a, b in pairs]


def stroke_kind(stroke):
    s = (stroke or "").replace(" ", "").lower()
    if "191,255,0" in s:
        return "marker"
    if "255,255,255" in s:
        return "wall"
    return None


def create_polyline(name, pts, col):
    if len(pts) < 2:
        return None
    # Z_UP：在数据里翻转 Y，禁止对墙/窗两个物体分别 scale.y=-1（会以各自原点镜像，导致整窗相对墙错位）
    if Z_UP:
        pts = [(x, -y) for x, y in pts]
    cu = bpy.data.curves.new(name, type="CURVE")
    cu.dimensions = "2D"
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for i, (x, y) in enumerate(pts):
        sp.points[i].co = (x, y, 0.0, 1.0)
    ob = bpy.data.objects.new(name, cu)
    col.objects.link(ob)
    return ob


def curve_bounds_world(obj):
    mw = obj.matrix_world
    mn = Vector((1e30, 1e30, 1e30))
    mx = Vector((-1e30, -1e30, -1e30))
    for sp in obj.data.splines:
        for pt in sp.points:
            co = mw @ pt.co.to_3d()
            for i in range(3):
                mn[i] = min(mn[i], co[i])
                mx[i] = max(mx[i], co[i])
    return mn, mx


def make_profile(name, thick_m, height_m, su, col):
    cu = bpy.data.curves.new(name + "D", type="CURVE")
    cu.dimensions = "3D"
    cu.fill_mode = "FULL"
    sp = cu.splines.new("POLY")
    sp.points.add(3)
    hx = (thick_m / su) * 0.5
    h = height_m / su
    for i, (x, y) in enumerate(((-hx, 0.0), (hx, 0.0), (hx, h), (-hx, h))):
        sp.points[i].co = (x, y, 0.0, 1.0)
    sp.use_cyclic_u = True
    ob = bpy.data.objects.new(name, cu)
    col.objects.link(ob)
    ob.hide_viewport = True
    ob.hide_render = True
    return ob


def setup_curve(o, prof):
    d = o.data
    d.dimensions = "3D"
    d.fill_mode = "HALF"
    d.bevel_mode = "OBJECT"
    d.bevel_object = prof
    d.bevel_depth = 0.0
    d.extrude = 0.0
    d.use_fill_caps = True


def curve_to_mesh(co):
    """MCP/后台无 VIEW_3D 时 bpy.ops.object.convert 会失败，用 depsgraph 取网格。"""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = co.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    name = co.name
    colls = list(co.users_collection)
    mw = co.matrix_world.copy()
    bpy.data.objects.remove(co, do_unlink=True)
    ob = bpy.data.objects.new(name, me)
    ob.matrix_world = mw
    for c in colls:
        c.objects.link(ob)
    if not ob.users_collection:
        bpy.context.scene.collection.objects.link(ob)
    return ob


def bmesh_merge(name, curve_list, prof, col):
    bm = bmesh.new()
    tmp = []
    for co in curve_list:
        setup_curve(co, prof)
        ob = curve_to_mesh(co)
        tmp.append(ob)
        obm = bmesh.new()
        obm.from_mesh(ob.data)
        obm.transform(ob.matrix_world)
        m = {}
        for v in obm.verts:
            m[v] = bm.verts.new(v.co)
        for f in obm.faces:
            try:
                bm.faces.new([m[v] for v in f.verts])
            except ValueError:
                pass
        obm.free()
    for ob in tmp:
        bpy.data.objects.remove(ob, do_unlink=True)
    me = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(me)
    bm.free()
    out = bpy.data.objects.new(name, me)
    col.objects.link(out)
    return out


def mesh_bounds(obj):
    mw = obj.matrix_world
    mn = Vector((1e30, 1e30, 1e30))
    mx = Vector((-1e30, -1e30, -1e30))
    for v in obj.data.vertices:
        co = mw @ v.co
        for i in range(3):
            mn[i] = min(mn[i], co[i])
            mx[i] = max(mx[i], co[i])
    return mn, mx


def rebuild():
    if not os.path.isfile(SVG_PATH):
        raise FileNotFoundError(SVG_PATH)

    col = bpy.context.collection

    for o in list(bpy.context.scene.objects):
        if o.type == "LIGHT":
            continue
        bpy.data.objects.remove(o, do_unlink=True)
    for d in list(bpy.data.curves):
        if d.users == 0:
            bpy.data.curves.remove(d)
    for d in list(bpy.data.meshes):
        if d.users == 0:
            bpy.data.meshes.remove(d)

    root = ET.parse(SVG_PATH).getroot()
    walls_c = []
    marks_c = []
    wi = mi = 0

    for g in root.iter():
        if ln(g.tag) != "g":
            continue
        sk = stroke_kind(g.get("stroke"))
        if sk == "marker":
            bucket = marks_c
            prefix = "HxMark"
        elif sk == "wall":
            bucket = walls_c
            prefix = "HxWall"
        else:
            continue
        for child in list(g):
            if ln(child.tag) != "polyline":
                continue
            pts = parse_points(child.get("points"))
            if len(pts) < 2:
                continue
            if bucket is marks_c:
                name = f"{prefix}_{mi:04d}"
                mi += 1
            else:
                name = f"{prefix}_{wi:04d}"
                wi += 1
            ob = create_polyline(name, pts, col)
            if ob:
                bucket.append(ob)

    if not walls_c or not marks_c:
        raise RuntimeError(f"解析失败 walls={len(walls_c)} markers={len(marks_c)}")

    all_c = walls_c + marks_c
    mn = Vector((1e30, 1e30, 1e30))
    mx = Vector((-1e30, -1e30, -1e30))
    for obj in all_c:
        a, b = curve_bounds_world(obj)
        for i in range(3):
            mn[i] = min(mn[i], a[i])
            mx[i] = max(mx[i], b[i])
    plan_max = max(mx.x - mn.x, mx.y - mn.y, 1e-8)
    su = TARGET / plan_max

    prof_w = make_profile("HuxingProfWall", WALL_THICK_M, WALL_H_M, su, col)
    prof_m = make_profile("HuxingProfMark", MARK_THICK_M, MARK_H_M, su, col)

    walls = bmesh_merge("Huxing_Walls", walls_c, prof_w, col)
    markers = bmesh_merge("Huxing_WindowMarkers", marks_c, prof_m, col)

    bpy.data.objects.remove(prof_w, do_unlink=True)
    bpy.data.objects.remove(prof_m, do_unlink=True)

    for obj in [walls, markers]:
        obj.scale = (su, su, su)
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(scale=True)
        obj.select_set(False)

    mn = Vector((1e30, 1e30, 1e30))
    mx = Vector((-1e30, -1e30, -1e30))
    for obj in [walls, markers]:
        a, b = mesh_bounds(obj)
        for i in range(3):
            mn[i] = min(mn[i], a[i])
            mx[i] = max(mx[i], b[i])
    c = (mn + mx) * 0.5
    if Z_UP:
        # 平面在 XY，中心对齐；竖直为 Z
        for obj in [walls, markers]:
            obj.location -= Vector((c.x, c.y, 0.0))
    else:
        for obj in [walls, markers]:
            obj.location -= Vector((c.x, 0.0, c.z))

    if Z_UP:
        # 两物体共用同一 Z 底面对齐，且不做分别 origin_set，避免墙/窗相对漂移
        z_floor = 1e30
        for obj in [walls, markers]:
            mw = obj.matrix_world
            for v in obj.data.vertices:
                z_floor = min(z_floor, (mw @ v.co).z)
        for obj in [walls, markers]:
            obj.location.z -= z_floor
    else:
        for obj in [walls, markers]:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
            bb = [obj.matrix_world @ Vector(cor) for cor in obj.bound_box]
            ymin = min(v.y for v in bb)
            obj.location.y -= ymin
            obj.select_set(False)

    if not Z_UP:
        for obj in [walls, markers]:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            obj.scale.y = -1.0
            bpy.ops.object.transform_apply(scale=True)
            obj.rotation_euler.x = 1.5707963267948966
            bpy.ops.object.transform_apply(rotation=True)
            obj.select_set(False)

        for obj in [walls, markers]:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
            bb = [obj.matrix_world @ Vector(cor) for cor in obj.bound_box]
            ymin = min(v.y for v in bb)
            obj.location.y -= ymin
            obj.select_set(False)

    out = blend_output_path()
    d = os.path.dirname(out)
    if d:
        os.makedirs(d, exist_ok=True)
    bpy.ops.wm.save_mainfile(filepath=out)

    return len(walls_c), len(marks_c), su


w, m, su = rebuild()
print(f"OK walls={w} markers={m} su={su:.6f} mark_thick_m={MARK_THICK_M}")
