"""
在 Blender 文本编辑器打开本文件后 Alt+P；或通过 MCP ``execute_blender_code`` 执行（见下）。

一体墙顶常跨房间连通。优先用 **朝上楼板面**；无楼板时（常见 ``Walls_Room_*``）用 **落地竖墙 + 顶面交界** 提 **可凹** XY 轮廓，再不行用底部顶点凸包 / AABB。


``FOOTPRINT_MODE``: ``polygon``（异形） / ``aabb``（纯矩形兜底）。

默认匹配 ``Walls_Room_*`` 与 ``Room_*``。MCP::

    p = r"e:/wangye/three-big-screen-model-manager/scripts/blender_clip_room_walls_xy_by_floor.py"
    exec(compile(open(p, encoding="utf-8").read(), p, "exec"), {"__name__": "__main__"})
"""
from __future__ import annotations

import math
from collections import deque
from typing import Callable, Sequence

ROOM_NAME_PREFIXES: tuple[str, ...] = ("Walls_Room_", "Room_")

XY_MARGIN = 0.18
UP_DOT_MIN = 0.82
BOTTOM_HEIGHT_RATIO = 0.12
BOTTOM_Z_ABS_MIN = 0.03

# 无楼板面时：先提「贴地面」的面（面最低顶点 ≈  mesh 最低 Z），再沿与顶面的交界走边界（可凹）；
# 失败则退化为底部顶点凸包 / AABB。
BOTTOM_RING_Z_ABS = 0.12
BOTTOM_RING_HEIGHT_RATIO = 0.06
# 认为「落地」：面 minZ ≤ meshMinZ + max(该值, 高度·比例)
FLOOR_TOUCH_Z_ABS = 0.008
FLOOR_TOUCH_HEIGHT_RATIO = 0.001

FOOTPRINT_MODE: str = "polygon"


def _world_face_center_normal(ob, f):
    from mathutils import Vector

    mw = ob.matrix_world
    c = mw @ f.calc_center_median()
    nz = mw.to_3x3() @ f.normal
    return c, nz.normalized() if nz.length_squared > 1e-20 else Vector((0.0, 0.0, 1.0))


def _point_in_polygon(x: float, y: float, poly: Sequence[tuple[float, float]]) -> bool:
    n = len(poly)
    if n < 3:
        return False
    odd = False
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if y1 == y2:
            continue
        if (y1 > y) != (y2 > y):
            xint = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if x < xint:
                odd = not odd
    return odd


def _dist_point_segment(
    px: float, py: float, x1: float, y1: float, x2: float, y2: float
) -> float:
    vx, vy = x2 - x1, y2 - y1
    wx, wy = px - x1, py - y1
    vv = vx * vx + vy * vy
    if vv < 1e-20:
        return math.hypot(px - x1, py - y1)
    t = (wx * vx + wy * vy) / vv
    if t <= 0.0:
        return math.hypot(px - x1, py - y1)
    if t >= 1.0:
        return math.hypot(px - x2, py - y2)
    qx, qy = x1 + t * vx, y1 + t * vy
    return math.hypot(px - qx, py - qy)


def _dist_point_to_polygon_edges(
    px: float, py: float, poly: Sequence[tuple[float, float]]
) -> float:
    best = math.inf
    n = len(poly)
    if n == 0:
        return math.inf
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        best = min(best, _dist_point_segment(px, py, x1, y1, x2, y2))
    return best


def _polygon_signed_area(poly: Sequence[tuple[float, float]]) -> float:
    n = len(poly)
    if n < 3:
        return 0.0
    s = 0.0
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def _polygon_centroid_xy(poly: Sequence[tuple[float, float]]) -> tuple[float, float]:
    n = len(poly)
    sx = sum(p[0] for p in poly)
    sy = sum(p[1] for p in poly)
    return sx / float(n), sy / float(n)


def _bottom_ring_xy_world(mw, me, z_lo: float, h: float) -> list[tuple[float, float]]:
    lim = z_lo + max(BOTTOM_RING_Z_ABS, h * BOTTOM_RING_HEIGHT_RATIO)
    out: list[tuple[float, float]] = []
    for i in range(len(me.vertices)):
        w = mw @ me.vertices[i].co
        if float(w.z) <= lim:
            out.append((float(w.x), float(w.y)))
    return out


def _convex_hull_poly_xy(
    points_xy: list[tuple[float, float]],
) -> list[tuple[float, float]] | None:
    from mathutils import Vector
    from mathutils.geometry import convex_hull_2d

    if len(points_xy) < 3:
        return None
    vecs = [Vector((float(p[0]), float(p[1]))) for p in points_xy]
    hull_idx = convex_hull_2d(vecs)
    if not hull_idx or len(hull_idx) < 3:
        return None
    return [(float(vecs[i].x), float(vecs[i].y)) for i in hull_idx]


def _bottom_slab_face_sets(bm, mw, z_lo: float, h: float) -> list[set]:
    """
    含「落地」竖墙：面最低世界 Z ≤ minZ + touch 即纳入（整面竖墙算一块），
    顶面/伸到邻房的面 minZ 高则排除；边界沿竖墙与顶面交界，XY 可凹（L 型等）。
    """
    touch = z_lo + max(FLOOR_TOUCH_Z_ABS, h * FLOOR_TOUCH_HEIGHT_RATIO)
    eps = 1e-4
    slab: list = []
    for f in bm.faces:
        zmin_f = min(float((mw @ v.co).z) for v in f.verts)
        if zmin_f <= touch + eps:
            slab.append(f)
    if not slab:
        return []
    return _floor_face_components(slab)


def _make_keep_tester_wall_bottom_slab(
    bm,
    mw,
    z_lo: float,
    h: float,
    margin: float,
) -> Callable[[float, float], bool] | None:
    """从贴地环带面片提凹轮廓；失败则返回 None（改走凸包/AABB）。"""
    comps = _bottom_slab_face_sets(bm, mw, z_lo, h)
    if not comps:
        return None
    testers: list[Callable[[float, float], bool]] = []
    for comp in comps:
        polys = _extract_polygons_xy_for_component(mw, comp)
        if not polys:
            return None
        if len(polys) == 1:
            testers.append(
                _make_keep_tester_plate_outer_holes(polys[0], [], margin),
            )
        else:
            outer, holes = _classify_outer_and_holes(polys)
            if not outer:
                return None
            testers.append(
                _make_keep_tester_plate_outer_holes(outer, holes, margin),
            )
    return _combine_keep_testers(testers)


def _make_keep_tester_aabb(
    xs: list[float],
    ys: list[float],
    margin: float,
) -> Callable[[float, float], bool]:
    xl, xh = min(xs), max(xs)
    yl, yh = min(ys), max(ys)
    xl -= margin
    xh += margin
    yl -= margin
    yh += margin
    eps = 1e-5

    def keep(x: float, y: float) -> bool:
        return not (
            x < xl - eps or x > xh + eps or y < yl - eps or y > yh + eps
        )

    return keep


def _boundary_edges_for_face_set(face_set: set) -> list:
    out = []
    seen = set()
    for f in face_set:
        for e in f.edges:
            if sum(1 for lf in e.link_faces if lf in face_set) != 1:
                continue
            a, b = e.verts[0].index, e.verts[1].index
            key = (a, b) if a <= b else (b, a)
            if key in seen:
                continue
            seen.add(key)
            out.append(e)
    return out


def _pick_next_boundary_edge(mw, v_prev, v_curr, cur_e, candidates: list):
    if len(candidates) == 1:
        return candidates[0]

    pp = (mw @ v_prev.co).xy
    pc = (mw @ v_curr.co).xy
    vin = pc - pp
    if vin.length_squared < 1e-20:
        return candidates[0]
    vin = vin.normalized()
    best_e = None
    best_cross = -1e30
    for oe in candidates:
        w = oe.other_vert(v_curr)
        pv = (mw @ w.co).xy - pc
        if pv.length_squared < 1e-20:
            continue
        pv.normalize()
        cross = vin.x * pv.y - vin.y * pv.x
        if cross > best_cross:
            best_cross = cross
            best_e = oe
    return best_e


def _walk_boundary_loop_vertices(e_start, bedges_set: set, mw) -> list | None:
    """沿边界边走一圈闭环，顶点序列首尾不重复。"""
    v0 = e_start.verts[0]
    v1 = e_start.verts[1]
    v_prev, v_curr = v0, v1
    cur_e = e_start
    path = [v0, v1]
    max_steps = max(len(bedges_set) + 24, 64)
    for _ in range(max_steps):
        if v_curr == v0 and len(path) > 2:
            return path[:-1]
        cands = [oe for oe in v_curr.link_edges if oe in bedges_set and oe != cur_e]
        if not cands:
            return None
        nxt_e = _pick_next_boundary_edge(mw, v_prev, v_curr, cur_e, cands)
        if nxt_e is None:
            nxt_e = cands[0]
        v_prev = v_curr
        v_curr = nxt_e.other_vert(v_curr)
        cur_e = nxt_e
        path.append(v_curr)
    return None


def _extract_polygons_xy_for_component(
    mw, comp_faces: set
) -> list[list[tuple[float, float]]]:
    bedges = _boundary_edges_for_face_set(comp_faces)
    if len(bedges) < 3:
        return []
    bs = set(bedges)
    used_e = set()
    polys: list[list[tuple[float, float]]] = []

    for e_start in bedges:
        if e_start in used_e:
            continue
        verts = _walk_boundary_loop_vertices(e_start, bs, mw)
        if verts is None or len(verts) < 3:
            continue
        n_l = len(verts)
        for i in range(n_l):
            va, vb = verts[i], verts[(i + 1) % n_l]
            for ed in va.link_edges:
                if ed in bs and ed.other_vert(va) == vb:
                    used_e.add(ed)
                    break
        polys.append(
            [(float((mw @ v.co).x), float((mw @ v.co).y)) for v in verts]
        )

    return polys


def _floor_face_components(floor_faces: list) -> list[set]:
    universe = set(floor_faces)
    if not universe:
        return []
    pending = universe.copy()
    comps: list[set] = []
    while pending:
        seed = pending.pop()
        comp: set = {seed}
        q = deque([seed])
        while q:
            f = q.popleft()
            for e in f.edges:
                for lf in e.link_faces:
                    if lf not in universe or lf in comp:
                        continue
                    comp.add(lf)
                    pending.discard(lf)
                    q.append(lf)
        comps.append(comp)
    return comps


def _classify_outer_and_holes(
    polygons: list[list[tuple[float, float]]],
) -> tuple[list[tuple[float, float]], list[list[tuple[float, float]]]]:
    if not polygons:
        return [], []
    if len(polygons) == 1:
        return polygons[0], []

    polys_sorted = sorted(
        polygons,
        key=lambda ply: abs(_polygon_signed_area(ply)),
        reverse=True,
    )
    outer = polys_sorted[0]
    holes = []
    for ply in polys_sorted[1:]:
        cx, cy = _polygon_centroid_xy(ply)
        if _point_in_polygon(cx, cy, outer):
            holes.append(ply)
    return outer, holes


def _make_keep_tester_plate_outer_holes(
    outer_xy: Sequence[tuple[float, float]],
    holes_xy: list[Sequence[tuple[float, float]]],
    margin: float,
) -> Callable[[float, float], bool]:
    """板域 = 外轮廓内且无孔洞；竖墙收口用距外轮廓边界的 margin。"""

    def keep(x: float, y: float) -> bool:
        in_outer = _point_in_polygon(x, y, outer_xy)
        in_hole = False
        for h in holes_xy:
            if _point_in_polygon(x, y, h):
                in_hole = True
                break

        if in_outer and not in_hole:
            return True

        if not in_outer:
            return _dist_point_to_polygon_edges(x, y, outer_xy) <= margin

        if in_outer and in_hole:
            best = math.inf
            for h in holes_xy:
                if _point_in_polygon(x, y, h):
                    best = min(best, _dist_point_to_polygon_edges(x, y, h))
            return best <= margin

        return False

    return keep


def _combine_keep_testers(component_testers: list[Callable[[float, float], bool]]):
    if not component_testers:
        def _noop(_x: float, _y: float) -> bool:
            return True

        return _noop

    def keep_combined(x: float, y: float) -> bool:
        return any(t(x, y) for t in component_testers)

    return keep_combined


def _make_keep_tester_polygon_mode(
    mw,
    comps: list[set],
    margin: float,
) -> Callable[[float, float], bool] | None:
    testers = []
    for comp in comps:
        polys = _extract_polygons_xy_for_component(mw, comp)
        if not polys:
            return None
        if len(polys) == 1:
            testers.append(_make_keep_tester_plate_outer_holes(polys[0], [], margin))
        else:
            outer, holes = _classify_outer_and_holes(polys)
            if not outer:
                return None
            testers.append(_make_keep_tester_plate_outer_holes(outer, holes, margin))
    return _combine_keep_testers(testers)


def clip_one_room_mesh(ob) -> str:
    import bmesh
    from mathutils import Vector

    if ob.type != "MESH":
        return "skip:not_mesh"

    me = ob.data
    mw = ob.matrix_world

    zs = [float((mw @ me.vertices[i].co).z) for i in range(len(me.vertices))]
    if not zs:
        return "skip:no_verts"

    z_lo = min(zs)
    z_hi = max(zs)
    h = max(z_hi - z_lo, 1e-9)
    z_cut = z_lo + max(BOTTOM_Z_ABS_MIN, h * BOTTOM_HEIGHT_RATIO)

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bm.verts.ensure_lookup_table()

    floor_faces = []
    for f in bm.faces:
        c, n = _world_face_center_normal(ob, f)
        if c.z > z_cut:
            continue
        if n.dot(Vector((0.0, 0.0, 1.0))) < UP_DOT_MIN:
            continue
        floor_faces.append(f)

    floor_verts_xy: list[tuple[float, float]] = []
    wall_base_only = len(floor_faces) < 1

    if wall_base_only:
        floor_verts_xy = _bottom_ring_xy_world(mw, me, z_lo, h)
        if len(floor_verts_xy) < 3:
            bm.free()
            return "skip:no_footprint"
    else:
        for f in floor_faces:
            for v in f.verts:
                wc = mw @ v.co
                floor_verts_xy.append((float(wc.x), float(wc.y)))

    mode = FOOTPRINT_MODE.strip().lower()
    keep_xy: Callable[[float, float], bool]

    if wall_base_only:
        if mode == "aabb":
            xs = [p[0] for p in floor_verts_xy]
            ys = [p[1] for p in floor_verts_xy]
            keep_xy = _make_keep_tester_aabb(xs, ys, float(XY_MARGIN))
            tag = "aabb_wall_base"
        else:
            slab_tester = _make_keep_tester_wall_bottom_slab(
                bm, mw, z_lo, h, float(XY_MARGIN)
            )
            if slab_tester is not None:
                keep_xy = slab_tester
                tag = "polygon_wall_slab"
            else:
                hull = _convex_hull_poly_xy(floor_verts_xy)
                if hull is not None:
                    keep_xy = _make_keep_tester_plate_outer_holes(
                        hull, [], float(XY_MARGIN)
                    )
                    tag = "polygon_wall_hull"
                else:
                    xs = [p[0] for p in floor_verts_xy]
                    ys = [p[1] for p in floor_verts_xy]
                    keep_xy = _make_keep_tester_aabb(xs, ys, float(XY_MARGIN))
                    tag = "aabb_wall_base"
    elif mode == "polygon":
        comps = _floor_face_components(floor_faces)
        tester = _make_keep_tester_polygon_mode(mw, comps, float(XY_MARGIN))
        if tester is None:
            xs = [p[0] for p in floor_verts_xy]
            ys = [p[1] for p in floor_verts_xy]
            keep_xy = _make_keep_tester_aabb(xs, ys, float(XY_MARGIN))
            tag = "aabb_fallback"
        else:
            keep_xy = tester
            tag = "polygon"
    elif mode == "aabb":
        xs = [p[0] for p in floor_verts_xy]
        ys = [p[1] for p in floor_verts_xy]
        keep_xy = _make_keep_tester_aabb(xs, ys, float(XY_MARGIN))
        tag = "aabb"
    else:
        bm.free()
        return "skip:bad_FOOTPRINT_MODE"

    to_del = []
    for f in bm.faces:
        c, _ = _world_face_center_normal(ob, f)
        x, y = float(c.x), float(c.y)
        if not keep_xy(x, y):
            to_del.append(f)

    if not to_del:
        bm.free()
        return "ok:%s:no_faces_outside" % tag

    bmesh.ops.delete(bm, geom=to_del, context="FACES")

    if not bm.faces:
        bm.free()
        return "warn:mesh_empty_after_clip"

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(me)
    bm.free()
    me.validate()
    me.update()
    ob.update_tag(refresh={"DATA"})
    return "ok:%s:deleted_%d" % (tag, len(to_del))


def _mesh_matches_room_prefix(ob) -> bool:
    if ob.type != "MESH":
        return False
    n = ob.name
    return any(n.startswith(p) for p in ROOM_NAME_PREFIXES)


def run():
    import bpy

    targets = [o for o in bpy.data.objects if _mesh_matches_room_prefix(o)]
    targets.sort(key=lambda x: x.name)

    if not targets:
        print(
            "[clip_room_walls_xy] 未找到名称以任一前缀 %r 开头的网格。"
            % (ROOM_NAME_PREFIXES,),
        )
        return

    print(
        "[clip_room_walls_xy] FOOTPRINT_MODE=%r 处理 %d 物体: %s"
        % (FOOTPRINT_MODE, len(targets), ", ".join(o.name for o in targets)),
    )

    for ob in targets:
        try:
            msg = clip_one_room_mesh(ob)
            print("  ", ob.name, "->", msg)
        except Exception as e:
            print("  ", ob.name, "-> error:", e)


if __name__ == "__main__":
    run()
