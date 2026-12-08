"""
将 public/room/chuanghu.blend 中的网格物体追加到 fangjian.blend，
并按户型左下角窗洞（与 add_double_window_bottomleft 一致的墙+SVG 映射）缩放、旋转、摆位。

用法（本机 Blender）:
  blender -b public/room/fangjian.blend -P append_chuanghu_to_fangjian.py

MCP: exec 本文件后调用 mcp_append_chuanghu()。

环境变量:
  HUXING_BLEND — 房间文件，默认 fangjian.blend
  CHUANGHU_BLEND — 窗户库文件，默认 chuanghu.blend（与本脚本同目录）
"""
from __future__ import annotations

import importlib.util
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

try:
    _HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _HERE = r"e:\wangye\three-big-screen-model-manager\public\room"


def _load_huxing_module():
    path = os.path.join(_HERE, "add_double_window_bottomleft.py")
    spec = importlib.util.spec_from_file_location("hux_win", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _fangjian_path():
    return os.path.normpath(
        os.path.abspath(
            os.path.join(_HERE, os.environ.get("HUXING_BLEND", "fangjian.blend"))
        )
    )


def _chuanghu_path():
    raw = (os.environ.get("CHUANGHU_BLEND") or "").strip()
    if raw:
        return os.path.normpath(os.path.abspath(os.path.expandvars(os.path.expanduser(raw))))
    return os.path.normpath(os.path.abspath(os.path.join(_HERE, "chuanghu.blend")))


def placement_bottom_left_merged(walls, hux):
    """
    在「已无 Huxing_WindowMarkers、仅 Huxing_Walls」的合并场景下，
    用 SVG 左下黄线框 + 墙体包围盒 + 墙法线推断左下角窗位与尺寸。
    """
    cb = hux._svg_curve_bounds_wall_marker()
    if cb is None:
        raise RuntimeError(f"无法解析 SVG: {hux.SVG_PATH}")
    cmn, cmx = cb
    wmn, wmx = hux._walls_world_xy_bounds(walls)
    scx, scy, sw, sd = hux._svg_bottom_left_window_curve()
    wx, wy = hux._curve_xy_to_world_xy(scx, scy, wmn, wmx, cmn, cmx)
    pln_c = max(cmx.x - cmn.x, cmx.y - cmn.y, 1e-8)
    su = float(hux.TARGET) / pln_c
    raw_w = max(sw, sd) * su
    raw_d = min(sw, sd) * su
    plan_w = min(max(raw_w, 0.28), 0.42)
    plan_d = min(max(raw_d, 0.05), 0.22)
    bb = [walls.matrix_world @ Vector(corner) for corner in walls.bound_box]
    zmn = min(v.z for v in bb)
    zmx = max(v.z for v in bb)
    z_probe = 0.5 * (zmn + zmx)
    along_x = hux._infer_depth_along_world_y(walls, wx, wy, z_probe)
    wx, wy = hux._refine_wall_strip_center_xy(walls, wx, wy, along_x, plan_w)
    cx, cy = float(wx), float(wy)
    z0 = zmn + 0.12
    win_h = min(1.65, max(0.9, (zmx - zmn) * 0.52))
    zc = z0 + win_h * 0.5
    depth = max(0.16, plan_d * 1.0, 0.12)
    return {
        "cx": cx,
        "cy": cy,
        "zc": zc,
        "z0": z0,
        "win_h": win_h,
        "plan_w": plan_w,
        "plan_d": plan_d,
        "along_x": bool(along_x),
        "depth": float(depth),
    }


def append_objects_from_blend(blend_abspath: str) -> list:
    if not os.path.isfile(blend_abspath):
        raise FileNotFoundError(f"找不到窗户文件: {blend_abspath}")
    with bpy.data.libraries.load(blend_abspath, link=False) as (data_from, data_to):
        data_to.objects = list(data_from.objects)
    root = bpy.context.scene.collection
    linked = []
    for ob in data_to.objects:
        if ob is None:
            continue
        if ob.name not in root.objects:
            root.objects.link(ob)
        linked.append(ob)
    return linked


def _bmesh_bbox_dims(bm):
    if not bm.verts:
        return 1e-9, 1e-9, 1e-9
    xs = [v.co.x for v in bm.verts]
    ys = [v.co.y for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    return (
        max(xs) - min(xs) + 1e-9,
        max(ys) - min(ys) + 1e-9,
        max(zs) - min(zs) + 1e-9,
    )


def _join_mesh_objects_bmesh(hux, linked: list):
    """MCP 无 VIEW_3D 时 bpy.ops.object.join 不可用，用 bmesh 合并世界坐标网格。"""
    meshes = [o for o in linked if getattr(o, "type", None) == "MESH"]
    others = [o for o in linked if getattr(o, "type", None) != "MESH"]
    for o in others:
        try:
            bpy.data.objects.remove(o, do_unlink=True)
        except Exception:
            pass
    if not meshes:
        raise RuntimeError("chuanghu.blend 中未找到 MESH 物体")
    bm = bmesh.new()
    for ob in meshes:
        hux._append_object_to_bmesh_world(bm, ob)
    for ob in meshes:
        try:
            bpy.data.objects.remove(ob, do_unlink=True)
        except Exception:
            pass
    me = bpy.data.meshes.new("Window_Chuanghu_JoinedMesh")
    bm.to_mesh(me)
    bm.free()
    out = bpy.data.objects.new("Window_Chuanghu_BottomLeft", me)
    bpy.context.scene.collection.objects.link(out)
    out.matrix_world = Matrix.Identity(4)
    return out


def _fit_and_place_window(ob, placement: dict, hux):
    """
    假定 chuanghu 模型大致为：宽=X、厚=Y、高=Z（与脚本里程序化窗一致）。
    along_x=True 时墙厚沿 Y；否则墙厚沿 X，将顶点绕 Z 转 90° 再按轴缩放。
    全程 bmesh，不依赖 bpy.ops（MCP 无正确 context 时会失败）。
    """
    cx = placement["cx"]
    cy = placement["cy"]
    zc = placement["zc"]
    plan_w = placement["plan_w"]
    win_h = placement["win_h"]
    depth = placement["depth"]
    along_x = placement["along_x"]

    bm = bmesh.new()
    bm.from_mesh(ob.data)
    if not bm.verts:
        bm.free()
        return
    cen = sum((v.co.copy() for v in bm.verts), Vector((0.0, 0.0, 0.0))) / len(bm.verts)
    for v in bm.verts:
        v.co -= cen
    if not along_x:
        bmesh.ops.rotate(
            bm,
            verts=bm.verts,
            cent=Vector((0.0, 0.0, 0.0)),
            matrix=Matrix.Rotation(1.5707963267948966, 4, "Z"),
        )
    dx, dy, dz = _bmesh_bbox_dims(bm)
    if along_x:
        sx, sy, sz = plan_w / dx, depth / dy, win_h / dz
    else:
        sx, sy, sz = depth / dx, plan_w / dy, win_h / dz
    for v in bm.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    ob.matrix_world = Matrix.Translation((cx, cy, zc))
    ob.name = "Window_Chuanghu_BottomLeft"
    hux._assign_window_preview_material(ob)
    ob.color = (0.42, 0.62, 0.92, 1.0)
    ob.show_in_front = True
    ob.display_type = "TEXTURED"


def _link_like_script_window(ob, walls, hux):
    hux._link_window_object_to_scene(ob, walls)


def append_chuanghu_window(remove_procedural: bool = True):
    """
    当前已打开的场景中需有 Huxing_Walls（合并后亦可）。
    从 chuanghu.blend 追加所有物体，合并网格后摆到左下角窗洞处。
    """
    hux = _load_huxing_module()
    ch = _chuanghu_path()
    walls = bpy.data.objects.get("Huxing_Walls")
    if not walls or walls.type != "MESH":
        raise RuntimeError("场景中需要 MESH 物体 Huxing_Walls")

    placement = placement_bottom_left_merged(walls, hux)

    if remove_procedural:
        old = bpy.data.objects.get("Window_Double_BottomLeft")
        if old:
            bpy.data.objects.remove(old, do_unlink=True)

    linked = append_objects_from_blend(ch)
    if not linked:
        raise RuntimeError("chuanghu.blend 中未链接到任何物体")

    joined = _join_mesh_objects_bmesh(hux, linked)
    _fit_and_place_window(joined, placement, hux)
    _link_like_script_window(joined, walls, hux)
    return joined, placement


def main():
    fp = _fangjian_path()
    if os.path.isfile(fp):
        bpy.ops.wm.open_mainfile(filepath=fp)
    append_chuanghu_window(remove_procedural=True)
    hux = _load_huxing_module()
    out = hux.save_huxing_blend(
        meta={"append": "chuanghu", "chuanghu": _chuanghu_path()}
    )
    print(f"OK Window_Chuanghu_BottomLeft saved={out}")


def mcp_append_chuanghu():
    """MCP：假定 fangjian 已打开或先 open_mainfile；追加 chuanghu 并保存。"""
    joined, placement = append_chuanghu_window(remove_procedural=True)
    hux = _load_huxing_module()
    out = hux.save_huxing_blend(
        meta={"append": "chuanghu", "chuanghu": _chuanghu_path(), "along_x": placement["along_x"]}
    )
    return (
        f"OK Window_Chuanghu_BottomLeft at ({placement['cx']:.4f},{placement['cy']:.4f},"
        f"{placement['zc']:.4f}) plan_w={placement['plan_w']:.4f} saved={out}"
    )


if __name__ == "__main__":
    main()
