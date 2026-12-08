# -*- coding: utf-8 -*-
"""
室内1.blend：门洞安装（文本编辑器 Alt+P）。

对 ``Walls_UnifiedSingleLayer`` / ``Walls_Union_Seamless`` 布尔差；入户门从户型包盒外缘朝内射线；
内门从 Label_A 射向 Label_B。未命中则跳过该门。

单层薄片墙体若直接 EXACT 布尔差，Blender 常把整块面删掉而非开洞；
本脚本在每次布尔前自动 **Solidify** 加厚再差，开好洞再把修改器应用到网格。
另可改 ``EDGE`` / ``PAIR_LABELS`` 微调射线。
"""
from __future__ import annotations

import bpy
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

WALL_KEYS = ("Walls_UnifiedSingleLayer", "Walls_Union_Seamless", "Huxing_Walls")
W, H, T = 1.0, 2.08, 0.6  # cutter：门宽 × 门高 × 穿墙进深（局部分别沿 Y/Z/X）；进深须大于加厚墙体
RAY_ABOVE = 1.06
RAY_LEN = 60.0
# 单层墙无体积时布尔差会先 Solidify（米），再给实体开洞（与 rebuild_huxing 薄墙量级一致）
WALL_SOLIDIFY_TH = 0.08
BOOL_SOLVER = "FLOAT"  # Blender 4.x：布尔求解器枚举为 FLOAT/EXACT/MANIFOLD（无 FAST）
EDGE = "min_y"
PAIR_LABELS = [
    ("Label_客厅", "Label_厨房"),
    ("Label_客厅", "Label_次卧"),
    ("Label_客厅", "Label_主卧"),
    ("Label_客厅", "Label_书房"),
]
COL_CUT = "DoorCutters_Indoor1"


def aab(ob):
    mw = ob.matrix_world
    bb = [mw @ Vector(c) for c in ob.bound_box]
    lo = Vector((min(v.x for v in bb), min(v.y for v in bb), min(v.z for v in bb)))
    hi = Vector((max(v.x for v in bb), max(v.y for v in bb), max(v.z for v in bb)))
    return lo, hi


def cen(ob):
    lo, hi = aab(ob)
    return (lo + hi) * 0.5


def pick_wall():
    for k in WALL_KEYS:
        o = bpy.data.objects.get(k)
        if o and o.type == "MESH":
            return o
    for o in bpy.data.objects:
        if o.type == "MESH" and ("Wall" in o.name or o.name.startswith("Walls")):
            return o
    return None


def floor_z():
    fs = bpy.data.objects.get("Floor_Slab")
    if not fs:
        return 0.0
    lo, hi = aab(fs)
    return float(lo.z)


def compound_bounds():
    """户型水平范围：先用地板/连贯墙等大件 AABB（与 coherent_floor / 室内1 命名一致），再前缀兜底。"""
    lo = Vector((1e30,) * 3)
    hi = Vector((-1e30,) * 3)
    ok = False

    def expand(a, b):
        nonlocal ok
        ok = True
        lo.x, lo.y, lo.z = min(lo.x, a.x), min(lo.y, a.y), min(lo.z, a.z)
        hi.x, hi.y, hi.z = max(hi.x, b.x), max(hi.y, b.y), max(hi.z, b.z)

    for nm in (
        "Floor_Slab",
        "Floor_Plan",
        "Walls_UnifiedSingleLayer",
        "Walls_Union_Seamless",
        "Huxing_Walls",
    ):
        o = bpy.data.objects.get(nm)
        if not o or o.type != "MESH":
            continue
        expand(*aab(o))

    if not ok:
        for o in bpy.data.objects:
            if o.type != "MESH":
                continue
            if (
                o.name.startswith("Floor_")
                or o.name.startswith("Floors_")
                or ("Wall" in o.name or o.name.startswith("Walls"))
            ):
                expand(*aab(o))
    if ok:
        return lo, hi
    w = pick_wall()
    if w:
        expand(*aab(w))
        return lo, hi
    return None, None


def bvh_wall(wob):
    dg = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    bm.from_object(wob, dg)
    bm.transform(wob.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def reset_col(nm):
    c = bpy.data.collections.get(nm)
    if c:
        for o in list(c.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(c)
    c = bpy.data.collections.new(nm)
    bpy.context.scene.collection.children.link(c)
    return c


def mk_cutter(name: str, pivot: Vector, fz: float, inward: Vector) -> bpy.types.Object:
    """cutter 局部轴：X=穿墙厚度 T（沿向内水平法线），Y=门净宽 W（沿墙），Z=向上为门高 H。
    仅用绕 Z 的 yaw + dimensions=(T,W,H) 时，常与墙切向错位，布尔后只见一条窄缝。"""
    inn = inward.copy()
    inn.z = 0.0
    if inn.length < 1e-9:
        inn = Vector((1.0, 0.0, 0.0))
    inn.normalize()

    uy = inn.cross(Vector((0.0, 0.0, 1.0)))
    if uy.length < 1e-9:
        uy = Vector((0.0, 1.0, 0.0))
    else:
        uy.normalize()

    uz = inn.cross(uy)
    uz.normalize()

    cen = Vector((pivot.x, pivot.y, fz + H * 0.5))
    bpy.ops.mesh.primitive_cube_add(location=cen)
    o = bpy.context.active_object
    o.name = name

    mtx = Matrix.Identity(4)
    sc = Vector((T, W, H))
    mtx[0][0] = inn.x * sc.x
    mtx[1][0] = inn.y * sc.x
    mtx[2][0] = inn.z * sc.x
    mtx[0][1] = uy.x * sc.y
    mtx[1][1] = uy.y * sc.y
    mtx[2][1] = uy.z * sc.y
    mtx[0][2] = uz.x * sc.z
    mtx[1][2] = uz.y * sc.z
    mtx[2][2] = uz.z * sc.z

    mtx.translation = cen
    o.matrix_world = mtx
    return o


DOOR_PREP_ID = "_door_bool_solid_prep_v1"


_bool_mod_i = 0


def bool_apply(wall, cut):
    """薄片墙不能直接布尔差（易整段消失）：首次先 Solidify 加厚并 bake，之后只对实体墙再布尔开孔。"""
    global _bool_mod_i
    _bool_mod_i += 1

    bpy.context.view_layer.objects.active = wall

    prep_done = DOOR_PREP_ID in wall and wall[DOOR_PREP_ID]

    if not prep_done:
        s = wall.modifiers.new(name="DoorPrepSolidify", type="SOLIDIFY")
        s.thickness = WALL_SOLIDIFY_TH
        s.offset = 0.0
        s.use_even_offset = True

    boo = wall.modifiers.new(name="DoorBool_%d" % _bool_mod_i, type="BOOLEAN")
    boo.operation = "DIFFERENCE"
    boo.object = cut
    boo.solver = BOOL_SOLVER

    if not prep_done:
        bpy.ops.object.modifier_apply(modifier=s.name)
        wall[DOOR_PREP_ID] = True
    bpy.ops.object.modifier_apply(modifier=boo.name)


def rc_hit(tree, ori, dire):
    d = dire.copy()
    if d.length < 1e-9:
        return None
    d.normalize()
    ret = tree.ray_cast(ori, d, RAY_LEN)
    if ret is None:
        return None
    hit = ret[0]
    if hit is None:
        return None
    return hit


def run():
    wall = pick_wall()
    if not wall:
        raise RuntimeError("未找到墙体网格")
    fz = floor_z()
    lo, hi = compound_bounds()
    if lo is None:
        raise RuntimeError("未找到户型包盒")
    cz = fz + RAY_ABOVE
    col = reset_col(COL_CUT)

    n_cut = 0

    cx = (lo.x + hi.x) * 0.5
    pad = 2.5
    if EDGE == "min_y":
        o = Vector((cx, lo.y - pad, cz))
        d = Vector((0.0, 1.0, 0.0))
    elif EDGE == "max_y":
        o = Vector((cx, hi.y + pad, cz))
        d = Vector((0.0, -1.0, 0.0))
    elif EDGE == "min_x":
        cy = (lo.y + hi.y) * 0.5
        o = Vector((lo.x - pad, cy, cz))
        d = Vector((1.0, 0.0, 0.0))
    else:
        cy = (lo.y + hi.y) * 0.5
        o = Vector((hi.x + pad, cy, cz))
        d = Vector((-1.0, 0.0, 0.0))

    tree = bvh_wall(wall)
    hit = rc_hit(tree, o, d)
    if hit is not None:
        inward = d.copy()
        c = mk_cutter("Door_cut_entrance", hit, fz, inward)
        for u in list(c.users_collection):
            u.objects.unlink(c)
        col.objects.link(c)
        bool_apply(wall, c)
        bpy.data.objects.remove(c, do_unlink=True)
        n_cut += 1

    for la, lb in PAIR_LABELS:
        oa = bpy.data.objects.get(la)
        ob = bpy.data.objects.get(lb)
        if not oa or not ob:
            continue
        ca, cb = cen(oa), cen(ob)
        ori = ca + Vector((0.0, 0.0, RAY_ABOVE))
        d = cb - ca
        d.z = 0.0
        if d.length < 0.5:
            continue
        tree = bvh_wall(wall)
        hit = rc_hit(tree, ori, d)
        if hit is None:
            continue
        inward = d.copy()
        nm = "Door_%s__%s" % (la.replace("Label_", ""), lb.replace("Label_", ""))
        c = mk_cutter(nm, hit, fz, inward)
        for u in list(c.users_collection):
            u.objects.unlink(c)
        col.objects.link(c)
        bool_apply(wall, c)
        bpy.data.objects.remove(c, do_unlink=True)
        n_cut += 1

    print("[install_doors] wall=%s cuts=%d coll=%s" % (wall.name, n_cut, COL_CUT))


if __name__ == "__main__":
    run()
