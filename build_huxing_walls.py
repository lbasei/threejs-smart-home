# -*- coding: utf-8 -*-
"""
Blender 墙体 — 与「大矩形 + 西北凹口」户型一致
============================================
坐标：西南角 (0,0)，X 东、Y 北、Z 上（毫米 → 米）。

流程（固定）：
  1）外墙：metadata.envelope 矩形 9334×9743（可调）空心壳，墙厚 outerThicknessMm；
     布尔差集挖出 northwestNotch（入户凹口，与 CAD 483+1026 对齐）。
  2）内墙：仅合并 walls 中「分割房间」的线段（w002/w005、隔墙 w008～w013、北中区 w014～w019、南加厚 w021/w022），
     不再用 w001/w007/w023 等折线当外轮廓。
  3）门窗：openings 布尔差集。

w003 与 w002 同轴，只建 w002。
"""

from __future__ import annotations

import bpy
import bmesh
import json
import math
import os

JSON_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "huxing.json")
MM = 0.001
EPS_LEN = 0.002
FLOOR_MARGIN_MM = 80.0

# 参与「内部分割」的墙段 id（不含任何旧外轮廓折线）
INTERIOR_WALL_IDS = [
    "w002",
    "w005",
    "w008",
    "w009",
    "w010",
    "w011",
    "w012",
    "w013",
    "w014",
    "w015",
    "w016",
    "w017",
    "w018",
    "w019",
    "w021",
    "w022",
]


def _bsdf(mat):
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def _clear_meshes():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)


def _coord_transform(meta: dict):
    ct = meta.get("coordinateTransform") or {}
    flip = bool(ct.get("flipY", False))
    y_max = float(ct.get("yMax", meta.get("totalSize", {}).get("depthNorthSouth", 9743)))

    def tx(x):
        return float(x)

    def ty(y):
        return y_max - float(y) if flip else float(y)

    return tx, ty, flip


def _add_vertical_prism(
    bm: bmesh.types.BMesh,
    ax_mm: float,
    ay_mm: float,
    bx_mm: float,
    by_mm: float,
    th_mm: float,
    h_mm: float,
    flip_normal: bool = False,
):
    ax, ay = ax_mm * MM, ay_mm * MM
    bx, by = bx_mm * MM, by_mm * MM
    th, H = th_mm * MM, h_mm * MM
    dx, dy = bx - ax, by - ay
    L = math.hypot(dx, dy)
    if L < 1e-12:
        return
    ux, uy = dx / L, dy / L
    ix, iy = -uy, ux
    if flip_normal:
        ix, iy = -ix, -iy
    ox, oy = -ix, -iy
    h2 = th * 0.5
    axp = ax - ux * EPS_LEN
    ayp = ay - uy * EPS_LEN
    bxp = bx + ux * EPS_LEN
    byp = by + uy * EPS_LEN

    def corner(px, py, z):
        return bm.verts.new((px, py, z))

    v0 = corner(axp + ox * h2, ayp + oy * h2, 0.0)
    v1 = corner(axp + ix * h2, ayp + iy * h2, 0.0)
    v2 = corner(bxp + ix * h2, byp + iy * h2, 0.0)
    v3 = corner(bxp + ox * h2, byp + oy * h2, 0.0)
    v4 = corner(v0.co.x, v0.co.y, H)
    v5 = corner(v1.co.x, v1.co.y, H)
    v6 = corner(v2.co.x, v2.co.y, H)
    v7 = corner(v3.co.x, v3.co.y, H)

    bm.faces.new((v0, v1, v2, v3))
    bm.faces.new((v4, v5, v6, v7))
    bm.faces.new((v0, v3, v7, v4))
    bm.faces.new((v1, v2, v6, v5))
    bm.faces.new((v0, v1, v5, v4))
    bm.faces.new((v3, v2, v6, v7))


def _bmesh_hollow_rectangle(bw_m: float, bh_m: float, t_m: float, h_m: float) -> bmesh.types.BMesh:
    """XY 上轴对齐矩形空心竖直壳，Z 0..h_m。"""
    bm = bmesh.new()
    t = t_m
    H = h_m
    Ob = [
        (0, 0, 0),
        (bw_m, 0, 0),
        (bw_m, bh_m, 0),
        (0, bh_m, 0),
    ]
    Ib = [
        (t, t, 0),
        (bw_m - t, t, 0),
        (bw_m - t, bh_m - t, 0),
        (t, bh_m - t, 0),
    ]
    Ot = [(p[0], p[1], H) for p in Ob]
    It = [(p[0], p[1], H) for p in Ib]

    def v(p):
        return bm.verts.new(p)

    Obv = [v(p) for p in Ob]
    Otv = [v(p) for p in Ot]
    Ibv = [v(p) for p in Ib]
    Itv = [v(p) for p in It]

    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((Obv[i], Obv[j], Ibv[j], Ibv[i]))
        bm.faces.new((Otv[i], Itv[i], Itv[j], Otv[j]))
        bm.faces.new((Obv[i], Otv[i], Otv[j], Obv[j]))
        bm.faces.new((Ibv[i], Ibv[j], Itv[j], Itv[i]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def _boolean_diff(target, cx, cy, cz, sx, sy, sz, name):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(cx, cy, cz))
    c = bpy.context.active_object
    c.name = name
    c.scale = (sx, sy, sz)
    m = target.modifiers.new(name, "BOOLEAN")
    m.operation = "DIFFERENCE"
    m.object = c
    m.solver = "EXACT"
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=name)
    bpy.data.objects.remove(c, do_unlink=True)


def _boolean_union(target, other, name):
    m = target.modifiers.new(name, "BOOLEAN")
    m.operation = "UNION"
    m.object = other
    m.solver = "EXACT"
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=name)
    bpy.data.objects.remove(other, do_unlink=True)


def _apply_notch(shell, env: dict, tx, ty):
    nw = env["northwestNotch"]
    bh = float(env["depthMm"])
    Hm = float(env["heightMm"]) * MM
    ot = float(env["outerThicknessMm"])
    from_w = float(nw["fromWestMm"])
    ow = float(nw["openingWidthMm"])
    ds = float(nw["depthSouthMm"])
    pad_w = float(nw.get("padWestMm", 0))
    pad_e = float(nw.get("padEastMm", 0))
    pocket_w_mm = pad_w + from_w + ow + ot + pad_e
    cx_mm = pocket_w_mm * 0.5
    cy_mm = bh - ds * 0.5
    cx = tx(cx_mm) * MM
    cy = ty(cy_mm) * MM
    sx = (pocket_w_mm * 0.5 + 0.08) * MM
    sy = (ds * 0.5 + 0.12) * MM
    sz = Hm * 0.5 + 0.04
    _boolean_diff(shell, cx, cy, Hm * 0.5, sx, sy, sz, "BOOL_NOTCH_NW")


def _apply_openings(shell, openings, tx, ty):
    for op in openings:
        oid = op["id"]
        if op["type"] == "entranceDoor":
            p = op["position"]
            s = op["size"]
            cx = tx(p["x"]) * MM
            py_m = ty(p["y"]) * MM
            cz = s["height"] * 0.5 * MM
            hw = s["width"] * 0.5 * MM
            hh = s["height"] * 0.5 * MM
            _boolean_diff(shell, cx, py_m + 0.38, cz, hw + 0.08 * MM, 0.5, hh + 0.06 * MM, "D_" + oid)
            continue
        if op["type"] != "window":
            continue
        p = op["position"]
        s = op["size"]
        sill = op.get("sillHeight", 900)
        px, py = p["x"], p["y"]
        w, h = s["width"], s["height"]
        px_m = tx(px) * MM
        py_m = ty(py) * MM
        cz0 = sill * MM
        cz1 = (sill + h) * MM
        cz = (cz0 + cz1) * 0.5
        hz = (cz1 - cz0) * 0.5 + 0.06 * MM
        y_south = ty(0) * MM

        if oid in ("w001", "w002", "w003") or abs(py) < 0.001:
            hw = w * 0.5 * MM
            _boolean_diff(shell, px_m, y_south, cz, hw + 0.08 * MM, 0.75 * MM, hz, "D_" + oid)
        elif oid == "w004":
            hw = w * 0.5 * MM
            _boolean_diff(shell, tx(4599) * MM + 0.38, py_m, cz, 0.45, hw + 0.08 * MM, hz, "D_" + oid)
        elif oid == "w005":
            _boolean_diff(
                shell,
                px_m,
                ty(7000) * MM + 0.38,
                cz,
                w * 0.5 * MM + 0.08 * MM,
                0.45,
                hz,
                "D_" + oid,
            )
        elif oid == "w006":
            hw = w * 0.5 * MM
            _boolean_diff(shell, tx(9334) * MM + 0.38, py_m, cz, 0.45, hw + 0.08 * MM, hz, "D_" + oid)
        else:
            if py >= 8700:
                _boolean_diff(shell, px_m, py_m + 0.38, cz, w * 0.5 * MM + 0.08 * MM, 0.45, hz, "D_" + oid)
            else:
                _boolean_diff(shell, px_m + 0.38, py_m, cz, 0.45, w * 0.5 * MM + 0.08 * MM, hz, "D_" + oid)


def build_from_json(path=None):
    path = path or JSON_PATH
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)

    meta = data["metadata"]
    tx, ty, flip_y = _coord_transform(meta)
    ts = meta["totalSize"]
    env = meta.get("envelope")
    if not env:
        env = {
            "widthMm": ts["widthEastWest"],
            "depthMm": ts["depthNorthSouth"],
            "heightMm": 2800,
            "outerThicknessMm": meta.get("wallThickness", {}).get("mainWall", 240),
            "northwestNotch": {
                "fromWestMm": 483,
                "openingWidthMm": 1026,
                "depthSouthMm": 1500,
                "padWestMm": 120,
                "padEastMm": 120,
            },
        }

    bw_mm = float(env["widthMm"])
    bh_mm = float(env["depthMm"])
    h_mm = float(env.get("heightMm", 2800))
    t_mm = float(env.get("outerThicknessMm", 240))

    bw_m = bw_mm * MM
    bh_m = bh_mm * MM
    t_m = t_mm * MM
    h_m = h_mm * MM

    wall_by_id = {w["id"]: w for w in data["walls"]}
    openings = data["openings"]

    _clear_meshes()
    col = bpy.context.scene.collection

    # 地板：满铺包络 + 边距
    fm = FLOOR_MARGIN_MM * MM
    bpy.ops.mesh.primitive_plane_add(size=1, location=((bw_m + 2 * fm) * 0.5, (bh_m + 2 * fm) * 0.5, 0))
    floor = bpy.context.active_object
    floor.name = "Floor_Plan"
    floor.scale = ((bw_m + 2 * fm) * 0.5, (bh_m + 2 * fm) * 0.5, 1)
    mat_floor = bpy.data.materials.new("Mat_Floor")
    mat_floor.use_nodes = True
    _bsdf(mat_floor).inputs["Base Color"].default_value = (0.5, 0.48, 0.44, 1)
    floor.data.materials.append(mat_floor)

    bpy.ops.object.empty_add(type="PLAIN_AXES", radius=0.2, location=(tx(0) * MM, ty(0) * MM, 0))
    eo = bpy.context.active_object
    eo.name = "Origin_SW_西南角"

    mat_wall = bpy.data.materials.new("Mat_Wall")
    mat_wall.use_nodes = True
    _bsdf(mat_wall).inputs["Base Color"].default_value = (0.74, 0.72, 0.68, 1)

    # —— 1）矩形空心外墙 ——
    bm = _bmesh_hollow_rectangle(bw_m, bh_m, t_m, h_m)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02)
    mesh = bpy.data.meshes.new("Walls_All")
    bm.to_mesh(mesh)
    bm.free()
    shell = bpy.data.objects.new("Walls_All", mesh)
    col.objects.link(shell)
    shell.data.materials.append(mat_wall)

    _apply_notch(shell, env, tx, ty)

    # —— 2）内隔墙并集 ——
    bm_i = bmesh.new()
    for wid in INTERIOR_WALL_IDS:
        w = wall_by_id.get(wid)
        if not w:
            continue
        if w["id"] == "w003":
            continue
        _add_vertical_prism(
            bm_i,
            tx(w["start"]["x"]),
            ty(w["start"]["y"]),
            tx(w["end"]["x"]),
            ty(w["end"]["y"]),
            float(w["thickness"]),
            float(w.get("height", h_mm)),
            flip_normal=False,
        )
    bmesh.ops.remove_doubles(bm_i, verts=bm_i.verts, dist=0.025)
    bmesh.ops.recalc_face_normals(bm_i, faces=bm_i.faces)
    mi = bpy.data.meshes.new("_interior")
    bm_i.to_mesh(mi)
    bm_i.free()
    obj_i = bpy.data.objects.new("_interior", mi)
    col.objects.link(obj_i)
    _boolean_union(shell, obj_i, "UNION_INTERIOR")

    # —— 3）门窗 ——
    _apply_openings(shell, openings, tx, ty)

    shell.data.materials.clear()
    shell.data.materials.append(mat_wall)
    print(
        "OK 矩形外壳+凹口+内墙 | v",
        len(shell.data.vertices),
        "f",
        len(shell.data.polygons),
        "|",
        int(bw_mm),
        "x",
        int(bh_mm),
        "mm flipY=",
        flip_y,
    )
    return shell


if __name__ == "__main__":
    build_from_json()
