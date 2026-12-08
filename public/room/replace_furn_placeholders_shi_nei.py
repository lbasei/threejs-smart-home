"""
将 public/room/室内.blend 中的 Furn_* 占位立方体替换为 Blender-Furniture.blend 中的实际模型，
并按占位块的世界包围盒做等比缩放与落地对齐；可选追加 风扇.blend、空气净化器.blend。

占位物体名须与前端一致（见 src/components/indoor/renderIndoorDashboard.js 的 TAB_HIGHLIGHT_MAP）。

用法（本机安装 Blender）:
  blender -b public/room/室内.blend -P public/room/replace_furn_placeholders_shi_nei.py

环境变量:
  SHI_NEI_BLEND   — 主场景 .blend，默认与本脚本同目录下的 室内.blend
  FURN_LIB        — 家具库 .blend，默认 Blender-Furniture.blend
  FAN_BLEND       — 风扇，默认 风扇.blend
  FAN_COLLECTION  — 风扇所在集合名，默认 风扇（见 mcp_move_fan_collection_to_living_room）
  PURIFIER_BLEND  — 空气净化器，默认 空气净化器.blend
  DO_SAVE         — 设为 0 则只跑变换不写回 .blend（默认 1）
  EXPORT_GLB      — 设为 1 时额外导出 室内.glb 到同目录（默认 1）
  SKIP_FAN / SKIP_PURIFIER — 设为 1 跳过对应设备
  FURN_FIT        — 家具拟合：footprint（默认）按地面投影；box 为三轴 min（偏扁占位会令家具过小）
  ROOM_UP        — 强制竖直轴：z（默认自动推断）或 y；室内户型为 Blender 常见 Z 向上
  在 Blender 文本编辑器中运行本脚本，或在 MCP 中执行:
    mcp_replace_furniture_shi_nei()
    mcp_fan_second_bedroom_bundle_and_purifier()  # 风扇碎片合并为 Equip_Fan_Group 放 Label_次卧 + 重摆净化器
    mcp_bundle_fan_purifier_living_corner()  # 重导风扇+净化器；家具簇锚点 + Floor_Slab 内夹紧
    mcp_move_living_corner_equipment_to_spot()  # 仅平移已有 Equip_LivingCorner 组合
    mcp_move_fan_collection_to_living_room()  # 将「风扇」集合内整组根物体移入客厅落点
  若 get_scene_info 仍报无法连接，请在 Blender 中启用 MCP 附加组件并重启。

可在下方 DEFAULT_FURNITURE_ASSET 中按库内实际物体名调整映射。
"""
from __future__ import annotations

import os
import sys

import bpy
from mathutils import Matrix, Vector

try:
    _HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _HERE = r"e:\wangye\three-big-screen-model-manager\public\room"

# ---------------------------------------------------------------------------
# 与 Blender-Furniture.blend / .glb 中节点名一致（可按需改）
# HSeat_6_001、chair_pari_001、AM_desk_001 等在库中实测存在。
# ---------------------------------------------------------------------------
DEFAULT_FURNITURE_ASSET = {
    "Furn_Sofa": "HSeat_6_001",
    "Furn_CoffeeTable": "Cayden_Campaign_Trunk_Table_001",
    "Furn_TVStand": "top_shelf_001",
    "Furn_DiningTable": "AM_desk_001",
    "Furn_KitchenCounter": "Idustrial_Wall_Shelf_001",
    "Furn_Desk_Study": "AM_desk_001",
    "Furn_Bed_Main": "AM_desk_001",
    "Furn_Bed_Second": "AM_desk_001",
}

SAVE_PATH = os.path.normpath(
    os.path.abspath(os.environ.get("SHI_NEI_BLEND") or os.path.join(_HERE, "室内.blend"))
)
FURNITURE_BLEND = os.path.normpath(
    os.path.abspath(os.environ.get("FURN_LIB") or os.path.join(_HERE, "Blender-Furniture.blend"))
)
FAN_BLEND = os.path.normpath(
    os.path.abspath(os.environ.get("FAN_BLEND") or os.path.join(_HERE, "风扇.blend"))
)
PURIFIER_BLEND = os.path.normpath(
    os.path.abspath(os.environ.get("PURIFIER_BLEND") or os.path.join(_HERE, "空气净化器.blend"))
)

def _env_on(key: str, default: str = "1") -> bool:
    return os.environ.get(key, default).strip().lower() not in ("0", "false", "no")


def _env_float(key: str) -> float | None:
    raw = (os.environ.get(key) or "").strip()
    if not raw:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def _env_yes(key: str) -> bool:
    return os.environ.get(key, "0").strip().lower() in ("1", "true", "yes")


def effective_save_path() -> str:
    """批处理用 SHI_NEI_BLEND；MCP/图形界面优先用当前已打开文件路径。"""
    raw = (os.environ.get("SHI_NEI_BLEND") or "").strip()
    if raw:
        return os.path.normpath(os.path.abspath(os.path.expandvars(os.path.expanduser(raw))))
    fp = (bpy.data.filepath or "").strip()
    if fp:
        return os.path.normpath(os.path.abspath(fp))
    return SAVE_PATH


def _vec_min(a: Vector, b: Vector) -> Vector:
    return Vector((min(a.x, b.x), min(a.y, b.y), min(a.z, b.z)))


def _vec_max(a: Vector, b: Vector) -> Vector:
    return Vector((max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)))


def object_world_aabb(ob, depsgraph) -> tuple[Vector, Vector]:
    """网格/曲线等几何子物体的世界轴对齐包围盒（含 CURVE，否则吊扇护罩环线不计入会落点偏移）。"""
    inf = 1e30
    bb_min = Vector((inf, inf, inf))
    bb_max = Vector((-inf, -inf, -inf))
    geom_types = {"MESH", "CURVE", "SURFACE", "FONT", "META"}

    def visit(o):
        nonlocal bb_min, bb_max
        if o.type in geom_types:
            try:
                eo = o.evaluated_get(depsgraph)
                mw = eo.matrix_world
                for c in eo.bound_box:
                    w = mw @ Vector(c)
                    bb_min = _vec_min(bb_min, w)
                    bb_max = _vec_max(bb_max, w)
            except (ReferenceError, RuntimeError):
                pass
        for ch in o.children:
            visit(ch)

    visit(ob)
    if bb_min.x > bb_max.x:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return bb_min, bb_max


def aabb_size(mn: Vector, mx: Vector) -> Vector:
    return Vector((mx.x - mn.x, mx.y - mn.y, mx.z - mn.z))


def infer_vertical_axis(mn: Vector, mx: Vector) -> str:
    """
    推断户型竖直轴：层高通常远小于平面跨度（本场景 Z≈2.8m，XY≈11m → Z-up）。
    若 export 为 Y-up，则 Y 常为最短轴。
    """
    raw = (os.environ.get("ROOM_UP") or "").strip().lower()
    if raw in ("z", "y"):
        return raw
    d = aabb_size(mn, mx)
    if d.z < d.x * 0.42 and d.z < d.y * 0.42:
        return "z"
    if d.y < d.x * 0.42 and d.y < d.z * 0.42:
        return "y"
    return "z"


def room_world_bounds():
    """墙体/地板合并世界 AABB，与 infer_vertical_axis 联用。"""
    cands = []
    for nm in ("Walls_Union_Seamless", "Huxing_Walls", "Floor_Slab"):
        o = bpy.data.objects.get(nm)
        if o and o.type == "MESH":
            cands.append(o)
    if not cands:
        return None, None, "z"
    depsgraph = bpy.context.evaluated_depsgraph_get()
    inf = 1e30
    bb_min = Vector((inf, inf, inf))
    bb_max = Vector((-inf, -inf, -inf))
    for o in cands:
        mn, mx = object_world_aabb(o, depsgraph)
        bb_min = _vec_min(bb_min, mn)
        bb_max = _vec_max(bb_max, mx)
    up = infer_vertical_axis(bb_min, bb_max)
    return bb_min, bb_max, up


def room_floor_ceiling(bb_mn: Vector, bb_mx: Vector, axis_up: str) -> tuple[float, float]:
    if axis_up == "z":
        return float(bb_mn.z), float(bb_mx.z)
    return float(bb_mn.y), float(bb_mx.y)


def room_plan_size(bb_mn: Vector, bb_mx: Vector, axis_up: str) -> tuple[float, float]:
    """水平面两维跨度（Z-up 时为 X、Y）。"""
    if axis_up == "z":
        return bb_mx.x - bb_mn.x, bb_mx.y - bb_mn.y
    return bb_mx.x - bb_mn.x, bb_mx.z - bb_mn.z


def room_plan_center_h1h2(bb_mn: Vector, bb_mx: Vector, axis_up: str) -> tuple[float, float]:
    """水平面中心两坐标（Z-up 时为 x,y；Y-up 时为 x,z）。"""
    if axis_up == "z":
        return (bb_mn.x + bb_mx.x) * 0.5, (bb_mn.y + bb_mx.y) * 0.5
    return (bb_mn.x + bb_mx.x) * 0.5, (bb_mn.z + bb_mx.z) * 0.5


def append_object_from_blend(blend_abspath: str, object_name: str):
    """使用 wm.append 保留父子层级；返回新加入场景中的根物体（或唯一新物体）。"""
    if not os.path.isfile(blend_abspath):
        raise FileNotFoundError(blend_abspath)
    blend_abspath = os.path.abspath(blend_abspath)
    before = {o.as_pointer() for o in bpy.data.objects}
    fp = blend_abspath.replace("\\", "/")
    idir = (blend_abspath + os.sep + "Object" + os.sep).replace("\\", "/")
    try:
        bpy.ops.wm.append(
            filepath=fp,
            directory=idir,
            filename=object_name,
            link=False,
        )
    except Exception as e:
        raise RuntimeError(f"wm.append 失败: {blend_abspath} / Object / {object_name} — {e}") from e
    new_obs = [o for o in bpy.data.objects if o.as_pointer() not in before]
    if not new_obs:
        raise RuntimeError(f"追加后未找到新物体: {object_name}")
    roots = [o for o in new_obs if o.parent is None or o.parent not in set(new_obs)]
    return roots[0] if roots else new_obs[0]


def append_all_objects_from_small_blend(blend_abspath: str) -> list:
    """用于物体数量较少的 .blend（风扇、净化器），整文件追加。"""
    if not os.path.isfile(blend_abspath):
        raise FileNotFoundError(blend_abspath)
    added = []
    with bpy.data.libraries.load(blend_abspath, link=False) as (data_from, data_to):
        data_to.objects = list(data_from.objects)
    root = bpy.context.scene.collection
    for ob in data_to.objects:
        if ob is None:
            continue
        if ob.name not in root.objects:
            root.objects.link(ob)
        added.append(ob)
    return added


def roots_in_set(objs: list) -> list:
    s = set(objs)
    return [o for o in objs if o.parent is None or o.parent not in s]


def _delete_object_subtree(ob):
    for ch in list(ob.children):
        _delete_object_subtree(ch)
    bpy.data.objects.remove(ob, do_unlink=True)


def delete_equipment_if_present(names: tuple[str, ...]):
    for nm in names:
        o = bpy.data.objects.get(nm)
        if o:
            _delete_object_subtree(o)


def _uniform_scale_matrix(fac: float) -> Matrix:
    return Matrix(
        ((fac, 0.0, 0.0, 0.0), (0.0, fac, 0.0, 0.0), (0.0, 0.0, fac, 0.0), (0.0, 0.0, 0.0, 1.0))
    )


def fit_and_place_to_placeholder(
    inst, placeholder_name: str, t_mn: Vector, t_mx: Vector, depsgraph, axis_up: str
):
    """等比缩放 inst（含子级），使包围盒落入占位 AABB，底面中心对齐。"""
    s0_mn, s0_mx = object_world_aabb(inst, depsgraph)
    t_sz = aabb_size(t_mn, t_mx)
    s_sz = aabb_size(s0_mn, s0_mx)
    mode = (os.environ.get("FURN_FIT") or "footprint").strip().lower()
    if mode not in ("box", "footprint"):
        mode = "footprint"
    fac = fit_factor_for_placeholder(t_sz, s_sz, mode, axis_up)

    t_center = (t_mn + t_mx) * 0.5
    s_center = (s0_mn + s0_mx) * 0.5
    if axis_up == "z":
        bc_tgt = Vector((t_center.x, t_center.y, t_mn.z))
        bc_src = Vector((s_center.x, s_center.y, s0_mn.z))
    else:
        bc_tgt = Vector((t_center.x, t_mn.y, t_center.z))
        bc_src = Vector((s_center.x, s0_mn.y, s_center.z))

    m = Matrix.Translation(bc_tgt) @ _uniform_scale_matrix(fac) @ Matrix.Translation(-bc_src)
    inst.matrix_world = m @ inst.matrix_world
    inst.name = placeholder_name


def _detach_direct_children_preserve_world(ob):
    """解除直接子级并保留世界矩阵（用于删相机/灯前保住下方整扇吊扇等）。"""
    for ch in list(ob.children):
        mw = ch.matrix_world.copy()
        ch.parent = None
        ch.matrix_world = mw


def purge_cameras_lights_from_import(added: list) -> list:
    """删除追加进来的相机/灯光，避免误当根物体且污染导出。
    若网格曾父级到相机/灯（如 ``风扇.blend`` 预览架），须先拆子级，否则会只剩未挂在相机下的零件。
    """
    to_kill = []
    for o in list(added):
        if o.name not in bpy.data.objects:
            continue
        if o.type in ("CAMERA", "LIGHT"):
            to_kill.append(o)
    for o in to_kill:
        if o.name not in bpy.data.objects:
            continue
        _detach_direct_children_preserve_world(o)
        bpy.data.objects.remove(o, do_unlink=True)
    return [o for o in added if o.name in bpy.data.objects]


def parent_preserve_world(child, parent):
    mw = child.matrix_world.copy()
    child.parent = parent
    child.matrix_world = mw


def bundle_imported_roots_as_empty(display_name: str, added: list):
    """
    将整文件追加得到的多根顶层物体统一挂到一个 EMPTY 下再变换，
    避免只改到「外圈」等单个网格而扇叶等留在别处。
    """
    added = [o for o in added if o.name in bpy.data.objects]
    roots = roots_in_set(added)
    roots = [o for o in roots if o.type not in ("CAMERA", "LIGHT")]
    if not roots:
        raise RuntimeError(f"{display_name}: blend 中无可用根物体")
    empty = bpy.data.objects.new(display_name, None)
    bpy.context.scene.collection.objects.link(empty)
    for r in roots:
        parent_preserve_world(r, empty)
    return empty


def fit_factor_for_placeholder(t_sz: Vector, s_sz: Vector, mode: str, axis_up: str) -> float:
    sx = max(s_sz.x, 1e-4)
    sy = max(s_sz.y, 1e-4)
    sz = max(s_sz.z, 1e-4)
    tx, ty, tz = t_sz.x, t_sz.y, t_sz.z
    if mode == "box":
        return min(tx / sx, ty / sy, tz / sz)
    if axis_up == "z":
        fac = min(tx / sx, ty / sy)
        if sz * fac > tz * 1.2:
            fac = min(fac, tz / sz * 1.05)
        return fac
    fac = min(tx / sx, tz / sz)
    if sy * fac > ty * 1.2:
        fac = min(fac, ty / sy * 1.05)
    return fac


def place_equipment_fan_purifier():
    x_mn, x_mx, axis_up = room_world_bounds()
    if x_mn is None:
        print("无法推断房间地板/墙体，跳过风扇与净化器自动摆位（可手动移）。")
        return
    floor_lv, ceil_lv = room_floor_ceiling(x_mn, x_mx, axis_up)
    room_w, room_d = room_plan_size(x_mn, x_mx, axis_up)
    cx, c2 = room_plan_center_h1h2(x_mn, x_mx, axis_up)
    clear_h = max(ceil_lv - floor_lv, 1e-4)

    if not _env_yes("SKIP_FAN") and os.path.isfile(FAN_BLEND):
        delete_equipment_if_present(("Equip_CeilingFan",))
        added = append_all_objects_from_small_blend(FAN_BLEND)
        added = purge_cameras_lights_from_import(added)
        handle = bundle_imported_roots_as_empty("Equip_CeilingFan", added)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        mn, mx = object_world_aabb(handle, depsgraph)
        s_sz = aabb_size(mn, mx)
        override = _env_float("FAN_TARGET_SPAN")
        if axis_up == "z":
            span_src = max(s_sz.x, s_sz.y, 1e-4)
            if override is not None and override > 0:
                target_span = override
            else:
                target_span = min(max(room_w, room_d) * 0.26, min(room_w, room_d) * 0.42)
                target_span = max(0.88, min(target_span, 1.38))
            fac = target_span / span_src
            max_thick = clear_h * 0.22
            if s_sz.z * fac > max_thick:
                fac = min(fac, max_thick / max(s_sz.z, 1e-4))
            bc_src = Vector(((mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mx.z))
            bc_tgt = Vector((cx, c2, ceil_lv - 0.06))
        else:
            span_src = max(s_sz.x, s_sz.z, 1e-4)
            if override is not None and override > 0:
                target_span = override
            else:
                target_span = min(max(room_w, room_d) * 0.26, min(room_w, room_d) * 0.42)
                target_span = max(0.88, min(target_span, 1.38))
            fac = target_span / span_src
            max_thick = clear_h * 0.22
            if s_sz.y * fac > max_thick:
                fac = min(fac, max_thick / max(s_sz.y, 1e-4))
            bc_src = Vector(((mn.x + mx.x) * 0.5, mx.y, (mn.z + mx.z) * 0.5))
            bc_tgt = Vector((cx, ceil_lv - 0.06, c2))
        m = Matrix.Translation(bc_tgt) @ _uniform_scale_matrix(fac) @ Matrix.Translation(-bc_src)
        handle.matrix_world = m @ handle.matrix_world

    if not _env_yes("SKIP_PURIFIER") and os.path.isfile(PURIFIER_BLEND):
        delete_equipment_if_present(("Equip_AirPurifier",))
        added = append_all_objects_from_small_blend(PURIFIER_BLEND)
        added = purge_cameras_lights_from_import(added)
        handle = bundle_imported_roots_as_empty("Equip_AirPurifier", added)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        mn, mx = object_world_aabb(handle, depsgraph)
        sz = aabb_size(mn, mx)
        pw, pd = room_w * 0.08, room_d * 0.12
        if axis_up == "z":
            px, py = cx + pw, c2 - pd
            vert_sz = sz.z
            target_h = max(0.42, min(0.72, clear_h * 0.32))
            fac = target_h / max(vert_sz, 1e-4)
            max_foot = min(room_w, room_d) * 0.22
            foot = max(sz.x, sz.y) * fac
            if foot > max_foot:
                fac = min(fac, max_foot / max(max(sz.x, sz.y), 1e-4))
            bc_src = Vector(((mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mn.z))
            bc_tgt = Vector((px, py, floor_lv))
        else:
            px, pz = cx + pw, c2 - pd
            vert_sz = sz.y
            target_h = max(0.42, min(0.72, clear_h * 0.32))
            fac = target_h / max(vert_sz, 1e-4)
            max_foot = min(room_w, room_d) * 0.22
            foot = max(sz.x, sz.z) * fac
            if foot > max_foot:
                fac = min(fac, max_foot / max(max(sz.x, sz.z), 1e-4))
            bc_src = Vector(((mn.x + mx.x) * 0.5, mn.y, (mn.z + mx.z) * 0.5))
            bc_tgt = Vector((px, floor_lv, pz))
        m = Matrix.Translation(bc_tgt) @ _uniform_scale_matrix(fac) @ Matrix.Translation(-bc_src)
        handle.matrix_world = m @ handle.matrix_world


def main():
    save_path = effective_save_path()
    glb_export_path = os.path.splitext(save_path)[0] + ".glb"
    do_save = _env_on("DO_SAVE", "1")
    export_glb = _env_on("EXPORT_GLB", "1")

    try:
        bpy.ops.object.select_all(action="DESELECT")
    except Exception:
        pass
    # 先收集占位变换并删除占位物体，再追加（避免 wm.append 名称冲突）
    depsgraph = bpy.context.evaluated_depsgraph_get()
    payloads = []
    rb_mn, rb_mx, axis_up = room_world_bounds()
    if rb_mn is None:
        axis_up = "z"
    for name, src in DEFAULT_FURNITURE_ASSET.items():
        ob = bpy.data.objects.get(name)
        if not ob or ob.type != "MESH":
            if ob:
                print(f"[跳过] {name}: 非 MESH，保留原物体")
            continue
        corners = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
        xs = [c.x for c in corners]
        ys = [c.y for c in corners]
        zs = [c.z for c in corners]
        t_mn = Vector((min(xs), min(ys), min(zs)))
        t_mx = Vector((max(xs), max(ys), max(zs)))
        payloads.append((name, src, t_mn, t_mx, ob))

    for _name, _src, _a, _b, ob_old in payloads:
        bpy.data.objects.remove(ob_old, do_unlink=True)

    for name, src, t_mn, t_mx, _ in payloads:
        if not os.path.isfile(FURNITURE_BLEND):
            break
        try:
            inst = append_object_from_blend(FURNITURE_BLEND, src)
        except Exception as e:
            print(f"[家具] {name} <- {src} 失败: {e}", file=sys.stderr)
            continue
        depsgraph = bpy.context.evaluated_depsgraph_get()
        try:
            fit_and_place_to_placeholder(inst, name, t_mn, t_mx, depsgraph, axis_up)
        except Exception as e:
            print(f"[家具] 摆位 {name} 失败: {e}", file=sys.stderr)

    place_equipment_fan_purifier()

    if do_save:
        bpy.ops.wm.save_as_mainfile(filepath=save_path)
        print(f"已保存: {save_path}")
    else:
        print("DO_SAVE=0，未写入 .blend")

    if export_glb:
        try:
            bpy.ops.export_scene.gltf(
                filepath=glb_export_path,
                export_format="GLB",
                use_selection=False,
                export_apply=True,
            )
            print(f"已导出: {glb_export_path}")
        except Exception as e:
            print(f"导出 GLB 失败（可手工导出）: {e}", file=sys.stderr)


def mcp_replace_furniture_shi_nei(*, save_blend: bool = True, export_glb: bool = False) -> str:
    """
    供 Cursor Blender MCP 的 ``execute_blender_code`` 调用。

    使用前提: Blender 已打开 ``室内.blend``（且建议先 Ctrl+S 一次，保证 ``bpy.data.filepath`` 正确）。

    MCP 调用示例（由助手生成）::

        import replace_furn_placeholders_shi_nei as m
        import importlib
        importlib.reload(m)
        m.mcp_replace_furniture_shi_nei()

    或一行::

        __import__("importlib").import_module(
            "replace_furn_placeholders_shi_nei"
        ).mcp_replace_furniture_shi_nei()

    ``export_glb`` 默认 False：避免 MCP 会话与工作区路径不一致；需要导出时传 ``export_glb=True``。
    """
    os.environ["DO_SAVE"] = "1" if save_blend else "0"
    os.environ["EXPORT_GLB"] = "1" if export_glb else "0"
    fp_before = (bpy.data.filepath or "").strip()
    main()
    fp_after = effective_save_path()
    return (
        f"OK mcp_replace_furniture_shi_nei save_blend={save_blend} export_glb={export_glb}; "
        f"path_before={fp_before or '(empty)'} save_target={fp_after}"
    )


FAN_GROUP_NAME = "Equip_Fan_Group"
LIVING_CORNER_GROUP = "Equip_LivingCorner_FanPurifier"
FAN_COLLECTION_NAME = "风扇"


def _iter_objects_in_collection_tree(coll: bpy.types.Collection):
    """集合及其子集合中的物体（ breadth-first，指针去重）。"""
    seen: set[int] = set()
    stack = [coll]
    while stack:
        c = stack.pop()
        stack.extend(list(c.children))
        for o in c.objects:
            p = o.as_pointer()
            if p not in seen:
                seen.add(p)
                yield o


def _roots_among_objects(objs: list) -> list:
    """在 objs 集合内作为独立子树根出现的物体（父级不在 objs 内）。"""
    s = set(objs)
    return [o for o in objs if o.parent is None or o.parent not in s]


def _union_aabb_from_roots(roots: list, depsgraph) -> tuple[Vector, Vector]:
    inf = 1e30
    bb_min = Vector((inf, inf, inf))
    bb_max = Vector((-inf, -inf, -inf))
    any_ok = False
    for r in roots:
        mn, mx = object_world_aabb(r, depsgraph)
        if mn.x > mx.x:
            continue
        any_ok = True
        bb_min = _vec_min(bb_min, mn)
        bb_max = _vec_max(bb_max, mx)
    if not any_ok:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return bb_min, bb_max


def _floor_slab_plan_aabb(depsgraph) -> tuple[Vector | None, Vector | None]:
    """若存在 Floor_Slab 网格，返回其世界轴对齐包围盒（用于水平落点，贴近真实地板范围）。"""
    o = bpy.data.objects.get("Floor_Slab")
    if not o or o.type != "MESH":
        return None, None
    return object_world_aabb(o, depsgraph)


def _living_equipment_spot_inside_plan(
    rb_mn: Vector,
    rb_mx: Vector,
    axis_up: str,
    anchor_pos: Vector,
    room_w: float,
    room_d: float,
) -> Vector:
    """
    落点取客厅锚点的水平坐标，并夹紧在留边范围内。
    优先用 **Floor_Slab** 的水平 AABB（室内地板 footprint），否则用墙/地板合并包盒。
    不向户型外包盒「几何中心」平移（L 型中空常会把物体推到墙外空处）。
    """
    depsgraph = bpy.context.evaluated_depsgraph_get()
    smn, smx = _floor_slab_plan_aabb(depsgraph)
    if smn is not None and smx is not None:
        if axis_up == "z":
            pl_mn = Vector((smn.x, smn.y, rb_mn.z))
            pl_mx = Vector((smx.x, smx.y, rb_mx.z))
        else:
            pl_mn = Vector((smn.x, rb_mn.y, smn.z))
            pl_mx = Vector((smx.x, rb_mx.y, smx.z))
    else:
        pl_mn, pl_mx = rb_mn, rb_mx

    span = max(min(room_w, room_d), 1e-4)
    margin = max(0.12, min(0.38, span * 0.03))
    if axis_up == "z":
        ax, ay = float(anchor_pos.x), float(anchor_pos.y)
        tx = min(max(ax, pl_mn.x + margin), pl_mx.x - margin)
        ty = min(max(ay, pl_mn.y + margin), pl_mx.y - margin)
        return Vector((tx, ty, 0.0))
    ax, az = float(anchor_pos.x), float(anchor_pos.z)
    tx = min(max(ax, pl_mn.x + margin), pl_mx.x - margin)
    tz = min(max(az, pl_mn.z + margin), pl_mx.z - margin)
    return Vector((tx, 0.0, tz))


def _living_cluster_anchor_pos() -> Vector | None:
    """沙发+茶几+电视柜的世界坐标均值，作客厅区域中心（比单靠 Label 更稳）。"""
    acc = Vector((0.0, 0.0, 0.0))
    n = 0
    for nm in ("Furn_Sofa", "Furn_CoffeeTable", "Furn_TVStand"):
        o = bpy.data.objects.get(nm)
        if o:
            acc += o.matrix_world.translation
            n += 1
    if n == 0:
        return None
    return acc / n


def _floor_scale_equipment(
    handle,
    depsgraph,
    axis_up: str,
    floor_lv: float,
    clear_h: float,
    room_w: float,
    room_d: float,
    *,
    kind: str,
):
    """
    落地等比缩放：风扇与净化器分档，同时限制竖向高度与水平最大跨度，贴近 ``室内.blend`` 户型比例。
    kind: \"fan\" | \"purifier\"
    """
    mn, mx = object_world_aabb(handle, depsgraph)
    sz = aabb_size(mn, mx)
    span_short = max(min(room_w, room_d), 1e-4)
    if kind == "purifier":
        target_h = max(0.44, min(0.72, clear_h * 0.30))
        max_plan = min(span_short * 0.11, 0.42)
    elif kind == "fan":
        target_h = max(0.34, min(0.52, clear_h * 0.195))
        max_plan = min(span_short * 0.195, 0.78)
    else:
        raise ValueError(kind)
    if axis_up == "z":
        vert_sz = sz.z
        plan_span = max(sz.x, sz.y)
        fac = target_h / max(vert_sz, 1e-4)
        if plan_span * fac > max_plan:
            fac = max_plan / max(plan_span, 1e-4)
        bc_src = Vector(((mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mn.z))
        bc_tgt = Vector((bc_src.x, bc_src.y, floor_lv))
    else:
        vert_sz = sz.y
        plan_span = max(sz.x, sz.z)
        fac = target_h / max(vert_sz, 1e-4)
        if plan_span * fac > max_plan:
            fac = max_plan / max(plan_span, 1e-4)
        bc_src = Vector(((mn.x + mx.x) * 0.5, mn.y, (mn.z + mx.z) * 0.5))
        bc_tgt = Vector((bc_src.x, floor_lv, bc_src.z))
    m = Matrix.Translation(bc_tgt) @ _uniform_scale_matrix(fac) @ Matrix.Translation(-bc_src)
    handle.matrix_world = m @ handle.matrix_world


def _purge_fan_purifier_imports():
    delete_equipment_if_present(
        ("Equip_CeilingFan", "Equip_AirPurifier", FAN_GROUP_NAME, LIVING_CORNER_GROUP)
    )
    for o in list(bpy.data.objects):
        if o.type == "MESH" and _mesh_name_is_fan_part(o.name):
            _delete_object_subtree(o)


def mcp_bundle_fan_purifier_living_corner(
    *,
    export_glb: bool = True,
    pack_gap: float = 0.05,
    label_name: str = "Label_客厅",
    fallback_anchor: str = "Furn_Sofa",
) -> str:
    """
    MCP：删除旧风扇/净化器相关物体，重新从 FAN_BLEND / PURIFIER_BLEND 追加，
    合并为单一 EMPTY（LIVING_CORNER_GROUP），以家具簇/标签为锚点、在 Floor_Slab 范围内夹紧后
    用组合 **底面中心** 对齐落点（避免 L 型户型朝几何中心偏移落到墙外）。
    """
    _purge_fan_purifier_imports()
    rb_mn, rb_mx, axis_up = room_world_bounds()
    if rb_mn is None:
        return "fail: no room bounds"
    label_ob = bpy.data.objects.get(label_name)
    cluster = _living_cluster_anchor_pos()
    if cluster is not None:
        anchor_pos = cluster
        anchor_note = "living_cluster(sofa+table+tv)"
    elif label_ob:
        anchor_pos = label_ob.matrix_world.translation
        anchor_note = label_name
    elif (fallback_ob := bpy.data.objects.get(fallback_anchor)):
        anchor_pos = fallback_ob.matrix_world.translation
        anchor_note = fallback_ob.name
    else:
        return f"fail: no {label_name}, no living cluster, no {fallback_anchor}"
    if not os.path.isfile(FAN_BLEND):
        return f"fail: missing fan {FAN_BLEND}"
    if not os.path.isfile(PURIFIER_BLEND):
        return f"fail: missing purifier {PURIFIER_BLEND}"

    floor_lv, ceil_lv = room_floor_ceiling(rb_mn, rb_mx, axis_up)
    clear_h = max(ceil_lv - floor_lv, 1e-4)
    room_w, room_d = room_plan_size(rb_mn, rb_mx, axis_up)
    depsgraph = bpy.context.evaluated_depsgraph_get()

    added_f = append_all_objects_from_small_blend(FAN_BLEND)
    added_f = purge_cameras_lights_from_import(added_f)
    fan_h = bundle_imported_roots_as_empty("_FanImportTmp", added_f)
    _floor_scale_equipment(
        fan_h, depsgraph, axis_up, floor_lv, clear_h, room_w, room_d, kind="fan"
    )

    depsgraph = bpy.context.evaluated_depsgraph_get()
    added_p = append_all_objects_from_small_blend(PURIFIER_BLEND)
    added_p = purge_cameras_lights_from_import(added_p)
    pur_h = bundle_imported_roots_as_empty("_PurImportTmp", added_p)
    _floor_scale_equipment(
        pur_h, depsgraph, axis_up, floor_lv, clear_h, room_w, room_d, kind="purifier"
    )

    depsgraph = bpy.context.evaluated_depsgraph_get()
    fmn, fmx = object_world_aabb(fan_h, depsgraph)
    pmn, pmx = object_world_aabb(pur_h, depsgraph)

    if axis_up == "z":
        along_x = room_w >= room_d
        if along_x:
            shift = Vector(
                (
                    fmx.x + pack_gap - pmn.x,
                    ((fmn.y + fmx.y) - (pmn.y + pmx.y)) * 0.5,
                    0.0,
                )
            )
        else:
            shift = Vector(
                (
                    ((fmn.x + fmx.x) - (pmn.x + pmx.x)) * 0.5,
                    fmx.y + pack_gap - pmn.y,
                    0.0,
                )
            )
    else:
        along_x = room_w >= room_d
        if along_x:
            shift = Vector((fmx.x + pack_gap - pmn.x, 0.0, ((fmn.z + fmx.z) - (pmn.z + pmx.z)) * 0.5))
        else:
            shift = Vector((((fmn.x + fmx.x) - (pmn.x + pmx.x)) * 0.5, 0.0, fmx.z + pack_gap - pmn.z))

    pur_h.matrix_world = Matrix.Translation(shift) @ pur_h.matrix_world

    root = bpy.data.objects.new(LIVING_CORNER_GROUP, None)
    bpy.context.scene.collection.objects.link(root)
    parent_preserve_world(fan_h, root)
    parent_preserve_world(pur_h, root)

    spot = _living_equipment_spot_inside_plan(
        rb_mn, rb_mx, axis_up, anchor_pos, room_w, room_d
    )
    depsgraph = bpy.context.evaluated_depsgraph_get()
    gmn, gmx = object_world_aabb(root, depsgraph)
    if axis_up == "z":
        bc = Vector(((gmn.x + gmx.x) * 0.5, (gmn.y + gmx.y) * 0.5, gmn.z))
        tgt = Vector((spot.x, spot.y, floor_lv))
    else:
        bc = Vector(((gmn.x + gmx.x) * 0.5, gmn.y, (gmn.z + gmx.z) * 0.5))
        tgt = Vector((spot.x, floor_lv, spot.z))
    root.matrix_world = Matrix.Translation(tgt - bc) @ root.matrix_world

    depsgraph = bpy.context.evaluated_depsgraph_get()
    gmn_snap, _ = object_world_aabb(root, depsgraph)
    if axis_up == "z":
        dz = floor_lv - gmn_snap.z
        if abs(dz) > 1e-4:
            root.matrix_world = Matrix.Translation((0.0, 0.0, dz)) @ root.matrix_world
    else:
        dy = floor_lv - gmn_snap.y
        if abs(dy) > 1e-4:
            root.matrix_world = Matrix.Translation((0.0, dy, 0.0)) @ root.matrix_world

    sp = effective_save_path()
    bpy.ops.wm.save_as_mainfile(filepath=sp)
    out = f"OK {LIVING_CORNER_GROUP} anchor={anchor_note} saved={sp}"
    if export_glb:
        gp = os.path.splitext(sp)[0] + ".glb"
        bpy.ops.export_scene.gltf(
            filepath=gp,
            export_format="GLB",
            use_selection=False,
            export_apply=True,
        )
        out += f" glb={gp}"
    return out


def mcp_move_living_corner_equipment_to_spot(
    *,
    export_glb: bool = True,
    label_name: str = "Label_客厅",
    fallback_anchor: str = "Furn_Sofa",
) -> str:
    """
    MCP：不删不重导，仅将已有 ``Equip_LivingCorner_FanPurifier`` 按当前逻辑（家具簇锚点 +
    ``Floor_Slab`` 水平范围夹紧）平移到地面并保存。完整重导若报 StructRNA，可先试本函数。
    """
    root = bpy.data.objects.get(LIVING_CORNER_GROUP)
    if not root:
        return f"fail: no {LIVING_CORNER_GROUP}"
    rb_mn, rb_mx, axis_up = room_world_bounds()
    if rb_mn is None:
        return "fail: no room bounds"
    label_ob = bpy.data.objects.get(label_name)
    cluster = _living_cluster_anchor_pos()
    if cluster is not None:
        anchor_pos = cluster
        anchor_note = "living_cluster(sofa+table+tv)"
    elif label_ob:
        anchor_pos = label_ob.matrix_world.translation
        anchor_note = label_name
    elif (fallback_ob := bpy.data.objects.get(fallback_anchor)):
        anchor_pos = fallback_ob.matrix_world.translation
        anchor_note = fallback_ob.name
    else:
        return f"fail: no {label_name}, no living cluster, no {fallback_anchor}"
    floor_lv, ceil_lv = room_floor_ceiling(rb_mn, rb_mx, axis_up)
    room_w, room_d = room_plan_size(rb_mn, rb_mx, axis_up)
    spot = _living_equipment_spot_inside_plan(
        rb_mn, rb_mx, axis_up, anchor_pos, room_w, room_d
    )
    depsgraph = bpy.context.evaluated_depsgraph_get()
    gmn, gmx = object_world_aabb(root, depsgraph)
    if axis_up == "z":
        bc = Vector(((gmn.x + gmx.x) * 0.5, (gmn.y + gmx.y) * 0.5, gmn.z))
        tgt = Vector((spot.x, spot.y, floor_lv))
        s2 = spot.y
    else:
        bc = Vector(((gmn.x + gmx.x) * 0.5, gmn.y, (gmn.z + gmx.z) * 0.5))
        tgt = Vector((spot.x, floor_lv, spot.z))
        s2 = spot.z
    root.matrix_world = Matrix.Translation(tgt - bc) @ root.matrix_world
    depsgraph = bpy.context.evaluated_depsgraph_get()
    gmn_snap, _ = object_world_aabb(root, depsgraph)
    if axis_up == "z":
        dz = floor_lv - gmn_snap.z
        if abs(dz) > 1e-4:
            root.matrix_world = Matrix.Translation((0.0, 0.0, dz)) @ root.matrix_world
    else:
        dy = floor_lv - gmn_snap.y
        if abs(dy) > 1e-4:
            root.matrix_world = Matrix.Translation((0.0, dy, 0.0)) @ root.matrix_world
    sp = effective_save_path()
    bpy.ops.wm.save_as_mainfile(filepath=sp)
    out = (
        f"OK move {LIVING_CORNER_GROUP} anchor={anchor_note} "
        f"spot=({spot.x:.2f},{s2:.2f}) saved={sp}"
    )
    if export_glb:
        gp = os.path.splitext(sp)[0] + ".glb"
        bpy.ops.export_scene.gltf(
            filepath=gp,
            export_format="GLB",
            use_selection=False,
            export_apply=True,
        )
        out += f" glb={gp}"
    return out


def mcp_move_fan_collection_to_living_room(
    *,
    collection_name: str | None = None,
    export_glb: bool = True,
    label_name: str = "Label_客厅",
    fallback_anchor: str = "Furn_Sofa",
) -> str:
    """
    MCP：将指定集合（默认 ``风扇``）内全部物体视作一组：对集合内各 **场景根** 施加同一平移，
    使合并包围盒底面中心落到客厅锚点 + ``Floor_Slab`` 夹紧位置并贴地，然后保存/可选导出 glb。

    集合名可通过参数 ``collection_name`` 或环境变量 ``FAN_COLLECTION`` 覆盖。
    """
    coll_nm = (collection_name or os.environ.get("FAN_COLLECTION") or FAN_COLLECTION_NAME).strip()
    coll = bpy.data.collections.get(coll_nm)
    if not coll:
        return f"fail: no collection {coll_nm!r}"
    objs = list(_iter_objects_in_collection_tree(coll))
    if not objs:
        return f"fail: empty collection {coll_nm!r}"
    roots = _roots_among_objects(objs)
    if not roots:
        return "fail: no root objects in collection"

    rb_mn, rb_mx, axis_up = room_world_bounds()
    if rb_mn is None:
        return "fail: no room bounds"
    label_ob = bpy.data.objects.get(label_name)
    cluster = _living_cluster_anchor_pos()
    if cluster is not None:
        anchor_pos = cluster
        anchor_note = "living_cluster(sofa+table+tv)"
    elif label_ob:
        anchor_pos = label_ob.matrix_world.translation
        anchor_note = label_name
    elif (fallback_ob := bpy.data.objects.get(fallback_anchor)):
        anchor_pos = fallback_ob.matrix_world.translation
        anchor_note = fallback_ob.name
    else:
        return f"fail: no {label_name}, no living cluster, no {fallback_anchor}"

    floor_lv, ceil_lv = room_floor_ceiling(rb_mn, rb_mx, axis_up)
    room_w, room_d = room_plan_size(rb_mn, rb_mx, axis_up)
    spot = _living_equipment_spot_inside_plan(
        rb_mn, rb_mx, axis_up, anchor_pos, room_w, room_d
    )
    depsgraph = bpy.context.evaluated_depsgraph_get()
    gmn, gmx = _union_aabb_from_roots(roots, depsgraph)
    if gmn.x > gmx.x:
        return "fail: could not compute fan group bbox"
    if axis_up == "z":
        bc = Vector(((gmn.x + gmx.x) * 0.5, (gmn.y + gmx.y) * 0.5, gmn.z))
        tgt = Vector((spot.x, spot.y, floor_lv))
        s2 = spot.y
    else:
        bc = Vector(((gmn.x + gmx.x) * 0.5, gmn.y, (gmn.z + gmx.z) * 0.5))
        tgt = Vector((spot.x, floor_lv, spot.z))
        s2 = spot.z
    delta = tgt - bc
    t = Matrix.Translation(delta)
    for r in roots:
        r.matrix_world = t @ r.matrix_world

    depsgraph = bpy.context.evaluated_depsgraph_get()
    gmn2, gmx2 = _union_aabb_from_roots(roots, depsgraph)
    if axis_up == "z":
        dz = floor_lv - gmn2.z
        if abs(dz) > 1e-4:
            tz = Matrix.Translation((0.0, 0.0, dz))
            for r in roots:
                r.matrix_world = tz @ r.matrix_world
    else:
        dy = floor_lv - gmn2.y
        if abs(dy) > 1e-4:
            ty = Matrix.Translation((0.0, dy, 0.0))
            for r in roots:
                r.matrix_world = ty @ r.matrix_world

    sp = effective_save_path()
    bpy.ops.wm.save_as_mainfile(filepath=sp)
    out = (
        f"OK move_collection {coll_nm!r} n_roots={len(roots)} anchor={anchor_note} "
        f"spot=({spot.x:.2f},{s2:.2f}) saved={sp}"
    )
    if export_glb:
        gp = os.path.splitext(sp)[0] + ".glb"
        bpy.ops.export_scene.gltf(
            filepath=gp,
            export_format="GLB",
            use_selection=False,
            export_apply=True,
        )
        out += f" glb={gp}"
    return out


def _mesh_name_is_fan_part(name: str) -> bool:
    if not name:
        return False
    if name.startswith("GF_"):
        return True
    if "BladeProto" in name or "GF_BackWire" in name:
        return True
    return False


def collect_fan_meshes_from_scene() -> list:
    """收集场景中所有吊扇碎片（含已从父级脱落的 GF_* 网格）。"""
    seen = set()
    out = []

    def add(ob):
        if ob.type != "MESH" or ob.as_pointer() in seen:
            return
        seen.add(ob.as_pointer())
        out.append(ob)

    for root_name in ("Equip_CeilingFan", FAN_GROUP_NAME):
        root = bpy.data.objects.get(root_name)
        if root:

            def walk(o):
                add(o)
                for ch in o.children:
                    walk(ch)

            walk(root)

    for o in bpy.data.objects:
        if _mesh_name_is_fan_part(o.name):
            add(o)

    return out


def consolidate_fan_to_second_bedroom(
    label_name: str = "Label_次卧",
    bed_name: str = "Furn_Bed_Second",
) -> str:
    """
    将散落的风扇网格统一父级到单个 EMPTY（FAN_GROUP_NAME），缩放到落地尺寸，
    摆放到次卧（优先用次卧床锚点，其次用文字标签）。
    """
    rb_mn, rb_mx, axis_up = room_world_bounds()
    if rb_mn is None:
        return "fail: no room bounds"

    meshes = collect_fan_meshes_from_scene()
    if not meshes:
        return "fail: no fan meshes found"

    for o in meshes:
        if o.name not in bpy.data.objects:
            continue
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw

    for nm in ("Equip_CeilingFan", FAN_GROUP_NAME):
        o = bpy.data.objects.get(nm)
        if o:
            _delete_object_subtree(o)

    meshes = [o for o in meshes if o.name in bpy.data.objects]
    if not meshes:
        return "fail: meshes lost after cleanup"

    root = bpy.data.objects.new(FAN_GROUP_NAME, None)
    bpy.context.scene.collection.objects.link(root)
    for o in meshes:
        parent_preserve_world(o, root)

    anchor = bpy.data.objects.get(bed_name) or bpy.data.objects.get(label_name)
    if not anchor:
        return f"fail: no anchor {bed_name}/{label_name}"

    depsgraph = bpy.context.evaluated_depsgraph_get()
    amn, amx = object_world_aabb(anchor, depsgraph)
    floor_lv, _ = room_floor_ceiling(rb_mn, rb_mx, axis_up)

    if axis_up == "z":
        tx, ty = (amn.x + amx.x) * 0.5, (amn.y + amx.y) * 0.5
        tz = max(amn.z, floor_lv) + 0.03
    else:
        tx, tz = (amn.x + amx.x) * 0.5, (amn.z + amx.z) * 0.5
        ty = max(amn.y, floor_lv) + 0.03

    mn, mx = object_world_aabb(root, depsgraph)
    s_sz = aabb_size(mn, mx)
    target_h = float(os.environ.get("FAN_FLOOR_HEIGHT", "0.42"))
    fac = target_h / max(s_sz.z, 1e-4) if axis_up == "z" else target_h / max(s_sz.y, 1e-4)
    max_foot = float(os.environ.get("FAN_FLOOR_SPAN", "0.5"))
    if axis_up == "z":
        if max(s_sz.x, s_sz.y) * fac > max_foot:
            fac = min(fac, max_foot / max(max(s_sz.x, s_sz.y), 1e-4))
        bc_src = Vector(((mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mn.z))
        bc_tgt = Vector((tx, ty, tz))
    else:
        if max(s_sz.x, s_sz.z) * fac > max_foot:
            fac = min(fac, max_foot / max(max(s_sz.x, s_sz.z), 1e-4))
        bc_src = Vector(((mn.x + mx.x) * 0.5, mn.y, (mn.z + mx.z) * 0.5))
        bc_tgt = Vector((tx, ty, tz))

    m = Matrix.Translation(bc_tgt) @ _uniform_scale_matrix(fac) @ Matrix.Translation(-bc_src)
    root.matrix_world = m @ root.matrix_world
    return f"OK fan_group n_meshes={len(meshes)} anchor={anchor.name}"


def mcp_fan_second_bedroom_bundle_and_purifier(*, export_glb: bool = True) -> str:
    """
    MCP：风扇碎片 → 单一 Equip_Fan_Group 落到 Label_次卧；并仅重新导入/摆放空气净化器。
    """
    msg_fan = consolidate_fan_to_second_bedroom()
    os.environ["SKIP_FAN"] = "1"
    try:
        if "SKIP_PURIFIER" in os.environ:
            del os.environ["SKIP_PURIFIER"]
        place_equipment_fan_purifier()
    finally:
        del os.environ["SKIP_FAN"]

    sp = effective_save_path()
    bpy.ops.wm.save_as_mainfile(filepath=sp)
    out = f"{msg_fan}; purifier_refreshed; saved={sp}"
    if export_glb:
        gp = os.path.splitext(sp)[0] + ".glb"
        bpy.ops.export_scene.gltf(
            filepath=gp,
            export_format="GLB",
            use_selection=False,
            export_apply=True,
        )
        out += f" glb={gp}"
    return out


def mcp_reequipment_save(*, export_glb: bool = True) -> str:
    """MCP：仅按当前房间包围盒重摆风扇+净化器（已修正 Z-up），保存/导出。"""
    if "SKIP_FAN" in os.environ:
        del os.environ["SKIP_FAN"]
    if "SKIP_PURIFIER" in os.environ:
        del os.environ["SKIP_PURIFIER"]
    place_equipment_fan_purifier()
    sp = effective_save_path()
    bpy.ops.wm.save_as_mainfile(filepath=sp)
    out = f"OK reequipment saved={sp}"
    if export_glb:
        gp = os.path.splitext(sp)[0] + ".glb"
        bpy.ops.export_scene.gltf(
            filepath=gp,
            export_format="GLB",
            use_selection=False,
            export_apply=True,
        )
        out += f" glb={gp}"
    return out


def mcp_refan_and_save(*, export_glb: bool = True) -> str:
    """MCP：仅删除并重摆风扇（根物体曾误选 CAMERA 时可调用），然后保存/可选导出 glb。"""
    os.environ["SKIP_PURIFIER"] = "1"
    place_equipment_fan_purifier()
    del os.environ["SKIP_PURIFIER"]
    sp = effective_save_path()
    bpy.ops.wm.save_as_mainfile(filepath=sp)
    out = f"OK refan saved={sp}"
    if export_glb:
        gp = os.path.splitext(sp)[0] + ".glb"
        bpy.ops.export_scene.gltf(
            filepath=gp,
            export_format="GLB",
            use_selection=False,
            export_apply=True,
        )
        out += f" glb={gp}"
    return out


if __name__ == "__main__":
    main()
