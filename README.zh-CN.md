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

第一次构建会在本机拟合布料运动，可能需要几分钟。后续构建会复用拟合结果。`npm run engine` 单独构建引擎，`npm run build` 同时生成引擎、演示站和六个离线页面。也可以直接[下载已构建的版本](https://github.com/Rockiez/Pashmina/releases/latest)。

## 代码分工

| 模块 | 负责的内容 |
| --- | --- |
| [引擎](src/index.js) | 画布生命周期、局部交互、镜头、运动和渲染 |
| [运动内核](assembly) | 布料约束拟合、WebAssembly 回放、表面应变和光照 |
| [织物光学](src/optics) | 纱线方向、分层反射与透射、绒毛覆盖和滤波 |
| [作品《风的形状》](demo) | 色彩、中文排版、镜头编排、导航与分享链接 |
| [实时对照](https://rockiez.github.io/Pashmina/tests/optical-comparison.html) | 两组同机位视图、可拖动分隔线、差值图和亮度采样 |

首版提供一条已拟合的披肩和三种运动镜头，可以更换织纹、染色、播放位置和取景。当前不支持导入任意服装网格或模拟成衣缝制。

[架构与研究出处](docs/architecture.md) · [复现与测试](docs/verification.md) · [参与开发](CONTRIBUTING.md) · [构建状态](https://github.com/Rockiez/Pashmina/actions/workflows/pages.yml)

## 许可

自有代码和文档使用 [MIT](LICENSE) 许可。光泽数据和运行库沿用各自许可。详见[第三方声明](THIRD_PARTY_NOTICES.md)，其中也列出了运动研究参考的 Daniel Wurtzel 作品《Air Fountain》。
