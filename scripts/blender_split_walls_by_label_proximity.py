"""
在 Blender 文本编辑器中运行（Alt+P）：将一体墙网格按「房间」拆成多块（Voronoi **或**轴对齐矩形分类）。

锚点来源（常量 ``ANCHOR_MODE_USER``）
------------------------------------
- ``labels``：使用名称前缀 ``Label_`` 的物体在每房放一个种子；
- ``floor_faces``：**无 Label 时**：用楼板网格每个独立面的中心 XY（连贯户型常为每间房一块地面对应一室）；
- ``AUTO``：若场景中已有任一 ``Label_*`` 则用 Label，否则改用 floor_faces（适合整栋墙+MCP）。

体面划分 ``FACE_CLASSIFY_MODE``
-------------------------------
- **``voronoi``**：面心到最近锚点（泰森多边形），分界线多为**直线但常斜穿户型**，
  ``manhattan`` 只能略偏轴线，仍≠矩形房间轮廓。
- **``axis_rectangles``**（矩形户型推荐）：与本仓库 ``blender_room_coherent_floor.ROOM_RECTS`` 对齐的常量
  ``ROOM_RECTS_SYNC`` 上做「属于哪间房矩形的」判定，分界线与户型轴对齐（隔墙片若落在矩形闭包交界处用距中心最近破平）。

楼板 ``FLOOR_OBJECT_CANDIDATES`` 仅在 voronoi+floor_faces/AUTO 且无 axis 时需；输出 ``OUTPUT_COLLECTION_NAME``。
"""
from __future__ import annotations

import re
from collections import Counter

# 按先后顺序查找第一个存在的 MESH（连贯户型常为 Walls_UnifiedSingleLayer；旧流水线为 Walls_Union_Seamless）
WALL_OBJECT_CANDIDATES: tuple[str, ...] = (
    "Walls_UnifiedSingleLayer",
    "Walls_Union_Seamless",
)


def pick_wall_mesh():
    import bpy as _bp

    for nm in WALL_OBJECT_CANDIDATES:
        o = _bp.data.objects.get(nm)
        if o and o.type == "MESH":
            return o
    return None




# 仅处理名称前缀匹配的物体作为「房间锚点」
LABEL_NAME_PREFIX = "Label_"

# 新拆分出的墙体放入该集合（不存在则创建）
OUTPUT_COLLECTION_NAME = "Walls_ByRoom"

# 运行结束后是否隐藏原墙（不移除）
HIDE_ORIGINAL_WALL = True

# Label 若为 CURVE/FONT/SURFACE 等，仍可尝试用 bound_box（曲线需先转网格才精确，此处用对象包围盒近似）
INCLUDE_NON_MESH_LABELS = True

# 房间锚点的 XY：`"bbox_center"` = 包围盒 8 点平均；`"origin"` = 物体世界 Location（建议把物件移到腹地）
ANCHOR_MODE: str = "origin"

# 三角面上做邻接「多数表决」迭代次数（0 关闭）。>0 会缓和孤立面，边界可能更曲折。
SMOOTH_ITERATIONS: int = 1

# ``euclidean`` = 欧氏（斜向 Voronoi 分界）；``manhattan`` = 曼哈顿 |dx|+|dy|（更偏横平竖直）
DISTANCE_METRIC: str = "manhattan"

# 再次运行前先删除 OUTPUT_COLLECTION_NAME 中以 Walls_Room_ 开头的网格物体
REPLACE_OUTPUT_OBJECTS: bool = True

# 若「按名称」未发现旧拆分物体，则用此前脚本命名前缀清理
CLEAR_WALL_ROOM_OBJECTS_BY_PREFIX = "Walls_Room_"

# 运行开始前恢复整墙物体的视口可见（上一轮若隐藏）
SHOW_ORIGINAL_WALL_BEFORE_SPLIT: bool = True

# ``AUTO``｜``labels``｜``floor_faces``：见模块 docstring
ANCHOR_MODE_USER: str = "AUTO"

# 楼板锚点时每房命名 ``Room_%02d``；排序：北（较大 Y）优先，再西向东
FLOOR_OBJECT_CANDIDATES: tuple[str, ...] = (
    "FloorPlan_Manifold_floor",
    "Floor_Slab",
)

# ---- 轴对齐矩形户型（必须与本仓库 blender_room_coherent_floor ROOM_RECTS 保持一致） -------------
# fmt: off
ROOM_RECTS_SYNC: tuple[tuple[float, float, float, float], ...] = (
    (0.0, 8.5, 5.0, 13.0),
    (0.0, 4.0, 5.0, 8.5),
    (5.0, 6.5, 11.0, 13.0),
    (11.0, 4.0, 13.5, 8.0),
    (11.0, 8.0, 13.5, 11.5),
    (11.0, 11.5, 13.5, 13.0),
)
# fmt: on

# ``voronoi``｜``axis_rectangles``：矩形房间若见斜向/锯齿分界线，多半是 voronoi；户型与上表一致时请用 axis_rectangles
FACE_CLASSIFY_MODE: str = "axis_rectangles"


def pick_floor_mesh():
    import bpy as _bp

    for nm in FLOOR_OBJECT_CANDIDATES:
        o = _bp.data.objects.get(nm)
        if o and o.type == "MESH":
            return o
    return None


def _rect_center_xy(r: tuple[float, float, float, float]) -> tuple[float, float]:
    xl, yl, xh, yh = r
    return ((float(xl) + float(xh)) * 0.5, (float(yl) + float(yh)) * 0.5)


def anchors_from_synced_room_rects():
    """
    与本仓库 ``blender_room_coherent_floor.ROOM_RECTS`` 同源；房间号先按 (-meanY, meanX) 排序再依次 Room_01…。
    """
    rects = list(ROOM_RECTS_SYNC)
    if not rects:
        raise RuntimeError("ROOM_RECTS_SYNC 为空")

    keyed: list[tuple[tuple[float, float], tuple[float, float, float, float]]] = []
    for rr in rects:
        cx, cy = _rect_center_xy(rr)
        keyed.append(((-cy, cx), rr))

    keyed.sort(key=lambda row: row[0])
    anchors: dict[str, tuple[float, float]] = {}
    labels_order: list[str] = []
    ordered_rects: list[tuple[float, float, float, float]] = []
    for i, ((_ky, _kx), rr) in enumerate(keyed):
        nm = "Room_%02d" % (i + 1)
        cx, cy = _rect_center_xy(rr)
        anchors[nm] = (cx, cy)
        labels_order.append(nm)
        ordered_rects.append(rr)
    return anchors, labels_order, ordered_rects, "axis|%d" % len(labels_order)


def _point_in_closed_rect(
    px: float, py: float, xl: float, yl: float, xh: float, yh: float
) -> bool:
    return xl <= px <= xh and yl <= py <= yh


def classify_xy_axis_rectangles(
    px: float,
    py: float,
    ordered_labels: list[str],
    ordered_rects: list[tuple[float, float, float, float]],
) -> str:
    """
    墙三角面 XY 归入轴对齐矩形。隔墙片中心可同时落在相邻两矩形闭包内时用距各自矩形中心较近者兜底。
    """
    hits_idx: list[int] = []
    for i, r in enumerate(ordered_rects):
        xl, yl, xh, yh = r
        if _point_in_closed_rect(px, py, xl, yl, xh, yh):
            hits_idx.append(i)
    if len(hits_idx) == 1:
        return ordered_labels[hits_idx[0]]
    if len(hits_idx) > 1:
        best_j = hits_idx[0]
        bd = 1e30
        bx, by = px, py
        for j in hits_idx:
            cx, cy = _rect_center_xy(ordered_rects[j])
            d = (bx - cx) ** 2 + (by - cy) ** 2
            if d < bd:
                bd = d
                best_j = j
        return ordered_labels[best_j]

    bx, by = px, py
    best_j = 0
    bd = 1e30
    for j, r in enumerate(ordered_rects):
        cx, cy = _rect_center_xy(r)
        d = (bx - cx) ** 2 + (by - cy) ** 2
        if d < bd:
            bd = d
            best_j = j
    return ordered_labels[best_j]


def _label_anchor_xy_world(bpy, ob) -> tuple[float, float]:
    """
    Label 锚点 XY（房间种子）。原点模式适合把 EMPTY/文字拖到房间居中；bbox 适合规则平面文字。
    """
    from mathutils import Vector

    if ANCHOR_MODE == "origin":
        t = ob.matrix_world.translation
        return (float(t.x), float(t.y))
    if ANCHOR_MODE == "bbox_center":
        bb = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
        cx = sum(v.x for v in bb) / len(bb)
        cy = sum(v.y for v in bb) / len(bb)
        return (cx, cy)
    raise ValueError(f"未知 ANCHOR_MODE: {ANCHOR_MODE!r}")


def _collect_labels(bpy) -> list:
    out = []
    for o in bpy.data.objects:
        if not o.name.startswith(LABEL_NAME_PREFIX):
            continue
        if o.type == "EMPTY" or o.type == "MESH" or (
            INCLUDE_NON_MESH_LABELS
            and o.type in ("CURVE", "FONT", "SURFACE", "META")
        ):
            out.append(o)
    return sorted(out, key=lambda x: x.name)


def anchors_from_floor_face_centroids():
    """每块地板独立面→一个种子；连贯户型通常每间房一块地面对应一室。"""
    import bmesh
    import bpy

    fo = pick_floor_mesh()
    if not fo:
        tried = ", ".join(repr(n) for n in FLOOR_OBJECT_CANDIDATES)
        raise RuntimeError(
            "floor_faces 模式需要楼板 MESH（每房一块较好）。尝试过: {}".format(tried)
        )

    mw = fo.matrix_world
    bm = bmesh.new()
    bm.from_mesh(fo.data)
    bm.faces.ensure_lookup_table()

    xy_pts: list[tuple[float, float]] = []
    for f in bm.faces:
        c = mw @ f.calc_center_median()
        xy_pts.append((float(c.x), float(c.y)))
    bm.free()

    if not xy_pts:
        raise RuntimeError(f"楼板网格 {fo.name!r} 无面可用")

    # 从上到下（较大 Y）、再从西到东，便于序号与户型大致一致
    xy_pts.sort(key=lambda p: (-p[1], p[0]))
    anchors: dict[str, tuple[float, float]] = {}
    names_ordered: list[str] = []
    for i, (sx, sy) in enumerate(xy_pts):
        key = "Room_%02d" % (i + 1)
        anchors[key] = (sx, sy)
        names_ordered.append(key)
    return anchors, names_ordered, fo.name


def resolve_anchors_and_targets(bpy):
    """返回 (anchors dict, ordered target keys list, banner str)。"""
    mode = ANCHOR_MODE_USER.strip().lower()
    labs = _collect_labels(bpy)

    if mode == "auto":
        use_labels = len(labs) > 0
    elif mode == "labels":
        use_labels = True
    elif mode == "floor_faces":
        use_labels = False
    else:
        raise ValueError(
            "未知 ANCHOR_MODE_USER=%r，请设为 auto / labels / floor_faces" % (ANCHOR_MODE_USER,)
        )

    if use_labels:
        if not labs:
            raise RuntimeError(f"模式下需要前缀 {LABEL_NAME_PREFIX!r} 的标签物体，当前未发现")
        anchors: dict[str, tuple[float, float]] = {}
        for ob in labs:
            anchors[ob.name] = _label_anchor_xy_world(bpy, ob)
        names_ordered = sorted(anchors.keys(), key=lambda x: x)
        return anchors, names_ordered, "labels:%d" % len(names_ordered)

    anchors_f, names_ordered, fnm = anchors_from_floor_face_centroids()
    return anchors_f, names_ordered, "floor_faces:%d|%s" % (len(names_ordered), fnm)

def _nearest_label_name(x: float, y: float, anchors: dict[str, tuple[float, float]]) -> str:
    best = None
    best_d = 1e30
    for nm, (lx, ly) in anchors.items():
        if DISTANCE_METRIC == "euclidean":
            d = (x - lx) ** 2 + (y - ly) ** 2
        elif DISTANCE_METRIC == "manhattan":
            d = abs(x - lx) + abs(y - ly)
        else:
            raise ValueError(f"未知 DISTANCE_METRIC: {DISTANCE_METRIC!r}")
        if d < best_d:
            best_d = d
            best = nm
    return best


def _sanitize_suffix(name: str) -> str:
    if name.startswith(LABEL_NAME_PREFIX):
        name = name[len(LABEL_NAME_PREFIX) :]
    safe = re.sub("[^0-9A-Za-z\u4e00-\u9fff_\-]", "_", name)
    return safe or "Room"


def _ensure_collection(bpy, name: str):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def _smooth_face_labels(labels: list[str], neighbors: list[set[int]], iters: int) -> list[str]:
    """邻面多数表决；平局时倾向保持当前标签，减轻隔墙抖动。"""
    if iters <= 0:
        return labels
    cur = list(labels)
    for _ in range(iters):
        nxt: list[str] = []
        for i, lab in enumerate(cur):
            votes = [lab] + [cur[j] for j in neighbors[i]]
            cnt = Counter(votes)
            best_n = cnt.most_common(1)[0][1]
            cands = [k for k, v in cnt.items() if v == best_n]
            winner = lab if lab in cands else sorted(cands)[0]
            nxt.append(winner)
        cur = nxt
    return cur


def run():
    import bmesh
    import bpy

    wall = pick_wall_mesh()
    if not wall:
        tried = ", ".join(repr(n) for n in WALL_OBJECT_CANDIDATES)
        raise RuntimeError(
            "未找到可拆分的墙 MESH。已尝试物体名: {}。"
            " 若你从连贯户型来，请先跑 blender_room_coherent_floor 并得到 Walls_UnifiedSingleLayer。".format(
                tried
            )
        )

    if SHOW_ORIGINAL_WALL_BEFORE_SPLIT:
        wall.hide_viewport = False
        wall.hide_render = False

    if REPLACE_OUTPUT_OBJECTS:
        coll_ex = bpy.data.collections.get(OUTPUT_COLLECTION_NAME)
        if coll_ex:
            for ob_prev in list(coll_ex.objects):
                if ob_prev.name.startswith(CLEAR_WALL_ROOM_OBJECTS_BY_PREFIX):
                    bpy.data.objects.remove(ob_prev, do_unlink=True)
        else:
            for ob_prev in list(bpy.data.objects):
                if ob_prev.name.startswith(CLEAR_WALL_ROOM_OBJECTS_BY_PREFIX):
                    bpy.data.objects.remove(ob_prev, do_unlink=True)

    fcm = FACE_CLASSIFY_MODE.strip().lower()
    ordered_rects: list[tuple[float, float, float, float]] | None = None

    if fcm == "axis_rectangles" and ROOM_RECTS_SYNC:
        anchors, labels_order, ordered_rects, anch_src = anchors_from_synced_room_rects()
    else:
        if fcm == "axis_rectangles" and not ROOM_RECTS_SYNC:
            print(
                "[split_walls] axis_rectangles 但 ROOM_RECTS_SYNC 为空，改为 voronoi+锚点拆分",
            )
        anchors, labels_order, anch_src = resolve_anchors_and_targets(bpy)

    mw = wall.matrix_world

    def classify_face(f) -> str:
        c = f.calc_center_median()
        w = mw @ c
        if ordered_rects is not None:
            return classify_xy_axis_rectangles(
                float(w.x),
                float(w.y),
                labels_order,
                ordered_rects,
            )
        return _nearest_label_name(w.x, w.y, anchors)

    # 三角化 → 初次归类 →（可选）邻面平滑。
    smo = SMOOTH_ITERATIONS
    if ordered_rects is not None:
        if smo > 0:
            print(
                "[split_walls] axis_rectangles 下邻面平滑易弄弯竖直分界，已忽略 SMOOTH_ITERATIONS=%d"
                % smo,
            )
        smo = 0
    # 仅在为邻接平滑建树时需要三角化网格；平滑关闭时务必保留原体块面，
    # 否则同一墙面被对角线切成两三角形后可能被分到相邻两间房，从而产生斜缝线。
    use_triangulate = smo > 0

    bm0 = bmesh.new()
    bm0.from_mesh(wall.data)
    bm0.faces.ensure_lookup_table()
    if use_triangulate:
        bmesh.ops.triangulate(bm0, faces=bm0.faces)
    faces = list(bm0.faces)
    pos_face = {f: i for i, f in enumerate(faces)}
    neigh_sets: list[set[int]] = [set() for _ in range(len(faces))]
    for i, f in enumerate(faces):
        for e in f.edges:
            for lf in e.link_faces:
                if lf is not f:
                    j = pos_face.get(lf)
                    if j is not None:
                        neigh_sets[i].add(j)
    raw_labels = [classify_face(f) for f in faces]
    face_labels_ordered = _smooth_face_labels(raw_labels, neigh_sets, smo)
    bm0.free()

    print(
        f"[split_walls] classify={repr(FACE_CLASSIFY_MODE)} anchor={repr(ANCHOR_MODE_USER)}->{anch_src} "
        f"METRIC={DISTANCE_METRIC!r} SMOOTH_eff={smo} triangulate_mesh={use_triangulate}",
    )

    out_coll = _ensure_collection(bpy, OUTPUT_COLLECTION_NAME)

    created = 0
    for target in labels_order:
        bm2 = bmesh.new()
        bm2.from_mesh(wall.data)
        bm2.faces.ensure_lookup_table()
        if use_triangulate:
            bmesh.ops.triangulate(bm2, faces=bm2.faces)

        if len(bm2.faces) != len(face_labels_ordered):
            bm2.free()
            raise RuntimeError(
                "bmesh 当面数不一致；两处「是否三角化(use_triangulate)」必须一致。"
            )

        to_del = [
            f
            for f, lbl in zip(bm2.faces, face_labels_ordered)
            if lbl != target
        ]
        if to_del:
            bmesh.ops.delete(bm2, geom=to_del, context="FACES")

        if not bm2.faces:
            bm2.free()
            print(f"跳过（无面归属）: {target}")
            continue

        me = bpy.data.meshes.new(f"mesh_{_sanitize_suffix(target)}")
        bm2.to_mesh(me)
        bm2.free()
        sn = _sanitize_suffix(target)
        if sn.startswith("Room_"):
            new_name = "Walls_%s" % sn
        else:
            new_name = "Walls_Room_%s" % sn
        new_ob = bpy.data.objects.new(new_name, me)
        new_ob.matrix_world = wall.matrix_world.copy()
        out_coll.objects.link(new_ob)
        created += 1
        print(f"已建: {new_ob.name} 面数={len(me.polygons)}")

    if HIDE_ORIGINAL_WALL:
        wall.hide_viewport = True
        wall.hide_render = True
        print(f"已隐藏原物体: {wall.name}")

    print(
        "完成：拆分墙 →",
        created,
        "个物体 → 集合",
        OUTPUT_COLLECTION_NAME,
    )


if __name__ == "__main__":
    run()
