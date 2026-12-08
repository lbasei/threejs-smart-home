"""
在 fangjian.blend 中，将挂机挂在 **左下主区域西墙内侧**（户型图左侧、与左下窗同一带：
SVG 约 x=298.625–442.402、y=551–619），俯视与截图黑圈一致；**不要**再贴右下 / 680 外缘。

尺寸：用 **Huxing_Walls 网格世界包围盒最大边** 与整户 XY 跨度综合取参考，保证与当前 .blend 比例一致。

说明：文件名仍为 add_aircon_bottom_right_room.py，便于既有 MCP 路径；逻辑已改为左下西墙。

封装:
  - 集合 `Huxing_AC_PackBottomLeftWall`
  - 根空物体 `Huxing_AC_BL_Root`
  - 机体 **`Huxing_AC_BL_Body`** 网格内合并 **前下 1/4 圆柱**（与倒角后底面前缘对齐，无单独 UnderQuarter 物体）
  - 类 `HuxingAirconIndoorPack`

用法:
  blender -b public/room/fangjian.blend -P add_aircon_bottom_right_room.py
  MCP: exec(...) 后 mcp_run()

环境变量: HUXING_BLEND / HUXING_BLEND_ABSOLUTE（同 add_double_window_bottomleft）

挂机 **局部坐标**（与 `compute_ac_matrix_world` 列向量一致：根物体局部 X/Y/Z 再乘 `matrix_world`）:
  - **+X**：机身宽度（沿墙条带方向）
  - **+Y**：机身厚度方向之一；**出风口**在 **y 偏小** 一侧：`build_scene_objects` 里 `y0 = -depth/2 + 0.028`，即 **前立面 ≈ y = -depth/2**
  - **+Z**：向上；底面 **z = -height/2**

  前下圆弧（接水盘示意）铰接在 **底面前棱**：直线 **y = -d/2, z = -h/2, x∈[-w/2,w/2]**，向 **y 更负、z 更负** 一侧鼓出（房间外、向下）。若你手里的模型前墙在 **+Y**，设环境变量 **`HUXING_AC_QUARTER_FRONT_Y=1`**（默认 **-1** 表示前墙在 -Y）。

可选微调（箭头贴墙）:
  HUXING_AC_ARROW_WORLD — 世界空间箭头方向，逗号分隔，默认 `1,0,0`（**+X**；若反了可改为 `-1,0,0`）
  HUXING_AC_ARROW_METERS — 沿该方向平移米数，默认 `5.0`（在原先约 3m 基础上再约 +2m）
  HUXING_AC_PULL_ALONG_NORMAL — 再沿 **-y_dir**（贴向墙内面）收米数，默认 `0.30`
  HUXING_AC_FINE_DX / HUXING_AC_FINE_DY — 最后世界 XY 微调（米），默认 `0.62` / `0`（与上一版符号相反，仍约 0.5m 量级）
"""
from __future__ import annotations

import importlib.util
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

try:
    _HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _HERE = r"e:\wangye\three-big-screen-model-manager\public\room"

_COL = "Huxing_AC_PackBottomLeftWall"
_ROOT = "Huxing_AC_BL_Root"
_BODY = "Huxing_AC_BL_Body"
_QUARTER = "Huxing_AC_BL_UnderQuarter"
_AIR_PREFIX = "Huxing_AC_BL_Air_"
# 历史右下脚本遗留名，清理时一并删除
_LEGACY_COL = "Huxing_AC_PackBottomRight"
_LEGACY_PREFIX = "Huxing_AC_BR_"


def _quarter_front_y_sign() -> float:
    """
    前立面在局部 -Y 侧为 -1（与出风口 y0 一致）；若前立面在建模上为 +Y 侧则设为 1。
    环境变量 HUXING_AC_QUARTER_FRONT_Y：任意 <0 视为 -1，>0 视为 +1。
    """
    raw = (os.environ.get("HUXING_AC_QUARTER_FRONT_Y") or "-1").strip().lower()
    try:
        v = float(raw.split(",")[0])
    except ValueError:
        v = -1.0
    return -1.0 if v < 0.0 else 1.0


def _bm_reuse_vert_near(bm: bmesh.types.BMesh, co: Vector, eps: float):
    """若已有顶点与 co 距离 ≤ eps 则复用，否则新建；用于底面前棱与机身焊成单岛。"""
    for v in bm.verts:
        if (v.co - co).length <= eps:
            return v
    return bm.verts.new(co)


def _load_huxing_module():
    path = os.path.join(_HERE, "add_double_window_bottomleft.py")
    spec = importlib.util.spec_from_file_location("hux_win", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _svg_bottom_left_zone_bounds():
    """
    左下大区域（白墙）：西 298.625、东 442.402（与 433/442 内角一带一致），
    南北含底部门窗带 551.142–619.185（与左下黄线窗同高向范围）。
    """
    return 298.625, 442.402, 551.142, 619.185


def _svg_bl_west_wall_probe_xy(svg_inset_from_west=16.0):
    """
    从西墙 x0 向东缩进；**y 取 551–605 中段**，避开左下窗洞带 (SVG y≈609–619)。
    """
    x0, x1, y0, y1 = _svg_bottom_left_zone_bounds()
    span = max(x1 - x0, 1e-6)
    ins = min(max(float(svg_inset_from_west), 6.0), 0.35 * span)
    px = x0 + ins
    # 再远离窗洞 SVG y（609–619），取 551–595 中段
    y_svg_solid = 0.5 * (y0 + 595.0)
    py = -float(y_svg_solid)
    return float(px), float(py)


def _room_bl_world_xy_aabb(hux, wmn, wmx, cmn, cmx):
    x0, x1, y0, y1 = _svg_bottom_left_zone_bounds()
    pys = (-y0, -y1)
    wxs, wys = [], []
    for px in (x0, x1):
        for py in pys:
            wx, wy = hux._curve_xy_to_world_xy(px, py, wmn, wmx, cmn, cmx)
            wxs.append(wx)
            wys.append(wy)
    return min(wxs), max(wxs), min(wys), max(wys)


def _walls_z_bounds(walls):
    bb = [walls.matrix_world @ Vector(corner) for corner in walls.bound_box]
    zs = [v.z for v in bb]
    return float(min(zs)), float(max(zs))


def _mesh_object_world_xy_aabb(ob) -> tuple[float, float, float, float] | None:
    """网格物体世界 XY 轴对齐包围盒 (mnx, mxx, mny, mxy)。"""
    if ob.type != "MESH":
        return None
    mw = ob.matrix_world
    xs, ys = [], []
    for i in range(8):
        w = mw @ Vector(ob.bound_box[i])
        xs.append(w.x)
        ys.append(w.y)
    return float(min(xs)), float(max(xs)), float(min(ys)), float(max(ys))


def _bottom_left_window_xy_aabb() -> tuple[float, float, float, float] | None:
    for name in ("Window_Double_BottomLeft", "Window_Chuanghu_BottomLeft"):
        ob = bpy.data.objects.get(name)
        if ob is not None and ob.type == "MESH":
            return _mesh_object_world_xy_aabb(ob)
    return None


def _expand_xy_aabb(
    box: tuple[float, float, float, float], m: float
) -> tuple[float, float, float, float]:
    wnx, wxx, wny, wxy = box
    return wnx - m, wxx + m, wny - m, wxy + m


def _push_xy_outside_window_on_wall(cx: float, cy: float, win_xy, margin: float) -> tuple[float, float]:
    """
    若 (cx,cy) 落在窗洞世界 XY 膨胀盒内，沿 **Y** 推到盒外（保持西墙 x 一带），避免选到洞口内侧竖梃面。
    """
    if win_xy is None:
        return cx, cy
    bx0, bx1, by0, by1 = _expand_xy_aabb(win_xy, margin)
    if not (bx0 <= cx <= bx1 and by0 <= cy <= by1):
        return cx, cy
    eps = 0.08
    d_south = cy - by0
    d_north = by1 - cy
    if d_south < d_north:
        return cx, by0 - eps
    return cx, by1 + eps


def _nudge_xy_toward_room_northeast(
    cx: float,
    cy: float,
    rm_nx: float,
    rm_xx: float,
    rm_ny: float,
    rm_xy: float,
    x_dir: Vector,
) -> tuple[float, float]:
    """
    沿墙切向把 (cx,cy) 往房间包围盒东北角 (rm_xx, rm_xy) 方向推一段距离，
    俯视常见为「向右上」离开窗洞区域；位移沿 x_dir 在 XY 的投影。
    """
    rx = max(rm_xx - rm_nx, 1e-6)
    ry = max(rm_xy - rm_ny, 1e-6)
    dist = max(0.7, min(1.35, 0.16 * max(rx, ry)))
    target = Vector((rm_xx - 0.14, rm_xy - 0.14, 0.0))
    p0 = Vector((cx, cy, 0.0))
    t = Vector((x_dir.x, x_dir.y, 0.0))
    if t.length < 1e-6:
        return cx, min(cy + dist, rm_xy - 0.28)
    t.normalize()
    toward = target - p0
    s = toward.dot(t)
    step = dist if s >= 0.0 else -dist
    p1 = p0 + t * step
    p1.x = max(rm_nx + 0.08, min(p1.x, rm_xx - 0.08))
    p1.y = max(rm_ny + 0.08, min(p1.y, rm_xy - 0.08))
    return float(p1.x), float(p1.y)


def _walls_closest_point_normal(walls, from_world: Vector):
    """墙体评估网格上最近点（世界坐标）及法向；用于贴实体墙面。"""
    try:
        dg = bpy.context.evaluated_depsgraph_get()
        ev = walls.evaluated_get(dg)
        try:
            r = ev.closest_point_on_mesh(from_world, depsgraph=dg)
        except TypeError:
            r = ev.closest_point_on_mesh(from_world)
        if isinstance(r, (tuple, list)):
            ok = bool(r[0])
            loc, normal = r[1], r[2]
        else:
            ok = bool(getattr(r, "success", True))
            loc = getattr(r, "location", None)
            normal = getattr(r, "normal", None)
        if not ok or loc is None or normal is None:
            return None, None
        return Vector(loc), Vector(normal)
    except Exception:
        return None, None


def _slide_center_xy_clear_window_on_tangent(
    cx: float,
    cy: float,
    pack: HuxingAirconIndoorPack,
    x_dir: Vector,
    win_xy: tuple[float, float, float, float] | None,
    rm_nx: float,
    rm_xx: float,
    rm_ny: float,
    rm_xy: float,
) -> tuple[float, float]:
    """
    沿墙切向（物体 local X = x_dir）平移 (cx,cy)，使挂机水平投影不与左下双扇窗重叠。
    """
    if win_xy is None:
        return cx, cy
    wnx, wxx, wny, wxy = win_xy
    margin = max(0.42, pack.width * 0.22)
    wnx -= margin
    wxx += margin
    wny -= margin
    wxy += margin
    t = Vector((x_dir.x, x_dir.y))
    if t.length < 1e-8:
        return cx, cy
    t.normalize()
    perp = Vector((-t.y, t.x))
    p = Vector((cx, cy))
    ct, cp = p.dot(t), p.dot(perp)
    half = pack.width * 0.5 + 0.28
    corners_t = [
        Vector((wnx, wny)).dot(t),
        Vector((wxx, wny)).dot(t),
        Vector((wxx, wxy)).dot(t),
        Vector((wnx, wxy)).dot(t),
    ]
    wt_lo, wt_hi = min(corners_t), max(corners_t)
    if ct + half < wt_lo - 0.03 or ct - half > wt_hi + 0.03:
        return cx, cy
    room_t = [
        Vector((rm_nx, rm_ny)).dot(t),
        Vector((rm_xx, rm_ny)).dot(t),
        Vector((rm_xx, rm_xy)).dot(t),
        Vector((rm_nx, rm_xy)).dot(t),
    ]
    rt_lo, rt_hi = min(room_t), max(room_t)
    edge = max(0.1, 0.06 * (rt_hi - rt_lo))
    cand_below = wt_lo - half - 0.22
    cand_above = wt_hi + half + 0.22
    opts = []
    if cand_below >= rt_lo + half + edge:
        opts.append(cand_below)
    if cand_above <= rt_hi - half - edge:
        opts.append(cand_above)
    if not opts:
        mid = 0.5 * (wt_lo + wt_hi)
        alt = wt_hi + half + 0.25 if ct >= mid else wt_lo - half - 0.25
        if rt_lo + half + edge <= alt <= rt_hi - half - edge:
            opts.append(alt)
    if not opts:
        return cx, cy
    best_t = min(opts, key=lambda v: abs(v - ct))
    p2 = t * best_t + perp * cp
    return float(p2.x), float(p2.y)


def _walls_mesh_world_max_edge(walls) -> float:
    """Huxing_Walls 世界轴对齐包围盒最长边（与场景真实尺度一致）。"""
    mw = walls.matrix_world
    pts = [mw @ Vector(walls.bound_box[i]) for i in range(8)]
    dx = max(p.x for p in pts) - min(p.x for p in pts)
    dy = max(p.y for p in pts) - min(p.y for p in pts)
    dz = max(p.z for p in pts) - min(p.z for p in pts)
    return float(max(dx, dy, dz, 1e-6))


def _nearest_vertical_wall_normal_and_point(walls, wx, wy, z_probe, interior_hint_xy: Vector):
    hux = _load_huxing_module()
    bm = hux._bmesh_from_object_world(walls)
    if not bm.faces:
        bm.free()
        return Vector((0.0, 1.0, 0.0)), Vector((wx, wy, z_probe))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    best_n = None
    best_co = None
    best_d = 1e30
    for f in bm.faces:
        n = f.normal
        if abs(n.z) > 0.48:
            continue
        co = f.calc_center_median()
        d = (co.x - wx) ** 2 + (co.y - wy) ** 2 + (co.z - z_probe) ** 2 * 0.12
        if d < best_d:
            best_d = d
            best_n = n.copy()
            best_co = co.copy()
    bm.free()
    if best_n is None:
        return Vector((0.0, 1.0, 0.0)), Vector((wx, wy, z_probe))
    hint = interior_hint_xy - Vector((wx, wy, 0.0))
    if hint.length > 1e-6:
        hint.normalize()
        nh = Vector((best_n.x, best_n.y))
        if nh.length > 1e-6 and nh.dot(hint) < 0.0:
            best_n = -best_n
    return best_n.normalized(), best_co


def _west_wall_face_normal_and_point(
    walls,
    wx_probe: float,
    wy_probe: float,
    z_probe: float,
    room_mnx: float,
    room_mxx: float,
    room_mny: float,
    room_mxy: float,
    interior_hint_xy: Vector,
    win_xy_skip: tuple[float, float, float, float] | None = None,
):
    """西墙竖向带：面心 x 靠近 room_mnx，|nx| 为主；可跳过窗洞平面投影内的面（避免洞口竖梃）。"""
    hux = _load_huxing_module()
    bm = hux._bmesh_from_object_world(walls)
    if not bm.faces:
        bm.free()
        return _nearest_vertical_wall_normal_and_point(
            walls, wx_probe, wy_probe, z_probe, interior_hint_xy
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    rx = max(room_mxx - room_mnx, 1e-6)
    ry = max(room_mxy - room_mny, 1e-6)
    x_band_lo = room_mnx - max(0.16 * rx, 0.22)
    x_band_hi = room_mnx + max(0.42 * rx, 0.58)
    y_pad = 0.14 * ry
    skip = None
    if win_xy_skip is not None:
        skip = _expand_xy_aabb(win_xy_skip, 0.38)
    best_n = None
    best_co = None
    best_d = 1e30
    for f in bm.faces:
        n = f.normal
        if abs(n.z) > 0.48:
            continue
        if abs(n.x) < 0.42 or abs(n.x) < abs(n.y) * 0.98:
            continue
        co = f.calc_center_median()
        if co.x < x_band_lo or co.x > x_band_hi:
            continue
        if co.y < room_mny - y_pad or co.y > room_mxy + y_pad:
            continue
        if skip is not None:
            sx0, sx1, sy0, sy1 = skip
            if sx0 <= co.x <= sx1 and sy0 <= co.y <= sy1:
                continue
        d = (co.x - wx_probe) ** 2 + (co.y - wy_probe) ** 2 + (co.z - z_probe) ** 2 * 0.14
        if d < best_d:
            best_d = d
            best_n = n.copy()
            best_co = co.copy()
    bm.free()
    if best_n is None:
        return _nearest_vertical_wall_normal_and_point(
            walls, wx_probe, wy_probe, z_probe, interior_hint_xy
        )
    hint = interior_hint_xy - Vector((best_co.x, best_co.y, 0.0))
    if hint.length > 1e-6:
        hint.normalize()
        nh2 = Vector((best_n.x, best_n.y))
        if nh2.length > 1e-6 and nh2.dot(hint) < 0.0:
            best_n = -best_n
    return best_n.normalized(), best_co


def _basis_from_wall(n: Vector):
    z = Vector((0.0, 0.0, 1.0))
    y = n.copy()
    x = y.cross(z)
    if x.length < 1e-6:
        x = Vector((1.0, 0.0, 0.0)).cross(y)
    x.normalize()
    return x, y, z


def _remove_by_prefix(prefix: str):
    for ob in list(bpy.data.objects):
        if ob.name.startswith(prefix):
            bpy.data.objects.remove(ob, do_unlink=True)


def _purge_collection_by_name(name: str):
    col = bpy.data.collections.get(name)
    if not col:
        return
    for ob in list(col.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.collections.remove(col)


def _ensure_collection(name: str):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def _unlink_object_from_all_collections(ob):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)


def _link_to_collection(ob, col):
    _unlink_object_from_all_collections(ob)
    col.objects.link(ob)


def _pack_dims_from_walls_mesh(walls, wmn, wmx, rw: float, rd: float, z_span: float):
    """
    以墙体网格世界包围盒最长边为主参考（与 TARGET 缩放后一致），再与房间跨度取大，
    挂机宽度约 ref 的 20%–26%，下限抬高以免俯视过小。
    """
    mesh_max = _walls_mesh_world_max_edge(walls)
    full_xy = max(float(wmx.x - wmn.x), float(wmx.y - wmn.y), 1e-6)
    span_room = max(rw, rd, 0.45)
    ref = max(mesh_max, full_xy, span_room * 2.0)
    zh = max(z_span, 1.0)
    width = max(3.2, min(8.0, 0.24 * ref))
    height = max(0.52, min(0.92, 0.12 * zh))
    depth = max(0.45, min(0.95, 0.18 * ref))
    bevel = max(0.024, min(0.06, 0.03 * (width / 4.0)))
    return width, height, depth, bevel


class HuxingAirconIndoorPack:
    __slots__ = ("width", "height", "depth", "bevel", "n_air_planes")

    def __init__(
        self,
        width=3.4,
        height=0.55,
        depth=0.5,
        bevel=0.03,
        n_air_planes=9,
    ):
        self.width = float(width)
        self.height = float(height)
        self.depth = float(depth)
        self.bevel = float(bevel)
        self.n_air_planes = int(n_air_planes)

    def remove_existing(self) -> None:
        _purge_collection_by_name(_LEGACY_COL)
        _purge_collection_by_name(_COL)
        _remove_by_prefix(_LEGACY_PREFIX)
        _remove_by_prefix(_AIR_PREFIX)
        for name in (_ROOT, _BODY, _QUARTER, "Huxing_AC_BR_Root", "Huxing_AC_BR_Body"):
            o = bpy.data.objects.get(name)
            if o is not None:
                bpy.data.objects.remove(o, do_unlink=True)

    def _mat_plastic(self):
        mid = "Huxing_AC_Plastic"
        mat = bpy.data.materials.get(mid)
        if mat is None:
            mat = bpy.data.materials.new(mid)
            mat.use_nodes = True
            nt = mat.node_tree
            for n in list(nt.nodes):
                nt.nodes.remove(n)
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            bsdf.location = (0, 0)
            out.location = (280, 0)
            bsdf.inputs["Base Color"].default_value = (0.94, 0.93, 0.9, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.72
            if "Specular IOR Level" in bsdf.inputs:
                bsdf.inputs["Specular IOR Level"].default_value = 0.25
            elif "Specular" in bsdf.inputs:
                bsdf.inputs["Specular"].default_value = 0.28
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        return mat

    def _mat_air(self):
        mid = "Huxing_AC_AirEmission"
        mat = bpy.data.materials.get(mid)
        if mat is None:
            mat = bpy.data.materials.new(mid)
            mat.use_nodes = True
            nt = mat.node_tree
            for n in list(nt.nodes):
                nt.nodes.remove(n)
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            em = nt.nodes.new("ShaderNodeEmission")
            em.location = (0, 0)
            out.location = (220, 0)
            em.inputs["Color"].default_value = (1.0, 1.0, 0.65, 1.0)
            em.inputs["Strength"].default_value = 3.5
            nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
        return mat

    def _build_body_mesh(self):
        w, h, d = self.width, self.height, self.depth
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= w * 0.5
            v.co.y *= d * 0.5
            v.co.z *= h * 0.5
        if self.bevel > 1e-6 and bm.edges:
            try:
                bmesh.ops.bevel(
                    bm,
                    geom=list(bm.edges),
                    offset=min(self.bevel, 0.12 * min(w, h, d)),
                    offset_type="OFFSET",
                    segments=2,
                    profile=0.65,
                    clamp_overlap=True,
                )
            except Exception:
                pass
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._append_under_quarter_to_bmesh(bm)
        # 铰接棱复用后仍可能有小缝，再按尺度做一次去重
        weld = max(0.00015, min(0.006, 0.002 * min(w, d, h, 2.0)))
        try:
            bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=weld)
        except Exception:
            pass
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(_BODY + "Mesh")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(_BODY, me)
        ob.data.materials.append(self._mat_plastic())
        return ob

    def _append_under_quarter_to_bmesh(self, bm: bmesh.types.BMesh) -> None:
        """
        在已有倒角立方体 bmesh 上追加前下 1/4 圆柱壳。
        铰接线：名义 **底面前棱** —— `zb=-h/2`，`yf=sign*d/2`（sign 见 `_quarter_front_y_sign()`），`x∈[-w/2,w/2]`。
        外鼓方向：**沿前法向离开盒体** 且 **z 减小**（见模块头「局部坐标」）。
        **勿**用 min(全网格 z) 作 zb：倒角角尖会更低，会把参考面拽错。
        不铺整片 z=zb 与机身底面重叠的四边形（保留前竖条与两端扇形盖）。
        """
        w, h, d = self.width, self.height, self.depth
        sy = _quarter_front_y_sign()
        zb = -0.5 * h
        if sy < 0.0:
            yf = -0.5 * d
        else:
            yf = 0.5 * d
        x0, x1 = -0.5 * w, 0.5 * w
        R = max(0.08, min(0.34, d * 0.52, w * 0.11))
        nx, nt = 12, 18
        grid = []
        for ix in range(nx + 1):
            fx = ix / max(nx, 1)
            x = x0 + fx * (x1 - x0)
            row = []
            for j in range(nt + 1):
                t = (math.pi * 0.5) * (j / max(nt, 1))
                p = R * math.cos(t)
                q = R * math.sin(t)
                if sy < 0.0:
                    y = yf - p
                else:
                    y = yf + p
                zz = zb - q
                row.append(bm.verts.new((x, y, zz)))
            grid.append(row)
        bm.verts.ensure_lookup_table()
        for ix in range(nx):
            for j in range(nt):
                try:
                    bm.faces.new(
                        (
                            grid[ix][j],
                            grid[ix + 1][j],
                            grid[ix + 1][j + 1],
                            grid[ix][j + 1],
                        )
                    )
                except ValueError:
                    pass
        yz_corner = [bm.verts.new((grid[ix][0].co.x, yf, zb)) for ix in range(nx + 1)]
        for ix in range(nx):
            try:
                bm.faces.new(
                    (
                        yz_corner[ix],
                        yz_corner[ix + 1],
                        grid[ix + 1][nt],
                        grid[ix][nt],
                    )
                )
            except ValueError:
                pass
        for ix_fix, k in ((0, 0), (nx, nx)):
            arc = [grid[ix_fix][j] for j in range(nt + 1)]
            o = yz_corner[k]
            for j in range(nt):
                try:
                    bm.faces.new((o, arc[j], arc[j + 1]))
                except ValueError:
                    pass
        bm.verts.ensure_lookup_table()

    def _build_air_plane(self, index: int):
        me = bpy.data.meshes.new(f"{_AIR_PREFIX}{index:d}Mesh")
        bm = bmesh.new()
        w = max(0.08, min(0.16, 0.045 * self.width))
        h = max(0.55, min(1.15, self.height * 1.5))
        vs = (
            bm.verts.new((-w * 0.5, 0.0, -h * 0.5)),
            bm.verts.new((w * 0.5, 0.0, -h * 0.5)),
            bm.verts.new((w * 0.5, 0.0, h * 0.5)),
            bm.verts.new((-w * 0.5, 0.0, h * 0.5)),
        )
        bm.faces.new(vs)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(f"{_AIR_PREFIX}{index:d}", me)
        ob.data.materials.append(self._mat_air())
        return ob

    def build_scene_objects(self) -> bpy.types.Object:
        self.remove_existing()
        col = _ensure_collection(_COL)
        root = bpy.data.objects.new(_ROOT, None)
        root.empty_display_type = "PLAIN_AXES"
        root.empty_display_size = max(0.35, min(0.9, 0.14 * self.width))
        _link_to_collection(root, col)

        body = self._build_body_mesh()
        _link_to_collection(body, col)
        body.parent = root
        body.matrix_local = Matrix.Identity(4)
        root.scale = (1.0, 1.0, 1.0)
        body.scale = (1.0, 1.0, 1.0)

        n = max(3, self.n_air_planes)
        spread = 0.64 * self.width
        z0 = -0.5 * self.height + 0.016
        y0 = -0.5 * self.depth + 0.028
        for i in range(n):
            t = (i / max(n - 1, 1)) - 0.5
            x = t * spread
            pl = self._build_air_plane(i)
            _link_to_collection(pl, col)
            pl.parent = root
            ang = -0.28 + 0.56 * (i / max(n - 1, 1))
            r = Matrix.Rotation(ang, 4, "X")
            pl.matrix_local = (
                Matrix.Translation((x, y0, z0)) @ r @ Matrix.Translation((0.0, 0.06, -0.12))
            )
        return root


def compute_ac_matrix_world(walls, pack: HuxingAirconIndoorPack) -> Matrix:
    hux = _load_huxing_module()
    cb = hux._svg_curve_bounds_wall_marker()
    if cb is None:
        raise RuntimeError(f"无法解析户型 SVG 边界: {hux.SVG_PATH}")
    cmn, cmx = cb
    wmn, wmx = hux._walls_world_xy_bounds(walls)
    rm_nx, rm_xx, rm_ny, rm_xy = _room_bl_world_xy_aabb(hux, wmn, wmx, cmn, cmx)
    room_cx = 0.5 * (rm_nx + rm_xx)
    room_cy = 0.5 * (rm_ny + rm_xy)
    interior_xy = Vector((room_cx, room_cy, 0.0))
    win_xy = _bottom_left_window_xy_aabb()
    win_m = max(0.52, pack.width * 0.26)

    px, py = _svg_bl_west_wall_probe_xy()
    wx, wy = hux._curve_xy_to_world_xy(px, py, wmn, wmx, cmn, cmx)
    zmn, zmx = _walls_z_bounds(walls)
    z_probe = zmn + 0.62 * (zmx - zmn)
    along_x = True
    ac_w = max(pack.width, 1.2)
    band = max(0.65, min(1.35, 0.36 * pack.width))
    cx, cy = hux._refine_wall_strip_center_xy(walls, wx, wy, along_x, ac_w, band=band)
    cx, cy = _push_xy_outside_window_on_wall(cx, cy, win_xy, win_m)

    n, wco = _west_wall_face_normal_and_point(
        walls,
        cx,
        cy,
        z_probe,
        rm_nx,
        rm_xx,
        rm_ny,
        rm_xy,
        interior_xy,
        win_xy_skip=win_xy,
    )
    x_dir, y_dir, z_dir = _basis_from_wall(n)
    cx, cy = _slide_center_xy_clear_window_on_tangent(
        cx, cy, pack, x_dir, win_xy, rm_nx, rm_xx, rm_ny, rm_xy
    )
    cx, cy = _push_xy_outside_window_on_wall(cx, cy, win_xy, win_m)
    cx, cy = _nudge_xy_toward_room_northeast(cx, cy, rm_nx, rm_xx, rm_ny, rm_xy, x_dir)
    cx, cy = _push_xy_outside_window_on_wall(cx, cy, win_xy, win_m)

    n, wco = _west_wall_face_normal_and_point(
        walls,
        cx,
        cy,
        z_probe,
        rm_nx,
        rm_xx,
        rm_ny,
        rm_xy,
        interior_xy,
        win_xy_skip=win_xy,
    )
    x_dir, y_dir, z_dir = _basis_from_wall(n)
    half_h = pack.height * 0.5
    zc = zmx - 0.22 - half_h
    zc = max(zc, zmn + half_h + 0.1)

    # 朝向始终用西墙筛选面法线 n 的 basis；**勿**用 closest_point 法线（易落在窗梃切向 → 机体横插墙内）
    into_h = interior_xy - Vector((cx, cy, 0.0))
    into3 = Vector((into_h.x, into_h.y, 0.0))
    if into3.length < 1e-6:
        into3 = Vector((1.0, 0.0, 0.0))
    else:
        into3.normalize()
    from_pt = Vector((cx, cy, zc)) + into3 * 1.15
    cl, _cn = _walls_closest_point_normal(walls, from_pt)
    if cl is not None:
        wall_anchor = Vector(
            (
                0.35 * float(wco.x) + 0.65 * float(cl.x),
                0.35 * float(wco.y) + 0.65 * float(cl.y),
                zc,
            )
        )
    else:
        wall_anchor = Vector((float(wco.x), float(wco.y), zc))

    wall_gap = max(0.006, min(0.022, 0.008 * pack.depth))
    loc = wall_anchor + y_dir * (pack.depth * 0.5 + wall_gap)
    yn = y_dir.normalized()

    # 沿 HUXING_AC_ARROW_WORLD 平移，再沿 -y_dir 贴墙，最后 FINE_DX/Y 消除小缝
    raw = (os.environ.get("HUXING_AC_ARROW_WORLD") or "1,0,0").replace(" ", "")
    parts = [float(x) for x in raw.split(",") if x.strip() != ""]
    while len(parts) < 3:
        parts.append(0.0)
    arrow = Vector((parts[0], parts[1], parts[2]))
    if arrow.length > 1e-6:
        arrow.normalize()
        arrow_h = arrow - yn * arrow.dot(yn)
        if arrow_h.length > 1e-5:
            arrow_h.normalize()
        else:
            arrow_h = arrow
        mag = float(os.environ.get("HUXING_AC_ARROW_METERS", "5.0") or 5.0)
        loc = loc + arrow_h * max(0.0, mag)
    pull = float(os.environ.get("HUXING_AC_PULL_ALONG_NORMAL", "0.30") or 0.30)
    loc = loc - yn * max(0.0, min(pull, pack.depth * 0.35))
    fdx = float(os.environ.get("HUXING_AC_FINE_DX", "0.62") or 0.62)
    fdy = float(os.environ.get("HUXING_AC_FINE_DY", "0.0") or 0.0)
    loc += Vector((fdx, fdy, 0.0))

    return Matrix(
        [
            [x_dir.x, y_dir.x, z_dir.x, loc.x],
            [x_dir.y, y_dir.y, z_dir.y, loc.y],
            [x_dir.z, y_dir.z, z_dir.z, loc.z],
            [0.0, 0.0, 0.0, 1.0],
        ]
    )


def add_aircon_bottom_right_room(save: bool = True) -> str:
    walls = bpy.data.objects.get("Huxing_Walls")
    if walls is None or walls.type != "MESH":
        raise RuntimeError("场景中需要名为 Huxing_Walls 的网格墙体。")
    hux = _load_huxing_module()
    cb = hux._svg_curve_bounds_wall_marker()
    if cb is None:
        raise RuntimeError(f"无法解析户型 SVG 边界: {hux.SVG_PATH}")
    cmn, cmx = cb
    wmn, wmx = hux._walls_world_xy_bounds(walls)
    rm_nx, rm_xx, rm_ny, rm_xy = _room_bl_world_xy_aabb(hux, wmn, wmx, cmn, cmx)
    zmn, zmx = _walls_z_bounds(walls)
    rw, rd = rm_xx - rm_nx, rm_xy - rm_ny
    pw, ph, pd, pbv = _pack_dims_from_walls_mesh(walls, wmn, wmx, rw, rd, zmx - zmn)
    pack = HuxingAirconIndoorPack(width=pw, height=ph, depth=pd, bevel=pbv, n_air_planes=9)
    root = pack.build_scene_objects()
    root.matrix_world = compute_ac_matrix_world(walls, pack)
    if save:
        out = hux.save_huxing_blend(meta=dict(huxing_script="add_aircon_bottom_right_room"))
        return f"OK Aircon BL wall pack parent={root.name} w={pw:.2f} saved={out}"
    return f"OK Aircon BL wall pack parent={root.name} w={pw:.2f} (not saved)"


def mcp_run():
    return add_aircon_bottom_right_room(save=True)


def main():
    print(mcp_run())


if __name__ == "__main__":
    main()
