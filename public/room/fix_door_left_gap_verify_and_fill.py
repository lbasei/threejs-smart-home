"""
在 Blender 文本编辑器中打开并「运行脚本」。

作用：
1) 打印当前 blend 路径、Huxing_Walls / 门对象是否存在，确认你改的是「当前打开的文件」。
2) 在门洞左侧用两个与墙体对齐的实心长方体补洞（世界坐标），并入 Huxing_Walls。
3) 强制保存到下面 SAVE_PATH（请按需改路径）。

若 MCP 连的是「另一个 Blender 实例」或「未打开 fangjian.blend」，你会看到 FILEPATH 与预期不一致。
"""
import bpy
import bmesh
from mathutils import Matrix, Vector

SAVE_PATH = r"E:\wangye\three-big-screen-model-manager\public\room\fangjian.blend"


def main():
    print("=== MCP/文件自检 ===")
    print("FILEPATH =", bpy.data.filepath or "(未保存：从未保存过的场景)")
    print("Blender =", bpy.app.version_string)

    wall = bpy.data.objects.get("Huxing_Walls")
    if not wall or wall.type != "MESH":
        raise RuntimeError("场景中找不到 MESH 对象 Huxing_Walls")

    door_main = bpy.data.objects.get("Door_Main")
    door_asm = bpy.data.objects.get("DoorAssembly")
    print("Door_Main =", bool(door_main), "DoorAssembly =", bool(door_asm))

    inv = wall.matrix_world.inverted()

    def w2l(p):
        return inv @ Vector(p)

    # 与此前脚本一致的门洞带范围（世界坐标）；若你户型有偏移，可改这里
    y0, y1 = 6.241, 6.689
    z0, z1 = 0.0, 2.8

    # 左侧两块：外墙柱 -> 内衬列 -> 门筒左缘
    boxes_world = [
        ((-6.76, -6.331), (y0, y1), (z0, z1)),
        ((-6.331, -5.773), (y0, y1), (z0, z1)),
    ]

    bm = bmesh.new()
    bm.from_mesh(wall.data)

    for (x0, x1), (wy0, wy1), (wz0, wz1) in boxes_world:
        cx = (x0 + x1) * 0.5
        cy = (wy0 + wy1) * 0.5
        cz = (wz0 + wz1) * 0.5
        sx = max(x1 - x0, 1e-4)
        sy = max(wy1 - wy0, 1e-4)
        sz = max(wz1 - wz0, 1e-4)

        ret = bmesh.ops.create_cube(bm, size=1.0)
        # 默认立方体中心在原点、边长 1（各轴 ±0.5）：先按 sx,sy,sz 缩放，再平移到墙体局部中心
        scl = Matrix.Identity(4)
        scl[0][0] = sx
        scl[1][1] = sy
        scl[2][2] = sz
        center_local = w2l((cx, cy, cz))
        mat = Matrix.Translation(center_local) @ scl
        bmesh.ops.transform(bm, matrix=mat, verts=ret["verts"])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(wall.data)
    wall.data.update()
    bm.free()

    # 温和合并接缝（只作用于当前 mesh；阈值不宜过大）
    bpy.ops.object.select_all(action="DESELECT")
    wall.select_set(True)
    bpy.context.view_layer.objects.active = wall
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.shade_smooth()

    print("=== 补洞后 ===")
    print("Huxing_Walls V/F =", len(wall.data.vertices), len(wall.data.polygons))

    # 统计门洞带内面片数量（粗检）
    n = 0
    for p in wall.data.polygons:
        c = wall.matrix_world @ Vector(p.center)
        if wy0 < c.y < wy1 and z0 < c.z < z1 and -6.85 < c.x < -5.65:
            n += 1
    print("门洞带(粗) faces ~=", n)

    bpy.ops.wm.save_as_mainfile(filepath=SAVE_PATH)
    print("已保存到:", SAVE_PATH)


if __name__ == "__main__":
    main()
