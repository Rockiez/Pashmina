# 羊绒披肩与通用织物引擎

[使用接口](fabric.md) · [完整披肩](api.md) · [逐帧验证](verification.md) · [返回首页](../README.zh-CN.md)

[《风的形状》单页](../demo/main.js)调用 [`createFabric`](../engine/renderer.js)。完整披肩提供纹样、精修边界、绒毛分布、动画和镜头。引擎负责构造布面、更新动作、照明、绘制和资源释放。`createPashmina` 仍可用，内部直接转给上述入口。

## 先看三个画面

用 Node.js 24 或更新版本运行 `npm ci` 和 `npm run dev`，在终端显示的本机地址后加上下列路径。

| 路径 | 观察重点 |
| --- | --- |
| `/?color=ivory` | 原绒白。看回旋时两层织物怎样挡住逆光。 |
| `/?color=red&shot=2` | 茜草红。看气流托起披肩时褶皱的明暗变化。 |
| `/?color=blue&sample=fly&mm=15&play=1` | 藏青蓝。保持 15 mm 卷边跟拍，看短绒起落与织边回折。 |

点右下角的色钮可以保留当前镜头和进度。自有模型通过 `loadFabricModel` 接入。若模型已有厚度，请先检查边界再启用第二层和流苏。

## 接入自己的页面

```js
import { createFabric } from './lib/fabric.js'
import { shawlDesign } from './lib/shawl.js'

const film = await createFabric(canvas, shawlDesign({ hemMM: 15 }))
film.setShot('gust')
```

若已有动画和一片带边界的三角网格，可在另一张画布上使用同一套羊绒光学。

```js
import { createFabric, loadFabricModel, boundaryLoops } from './lib/fabric.js'
import { cashmere } from './lib/cashmere.js'

const { mesh, clips } = await loadFabricModel(file)
const loops = boundaryLoops(mesh)
const cloth = await createFabric(canvas, {
  mesh, motion: clips[0], material: cashmere(),
  shell: { hem: .86, segments: 8 },
  fringe: loops.length ? { boundary: 0, lengthMM: 25, spacingMM: 5 } : false,
  viewLayers: true
})
if (loops.length) {
  cloth.track(cloth.rim(0, 0, .35))
  cloth.setView({ zoom: cloth.viewWidth / .032 })
}
```

网格 XYZ、焦平面视野宽度和触摸范围用米，纱线坐标、卷边半径和流苏长度用毫米。`boundaryLoops` 按索引顺序返回轮廓，第一圈可能是孔。`rim(圈号, 边号, 比例)` 保存真实侧壁上的三角形和重心权重。即使布面翻转，也不会在每帧重找最近点。去掉双层或更换拓扑后，应重新选择卷边。

## 哪些代码由引擎维护

| 部件 | 共用实现 | 设计或材质提供的内容 |
| --- | --- | --- |
| 帧更新 | [生命周期](../engine/runtime.js)、[装配](../engine/assembly.js)、[绘制顺序](../engine/passes.js) | 控制器、镜头、姿态采样和接触场 |
| 双层与卷边 | [双面三角形、偏移和圆弧](../engine/skin.js)、[轮廓](../engine/boundaries.js) | 任意裁片可传逐顶点厚度。原作额外提供经精修的边界顶点、受压厚度和共享 GPU 图集。 |
| 边缘微距 | [回折纬纱](../materials/cashmere/binding.js)、[游离短绒](../materials/cashmere/rim-down.js)、[纤维弯曲](../materials/cashmere/optics/fuzz-bend.js) | 按真实纱距排列。任意裁片传递两端的几何与光通量，原作从织机图集采样。 |
| 流苏 | [定长纤维链](../engine/strand.js)、[羊绒散射](../materials/cashmere/filaments.js) | 裁片用回调挑边、指定束距和长度。原作保留两端特别编排的毛束、拢束和散开节奏。 |
| 透光 | [材质层](../engine/optics/layer-stack.js)、[光源遮挡](../engine/optics/crossings.js)、[相机方向透叠](../engine/optics/view-depth.js) | 便携材质使用有序光学层与两盏柔光。羊绒材质使用原有纱线光学、窗光、空气、反弹光和景深。 |

[核心](../engine/index.js)可以在没有 `src`、`materials`、`assembly` 和披肩 WASM 的目录构建。羊绒材质只依赖核心。完整设计再引入羊绒和动作。引擎中没有靠模型名称选择渲染器的分支。打包时检查依赖方向，并确保分块构建只包含一份 Three.js 和一份动作数据。

## 分清三种叠层

1. **一片布内部的光学层。** `layers` 从正面排到背面，厚度相加，吸收和散射系数使用每毫米的倒数。预计算 257 个光程采样点。翻转次序时正反面的反射率互换。`fabricResponse` 的总透射 `T` 已包含直通部分 `C`。
2. **从灯看过去的褶皱。** 每盏便携柔光支持 1 至 4 个有序遮挡深度，默认 3 个。使用中面避免把一片布的正反面重复计算。羊绒保留原作的两层后窗遮挡，使用闭合壳体的入射面。窗的位置固定，`rim` 方向会按与窗法向的夹角调整功率。
3. **从镜头看进去的褶皱。** 单独保存最近面、下一层颜色与更深处的累计光深。关闭 `viewLayers` 就能检查这一项。相机只看到当前织物和材质提供的环境，无法读取宿主三维场景中的任意物件。

## 哪些研究改变了实现

### 让模型、动作和材质独立

[OpenUSD 的几何约定](https://openusd.org/release/api/usd_geom_page_front.html)把拓扑和随表面插值的属性分开。[glTF 2.0 动画](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#animations)可以驱动节点变换和形变权重。这里采用相同的分工，文件读取器处理格式，渲染器只接收展平后的姿态。导入采用 [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) 解码场景，再按当前时间求骨骼、形变和节点变换。项目未实现 USD 读取。

- [网格输入](../engine/io.js)支持 OBJ、glTF 2.0 的内嵌二进制 GLB、索引及无索引三角形。OBJ 默认一单位为一米，可以通过 `unitScale` 更正。材质库和外部贴图不会触发网络请求。
- 有原始版型时直接传入 `grain`。否则用三角形面积加权估算每个 UV 单位对应的毫米数。缺少可用 UV 时投影到包围盒展开最大的两个方向。对于已经折叠的成衣，这个估计无法恢复真实纸样。
- [运动](../engine/motion.js)采用 `sample(seconds, rest, out)`。采样写入临时数组，确认每个坐标有限后才提交。切换失败可保留原姿态。只想得到顶点、法线和触点时，`createFabricSurface` 可脱离浏览器画布运行。

### 用较少的点解算，用足够多的点绘制

Epic 的 [网格绑定数据](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FMeshToMeshVertData?application_version=5.8)保存来源三角形上的重心坐标及沿法线的距离。[Chaos 代理变形器](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/ChaosClothAssetDataflowNodes/FChaosClothAssetProxyDeformerNod-_1)也允许限制参与匹配的区域。折叠的前后片可能相距不到一毫米，逐帧寻找最近点容易在翻折时换层。

`bindMotion` 在绑定时固定来源面、三个权重和可选法向偏移。可利用 [Phong Tessellation](https://perso.telecom-paristech.fr/boubek/papers/PhongTessellation/PhongTessellation.pdf) 的顶点切平面插值减轻三角形折线。传入 `target` 后，即便新模型的顶点数量相同，绑定也会校验顶点和索引排列。

[通用风压解算器](../engine/motion.js)使用[基于位置的动力学](https://matthias-research.github.io/pages/publications/posBasedDyn.pdf)，按面积分配质量，用相对风速的法向分量计算双面风压，投影边长约束并以跨边软连接近似抗弯。可以从检查点重播。披肩单页使用原作拟合的动作与时间曲线。

### 把材质拆成有尺度的结构

[Substrate 的分层设计](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-substrate-materials-in-unreal-engine)启发了两个分开的操作，平面内按面积混合经纬，纵向按反射和透射组合绒层与纱体。[NVIDIA 等人的混合光线与波动模型](https://research.nvidia.com/labs/rtr/publication/yu2025realistic/)说明透射、方向性高光和微结构引起的变化需要分别处理。此处采用适合浏览器的近似，没有移植上述引擎，也没有在线追踪单根纤维的光路。

- **织物结构。** [组织图](../engine/atlas.js)描述经纱或纬纱在上方，支持平纹、斜纹、缎纹及最大 64 × 64 的自定义二值组织。按毫米控制线距，正反面分别读取交织结构。远景过滤不可分辨的细纹，近景才显露凹凸和纱线方向。印花使用单独的 RGBA 图。
- **反射和透射。** [材质](../engine/textile.js)将吸收、散射和厚度转换为双向通量，直通光已经包含在总透射中。[着色](../engine/shading.js)随弯折后的经纬方向计算高光，绒光使用 [LTC 拟合的 SGGX 绒面模型](https://github.com/tizian/ltc-sheen)。自定义面料通过 `fabricMaterial(data)` 传入经纬结构、颜色、线距、粗糙度及光学参数。使用 `setMaterial` 切换。核心不内置材质模板，未传入材质或使用旧的预设名会报错。
- **短绒。** [表面短绒](../engine/pile.js)按静止三角形面积采样，根部通过重心权重固定。任意裁片使用程序化气流与独立毛尖相位。原作提供额外的绒向、局部相对风速与指尖梳理痕迹。两者都使用物理边界和[回折纱线短绒](../materials/cashmere/rim-down.js)。
- **遮挡。** [灯光](../engine/light.js)对每层分别滤波，保留覆盖与高度的一阶、二阶矩，按遮挡距离估算软影范围。可参阅[深度矩过滤](https://developer.nvidia.com/gpugems/gpugems3/part-ii-light-and-shadows/chapter-8-summed-area-variance-shadow-maps)和[接触硬化软阴影](https://developer.download.nvidia.com/shaderlibrary/docs/shadow_PCSS.pdf)。

## 原作画质怎样验收

基线取自本轮改造前留存的离线 HTML 和独立浏览器模块。验收分别核对动作、回放像素、固定镜头与独立裁片。

- **动作与绘制。** [连续回放](../tests/motion-browser.py)逐帧核对上传内容与绘制参数。900 帧完整循环、240 帧触碰和 180 帧独立短绒，共 1,320 帧。与原版不一致的帧数为 0。该项不比较最终像素。
- **逐帧颜色。** [同步回放](../tests/motion-pixels.py)让两个独立实例按照相同的帧时钟播放。固定二维嵌花的栅格化方式，关闭持久纹理缓存，每帧直接读取浏览器合成界面之前的 WebGPU 画布。比较 1920 × 1080 的所有像素及四个通道，同时检查上传与绘制。双方都读完当前帧才播放下一帧。此项用于验证颜色，不能用来估算帧率。
- **固定镜头。** [固定镜头](../tests/shawl-views.py)分别运行原版 A 和改造版 B 各两次。比较 A/A、A/B、B/B 与第二组 A/B。着色器、管线、上传、采样器、源纹理各级和绘制必须完全一致。半浮点透明累积允许观察同机重绘差异，最终颜色每通道相差超过 1 个 8 位码值即失败。`--report` 保存直接读回的两张无损图，差异位置以独立图层显示。
- **可复用性。** [硬件检查](../tests/fabric-hardware.py)对偏离原点的方形裁片、带孔网格、运动中的披肩及多层遮挡读回实际颜色和光深。每道遮挡透光率设为 0.5，按 0、1、2、3、1、0 层切换，两个后端均得到 1、0.5、0.25、0.125、0.5、1。三道遮挡后再展开，光深也回到零。

### 三色单页与 v0.1.0 对照

基线取自 [GitHub v0.1.0 离线包](https://github.com/Rockiez/Pashmina/releases/tag/v0.1.0)，压缩包摘要与 GitHub 公布值一致。在 RTX 5080 上逐帧比较 1,320 帧 1080p 画面，上传和绘制指令全部一致。773 帧逐像素相同，其余帧最大单通道差为 1/255。共计 27.37 亿个像素样本，其中 2,716 个有差异。11 个固定镜头中，7 组首帧完全一致，其余各有 11、5、3、1 个像素变化。在 15 mm 微距处，原版重复绘制有 6 个像素变化，新版重复绘制有 12 个。详见[分项实测](verification.md#three-colour-page-against-v010)。

在 6,360 次应变计算中，JavaScript 与 WebAssembly 的输出逐字节一致，未发生回退。单次平均耗时分别为 1.256 ms 和 0.293 ms。此处仅测量应变更新，不代表整页帧率。

### 引擎合并时的历史对照

Windows、GeForce RTX 5080、Chromium 145.0.7632.6、硬件 WebGPU。桌面输出 1920 × 1080，竖屏输出 390 × 844，像素比均为 1。竖屏数据来自同一张桌面显卡。以下是连续回放的逐帧结果。每个像素在一帧内最多计一次。后三列为整段累计值。A 是合并渲染路径前封存的离线影片，B 是完成合并时的构建。

| 动作 | 帧数 | A/B 完全相同帧 | A/B 单帧最多不同像素 | A/A 总计 | A/B 总计 | B/B 总计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 主循环，30 Hz | 900 | 720 | 7 | 291 | 266 | 276 |
| 15 mm 触碰，60 Hz | 240 | 6 | 26 | 2,218 | 2,215 | 2,202 |
| 独立短绒，60 Hz | 180 | 45 | 9 | 321 | 346 | 280 |
| 合计 | 1,320 | 771 | 26 | 2,830 | 2,827 | 2,758 |

**在 2,737,152,000 个像素样本中，新旧版本有 2,827 个像素的至少一个通道不同，最大差为 1/255。** 对照两次同版本重绘，每组最大差也都是 1/255。三组的上传与绘制指令均逐帧一致。每组每一侧的三个片段都分别生成了 900、240、180 张内容不同的完整画面。短绒片段新旧差异计数略高于两次自对照，单帧峰值为 9 个像素，原版自对照为 7，新版为 6。数据支持本机画质保持一致，不能据此证明所有视频帧逐位相同。

### 固定摄影机位

分屏页的图片单独采集。这次读回的不同像素数如下。

| 画面 | 原版重绘 A/A | 第一次 A/B | 通用引擎重绘 B/B | 第二次 A/B |
| --- | ---: | ---: | ---: | ---: |
| 首页 | 0 | 0 | 0 | 0 |
| 15 mm 卷边 | 5 | 10 | 21 | 20 |
| 毛尖 | 0 | 1 | 1 | 0 |
| 原绒 | 0 | 0 | 3 | 3 |
| 茜红 | 1 | 0 | 1 | 0 |
| 绒面 | 0 | 0 | 0 | 0 |
| 气流 | 9 | 13 | 12 | 8 |
| 舒展 | 0 | 1 | 1 | 0 |
| 逆光 | 0 | 0 | 0 | 0 |
| 竖屏首页 | 0 | 0 | 0 | 0 |
| 竖屏卷边 | 0 | 0 | 0 | 0 |

11 个镜头中，第一次新旧对照最多相差 13 个像素，第二次最多 20 个。两组中最大的单通道差异均为 1/255。另以空白网页调用三份公开模块，对照旧版单文件播放器，回旋、托举、舒展、15 mm 卷边和竖屏卷边 5 组的两轮对照最多相差 17 个像素，最大单通道差异同为 1/255。不能据此承诺每个驱动、每帧都逐字节相同。

同一台机器另用 WebGL 2 和 ANGLE 的 D3D11 后端，逐一读取 11 个固定镜头的默认帧缓冲。每个机位比较一次新旧画面，7 个机位完全相同，其他 4 个机位分别相差 3、1、1、2 个像素，最大单通道差为 1/255。WebGL 2 未做整段逐帧对照。

在另一组 1080p 微距检查中，35 个着色器、112 组输入和 76 个源纹理层级一致。曾出现一次原版连续生成的二维嵌花不一致，原版自对照因此未通过。随后分别以固定二维绘图后端和默认设置复测，冷生成、缓存复用及原版重绘均通过相同检查。没有修改生产渲染参数。

两个后端还对同一片偏置方形布料放大 80 倍，提交 52 个回折线圈。关闭回折纱线及其短绒，WebGPU 与 WebGL 2 分别有 92 与 90 个像素的通道绝对差之和超过 5。重新打开后，超过该阈值的像素均为 0。对只统计布面外流苏的区域，改变灯光分别影响 881 和 874 个样本。在小规格披肩上关闭相机透叠，分别有 97 和 96 个像素超过前述阈值，重新启用后均恢复。

### 披肩版型性能测量

[基准](../tests/fabric-bench.py)使用 1280 × 720 的单一画布，预热 30 帧，记录 180 帧。全景和 32 mm 卷边跟拍均使用可编辑披肩中面、原动作和羊绒材质，开启双层、卷边、流苏和相机透叠。流苏长度为 37 mm，束距为 4.8 mm。总耗时从姿态采样开始，到 `GPUQueue.onSubmittedWorkDone()` 返回为止，包含 CPU 工作和等待。各项独立取样，不能直接相加。完整单页还有绒毛、纹样与镜头编排，需另行测量。

### 复现和交付

```sh
npm ci
npm run build
npm run test:engine
npm test
npm run test:optics
npm run test:follow
npm run test:edge
npm run test:shell
npm run test:loop
python tests/fabric-browser.py
python tests/fabric-hardware.py
python tests/shawl-views.py --reference old/Pashmina.html --output views.json --report comparison.html
python tests/shawl-views.py --sdk --reference old/pashmina.js --output sdk.json
python tests/motion-browser.py --reference old/Pashmina.html
python tests/motion-pixels.py --reference old/Pashmina.html --output playback.json
python tests/performance-browser.py --reference old/Pashmina.html --stable-mask
python tests/fabric-bench.py
```

分屏页还可以附带连续动作的差异曲线。按[同步回放步骤](verification.md#test-a-browser)生成新旧对照、原版重绘、新版重绘三份数据，再给生成分屏页的命令追加 `--playback ab.json aa.json bb.json`。展开「连续动作对照」，按帧查看三次计数。曲线来自单独回放，下方滑块只控制读数。

浏览器测试需要 Playwright 和支持硬件 WebGPU 的 Chromium。`old` 应指向独立保存的旧版本。`--stable-mask` 固定生成二维嵌花的绘图后端，织物仍由 WebGPU 绘制。详见[复现说明](verification.md)。

- `npm run fabric` 跳过披肩动作拟合。随后运行 `python scripts/fabric-archives.py` 得到 `Fabric-Core.zip`，包含引擎代码、类型、许可和接口说明。需要原作的摄影材质时，可单独运行 `npm run fabric:cashmere` 与 `python scripts/fabric-archives.py --cashmere`，无需披肩源码、动作拟合或演示页面。
- 运行 `npm run build` 后可直接打开 `dist/Pashmina.html`。执行 `python scripts/fabric-archives.py --shawl` 得到 `.local/fabric/Pashmina.zip`，其中有三色单页、许可和第三方声明。
- `npm run pack:preview` 生成完整的本机安装包 `.local/fabric/pashmina-preview.tgz`，包含核心、羊绒材质、披肩设计和旧接口。

## 适用范围

保持顶点顺序和三角形连接关系固定。壳体要求裁片是绕序一致的流形。可选 `weld` 仅合并静止位置完全一致的顶点，错误焊接会连起本来相互独立的裁片。局部厚度和卷边半径应能容纳在褶间空隙内。渲染器不做裁片缝制、碰撞求解或动态撕裂，也不承诺从任意模型推断真实羊绒的纸样、压力场和纹样。
