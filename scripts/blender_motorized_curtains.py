"""
在 Blender 中生成「电动垂直褶皱帘」：左右两片从两侧向中央合拢，开合通过空物体缩放模拟褶皱收拢/展开。

用法：
  在 Blender 脚本编辑器中「运行脚本」，或在命令行：
  blender --background --python scripts/blender_motorized_curtains.py

可在文件末尾取消注释 bpy.ops.export_scene.gltf(...) 以导出 GLB。
"""
import os
import bpy
import bmesh
from math import pi, sin

W = 4.0
H = 3.2
PLEATS = 14
AMP = 0.045
SEG_X = 80
SEG_Z = 48


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)


def make_materials():
    mat_curtain = bpy.data.materials.new("CurtainFabric")
    mat_curtain.use_nodes = True
    mat_curtain.node_tree.nodes.clear()
    nt = mat_curtain.node_tree
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    prin = nt.nodes.new("ShaderNodeBsdfPrincipled")
    prin.inputs["Base Color"].default_value = (0.82, 0.82, 0.84, 1.0)
    prin.inputs["Roughness"].default_value = 0.65
    nt.links.new(prin.outputs["BSDF"], out.inputs["Surface"])

    mat_led = bpy.data.materials.new("TopRailLED")
    mat_led.use_nodes = True
    mat_led.node_tree.nodes.clear()
    nt2 = mat_led.node_tree
    out2 = nt2.nodes.new("ShaderNodeOutputMaterial")
    p2 = nt2.nodes.new("ShaderNodeBsdfPrincipled")
    p2.inputs["Base Color"].default_value = (1.0, 0.92, 0.55, 1.0)
    p2.inputs["Emission Color"].default_value = (1.0, 0.85, 0.35, 1.0)
    p2.inputs["Emission Strength"].default_value = 3.5
    nt2.links.new(p2.outputs["BSDF"], out2.inputs["Surface"])
    return mat_curtain, mat_led


def build_panel(name, flip_right):
    """flip_right=False: x 从 0 到 hw（左帘）；True: x 从 0 到 -hw（右帘，锚在右缘）。"""
    hw = W / 2.0
    bm = bmesh.new()
    for j in range(SEG_Z + 1):
        z = H * (j / SEG_Z)
        for i in range(SEG_X + 1):
            t = i / SEG_X
            x = (-hw * t) if flip_right else (hw * t)
            y = AMP * sin(2.0 * pi * PLEATS * t)
            bm.verts.new((x, y, z))
    bm.verts.ensure_lookup_table()

    def vidx(i, j):
        return j * (SEG_X + 1) + i

    for j in range(SEG_Z):
        for i in range(SEG_X):
            try:
                bm.faces.new(
                    (
                        bm.verts[vidx(i, j)],
                        bm.verts[vidx(i + 1, j)],
                        bm.verts[vidx(i + 1, j + 1)],
                        bm.verts[vidx(i, j + 1)],
                    )
                )
            except Exception:
                pass
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def add_scale_driver(emp, ctrl, expr):
    d = emp.driver_add("scale", 0).driver
    d.type = "SCRIPTED"
    v = d.variables.new()
    v.name = "c"
    v.type = "SINGLE_PROP"
    v.targets[0].id = ctrl
    v.targets[0].data_path = '["closure"]'
    d.expression = expr


def main():
    clear_scene()
    mat_curtain, mat_led = make_materials()

    left = build_panel("CurtainLeft", flip_right=False)
    right = build_panel("CurtainRight", flip_right=True)
    for o in (left, right):
        o.data.materials.append(mat_curtain)

    empty_l = bpy.data.objects.new("AnchorLeft", None)
    empty_l.empty_display_type = "PLAIN_AXES"
    empty_l.location = (-W / 2, 0, 0)
    bpy.context.collection.objects.link(empty_l)
    left.parent = empty_l

    empty_r = bpy.data.objects.new("AnchorRight", None)
    empty_r.empty_display_type = "PLAIN_AXES"
    empty_r.location = (W / 2, 0, 0)
    bpy.context.collection.objects.link(empty_r)
    right.parent = empty_r

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, H + 0.04))
    rail = bpy.context.active_object
    rail.name = "TopRail"
    rail.scale = (W / 2 + 0.05, 0.06, 0.03)
    rail.data.materials.append(mat_led)

    ctrl = bpy.data.objects.new("CurtainControl", None)
    ctrl.empty_display_size = 0.5
    ctrl.location = (0, -2.5, H / 2)
    bpy.context.collection.objects.link(ctrl)
    ctrl["closure"] = 0.35

    add_scale_driver(empty_l, ctrl, "0.12 + c * 0.88")
    empty_l.scale[1] = 1.0
    empty_l.scale[2] = 1.0
    add_scale_driver(empty_r, ctrl, "0.12 + c * 0.88")
    empty_r.scale[1] = 1.0
    empty_r.scale[2] = 1.0

    bpy.ops.object.camera_add(location=(0, -6.2, H * 0.45))
    cam = bpy.context.active_object
    cam.rotation_euler = (1.1, 0, 0)
    bpy.context.scene.camera = cam

    bpy.ops.object.light_add(type="AREA", location=(2, -3, H))
    L = bpy.context.active_object
    L.data.energy = 250
    L.data.size = 4

    bpy.context.scene.world.use_nodes = True
    wn = bpy.context.scene.world.node_tree.nodes
    bg = wn.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.04, 0.045, 0.05, 1.0)
        bg.inputs[1].default_value = 0.9

    # 导出（按需取消注释并设置路径）
    # out = os.path.join(os.path.dirname(__file__), "..", "public", "motorized_curtains.glb")
    # out = os.path.abspath(out)
    # os.makedirs(os.path.dirname(out), exist_ok=True)
    # bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=False)


if __name__ == "__main__":
    main()
