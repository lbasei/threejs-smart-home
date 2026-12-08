"""
从 huxing.svg 生成：
  - huxing_plan_only.svg：白墙 + 黄绿窗洞线（给 Inkscape/对照）
  - huxing_walls_for_blender.svg：仅白墙（Blender 建墙用，避免与窗线 merge）
  - huxing_window_markers_only.svg：仅窗洞黄绿线（脚本解析毫米坐标单独建窗洞物体）

  清洗步骤：去图框/尺寸/标注色组、虚线、外框 polyline、文字圆；去指北针；
  去「全部 x ≥ 874」的图框 polyline（874.141 为界）；去空 <g>。

运行：python scripts/build_huxing_plan_only.py
"""
from __future__ import annotations

import copy
import io
import re
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "huxing.svg"
OUT = ROOT / "huxing_plan_only.svg"
OUT_WALLS_BLENDER = ROOT / "huxing_walls_for_blender.svg"
OUT_WINDOW_MARKERS = ROOT / "huxing_window_markers_only.svg"

STROKE_RM = (
    "132,132,132",
    "0,153,153",
    "255,0,0",
    "255,255,0",
    "91,91,91",
)


def localname(tag: str) -> str:
    return tag.split("}")[-1] if "}" in tag else tag


def group_bad(g: ET.Element) -> bool:
    for a in ("stroke", "fill"):
        v = g.attrib.get(a, "")
        for p in STROKE_RM:
            if p in v:
                return True
    return False


def clean_parent(parent: ET.Element) -> None:
    for child in list(parent):
        t = localname(child.tag)
        if t == "g":
            if group_bad(child):
                parent.remove(child)
                continue
            clean_parent(child)
        elif t in ("text", "tspan", "circle"):
            parent.remove(child)
        elif t == "polyline":
            pts = child.attrib.get("points", "")
            p0 = pts.strip()
            if child.attrib.get("stroke-dasharray"):
                parent.remove(child)
            elif "62.9152,125.336" in pts:
                parent.remove(child)
            elif p0.startswith("102.855,748.374"):
                parent.remove(child)


def strip_green_window_groups(parent: ET.Element) -> None:
    """去掉窗洞示意黄绿组；仅用于 Blender 专用墙线 SVG，保留 huxing_plan_only.svg 中的窗洞线。"""
    for child in list(parent):
        if localname(child.tag) != "g":
            continue
        stroke = child.attrib.get("stroke", "")
        if "191,255,0" in stroke:
            parent.remove(child)
            continue
        strip_green_window_groups(child)


def find_first_green_window_group(parent: ET.Element) -> ET.Element | None:
    for child in parent:
        if localname(child.tag) == "g":
            if "191,255,0" in child.attrib.get("stroke", ""):
                return child
            hit = find_first_green_window_group(child)
            if hit is not None:
                return hit
    return None


def strip_empty_groups(parent: ET.Element) -> None:
    """去掉无子元素的 <g>，避免 Blender 导入空组产生异常对象。"""
    for child in list(parent):
        if localname(child.tag) != "g":
            continue
        strip_empty_groups(child)
        if len(child) == 0:
            parent.remove(child)


def strip_direction_groups(parent: ET.Element) -> None:
    """移除罗盘弧线段组、指北 N 三角组。

    仅当该 <g> 下没有直接子 polyline 时才整组删除，避免误删与图框线混在同一组里的户型墙线。
    """
    for child in list(parent):
        if localname(child.tag) != "g":
            continue
        strip_direction_groups(child)
        direct_polys = [c for c in child if localname(c.tag) == "polyline"]
        if direct_polys:
            continue
        paths = [
            c for c in child if localname(c.tag) == "path" and c.attrib.get("d")
        ]
        if not paths:
            continue
        d0 = paths[0].attrib["d"].strip()
        if d0.startswith("M899.287,166.564"):
            parent.remove(child)
            continue
        if len(paths) <= 4 and all("824.197" in c.attrib["d"] for c in paths):
            parent.remove(child)


TITLE_X_MIN_MM = 874.0


def strip_title_polylines_et(parent: ET.Element) -> int:
    """删除所有 x 坐标均 ≥874 的 polyline（图框区；户型在竖线 874.141 左侧仍可有 x>865 的墙）。"""
    removed = 0

    def all_x_in_title_band(pts: str) -> bool:
        parts = [p for p in pts.replace(",", " ").split() if p]
        try:
            xs = [float(parts[i]) for i in range(0, len(parts), 2)]
        except (ValueError, IndexError):
            return False
        return bool(xs) and min(xs) >= TITLE_X_MIN_MM

    for child in list(parent):
        t = localname(child.tag)
        if t == "g":
            removed += strip_title_polylines_et(child)
        elif t == "polyline":
            pts = child.attrib.get("points", "")
            if all_x_in_title_band(pts):
                parent.remove(child)
                removed += 1
    return removed


def strip_title_polylines_lines(lines: list[str]) -> tuple[list[str], int]:
    def all_x_in_title_band(pts: str) -> bool:
        nums = [float(x) for x in re.split(r"[\s,]+", pts.strip()) if x]
        xs = nums[0::2]
        return bool(xs) and min(xs) >= TITLE_X_MIN_MM

    out: list[str] = []
    removed = 0
    for line in lines:
        if "<polyline points=" in line:
            m = re.search(r'points="([^"]+)"', line)
            if m and all_x_in_title_band(m.group(1)):
                removed += 1
                continue
        out.append(line)
    return out, removed


def main() -> None:
    if not SRC.is_file():
        raise FileNotFoundError(SRC)

    tree = ET.parse(SRC)
    root = tree.getroot()
    clean_parent(root)
    n_title_et = strip_title_polylines_et(root)
    strip_direction_groups(root)
    strip_empty_groups(root)

    ET.register_namespace("", "http://www.w3.org/2000/svg")
    ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
    buf = io.StringIO()
    tree.write(buf, encoding="unicode", xml_declaration=True)
    lines = buf.getvalue().splitlines()
    lines, n_title_lines = strip_title_polylines_lines(lines)

    text = "\n".join(lines) + "\n"
    OUT.write_text(text, encoding="utf-8")

    root_out = ET.fromstring(text)
    root_w = copy.deepcopy(root_out)
    strip_green_window_groups(root_w)
    buf_w = io.StringIO()
    ET.ElementTree(root_w).write(buf_w, encoding="unicode", xml_declaration=True)
    OUT_WALLS_BLENDER.write_text(buf_w.getvalue(), encoding="utf-8")

    green_g = find_first_green_window_group(root_out)
    if green_g is not None and len(green_g) > 0:
        msvg = ET.Element(root_out.tag, root_out.attrib)
        for c in root_out:
            if localname(c.tag) == "defs":
                msvg.append(copy.deepcopy(c))
                break
        msvg.append(copy.deepcopy(green_g))
        buf_m = io.StringIO()
        ET.ElementTree(msvg).write(buf_m, encoding="unicode", xml_declaration=True)
        OUT_WINDOW_MARKERS.write_text(buf_m.getvalue(), encoding="utf-8")
        mpath = f", {OUT_WINDOW_MARKERS.name}"
    else:
        if OUT_WINDOW_MARKERS.is_file():
            OUT_WINDOW_MARKERS.unlink()
        mpath = ""

    print(
        f"written {OUT} + {OUT_WALLS_BLENDER.name}{mpath} "
        f"(title poly ET: {n_title_et}, line-pass: {n_title_lines})"
    )


if __name__ == "__main__":
    main()
