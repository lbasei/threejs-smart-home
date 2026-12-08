# 3D 智慧家居数字孪生系统（三层全屋交互）

> **在线体验（GitHub Pages）**：https://lbasei.github.io/threejs-smart-home/

基于 **Vue 2 + Three.js (r170) + 自定义 GLSL 着色器 + WebGL2 后处理管线** 构建的三层差异化全屋 3D 智能家居数字孪生系统，覆盖 1F 餐客居家、2F 全景套房与影院、3F 星空露台与酒廊，支持全栋叠合/分层展开、分房间磨砂玻璃着色、多氛围实时布光与 20 类智能设备交互驱动。

## 核心技术亮点

- **三层数字孪生与空间交互 (`src/components/indoor/renderIndoorDashboard.js`, `multiFloorConfig.js`)**：统一归一化加载 1F / 2F / 3F GLB（Draco 解码），支持单层切换、**全栋叠合 / 分层展开（Exploded View）**平滑插值、透视/正交相机切换、点击聚焦房间缓动镜头及实体墙 / 半墙剖切 / 半透视图 3 档墙体模式。
- **自定义 GLSL 着色器与程序化建筑 PBR 材质库 (`src/utils/archMaterialLibrary.js`)**：
  - 通过 `material.onBeforeCompile` 注入**双通道分房间玻璃态着色器 (`installRoomGlassShader`)**，实时驱动「活跃房间实色渲染 vs 休眠房间暗蓝灰磨砂玻璃 + 菲涅尔边缘高光 + 玻璃棱线轮廓」；
  - 编写全息 CAD 蓝图网格、72 刻度同心罗盘、扫描脉冲弧环及外圈悬浮微粒 3 套自定义 `ShaderMaterial`；
  - 零外部贴图构建程序化建筑 PBR 材质工厂（周期性可平铺 FBM 生成木地板/石砖/灰泥/织物 Albedo + Normal + Roughness），并实现**世界尺度三平面盒子投影 UV (`applyWorldBoxUVs`)**消除模型 UV 拉伸。
- **WebGL2 后处理、HDR IBL 与零重编译光源池**：
  - 构建 4x MSAA HalfFloat `RenderTarget` + `EffectComposer`（`GTAOPass` + `UnrealBloomPass` + `OutputPass`），并覆写 `GTAOPass.overrideVisibility` 过滤辅助对象；
  - 支持 4K EXR 环境贴图（`EXRLoader` + `PMREMGenerator`）及 `RoomEnvironment` 自动兜底，平滑插值夜晚/黄昏/白天 3 档氛围与 4 档色温；
  - 设计**固定容量全局光源池**（8 盏 SpotLight + 10 盏 PointLight 常驻场景），切层/开关灯仅调度位置与强度，消除活跃光源数变化触发的 GLSL 重编译卡顿，配合完整 `dispose()` 资源回收防止显存泄漏。
- **全屋智能设备 3D 驱动与户型扩展工具链**：实现落地扇旋转、三层电动窗帘锚点开合、壁炉/篝火火焰、星空泡池水下光效及 OLED/幕布联动；同时沉淀了 DXF/DWG/图片户型解析与 `three-csg-ts` 门窗洞口挤出建模工具。

## 本地运行与构建

```bash
npm install
npm run serve    # 启动本地开发服务
npm run build    # 生成精简生产包（dist/，已配置相对路径与无用大文件过滤，适配 GitHub Pages）
```
