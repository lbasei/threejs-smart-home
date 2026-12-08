"""
在 Blender 文本编辑器运行（Alt+P）：由若干轴对齐矩形拼成一块连贯地板，
对每条网格棱只竖一道墙（内隔墙不重复）。

前置
----
- 相邻矩形在公共坐标上写出相同分界值，以便顶点粘合（见下方 ROOM_RECTS）。
- ``bmesh`` 建矩形面 → ``remove_doubles`` → 拓扑上房间共享边棱。
- 遍历棱：``len(edge.link_faces) in (1, 2)`` 时仅在边的一侧放一层薄长方体（内隔墙拓扑上只占一条棱，不是两间房各一道）。
- 末尾 **Join** 成单体 ``UNIFIED_WALL_OBJ``（``JOIN_WALLS_INTO_ONE_MESH``）是为**整栋墙做一次布尔开孔**省事；
  若你要 **「每个房间墙体独立物件」**：合体墙生成后在同一 blend 运行
  ``scripts/blender_split_walls_by_label_proximity.py``（``ANCHOR_MODE_USER = "auto"``：有 ``Label_*`` 用标签，
  否则用 ``FloorPlan_Manifold_floor`` **每块地面对应一间** 自动分房），会在 ``Walls_ByRoom`` 中生成 ``Walls_Room_*``，
  并可隐藏原合体墙。**勿关 Join**——拆分需要一整块墙网格参与 Voronoi。

仍可改进：转角处在两条棱上各有一块立方体局部 **几何重叠**，若追求完全无叠面可对合并后的墙做一次
``清理 → 布尔并集`` 或手工修角（脚本未自动做，避免算力爆炸）。

可调参数 ROOM_RECTS / WALL_H / WALL_TH 及 ``JOIN_WALLS_INTO_ONE_MESH`` / 旧集合删除 下方。
"""
from __future__ import annotations

import math
from typing import List, Tuple

import bpy
import bmesh
from mathutils import Vector

WALL_H = 2.65
WALL_TH = 0.12
MERGE_EPS = 1e-4

FLOOR_COLL = "RoomPlan_Coherent"
FLOOR_OBJ = "FloorPlan_Manifold_floor"
WALL_COLL = "RoomPlan_Coherent_Walls"
UNIFIED_WALL_OBJ = "Walls_UnifiedSingleLayer"

# 生成后对墙集合内所有 Mesh 执行 Join，得到单一墙体物体（布尔开洞更简单）
JOIN_WALLS_INTO_ONE_MESH = True

# 是否删除较早「每房独立盒子」方案留下的集合（避免与连贯户型叠在一起产生假多层）
DELETE_LEGACY_SCENE_ROOMS = True
LEGACY_COLLECTIONS = ("RoomPlan_FromReferenceImage", "RefRoom_Walls")
LEGACY_OBJ_PREFIXES = ("RefRoom_",)


# -------------------- 房型：首尾坐标对接，整块地面无重叠 ----------------------------
# (xmin, ymin, xmax, ymax) XY，相邻房边界数字必须完全一致
ROOM_RECTS: List[Tuple[float, float, float, float]] = [
    (0.0, 8.5, 5.0, 13.0),  # Study
    (0.0, 4.0, 5.0, 8.5),  # Entry
    (5.0, 6.5, 11.0, 13.0),  # Living
    (11.0, 4.0, 13.5, 8.0),  # Guest
    (11.0, 8.0, 13.5, 11.5),  # Master
    (11.0, 11.5, 13.5, 13.0),  # Bath
]


def _clear_collection(name: str) -> bpy.types.Collection:
    c_old = bpy.data.collections.get(name)
    if c_old:
        for o in list(c_old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(c_old)
    c = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(c)
    return c


def _corner_get(bm: bmesh.types.BMesh, pmap: dict, x: float, y: float) -> bmesh.types.BMVert:
    k = (round(float(x), 5), round(float(y), 5))
    if k not in pmap:
        pmap[k] = bm.verts.new((float(x), float(y), 0.0))
    return pmap[k]


def build_union_floor_bm(rects: List[Tuple[float, float, float, float]]) -> bmesh.types.BMesh:
    bm = bmesh.new()
    pmap = {}
    for xlo, ylo, xhi, yhi in rects:
        assert xhi > xlo and yhi > ylo
        v_sw = _corner_get(bm, pmap, xlo, ylo)
        v_se = _corner_get(bm, pmap, xhi, ylo)
        v_ne = _corner_get(bm, pmap, xhi, yhi)
        v_nw = _corner_get(bm, pmap, xlo, yhi)
        try:
            bm.faces.new((v_sw, v_se, v_ne, v_nw))
        except ValueError:
            pass

    if not bm.faces:
        raise RuntimeError("未生成地板面")

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=MERGE_EPS)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def _add_wall_primitive(
    p0w: Vector, p1w: Vector, name: str, coll: bpy.types.Collection
) -> None:
    ex = float(p1w.x - p0w.x)
    ey = float(p1w.y - p0w.y)
    el = math.hypot(ex, ey)
    if el < 1e-8:
        return

    sx = (-ey / el) * (WALL_TH * 0.5)
    sy = (ex / el) * (WALL_TH * 0.5)
    mz = float((float(p0w.z) + float(p1w.z)) * 0.5) + WALL_H * 0.5

    cx = (float(p0w.x) + float(p1w.x)) * 0.5 + sx
    cy = (float(p0w.y) + float(p1w.y)) * 0.5 + sy
    cz = mz

    ang = math.atan2(ey, ex)

    bpy.ops.mesh.primitive_cube_add(size=1.0)
    ob = bpy.context.active_object
    ob.name = name
    ob.location = (cx, cy, cz)
    ob.scale = (
        float(el),
        float(WALL_TH),
        float(WALL_H),
    )
    ob.rotation_euler = (0.0, 0.0, ang)

    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    coll.objects.link(ob)


def spawn_walls_from_floor_mesh(floor_ob: bpy.types.Object, coll_w: bpy.types.Collection) -> int:
    """从地板网格每条棱在世界空间放墙；拓扑上每条棱只出现一次。"""
    mw = floor_ob.matrix_world

    bm = bmesh.new()
    bm.from_mesh(floor_ob.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    n_w = 0
    ei = 0
    for e in bm.edges:
        lf = tuple(e.link_faces)
        nk = len(lf)
        if nk != 1 and nk != 2:
            continue

        v0_local = e.verts[0].co.copy()
        v1_local = e.verts[1].co.copy()
        w0 = mw @ v0_local
        w1 = mw @ v1_local

        wall_name = f"Wall_shell_{nk}_{ei:04d}"
        _add_wall_primitive(w0, w1, wall_name, coll_w)
        n_w += 1
        ei += 1

    bm.free()
    return n_w


def _purge_legacy_duplicate_walls() -> None:
    if not DELETE_LEGACY_SCENE_ROOMS:
        return

    killed: list[str] = []

    def kill_coll(nm: str) -> None:
        c_old = bpy.data.collections.get(nm)
        if not c_old:
            return
        for o in list(c_old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(c_old)
        killed.append(nm)

    for nm in LEGACY_COLLECTIONS:
        kill_coll(nm)

    for ob in list(bpy.data.objects):
        if ob.type != "MESH":
            continue
        nm = ob.name
        if any(nm.startswith(p) for p in LEGACY_OBJ_PREFIXES):
            bpy.data.objects.remove(ob, do_unlink=True)
            killed.append(f"mesh:{nm}")

    if killed:
        preview = ", ".join(killed[:20])
        suf = " ..." if len(killed) > 20 else ""
        print("[coherent_floor] removed legacy:", preview + suf)


def join_wall_segments_to_single_mesh(
    coll_w: bpy.types.Collection, name: str
) -> bpy.types.Object | None:
    """将墙集合内 Mesh 合并为一个物体，布尔开洞时只对目标操作一次。"""
    objs = [o for o in coll_w.objects if o.type == "MESH"]
    old_u = bpy.data.objects.get(name)
    if old_u:
        bpy.data.objects.remove(old_u, do_unlink=True)

    if not objs:
        return None

    if len(objs) == 1:
        objs[0].name = name
        return objs[0]

    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.hide_set(False)
        ob.select_set(True)

    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    merged = bpy.context.active_object
    if merged is None:
        return None

    merged.name = name
    bpy.ops.object.select_all(action="DESELECT")
    return merged


def run() -> None:
    _purge_legacy_duplicate_walls()

    coll_f = _clear_collection(FLOOR_COLL)
    coll_w = _clear_collection(WALL_COLL)

    old = bpy.data.objects.get(FLOOR_OBJ)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)

    bm_f = build_union_floor_bm(list(ROOM_RECTS))
    me = bpy.data.meshes.new(FLOOR_OBJ + "_mesh")
    bm_f.to_mesh(me)
    bm_f.free()

    floor_ob = bpy.data.objects.new(FLOOR_OBJ, me)
    coll_f.objects.link(floor_ob)

    n_walls = spawn_walls_from_floor_mesh(floor_ob, coll_w)
    bpy.context.view_layer.update()

    if JOIN_WALLS_INTO_ONE_MESH and n_walls > 0:
        ob_u = join_wall_segments_to_single_mesh(coll_w, UNIFIED_WALL_OBJ)
        nb = len(ob_u.data.polygons) if ob_u else 0
        print(f"[coherent_floor] unified wall mesh: {UNIFIED_WALL_OBJ!r} faces≈{nb}")
    else:
        print("[coherent_floor] wall segments kept separate (JOIN_WALLS_INTO_ONE_MESH=False)")

    print(
        f"[coherent_floor] floor faces={len(me.polygons)} edge-based wall primitives={n_walls}",
    )


if __name__ == "__main__":
    run()
