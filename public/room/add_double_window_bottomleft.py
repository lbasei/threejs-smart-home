"""
在已含 Huxing_Walls / Huxing_WindowMarkers 的 .blend 中，在「左下角」窗洞处
添加双扇平开窗（外框 + 中梃 + 左右扇），与 Z-up 户型一致。

用法（Blender 命令行，非 MCP 时）:
  blender -b fangjian.blend -P add_double_window_bottomleft.py

在 Cursor Blender MCP 中: 将本文件内容复制到 execute_blender_code，或:
  exec(open(r"...\\add_double_window_bottomleft.py").read())
  若 .blend 里已合并过墙与标记、不再有 Huxing_WindowMarkers，请调用 mcp_rebuild_then_window()
  （会先跑 rebuild_huxing_from_svg.py 再 mcp_run）。

环境变量:
  HUXING_BLEND — 输出文件名（相对本脚本所在 `public/room/`），默认 fangjian.blend。
  HUXING_BLEND_ABSOLUTE — **绝对路径**；MCP 与 Cursor 工作区不在同一盘符时，请设为本机仓库里的 .blend 全路径。

说明:
  - 窗洞平面位置优先用 SVG 中左下黄线窗框 + 墙体世界包围盒做线性映射（避免窗标记合并后「面岛」选错，窗跑到户型中心）。
  - 窗型材「深度」沿 X 还是 Y 由 **Huxing_Walls 在窗位附近的法线** 推断，不再用 SVG 黄框长宽比（避免墙走向与符号长边不一致时窗塌进墙里）。
  - 竖向尺寸仍尽量取窗标记网格上距该点最近的连通块包围盒。
  - mcp_run / main：加窗 → 墙与窗标记焊成 Huxing_Walls → 在洞口（**双扇各一扁盒**，中间留梃）删墙体面以**双洞镂空** → 保存。
  - **双层窗**：每扇内外各一层薄玻璃（中空间距），型材仍为外框 + 中梃 + 左右扇框。
  - **减黑线**：由 `HuxingAntiSeam` 统一封装（墙+标记焊点、切口后再焊、窗网格沿墙厚微移）。
  - 窗物体使用 `Huxing_WindowPreview`（节点 Base Color + **Material.diffuse_color**），并 `show_in_front`、略增墙厚向偏移，减轻实体视口不读节点色、与墙 Z-fighting 只剩橙框的问题。
  - 每次 `save_huxing_blend()` 会写入 `fangjian_save_heartbeat.txt` 并在场景根下挂 `HuxingPipelineStamp` 空物体（含 UTC 时间），便于确认 MCP 已写盘；确认后可删空物体与 txt。
"""
import os
import re
import sys
import xml.etree.ElementTree as ET

import bpy
import bmesh
from mathutils import Matrix, Vector

try:
    _HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _HERE = r"e:\wangye\three-big-screen-model-manager\public\room"

_ROOT = os.path.dirname(os.path.dirname(_HERE))
SVG_PATH = os.path.join(_ROOT, "huxing_plan_only.svg")
TARGET = 14.0

# 供 save_huxing_blend 写入 heartbeat；由 cut_window_opening_in_walls 更新。
LAST_HUXING_CUT_INFO = {"n_cut": 0, "cut_mode": "none", "cut_boxes_n": 0}


def blend_output_path():
    raw = (os.environ.get("HUXING_BLEND_ABSOLUTE") or "").strip()
    if raw:
        return os.path.normpath(os.path.abspath(os.path.expandvars(os.path.expanduser(raw))))
    name = os.environ.get("HUXING_BLEND", "fangjian.blend")
    return os.path.normpath(os.path.abspath(os.path.join(_HERE, name)))


def _ensure_pipeline_stamp_in_scene():
    """大纲里可见的空物体，证明本次脚本已跑完并即将/已经 save。"""
    from datetime import datetime, timezone

    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    name = "HuxingPipelineStamp"
    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)
    emp = bpy.data.objects.new(name, None)
    emp.empty_display_type = "SPHERE"
    emp.empty_display_size = 0.22
    emp.location = (0.0, 0.0, 2.95)
    emp.show_in_front = True
    emp["pipeline_save_utc"] = ts
    emp["huxing_script"] = "add_double_window_bottomleft"
    bpy.context.scene.collection.objects.link(emp)


def _write_pipeline_heartbeat(blend_path, meta=None):
    """与 .blend 同目录的纯文本，Cursor / 资源管理器里一眼能看出刚被覆盖。"""
    from datetime import datetime, timezone

    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    hb = os.path.join(os.path.dirname(os.path.abspath(blend_path)), "fangjian_save_heartbeat.txt")
    try:
        st = os.stat(blend_path)
        with open(hb, "w", encoding="utf-8") as f:
            f.write(f"{ts}\npath={blend_path}\nsize_bytes={st.st_size}\nmtime_unix={st.st_mtime}\n")
            if meta:
                for k in sorted(meta.keys()):
                    f.write(f"{k}={meta[k]}\n")
    except OSError as e:
        print(f"[huxing] heartbeat write failed: {e}")


def save_huxing_blend(meta=None):
    path = blend_output_path()
    d = os.path.dirname(path)
    if d:
        os.makedirs(d, exist_ok=True)
    _ensure_pipeline_stamp_in_scene()
    bpy.ops.wm.save_mainfile(filepath=path)
    _write_pipeline_heartbeat(path, meta=meta)
    return path


class HuxingAntiSeam:
    """
    减轻「墙—窗线—洞口—独立窗物体」处的接缝黑线 / Z-fighting（纯 bmesh，无 bpy.ops.boolean）。

    - merge_dist：墙与 Huxing_WindowMarkers 合并时的 remove_doubles 距离（米）。
    - post_cut_weld_dist：洞口挖穿后对 Huxing_Walls 再焊一轮的距离。
    - window_depth_offset_m：窗整体沿墙厚方向平移，使与洞口切面略错开。
    """

    __slots__ = ("merge_dist", "post_cut_weld_dist", "window_depth_offset_m")

    def __init__(self, merge_dist=0.0018, post_cut_weld_dist=0.0025, window_depth_offset_m=0.005):
        self.merge_dist = float(merge_dist)
        self.post_cut_weld_dist = float(post_cut_weld_dist)
        self.window_depth_offset_m = float(window_depth_offset_m)

    def merge_walls_and_markers(self) -> bool:
        walls = bpy.data.objects.get("Huxing_Walls")
        markers = bpy.data.objects.get("Huxing_WindowMarkers")
        if not walls or not markers or walls.type != "MESH" or markers.type != "MESH":
            return False
        bm = bmesh.new()
        _append_object_to_bmesh_world(bm, walls)
        _append_object_to_bmesh_world(bm, markers)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=self.merge_dist)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me_new = bpy.data.meshes.new(walls.name + "Merged")
        bm.to_mesh(me_new)
        bm.free()
        old_me = walls.data
        walls.data = me_new
        walls.matrix_world = Matrix.Identity(4)
        if old_me.users == 0:
            bpy.data.meshes.remove(old_me, do_unlink=True)
        bpy.data.objects.remove(markers, do_unlink=True)
        return True

    def weld_wall_mesh_inplace(self, walls_ob, dist=None) -> None:
        """对已合并/开洞后的 Huxing_Walls 网格做焊点与法线刷新（顶点为世界坐标时 matrix 应为单位）。"""
        if walls_ob.type != "MESH":
            return
        d = float(self.post_cut_weld_dist if dist is None else dist)
        bm = bmesh.new()
        bm.from_mesh(walls_ob.data)
        bm.transform(walls_ob.matrix_world.copy())
        if d > 1e-9:
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=d)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(walls_ob.data)
        bm.free()
        walls_ob.matrix_world = Matrix.Identity(4)

    def apply_window_bmesh_depth_offset(self, bmw, along_x: bool) -> None:
        o = self.window_depth_offset_m
        if along_x:
            _bm_translate_all(bmw, Vector((0.0, o, 0.0)))
        else:
            _bm_translate_all(bmw, Vector((o, 0.0, 0.0)))


DEFAULT_ANTI_SEAM = HuxingAntiSeam(window_depth_offset_m=0.022)


def _ln(tag):
    return tag.split("}")[-1] if "}" in tag else tag


def _parse_points(attr):
    if not attr:
        return []
    pairs = re.findall(r"([-+]?\d*\.?\d+)\s*,\s*([-+]?\d*\.?\d+)", attr)
    return [(float(a), float(b)) for a, b in pairs]


def _stroke_kind(stroke):
    s = (stroke or "").replace(" ", "").lower()
    if "191,255,0" in s:
        return "marker"
    if "255,255,255" in s:
        return "wall"
    return None


def _svg_curve_bounds_wall_marker():
    """与 rebuild 一致：Z_UP 下顶点为 (x, -y)，统计全部墙+窗线点包围盒。"""
    if not os.path.isfile(SVG_PATH):
        return None
    root = ET.parse(SVG_PATH).getroot()
    mn = Vector((1e30, 1e30))
    mx = Vector((-1e30, -1e30))
    for g in root.iter():
        if _ln(g.tag) != "g":
            continue
        sk = _stroke_kind(g.get("stroke"))
        if sk not in ("wall", "marker"):
            continue
        for child in list(g):
            if _ln(child.tag) != "polyline":
                continue
            for x, y in _parse_points(child.get("points")):
                xf, yf = x, -y
                mn.x = min(mn.x, xf)
                mn.y = min(mn.y, yf)
                mx.x = max(mx.x, xf)
                mx.y = max(mx.y, yf)
    if mn.x > mx.x - 1e-6:
        return None
    return mn, mx


def _svg_bottom_left_window_curve():
    """
    huxing_plan_only.svg 左下角黄线窗框（约 311.8–430.655 × 609.854–619.185），
    返回曲线空间中心 (cx, cy) 与平面尺寸 (w, d)。
    """
    cx = (311.8 + 430.655) * 0.5
    cy_svg = (609.854 + 619.185) * 0.5
    cy = -cy_svg
    w = 430.655 - 311.8
    d = 619.185 - 609.854
    return cx, cy, w, d


def _walls_world_xy_bounds(walls):
    bb = [walls.matrix_world @ Vector(corner) for corner in walls.bound_box]
    xs = [v.x for v in bb]
    ys = [v.y for v in bb]
    return Vector((min(xs), min(ys))), Vector((max(xs), max(ys)))


def _curve_xy_to_world_xy(px, py, wmn, wmx, cmn, cmx):
    """将曲线平面 (px,py) 线性映射到墙体世界 XY（与 rebuild 均匀缩放 + 居中近似一致）。"""
    u = (px - cmn.x) / max(cmx.x - cmn.x, 1e-8)
    v = (py - cmn.y) / max(cmx.y - cmn.y, 1e-8)
    return wmn.x + u * (wmx.x - wmn.x), wmn.y + v * (wmx.y - wmn.y)


def _nearest_island_z_metrics(markers, wx, wy):
    """在窗标记世界网格上找 XY 距 (wx,wy) 最近的连通岛，返回 (mn, mx, dx, dy, dz) 或 None。"""
    bm = _bmesh_from_object_world(markers)
    islands = _face_islands(bm)
    best = None
    best_d = 1e30
    for isl in islands:
        mn, mx = _island_bounds(isl)
        if mx.x - mn.x < 1e-6 or mx.y - mn.y < 1e-6:
            continue
        c = (mn + mx) * 0.5
        d2 = (c.x - wx) ** 2 + (c.y - wy) ** 2
        if d2 < best_d:
            best_d = d2
            best = (mn, mx)
    bm.free()
    if best is None:
        return None
    mn, mx = best
    dx = mx.x - mn.x
    dy = mx.y - mn.y
    dz = mx.z - mn.z
    return mn, mx, dx, dy, dz


def _face_islands(bm):
    visited = set()
    islands = []
    for face in bm.faces:
        if face in visited:
            continue
        stack = [face]
        island = []
        visited.add(face)
        while stack:
            f = stack.pop()
            island.append(f)
            for e in f.edges:
                for lf in e.link_faces:
                    if lf not in visited:
                        visited.add(lf)
                        stack.append(lf)
        islands.append(island)
    return islands


def _island_bounds(faces):
    mn = Vector((1e30, 1e30, 1e30))
    mx = Vector((-1e30, -1e30, -1e30))
    for f in faces:
        for v in f.verts:
            p = v.co
            mn.x = min(mn.x, p.x)
            mn.y = min(mn.y, p.y)
            mn.z = min(mn.z, p.z)
            mx.x = max(mx.x, p.x)
            mx.y = max(mx.y, p.y)
            mx.z = max(mx.z, p.z)
    return mn, mx


def _bm_append_box(bm, center, size):
    """在世界坐标向 bm 追加轴对齐长方体。center=中心，size=全长宽高。"""
    sx, sy, sz = max(size.x, 1e-6), max(size.y, 1e-6), max(size.z, 1e-6)
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    cx, cy, cz = center.x, center.y, center.z
    corners = (
        Vector((cx - hx, cy - hy, cz - hz)),
        Vector((cx + hx, cy - hy, cz - hz)),
        Vector((cx + hx, cy + hy, cz - hz)),
        Vector((cx - hx, cy + hy, cz - hz)),
        Vector((cx - hx, cy - hy, cz + hz)),
        Vector((cx + hx, cy - hy, cz + hz)),
        Vector((cx + hx, cy + hy, cz + hz)),
        Vector((cx - hx, cy + hy, cz + hz)),
    )
    vs = [bm.verts.new(v) for v in corners]
    bm.verts.ensure_lookup_table()
    for fi in (
        (0, 1, 2, 3),
        (7, 6, 5, 4),
        (0, 4, 5, 1),
        (1, 5, 6, 2),
        (2, 6, 7, 3),
        (3, 7, 4, 0),
    ):
        try:
            bm.faces.new([vs[i] for i in fi])
        except ValueError:
            pass


def _bm_append_rect_frame(bm, cx, cy, cz, total_w, total_h, depth, bar_t):
    """立面矩形框条：总宽 total_w、总高 total_h、厚度 depth（沿 Y），中心 (cx,cy,cz)，框条宽 bar_t。"""
    bar_t = max(bar_t, 0.008)
    tw, th = max(total_w, 1e-4), max(total_h, 1e-4)
    ih = max(th - 2.0 * bar_t, 1e-4)
    iw_inner = max(tw - 2.0 * bar_t, 1e-4)
    _bm_append_box(bm, Vector((cx, cy, cz + th * 0.5 - bar_t * 0.5)), Vector((tw, depth, bar_t)))
    _bm_append_box(bm, Vector((cx, cy, cz - th * 0.5 + bar_t * 0.5)), Vector((tw, depth, bar_t)))
    _bm_append_box(bm, Vector((cx - tw * 0.5 + bar_t * 0.5, cy, cz)), Vector((bar_t, depth, th - 2.0 * bar_t)))
    _bm_append_box(bm, Vector((cx + tw * 0.5 - bar_t * 0.5, cy, cz)), Vector((bar_t, depth, th - 2.0 * bar_t)))


def _bm_append_rect_frame_y(bm, cx, cy, cz, total_w, total_h, depth, bar_t):
    """长边沿 Y 时的框条：depth 沿 X。"""
    bar_t = max(bar_t, 0.008)
    tw, th = max(total_w, 1e-4), max(total_h, 1e-4)
    _bm_append_box(bm, Vector((cx, cy, cz + th * 0.5 - bar_t * 0.5)), Vector((depth, tw, bar_t)))
    _bm_append_box(bm, Vector((cx, cy, cz - th * 0.5 + bar_t * 0.5)), Vector((depth, tw, bar_t)))
    _bm_append_box(bm, Vector((cx, cy - tw * 0.5 + bar_t * 0.5, cz)), Vector((depth, bar_t, th - 2.0 * bar_t)))
    _bm_append_box(bm, Vector((cx, cy + tw * 0.5 - bar_t * 0.5, cz)), Vector((depth, bar_t, th - 2.0 * bar_t)))


def _face_aabb(f):
    mn = Vector((1e30, 1e30, 1e30))
    mx = Vector((-1e30, -1e30, -1e30))
    for v in f.verts:
        p = v.co
        mn.x = min(mn.x, p.x)
        mn.y = min(mn.y, p.y)
        mn.z = min(mn.z, p.z)
        mx.x = max(mx.x, p.x)
        mx.y = max(mx.y, p.y)
        mx.z = max(mx.z, p.z)
    return mn, mx


def _aabb_hit(mn, mx, bmn, bmx):
    return not (mx.x < bmn.x or mn.x > bmx.x or mx.y < bmn.y or mn.y > bmx.y or mx.z < bmn.z or mn.z > bmx.z)


def _face_intersects_cut_box(f, bmn, bmx):
    for v in f.verts:
        p = v.co
        if bmn.x <= p.x <= bmx.x and bmn.y <= p.y <= bmx.y and bmn.z <= p.z <= bmx.z:
            return True
    fmn, fmx = _face_aabb(f)
    return _aabb_hit(fmn, fmx, bmn, bmx)


def _face_intersects_any_boxes(f, boxes):
    for bmn, bmx in boxes:
        if _face_intersects_cut_box(f, bmn, bmx):
            return True
    return False


def _wall_opening_half_through(plan_d):
    return max(0.11, min(0.22, float(plan_d) * 1.05 + 0.05))


def cut_window_opening_in_walls(walls, spec, anti=None):
    """
    在已合并的 Huxing_Walls 世界网格上，删除与洞口 AABB **相交** 的面。
    spec: cx, cy, z0, z1, plan_w, plan_d, along_x。
    若含 **cut_boxes**（两扇各一个扁盒），则墙面上镂空为**双洞口**（中间留墙梃），形成双扇窗洞效果；
    否则回退为整窗宽单盒（兼容旧 spec）。
    anti: HuxingAntiSeam，用于切口后再焊点；默认 DEFAULT_ANTI_SEAM。
    """
    anti = anti or DEFAULT_ANTI_SEAM
    if walls.type != "MESH" or not spec:
        LAST_HUXING_CUT_INFO.update({"n_cut": 0, "cut_mode": "skipped", "cut_boxes_n": 0})
        return 0
    used_double_opening = False
    cx = float(spec["cx"])
    cy = float(spec["cy"])
    z0 = float(spec["z0"])
    z1 = float(spec["z1"])
    plan_w = float(spec["plan_w"])
    plan_d = float(spec.get("plan_d", 0.14))
    along_open = bool(spec.get("along_x", True))
    zb = min(z0, z1) - 0.08
    zt = max(z0, z1) + 0.08
    half_through = _wall_opening_half_through(plan_d)

    bm = bmesh.new()
    bm.from_mesh(walls.data)
    bm.transform(walls.matrix_world.copy())

    raw = spec.get("cut_boxes")
    if raw and isinstance(raw, (list, tuple)) and len(raw) >= 2:
        boxes = []
        for item in raw:
            if not isinstance(item, (list, tuple)) or len(item) != 2:
                continue
            mn, mx = item
            boxes.append((Vector(mn), Vector(mx)))
        if len(boxes) >= 2:
            to_del = [f for f in bm.faces if _face_intersects_any_boxes(f, boxes)]
            used_double_opening = True
        else:
            raw = None
    if not raw or not isinstance(raw, (list, tuple)) or len(raw) < 2:
        half_open = plan_w * 0.5 + 0.03
        if along_open:
            bmn = Vector((cx - half_open, cy - half_through, zb))
            bmx = Vector((cx + half_open, cy + half_through, zt))
        else:
            bmn = Vector((cx - half_through, cy - half_open, zb))
            bmx = Vector((cx + half_through, cy + half_open, zt))
        to_del = [f for f in bm.faces if _face_intersects_cut_box(f, bmn, bmx)]

    n_cut = len(to_del)
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="FACES")
    bm.to_mesh(walls.data)
    bm.free()
    walls.matrix_world = Matrix.Identity(4)
    # 双洞时条墙较窄，post_cut 焊点过大易把两洞之间的梃焊没，视觉上又变回单洞。
    if used_double_opening:
        anti.weld_wall_mesh_inplace(walls, dist=0.00035)
    else:
        anti.weld_wall_mesh_inplace(walls)
    LAST_HUXING_CUT_INFO.update(
        {
            "n_cut": n_cut,
            "cut_mode": "double_boxes" if used_double_opening else "legacy_single",
            "cut_boxes_n": len(spec.get("cut_boxes") or []),
        }
    )
    return n_cut


def _bmesh_from_object_world(ob):
    """将物体网格顶点变换到世界坐标（仅一次 matrix_world），避免 new_from_object + transform 双重变换。"""
    dg = bpy.context.evaluated_depsgraph_get()
    eval_ob = ob.evaluated_get(dg)
    mw = eval_ob.matrix_world
    if ob.type == "MESH":
        me = ob.data
        bm = bmesh.new()
        idm = {}
        for v in me.vertices:
            idm[v.index] = bm.verts.new(mw @ v.co)
        bm.verts.ensure_lookup_table()
        for p in me.polygons:
            try:
                bm.faces.new([idm[i] for i in p.vertices])
            except ValueError:
                pass
        return bm
    if ob.type == "CURVE":
        me_tmp = ob.to_mesh(depsgraph=dg)
        try:
            bm = bmesh.new()
            idm = {}
            for v in me_tmp.vertices:
                idm[v.index] = bm.verts.new(mw @ v.co)
            bm.verts.ensure_lookup_table()
            for p in me_tmp.polygons:
                try:
                    bm.faces.new([idm[i] for i in p.vertices])
                except ValueError:
                    pass
            return bm
        finally:
            ob.to_mesh_clear()
    raise RuntimeError(f"不支持的物体类型: {ob.type}")


def _infer_depth_along_world_y(walls, wx, wy, z_probe):
    """
    用窗位附近墙面法线推断墙厚主要沿世界 X 还是 Y（不再用 SVG 黄框 sw>=sd 代替墙走向）。

    返回 True：墙厚主要在 Y，型材「深度」应沿 Y（`_bm_append_rect_frame` / `along_x` 分支）。
    返回 False：墙厚主要在 X，应走 `_bm_append_rect_frame_y`。
    若误用 SVG 长边而墙走向垂直，窗体会落在墙平面内，视口里像没有双扇实体。
    """
    if walls.type != "MESH":
        return True
    bm = _bmesh_from_object_world(walls)
    if not bm.faces:
        bm.free()
        return True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    target = Vector((wx, wy, z_probe))
    best_n = None
    best_d = 1e30
    for f in bm.faces:
        n = f.normal
        if abs(n.z) > 0.5:
            continue
        co = f.calc_center_median()
        d = (co.x - target.x) ** 2 + (co.y - target.y) ** 2 + (co.z - target.z) ** 2 * 0.2
        if d < best_d:
            best_d = d
            best_n = n
    bm.free()
    if best_n is None:
        return True
    return abs(best_n.y) >= abs(best_n.x)


def _refine_wall_strip_center_xy(walls, wx, wy, along_x, plan_w, band=0.28):
    """
    在墙网格上把 (wx,wy) 沿墙长方向收束到附近墙带的中点，使窗落在该段墙的几何中间。
    along_x=True：在 |y-wy|<=band 内取 x，且 |x-wx|<=max(0.7, plan_w*2.2) 限制在窗附近局部墙段。
    """
    if walls.type != "MESH":
        return wx, wy
    cap = max(0.65, float(plan_w) * 2.2)
    bm = _bmesh_from_object_world(walls)
    pts = []
    for v in bm.verts:
        p = v.co
        if along_x:
            if abs(p.y - wy) <= band and abs(p.x - wx) <= cap:
                pts.append(p)
        else:
            if abs(p.x - wx) <= band and abs(p.y - wy) <= cap:
                pts.append(p)
    bm.free()
    if len(pts) < 12:
        return wx, wy
    if along_x:
        xs = [p.x for p in pts]
        return (min(xs) + max(xs)) * 0.5, wy
    ys = [p.y for p in pts]
    return wx, (min(ys) + max(ys)) * 0.5


def _append_object_to_bmesh_world(bm, ob):
    mw = ob.matrix_world
    if ob.type != "MESH":
        return
    idm = {}
    for v in ob.data.vertices:
        idm[v.index] = bm.verts.new(mw @ v.co)
    bm.verts.ensure_lookup_table()
    for p in ob.data.polygons:
        try:
            bm.faces.new([idm[i] for i in p.vertices])
        except ValueError:
            pass


def _bm_translate_all(bm, delta: Vector):
    for v in bm.verts:
        v.co += delta


def merge_huxing_walls_and_markers(dist=0.0018, anti=None):
    """
    将 Huxing_Walls 与 Huxing_WindowMarkers 焊成单一网格（封装自 HuxingAntiSeam.merge_walls_and_markers）。
    dist 仅当 anti 为 None 时用于构造临时 HuxingAntiSeam(merge_dist=dist)。
    """
    a = anti if anti is not None else HuxingAntiSeam(merge_dist=dist, post_cut_weld_dist=DEFAULT_ANTI_SEAM.post_cut_weld_dist, window_depth_offset_m=DEFAULT_ANTI_SEAM.window_depth_offset_m)
    return a.merge_walls_and_markers()


def _assign_window_preview_material(win):
    """
    为窗指定略偏冷灰蓝的预览材质。
    墙与窗默认均为白/无材质时，实体着色下窗几何会与墙融在一起，只能看到选中时的橙色轮廓。
    """
    name = "Huxing_WindowPreview"
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = None
        for n in nt.nodes:
            if n.type == "BSDF_PRINCIPLED":
                bsdf = n
                break
        if bsdf is None:
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            out = nt.nodes.get("Material Output")
            if out is None:
                out = nt.nodes.new("ShaderNodeOutputMaterial")
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        bsdf.inputs["Base Color"].default_value = (0.58, 0.68, 0.86, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.45
        if "Specular" in bsdf.inputs:
            bsdf.inputs["Specular"].default_value = 0.28
    # 实体着色常读 Material.diffuse_color，不一定会用节点里的 Base Color；不设则默认灰≈白墙且易 Z-fight 看不见。
    mat.diffuse_color = (0.42, 0.62, 0.92, 1.0)
    win.data.materials.clear()
    win.data.materials.append(mat)


def _link_window_object_to_scene(win, walls):
    """链入墙所在集合并保证出现在场景根集合，避免视图层关掉子集合时窗完全不可见。"""
    win.hide_viewport = False
    win.hide_render = False
    root = bpy.context.scene.collection
    if walls.users_collection:
        for col in walls.users_collection:
            if win.name not in col.objects:
                col.objects.link(win)
    if win.name not in root.objects:
        root.objects.link(win)
    try:
        bpy.ops.object.select_all(action="DESELECT")
        win.select_set(True)
        bpy.context.view_layer.objects.active = win
    except Exception:
        pass


def add_double_window(anti=None):
    markers = bpy.data.objects.get("Huxing_WindowMarkers")
    walls = bpy.data.objects.get("Huxing_Walls")
    if not markers:
        raise RuntimeError("需要对象 Huxing_WindowMarkers")
    if not walls:
        raise RuntimeError("需要对象 Huxing_Walls")
    if markers.type not in ("MESH", "CURVE"):
        raise RuntimeError(f"Huxing_WindowMarkers 类型不支持: {markers.type}")

    old = bpy.data.objects.get("Window_Double_BottomLeft")
    if old:
        bpy.data.objects.remove(old, do_unlink=True)

    cb = _svg_curve_bounds_wall_marker()
    if cb is None:
        raise RuntimeError(f"无法解析 SVG 包围盒: {SVG_PATH}")
    cmn, cmx = cb
    wmn, wmx = _walls_world_xy_bounds(walls)
    scx, scy, sw, sd = _svg_bottom_left_window_curve()
    wx, wy = _curve_xy_to_world_xy(scx, scy, wmn, wmx, cmn, cmx)

    pln_c = max(cmx.x - cmn.x, cmx.y - cmn.y, 1e-8)
    su = TARGET / pln_c
    raw_w = max(sw, sd) * su
    raw_d = min(sw, sd) * su
    # SVG 黄线常为「线框外轮廓」，与 su 换算后仍可能偏宽；无可靠 mesh 岛时用常见窗宽上限
    plan_w_svg = min(max(raw_w, 0.28), 0.42)
    plan_d_svg = min(max(raw_d, 0.05), 0.22)

    met = _nearest_island_z_metrics(markers, wx, wy)
    if met is not None:
        mn, mx, dx, dy, dz = met
    else:
        mn = Vector((wx, wy, 0.0))
        mx = Vector((wx, wy, 2.8))
        dx, dy, dz = 0.12, 0.12, 2.8

    # 若最近连通块在洞口附近且尺寸合理，优先用 mesh（更接近真实净宽）；否则用 SVG 节流值
    iw, ih = max(dx, dy), min(dx, dy)
    icx, icy = (mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5
    dist_xy = ((icx - wx) ** 2 + (icy - wy) ** 2) ** 0.5
    if dist_xy < 2.2 and 0.12 < iw < 2.5 and ih < 0.55:
        plan_w = min(max(iw, 0.24), 1.35)
        plan_d = min(max(ih, 0.04), 0.22)
    else:
        plan_w = plan_w_svg
        plan_d = plan_d_svg

    z_probe = (mn.z + mx.z) * 0.5
    along_x = _infer_depth_along_world_y(walls, wx, wy, z_probe)
    wx, wy = _refine_wall_strip_center_xy(walls, wx, wy, along_x, plan_w)
    c = Vector((wx, wy, (mn.z + mx.z) * 0.5))

    z0 = mn.z + 0.12
    win_h = min(1.65, max(0.9, dz * 0.52))
    zc = z0 + win_h * 0.5

    t = 0.042
    depth = max(0.16, plan_d * 1.0, 0.12)
    inner_h = max(0.25, win_h - 2.0 * t)
    mw = t * 1.2
    sh = max(0.06, (plan_w - 2.0 * t - mw) * 0.5)
    bt = t * 0.58
    gw = max(0.04, sh - 2.2 * bt)
    gh = max(0.12, inner_h - 2.2 * bt)
    glass_off = max(0.012, depth * 0.22)
    # 双层玻璃：两片薄片沿墙厚方向错开，中间可视空腔
    g_th = 0.007
    g_half = 0.019

    cx, cy = c.x, c.y
    z_top = z0 + win_h
    zb_cut = min(z0, z_top) - 0.08
    zt_cut = max(z0, z_top) + 0.08
    ht = _wall_opening_half_through(plan_d)
    sash_pad = 0.018
    half_sash = sh * 0.5 + sash_pad
    if along_x:
        cx_l = cx - 0.5 * mw - 0.5 * sh
        cx_r = cx + 0.5 * mw + 0.5 * sh
        cut_boxes = [
            ((cx_l - half_sash, cy - ht, zb_cut), (cx_l + half_sash, cy + ht, zt_cut)),
            ((cx_r - half_sash, cy - ht, zb_cut), (cx_r + half_sash, cy + ht, zt_cut)),
        ]
    else:
        cy_l = cy - 0.5 * mw - 0.5 * sh
        cy_r = cy + 0.5 * mw + 0.5 * sh
        cut_boxes = [
            ((cx - ht, cy_l - half_sash, zb_cut), (cx + ht, cy_l + half_sash, zt_cut)),
            ((cx - ht, cy_r - half_sash, zb_cut), (cx + ht, cy_r + half_sash, zt_cut)),
        ]

    bmw = bmesh.new()
    if along_x:
        _bm_append_rect_frame(bmw, cx, cy, zc, plan_w, win_h, depth, t)
        _bm_append_box(bmw, Vector((cx, cy, zc)), Vector((mw, depth, inner_h + t * 0.35)))
        _bm_append_rect_frame(bmw, cx_l, cy, zc, sh, inner_h, depth, bt)
        _bm_append_rect_frame(bmw, cx_r, cy, zc, sh, inner_h, depth, bt)
        gy0 = cy + glass_off
        for cxi in (cx_l, cx_r):
            _bm_append_box(bmw, Vector((cxi, gy0 - g_half, zc)), Vector((gw, g_th, gh)))
            _bm_append_box(bmw, Vector((cxi, gy0 + g_half, zc)), Vector((gw, g_th, gh)))
    else:
        _bm_append_rect_frame_y(bmw, cx, cy, zc, plan_w, win_h, depth, t)
        _bm_append_box(bmw, Vector((cx, cy, zc)), Vector((depth, mw, inner_h + t * 0.35)))
        _bm_append_rect_frame_y(bmw, cx, cy_l, zc, sh, inner_h, depth, bt)
        _bm_append_rect_frame_y(bmw, cx, cy_r, zc, sh, inner_h, depth, bt)
        gx0 = cx + glass_off
        for cyi in (cy_l, cy_r):
            _bm_append_box(bmw, Vector((gx0 - g_half, cyi, zc)), Vector((g_th, gw, gh)))
            _bm_append_box(bmw, Vector((gx0 + g_half, cyi, zc)), Vector((g_th, gw, gh)))

    (anti or DEFAULT_ANTI_SEAM).apply_window_bmesh_depth_offset(bmw, along_x)

    bmesh.ops.recalc_face_normals(bmw, faces=bmw.faces)
    me = bpy.data.meshes.new("Window_Double_BottomLeftMesh")
    bmw.to_mesh(me)
    bmw.free()
    if len(me.polygons) < 8:
        bpy.data.meshes.remove(me, do_unlink=True)
        raise RuntimeError(f"窗网格生成失败（面数={len(me.polygons)}），请检查 plan_w/plan_d")
    win = bpy.data.objects.new("Window_Double_BottomLeft", me)
    _link_window_object_to_scene(win, walls)
    _assign_window_preview_material(win)
    win.color = (0.42, 0.62, 0.92, 1.0)
    win.show_in_front = True
    win.display_type = "TEXTURED"
    spec = {
        "cx": float(cx),
        "cy": float(cy),
        "z0": float(z0),
        "z1": float(z0 + win_h),
        "plan_w": float(plan_w),
        "plan_d": float(plan_d),
        "along_x": bool(along_x),
        "cut_boxes": cut_boxes,
    }
    return win, c, plan_w, win_h, spec


def main():
    anti = DEFAULT_ANTI_SEAM
    win, c, w, h, spec = add_double_window(anti=anti)
    merge_huxing_walls_and_markers(anti=anti)
    walls = bpy.data.objects.get("Huxing_Walls")
    if walls and spec:
        cut_window_opening_in_walls(walls, spec, anti=anti)
    out = save_huxing_blend(meta=dict(LAST_HUXING_CUT_INFO))
    print(f"OK Window_Double_BottomLeft center=({c.x:.4f},{c.y:.4f}) plan_w={w:.4f} h={h:.4f} saved={out}")


def mcp_rebuild_then_window(blend_name="fangjian.blend"):
    """
    从 SVG 全量重建 Huxing_Walls / Huxing_WindowMarkers（会删除场景中除灯光外的物体），
    再执行 mcp_run（加窗、合并、开洞、保存）。
    用于已 merge 过、场景中已无窗标记网格的 .blend。
    """
    os.environ["HUXING_BLEND"] = str(blend_name)
    if not (os.environ.get("HUXING_BLEND_ABSOLUTE") or "").strip():
        os.environ["HUXING_BLEND_ABSOLUTE"] = os.path.normpath(
            os.path.abspath(os.path.join(_HERE, str(blend_name)))
        )
    rb_path = os.path.join(_HERE, "rebuild_huxing_from_svg.py")
    g = {"__builtins__": __builtins__, "__file__": rb_path, "__name__": "rebuild_huxing_from_svg"}
    exec(compile(open(rb_path, encoding="utf-8").read(), rb_path, "exec"), g)
    return mcp_run()


def mcp_run():
    """供 Blender MCP 的 execute_blender_code 调用（不依赖 __main__）。"""
    if not bpy.data.objects.get("Huxing_WindowMarkers"):
        raise RuntimeError(
            "缺少 Huxing_WindowMarkers（可能已合并过墙与标记）。"
            "请在 exec 本脚本后调用 mcp_rebuild_then_window()，或先单独运行 rebuild_huxing_from_svg.py。"
        )
    anti = DEFAULT_ANTI_SEAM
    _win, c, w, h, spec = add_double_window(anti=anti)
    merged = merge_huxing_walls_and_markers(anti=anti)
    walls = bpy.data.objects.get("Huxing_Walls")
    ncut = 0
    if walls and spec:
        ncut = cut_window_opening_in_walls(walls, spec, anti=anti)
    meta = dict(LAST_HUXING_CUT_INFO)
    meta["merged_walls_markers"] = bool(merged)
    out = save_huxing_blend(meta=meta)
    tail = " merged_walls+markers" if merged else ""
    tail += f" cut_faces={ncut} cut_mode={meta.get('cut_mode','?')}"
    return (
        f"OK Window_Double_BottomLeft center=({c.x:.4f},{c.y:.4f}) plan_w={w:.4f} h={h:.4f}{tail} saved={out} "
        f"witness={os.path.join(os.path.dirname(out), 'fangjian_save_heartbeat.txt')}"
    )


if __name__ == "__main__":
    main()
