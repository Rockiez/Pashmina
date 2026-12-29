# Pashmina

**在浏览器里渲染一条会随风舒展的羊绒披肩。** 从整条披肩的回旋，到卷边上只有 15 毫米宽的视野，织纹、绒毛、透光和指尖留下的浅褶，都跟着同一块布面运动。

[**打开《风的形状》**](https://rockiez.github.io/Pashmina/) · [卷边跟拍](https://rockiez.github.io/Pashmina/?sample=fly&mm=15&play=1) · [独立画布](https://rockiez.github.io/Pashmina/examples/minimal/) · [下载离线版](https://github.com/Rockiez/Pashmina/releases/latest) · [English](README.md)

<a href="https://rockiez.github.io/Pashmina/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/cover.webp">
    <img alt="原绒白披肩被气流托起，卷边翻过光束，随后慢慢舒展" src="docs/images/pashmina.webp" width="100%">
  </picture>
</a>

*上图是从 WebGPU 实时渲染中录下的一轮 30 秒动画。进入演示页，可以直接用鼠标或手指轻划布面。*

## 三个值得停留的瞬间

- [**披肩飘进逆光**](https://rockiez.github.io/Pashmina/?film=beam&frame=187&play=1)　看薄处先透出暖色，两层布合拢后光线收窄，背景的明暗也跟着变化。
- [**沿着同一处卷边跟拍**](https://rockiez.github.io/Pashmina/?sample=fly&mm=15&play=1)　镜头锁定在织物上的同一点。轻划过去，看指尖下的凹陷、两侧浅褶和缓慢回弹。
- [**看风吹起短绒**](https://rockiez.github.io/Pashmina/?sample=tufts&play=1)　固定大褶皱和机位，只观察绒尖起伏。还可以[拖动分隔线对照有风与无风](https://rockiez.github.io/Pashmina/tests/optical-comparison.html?relief=1&pair=16&play=1)。

<a href="https://rockiez.github.io/Pashmina/?sample=ivory"><img alt="在光线中翻转的织边" src="docs/images/border.webp" width="49%"></a>
<a href="https://rockiez.github.io/Pashmina/?sample=fly&mm=15&play=1"><img alt="藏青卷边上被逆光照亮的细绒" src="docs/images/hem.webp" width="49%"></a>

左右方向键切换镜头，空格键暂停。滚轮或双指调整远近。系统开启“减少动态效果”时，演示会从静止画面开始。

## 接入织物引擎

[《风的形状》](demo/main.js)使用 [`createFabric`](engine/renderer.js) 绘制。单页提供[原绒白](https://rockiez.github.io/Pashmina/?color=ivory)、[茜草红](https://rockiez.github.io/Pashmina/?color=red)和[藏青蓝](https://rockiez.github.io/Pashmina/?color=blue)。点右下角的色钮可在当前镜头中换色。

引擎支持传入自己的 OBJ 或 GLB 模型。只提供原作羊绒，其他材质可通过[接口](docs/fabric.md#material-interface)自行定义。

下面的例子使用有开放边界的单层裁片。`hem` 指定卷边半径，单位为毫米。

```js
import { createFabric, loadFabricModel } from './lib/fabric.js'
import { cashmere } from './lib/cashmere.js'

const { mesh, clips } = await loadFabricModel(file)
const cloth = await createFabric(canvas, {
  mesh, motion: clips[0], material: cashmere(),
  shell: { hem: .86 }, fringe: { boundary: 0, lengthMM: 25 }
})
cloth.track(cloth.rim(0, 0))
```

要看《风的形状》的完整纹样、动作和镜头，在另一张画布上挂载披肩设计。

```js
import { createFabric } from './lib/fabric.js'
import { shawlDesign } from './lib/shawl.js'

const film = await createFabric(canvas, shawlDesign({ hemMM: 15 }))
```

[引擎研究与实测](docs/fabric-engine.zh-CN.md) · [接口与示例](docs/fabric.md) · [单页源码](demo/main.js) · [类型声明](fabric.d.ts)

通用入口可从当前源码构建。[v0.1.0 离线包](https://github.com/Rockiez/Pashmina/releases/tag/v0.1.0)保留供[画质对照](docs/verification.md#three-colour-page-against-v010)。

## 在自己的页面里使用

把 [pashmina.js](https://rockiez.github.io/Pashmina/lib/pashmina.js) 保存到 HTML 同一目录，通过 HTTPS 或 localhost 打开。这个 ES 模块已包含 Three.js、Worker、WebAssembly 和光学数据。

```html
<canvas style="width:100%;height:70vh;touch-action:none"></canvas>
<script type="module">
  import { createPashmina } from './pashmina.js'

  const player = await createPashmina(document.querySelector('canvas'), {
    shot: 'detail',
    color: '#495f6f',
    hemMM: 15,
    autoplay: !matchMedia('(prefers-reduced-motion: reduce)').matches
  })
</script>
```

卸载画布时调用 `await player.dispose()`。可继续查看[独立示例源码](examples/minimal/index.html)、[接入文档](docs/api.md)和 [TypeScript 声明](index.d.ts)。

## 从源码运行

使用 Node.js 24 或更新版本，浏览器需开启图形加速。优先使用 WebGPU，也可使用 WebGL 2。

```sh
git clone https://github.com/Rockiez/Pashmina.git
cd Pashmina
npm ci
npm run dev
```

只需通用入口时运行 `npm run fabric`，无需拟合披肩。`npm run fabric:cashmere` 单独构建核心与羊绒材质。`npm run engine` 构建全部模块，首次拟合可能需要几分钟。`npm run build` 还会生成演示站和离线文件，直接打开 `dist/Pashmina.html` 就能在断网时观看三色披肩。也可以直接[下载已构建的版本](https://github.com/Rockiez/Pashmina/releases/latest)。

## 代码分工

| 模块 | 负责的内容 |
| --- | --- |
| [通用织物引擎](engine/index.js) | 三角网格、运动、接触、双层壳体、卷边、流苏和多层遮挡 |
| [披肩模型](src/shawl-model.js) | 将原作的中心网格与三段动作提供给通用入口 |
| [披肩设计](src/shawl-design.js) | 嵌花、毛束分布、动作节奏和跟拍镜头 |
| [运动内核](assembly) | 布料约束拟合、WebAssembly 回放、表面应变和光照 |
| [羊绒材质](materials/cashmere) | 纱线方向、分层反射与透射、绒毛覆盖、逆光和景深 |
| [作品《风的形状》](demo) | 色彩、中文排版、镜头编排、导航与分享链接 |
| [实时对照](https://rockiez.github.io/Pashmina/tests/optical-comparison.html) | 两组同机位视图、可拖动分隔线、差值图和亮度采样 |

运动期间需保持顶点与三角形连接关系不变。双层壳体要求裁片三角面绕序一致。原作的嵌花、精修毛束和镜头编排随披肩设计加载。当前版本不做成衣缝制、碰撞或动态拓扑。

[架构与研究出处](docs/architecture.md) · [复现与测试](docs/verification.md) · [参与开发](CONTRIBUTING.md) · [构建状态](https://github.com/Rockiez/Pashmina/actions/workflows/pages.yml)

## 许可

自有代码和文档使用 [MIT](LICENSE) 许可。光泽数据和运行库沿用各自许可。详见[第三方声明](THIRD_PARTY_NOTICES.md)，其中也列出了运动研究参考的 Daniel Wurtzel 作品《Air Fountain》。
