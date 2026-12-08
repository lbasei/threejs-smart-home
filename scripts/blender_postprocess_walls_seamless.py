"""
在 Blender 文本编辑器中运行（Alt+P）：让墙体拐角「无缝」或带小圆弧，并减轻顶边锯齿感。

适用情况
--------
1) 多个墙物体（MCP/脚本分段立方体）：先 BOOLEAN UNION 并成一体，拐角不再「两块皮重叠」。
2) 单物体但顶面像锯齿：应在「仅水平朝上的面」上减负；禁止对整墙全选 Limited Dissolve，
   否则会融掉薄墙几何，出现「墙不见了只剩碎块」。
3) 需要立面上圆角：必须先 **布尔并集** 成单网格，再对 **竖向棱**（平行世界 Z）
   做倒角；若用「全棱角度」倒角，会把墙顶一圈也倒角，顶边会呈锯齿/碎面。

可调参数（下方常量）
--------------------
"""
from __future__ import annotations

import math

# 要处理的集合名；若 None 则处理当前选中（至少一个 MESH）
COLLECTION_NAME: str | None = "FloorPlan_MCP"
# 仅合并名称包含该子串的物体；设 "" 表示集合内全部 MESH（仍会跳过 Floor）
NAME_FILTER = "Wall"

# 布尔并集失败时是否改用 FAST 求解器
TRY_FAST_SOLVER = True

# 拐角倒角：墙厚约 0.12～0.15 时，宽度不宜超过约墙厚 0.45 倍，否则内角易自交
BEVEL_WIDTH_M = 0.10
BEVEL_SEGMENTS = 8
# 仅当 VERTICAL_BEVEL_ONLY=False 时使用角度模式（易误伤顶边，不推荐）
BEVEL_ANGLE_LIMIT_DEG = 25.0
# 只对「近似平行 Z 的棱」倒角（立面阴/阳角），不倒角墙顶水平棱 → 圆角可见且顶边不碎
VERTICAL_BEVEL_ONLY = True
# 竖棱判定：边方向与世界 Z 夹角小于该值（度）视为竖棱
VERTICAL_EDGE_MAX_ANGLE_DEG = 8.0

# 顶面减负：默认关闭。对「整墙网格全选」做 dissolve 极易破坏薄墙，导致墙体消失。
ENABLE_TOP_DISSOLVE = False
TOP_DISSOLVE_ANGLE_DEG = 5.0


def _objects_to_process(bpy):
    if COLLECTION_NAME:
        coll = bpy.data.collections.get(COLLECTION_NAME)
        if not coll:
            raise RuntimeError(f"未找到集合: {COLLECTION_NAME}")
        obs = [
            o
            for o in coll.objects
            if o.type == "MESH" and (not o.name.startswith("Floor"))
        ]
        if NAME_FILTER:
            obs = [o for o in obs if NAME_FILTER in o.name]
        return obs
    obs = list(bpy.context.selected_objects)
    obs = [o for o in obs if o.type == "MESH"]
    if not obs:
        raise RuntimeError("请先选中至少一个网格物体，或设置 COLLECTION_NAME")
    return obs


def _boolean_union_all(bpy, objs: list):
    base = objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = base

    for other in objs[1:]:
        m = base.modifiers.new(name="union_tmp", type="BOOLEAN")
        m.operation = "UNION"
        m.object = other
        m.solver = "EXACT"
        ok = False
        try:
            bpy.ops.object.modifier_apply(modifier=m.name)
            ok = True
        except RuntimeError:
            base.modifiers.remove(m)
        if not ok and TRY_FAST_SOLVER:
            m = base.modifiers.new(name="union_tmp", type="BOOLEAN")
            m.operation = "UNION"
            m.object = other
            m.solver = "FAST"
            bpy.ops.object.modifier_apply(modifier=m.name)
            ok = True
        if not ok:
            raise RuntimeError(f"布尔并集失败: {other.name}")
        bpy.data.objects.remove(other, do_unlink=True)

    base.name = "Walls_Union_Seamless"
    return base


def _deselect_all_objects(bpy):
    """避免无 UI 上下文时 bpy.ops.object.select_all 报错。"""
    for o in bpy.context.view_layer.objects:
        try:
            o.select_set(False)
        except Exception:
            pass


def _bevel_vertical_edges_mesh_bevel(bpy, ob) -> None:
    """
    编辑模式下选中近似平行世界 Z 的棱，再 mesh.bevel。
    兼容部分 Blender/嵌入环境无 bmesh.edges.layers.bevel_weight 的情况（与 MCP 一致）。
    """
    import bmesh

    _deselect_all_objects(bpy)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")

    cos_th = math.cos(math.radians(VERTICAL_EDGE_MAX_ANGLE_DEG))
    bm = bmesh.from_edit_mesh(ob.data)
    n_sel = 0
    for e in bm.edges:
        v0, v1 = e.verts[0].co, e.verts[1].co
        dx, dy, dz = v1.x - v0.x, v1.y - v0.y, v1.z - v0.z
        ln = math.sqrt(dx * dx + dy * dy + dz * dz)
        if ln < 1e-12:
            e.select = False
            continue
        if abs(dz) / ln >= cos_th:
            e.select = True
            n_sel += 1
        else:
            e.select = False
    bmesh.update_edit_mesh(ob.data)
    if n_sel == 0:
        bpy.ops.object.mode_set(mode="OBJECT")
        raise RuntimeError("未选中任何竖棱，无法倒角")

    bpy.ops.mesh.bevel(
        offset=BEVEL_WIDTH_M,
        offset_type="OFFSET",
        segments=max(1, BEVEL_SEGMENTS),
        profile=0.5,
        clamp_overlap=True,
        affect="EDGES",
    )
    bpy.ops.object.mode_set(mode="OBJECT")
    print("倒角已应用: 编辑模式 mesh.bevel (仅竖向棱)")


def _bevel_corners_angle_modifier(bpy, ob) -> None:
    """全棱角度倒角（易波及墙顶水平棱，仅 VERTICAL_BEVEL_ONLY=False 时使用）。"""
    _deselect_all_objects(bpy)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob

    bev = ob.modifiers.new(name="WallCornerBevel", type="BEVEL")
    bev.affect = "EDGES"
    bev.offset_type = "OFFSET"
    bev.width = BEVEL_WIDTH_M
    bev.segments = max(1, BEVEL_SEGMENTS)
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(BEVEL_ANGLE_LIMIT_DEG)
    for attr, val in (("miter_outer", "ARC"), ("miter_inner", "ARC")):
        if hasattr(bev, attr):
            try:
                setattr(bev, attr, val)
            except Exception:
                pass
    bev.use_clamp_overlap = True
    try:
        bpy.ops.object.modifier_apply(modifier=bev.name)
        print("倒角已应用: 修改器角度限制 (miter=ARC)")
    except RuntimeError:
        try:
            ob.modifiers.remove(bev)
        except Exception:
            pass
        print("倒角应用失败，已跳过（可略减小 BEVEL_WIDTH_M）")


def _bevel_corners(bpy, ob):
    if VERTICAL_BEVEL_ONLY:
        try:
            _bevel_vertical_edges_mesh_bevel(bpy, ob)
        except RuntimeError as e:
            print("竖棱 mesh.bevel 失败:", e, "；尝试角度修改器")
            _bevel_corners_angle_modifier(bpy, ob)
    else:
        _bevel_corners_angle_modifier(bpy, ob)


def _dissolve_flat_top_faces(bpy, ob):
    """减轻沿墙长方向顶边「碎齿」：合并近似共面的三角/四边面片。"""
    import bmesh

    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.dissolve_limited(angle_limit=math.radians(TOP_DISSOLVE_ANGLE_DEG))
    bpy.ops.object.mode_set(mode="OBJECT")


def run():
    import bpy

    objs = _objects_to_process(bpy)
    if len(objs) == 0:
        raise RuntimeError("没有可处理的物体")
    if len(objs) == 1:
        base = objs[0]
    else:
        base = _boolean_union_all(bpy, objs)

    _bevel_corners(bpy, base)
    if ENABLE_TOP_DISSOLVE:
        _dissolve_flat_top_faces(bpy, base)

    try:
        bpy.ops.object.shade_smooth()
    except RuntimeError:
        pass
    # Blender 4.1+ 已移除 mesh.use_auto_smooth；仅用平滑着色即可
    print(
        "完成:",
        base.name,
        "顶点数:",
        len(base.data.vertices),
        "| 圆角: 先保证多段墙已布尔合并为单物体，再运行本脚本；勿开启 ENABLE_TOP_DISSOLVE。",
    )


if __name__ == "__main__":
    run()
