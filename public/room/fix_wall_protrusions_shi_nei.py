"""
在 Blender 中打开 public/room/室内.blend 后，于「文本编辑器」打开本文件并运行（Alt+P）。

两阶段（可开关）：
1) **去突起 / 接缝**：世界空间 + 编辑模式 remove_doubles，焊接近重合顶点。
2) **立面圆弧转角**：仅对近似竖直棱做 mesh.bevel（多段 ≈ 圆弧），再 shade_smooth；
   可选 auto_smooth（仅 Blender 仍提供 mesh.use_auto_smooth 时），大平面与圆弧过渡更自然。

说明：若只做 shade_flat 会「干净但全硬角」；要圆弧需打开 ROUND_VERTICAL_CORNERS。

优先物体：Huxing_Walls → Walls_Union_Seamless → 名称含 Wall/Walls 的 MESH。
"""
from __future__ import annotations

import math

import bpy
import bmesh
from mathutils import Matrix

MERGE_DIST_M = 0.0022
EDIT_MERGE_MULT = 1.5

# --- 圆弧转角（立面阴/阳角）---
ROUND_VERTICAL_CORNERS = True
BEVEL_WIDTH_M = 0.08
BEVEL_SEGMENTS = 8
# 与世界 Z 夹角 ≤ 该值（度）的棱视为「竖棱」参与倒角
VERTICAL_EDGE_MAX_ANGLE_DEG = 8.0

# 倒角后着色：True=平滑（配 auto_smooth）；False=全平面（无假渐变但无圆弧观感）
SHADE_SMOOTH_AFTER_BEVEL = True
# 仅当 mesh 有 use_auto_smooth 时生效（Blender 4.1+ 可能已移除）
AUTO_SMOOTH_ANGLE_DEG = 40.0

SAVE_PATH = r"e:\wangye\three-big-screen-model-manager\public\room\室内.blend"
DO_SAVE = False


def _pick_wall_ob():
    for nm in ("Huxing_Walls", "Walls_Union_Seamless"):
        o = bpy.data.objects.get(nm)
        if o and o.type == "MESH":
            return o, nm
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        if o.name.startswith("Wall_") or "Walls" in o.name:
            return o, o.name
    return None, ""


def weld_mesh_world_inplace(ob, dist: float) -> int:
    mw = ob.matrix_world.copy()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.transform(mw)
    n0 = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    n1 = len(bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    ob.matrix_world = Matrix.Identity(4)
    return n0 - n1


def _deselect_all(bpy):
    for o in bpy.context.view_layer.objects:
        try:
            o.select_set(False)
        except Exception:
            pass


def bevel_vertical_edges(bpy, ob) -> int:
    """选中竖棱并 mesh.bevel；返回选中的竖棱条数。"""
    cos_th = math.cos(math.radians(VERTICAL_EDGE_MAX_ANGLE_DEG))
    _deselect_all(bpy)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bm = bmesh.from_edit_mesh(ob.data)
    n = 0
    for e in bm.edges:
        v0, v1 = e.verts[0].co, e.verts[1].co
        dx, dy, dz = v1.x - v0.x, v1.y - v0.y, v1.z - v0.z
        ln = math.sqrt(dx * dx + dy * dy + dz * dz)
        if ln < 1e-12:
            e.select = False
            continue
        if abs(dz) / ln >= cos_th:
            e.select = True
            n += 1
        else:
            e.select = False
    bmesh.update_edit_mesh(ob.data)
    if n == 0:
        bpy.ops.object.mode_set(mode="OBJECT")
        return 0
    bpy.ops.mesh.bevel(
        offset=BEVEL_WIDTH_M,
        offset_type="OFFSET",
        segments=max(1, BEVEL_SEGMENTS),
        profile=0.5,
        clamp_overlap=True,
        affect="EDGES",
    )
    bpy.ops.object.mode_set(mode="OBJECT")
    return n


def main():
    print("=== fix_wall_protrusions_shi_nei ===")
    print("FILEPATH =", bpy.data.filepath or "(未保存)")

    ob, tag = _pick_wall_ob()
    if not ob:
        raise RuntimeError("未找到墙体网格")

    print("目标:", tag, "V/F 前", len(ob.data.vertices), len(ob.data.polygons))

    removed = weld_mesh_world_inplace(ob, MERGE_DIST_M)
    print("世界空间焊点约移除顶点:", removed)

    _deselect_all(bpy)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=min(0.005, MERGE_DIST_M * EDIT_MERGE_MULT))
    bpy.ops.object.mode_set(mode="OBJECT")
    print("编辑模式焊点后 V/F", len(ob.data.vertices), len(ob.data.polygons))

    if ROUND_VERTICAL_CORNERS:
        n_edge = bevel_vertical_edges(bpy, ob)
        print("竖棱倒角: 选中棱数", n_edge, "BEVEL_WIDTH_M=", BEVEL_WIDTH_M, "segments=", BEVEL_SEGMENTS)
        if SHADE_SMOOTH_AFTER_BEVEL:
            try:
                bpy.ops.object.shade_smooth()
            except Exception:
                pass
            if hasattr(ob.data, "use_auto_smooth"):
                ob.data.use_auto_smooth = True
                ob.data.auto_smooth_angle = math.radians(AUTO_SMOOTH_ANGLE_DEG)
        else:
            try:
                bpy.ops.object.shade_flat()
            except Exception:
                pass
            if hasattr(ob.data, "use_auto_smooth"):
                ob.data.use_auto_smooth = False
    else:
        try:
            bpy.ops.object.shade_flat()
        except Exception:
            pass
        if hasattr(ob.data, "use_auto_smooth"):
            ob.data.use_auto_smooth = False

    print("完成 V/F", len(ob.data.vertices), len(ob.data.polygons))

    if DO_SAVE and bpy.data.filepath:
        try:
            bpy.ops.wm.save_as_mainfile(filepath=SAVE_PATH, copy=False)
            print("已保存:", SAVE_PATH)
        except Exception as e:
            print("保存失败:", e)


if __name__ == "__main__":
    main()
