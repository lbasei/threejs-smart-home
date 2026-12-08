"""仅按行删除指北/罗盘（旧版）。请优先运行 build_huxing_plan_only.py 从 huxing.svg 完整生成。"""
path = r"e:\wangye\three-big-screen-model-manager\huxing_plan_only.svg"


def main() -> None:
    lines = open(path, encoding="utf-8").read().splitlines()
    out: list[str] = []
    i = 0
    removed = 0
    while i < len(lines):
        line = lines[i]
        # 罗盘细线：fill=none 的 g，首子节点为 M899.287 圆弧
        if (
            'fill="none"' in line
            and "stroke-width=" in line
            and i + 1 < len(lines)
            and "M899.287,166.564" in lines[i + 1]
        ):
            removed += 1
            while i < len(lines) and lines[i].strip() != "</g>":
                i += 1
            if i < len(lines):
                i += 1
            continue
        # 指北 N 三角
        if (
            'fill="rgb(255,255,255)"' in line
            and i + 1 < len(lines)
            and "M824.197,194.082" in lines[i + 1]
        ):
            removed += 1
            while i < len(lines) and lines[i].strip() != "</g>":
                i += 1
            if i < len(lines):
                i += 1
            continue
        out.append(line)
        i += 1

    open(path, "w", encoding="utf-8", newline="\n").write("\n".join(out) + "\n")
    print("removed direction groups:", removed)


if __name__ == "__main__":
    main()
