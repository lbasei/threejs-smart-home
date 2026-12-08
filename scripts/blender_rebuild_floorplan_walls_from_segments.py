"""
在 Blender 文本编辑器中运行（Alt+P）：恢复 MCP 户型「分段墙」几何。

适用：Walls_Union_Seamless 被布尔/溶解弄坏、或整墙只剩碎块时。
做法：删除集合 FloorPlan_MCP 内名称含 Wall 的网格（保留 Floor_Slab），按原 MCP
      参数重新生成分段墙立方体；不自动并集、不做全选 dissolve（避免再次融墙）。

若需无缝合并，请用 blender_postprocess_walls_seamless.py，且勿开启 ENABLE_TOP_DISSOLVE。
"""
from __future__ import annotations

import math

COLLECTION_NAME = "FloorPlan_MCP"
WALL_H = 2.8
WALL_T = 0.15
X0, Y0 = 0.0, 0.0
X1, Y1 = 11.0, 11.0


def _ensure_collection(bpy, name: str):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def _wall_segment(bpy, coll, x1, y1, x2, y2, name: str):
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length < 1e-9:
        return None
    cx = (x1 + x2) * 0.5
    cy = (y1 + y2) * 0.5
    ang = math.atan2(dy, dx)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, WALL_H * 0.5))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (length, WALL_T, WALL_H)
    ob.rotation_euler[2] = ang
    for o in ob.users_collection:
        o.objects.unlink(ob)
    coll.objects.link(ob)
    return ob


def _remove_wall_meshes(bpy, coll):
    to_del = [
        o
        for o in coll.objects
        if o.type == "MESH"
        and ("Wall" in o.name or o.name.startswith("Wall_"))
        and not o.name.startswith("Floor")
    ]
    for o in to_del:
        bpy.data.objects.remove(o, do_unlink=True)
    w = bpy.data.objects.get("Walls_Union_Seamless")
    if w:
        bpy.data.objects.remove(w, do_unlink=True)


def run():
    import bpy

    coll = _ensure_collection(bpy, COLLECTION_NAME)
    _remove_wall_meshes(bpy, coll)

    segs_h = [
        ((X0, Y0), (3.4, Y0), "Wall_外_底_左"),
        ((6.2, Y0), (X1, Y0), "Wall_外_底_右"),
        ((X0, Y1), (X1, Y1), "Wall_外_顶"),
        ((X0, 8.2), (X1, 8.2), "Wall_内_厨书下"),
        ((X0, 3.6), (7.0, 3.6), "Wall_内_客卧分界左"),
        ((9.0, 3.6), (X1, 3.6), "Wall_内_客卧分界右"),
    ]
    segs_v = [
        ((X0, Y0), (X0, Y1), "Wall_外_左"),
        ((X1, Y0), (X1, Y1), "Wall_外_右"),
        ((5.5, 8.2), (5.5, Y1), "Wall_内_厨书隔"),
        ((7.0, 3.6), (7.0, 8.2), "Wall_内_客卫左"),
        ((9.0, 3.6), (9.0, 7.0), "Wall_内_主次卫隔"),
        ((3.4, Y0), (3.4, 3.6), "Wall_内_次卧右"),
        ((9.0, Y0), (9.0, 3.6), "Wall_内_主卧左"),
    ]
    extra = [
        ((7.0, 6.35), (X1, 6.35), "Wall_次卫主卫隔"),
        ((0.0, 9.4), (2.2, 9.4), "Wall_厨柜示意"),
    ]

    n = 0
    for (a, b, nm) in segs_h + segs_v + extra:
        if _wall_segment(bpy, coll, a[0], a[1], b[0], b[1], nm):
            n += 1

    print("已重建分段墙", n, "段；集合", COLLECTION_NAME)


if __name__ == "__main__":
    run()
