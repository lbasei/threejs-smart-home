"""Remove polylines whose every x is >= 874 mm (title block right of plan; 865 was too aggressive)."""
import re

path = r"e:\wangye\three-big-screen-model-manager\huxing_plan_only.svg"
TITLE_X_MIN_MM = 874.0


def all_x_in_title_band(pts: str) -> bool:
    nums = [float(x) for x in re.split(r"[\s,]+", pts.strip()) if x]
    xs = nums[0::2]
    return bool(xs) and min(xs) >= TITLE_X_MIN_MM


def main() -> None:
    with open(path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    out = []
    removed = 0
    for line in lines:
        if "<polyline points=" in line:
            m = re.search(r'points="([^"]+)"', line)
            if m and all_x_in_title_band(m.group(1)):
                removed += 1
                continue
        out.append(line)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(out))
    print("removed title polylines:", removed)


if __name__ == "__main__":
    main()
