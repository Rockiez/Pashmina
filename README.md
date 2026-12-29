# Pashmina

**Real-time woven textiles for the browser.** Follow a cashmere shawl from a full fold to a 15 mm strip of its hem. The same moving surface drives the weave, loose fibres, transmitted light and fingertip response.

[**Open the live study**](https://rockiez.github.io/Pashmina/) · [Follow the hem](https://rockiez.github.io/Pashmina/?sample=fly&mm=15&play=1) · [Embed it](https://rockiez.github.io/Pashmina/examples/minimal/) · [Downloads](https://github.com/Rockiez/Pashmina/releases/latest) · [简体中文](README.zh-CN.md)

<a href="https://rockiez.github.io/Pashmina/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/cover.webp">
    <img alt="A patterned ivory shawl rises into the light, folds back on itself and opens again." src="docs/images/pashmina.webp" width="100%">
  </picture>
</a>

*One 30-second loop captured in WebGPU. Open the live study to touch the cloth.*

## What to look for

- [**A fold crossing the light**](https://rockiez.github.io/Pashmina/?film=beam&frame=187&play=1) · Watch the backlight narrow as the cloth doubles over. The folds also change the light in the room.
- [**A fixed point on the hem**](https://rockiez.github.io/Pashmina/?sample=fly&mm=15&play=1) · The camera follows the same material coordinate through the curl. Drag across the cloth and watch a shallow crease settle.
- [**Short fibres in moving air**](https://rockiez.github.io/Pashmina/?sample=tufts&play=1) · The large folds stay still so you can see the tips bend and recover. [Compare wind off and on](https://rockiez.github.io/Pashmina/tests/optical-comparison.html?relief=1&pair=16&play=1).

<a href="https://rockiez.github.io/Pashmina/?sample=ivory"><img alt="A woven border turning through the light" src="docs/images/border.webp" width="49%"></a>
<a href="https://rockiez.github.io/Pashmina/?sample=fly&mm=15&play=1"><img alt="Fine backlit fibres above the blue hem" src="docs/images/hem.webp" width="49%"></a>

Use **←** and **→** to change shots, **Space** to pause, and the wheel or pinch gesture to change the framing. The gallery honours reduced motion.

## Add a canvas

Save [pashmina.js](https://rockiez.github.io/Pashmina/lib/pashmina.js) next to this HTML and serve the directory over HTTPS or localhost. The ES module includes Three.js, workers, WebAssembly and the optical tables.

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

Call `await player.dispose()` when removing the canvas. See the [working example](examples/minimal/index.html), [API reference](docs/api.md) and [TypeScript declarations](index.d.ts).

## Run from source

Use Node.js 24 or newer and a browser with graphics acceleration. WebGPU is preferred. A WebGL 2 path is available.

```sh
git clone https://github.com/Rockiez/Pashmina.git
cd Pashmina
npm ci
npm run dev
```

The first build fits the drape locally and can take several minutes. Later builds reuse the fit. Run `npm run engine` for the standalone module or `npm run build` for the module, site and six offline pages. [Download a prebuilt version](https://github.com/Rockiez/Pashmina/releases/latest) to skip the build.

## Inside the renderer

| Area | Responsibility |
| --- | --- |
| [Engine](src/index.js) | Canvas lifecycle, portable input, camera, simulation and rendering |
| [Motion](assembly) | Constrained drape fitting, WebAssembly playback, surface strain and lighting |
| [Optics](src/optics) | Yarn direction, layered reflection and transmission, fibre coverage and filtering |
| [Shawl study](demo) | Art direction, colour choices, Chinese typography, controls and shareable shots |
| [Comparison viewer](https://rockiez.github.io/Pashmina/tests/optical-comparison.html) | Synchronized views with a draggable divider, difference images and probes |

The first release ships one drape with three camera and motion presets. You can change the yarn pattern, dye, timing and framing. Arbitrary garment import and general-purpose sewing simulation are outside this release.

[Architecture and references](docs/architecture.md) · [Reproduction and tests](docs/verification.md) · [Contributing](CONTRIBUTING.md) · [Build status](https://github.com/Rockiez/Pashmina/actions/workflows/pages.yml)

## License

Original code and documentation are available under [MIT](LICENSE). The [third-party notices](THIRD_PARTY_NOTICES.md) cover the sheen data, runtime licenses and the motion study of Daniel Wurtzel’s *Air Fountain*.
