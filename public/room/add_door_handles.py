"""
在 DoorPanel 外侧（+Y）与内侧（-Y）各添加一组门把手，父级为 Door_Main。

运行方式：
- Blender 文本编辑器打开本文件后点「运行脚本」（__main__ 会调用 main）。
- MCP：execute_blender_code 中执行
  import runpy
  runpy.run_path(r'...本文件绝对路径...', run_name='__main__')
  或 importlib 加载模块后显式调用 main()。
"""
import bpy
from mathutils import Vector


def _world_bbox(obj):
    bb_min = Vector((float("inf"),) * 3)
    bb_max = Vector((float("-inf"),) * 3)
    for corner in obj.bound_box:
        w = obj.matrix_world @ Vector(corner)
        bb_min.x = min(bb_min.x, w.x)
        bb_min.y = min(bb_min.y, w.y)
        bb_min.z = min(bb_min.z, w.z)
        bb_max.x = max(bb_max.x, w.x)
        bb_max.y = max(bb_max.y, w.y)
        bb_max.z = max(bb_max.z, w.z)
    return bb_min, bb_max


def _remove_old():
    for n in list(bpy.data.objects.keys()):
        if n.startswith("DoorHandle_"):
            bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)


def _join_objs(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()


def _make_handle_group(name, hx, hy, hz, y_sign):
    """
    y_sign: +1 法向 +Y（外侧），-1 法向 -Y（内侧）。
    圆柱默认沿 Z，绕 X 转 90° 后沿 Y。
    """
    parts = []

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=0.055, depth=0.012, location=(hx, hy + y_sign * 0.006, hz)
    )
    rose = bpy.context.active_object
    rose.rotation_euler = (1.5707963267948966, 0.0, 0.0)
    parts.append(rose)

    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        location=(hx + 0.07, hy + y_sign * 0.028, hz),
    )
    lever = bpy.context.active_object
    lever.scale = (0.14, 0.022, 0.03)
    parts.append(lever)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=16, radius=0.018, depth=0.06, location=(hx + 0.12, hy + y_sign * 0.052, hz)
    )
    grip = bpy.context.active_object
    grip.rotation_euler = (1.5707963267948966, 0.0, 0.0)
    parts.append(grip)

    _join_objs(parts)
    merged = bpy.context.active_object
    merged.name = name
    return merged


def main():
    panel = bpy.data.objects.get("DoorPanel")
    parent = bpy.data.objects.get("Door_Main")
    if not panel or not parent:
        raise RuntimeError("需要场景中存在 DoorPanel 与 Door_Main")

    _remove_old()

    mn, mx = _world_bbox(panel)
    hx = mx.x - 0.14
    hz = mn.z + 1.05
    y_front = mx.y + 0.006
    y_back = mn.y - 0.006

    h1 = _make_handle_group("DoorHandle_Front", hx, y_front, hz, +1.0)
    h2 = _make_handle_group("DoorHandle_Back", hx, y_back, hz, -1.0)

    for h in (h1, h2):
        h.parent = parent
        h.matrix_parent_inverse = parent.matrix_world.inverted()

    fp = bpy.data.filepath
    if fp:
        bpy.ops.wm.save_mainfile()
        print("已保存:", fp)
    else:
        print("未设置文件路径，跳过保存（可先另存为 fangjian.blend 再运行）")

    print("完成: DoorHandle_Front, DoorHandle_Back -> Door_Main")


if __name__ == "__main__":
    main()
