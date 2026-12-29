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

## Use the fabric engine

The [single-page shawl](demo/main.js) uses [`createFabric`](engine/renderer.js). Switch between [ivory](https://rockiez.github.io/Pashmina/?color=ivory), [madder red](https://rockiez.github.io/Pashmina/?color=red) and [deep blue](https://rockiez.github.io/Pashmina/?color=blue) without changing the current shot.

The engine also accepts your own OBJ or GLB. Cashmere is the only supplied finish. For another textile, pass your own data through the [material interface](docs/fabric.md#material-interface).

This example expects an open cloth panel. The hem radius and fringe length are in millimetres.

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

To play the complete artwork with its inlay, motion and camera cues, mount the shawl design on a fresh canvas.

```js
import { createFabric } from './lib/fabric.js'
import { shawlDesign } from './lib/shawl.js'

const film = await createFabric(canvas, shawlDesign({ hemMM: 15 }))
```

See the [fabric API](docs/fabric.md) for custom weaves, optical layers, motion caches and wind simulation. Build this checkout for the split modules. The [v0.1.0 archive](https://github.com/Rockiez/Pashmina/releases/tag/v0.1.0) remains available for [visual comparison](docs/verification.md#three-colour-page-against-v010).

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

The first build fits the drape locally and can take several minutes. Later builds reuse the fit. Build the standalone fabric entry with `npm run fabric`. It skips motion fitting. To include the optional photographic finish without building the film, run `npm run fabric:cashmere`. Use `npm run engine` for all modules, or `npm run build` for the modules, site and offline files. Open `dist/Pashmina.html` for the three-colour artwork. [Download a prebuilt version](https://github.com/Rockiez/Pashmina/releases/latest) to skip the build.

## Inside the renderer

| Area | Responsibility |
| --- | --- |
| [Fabric engine](engine/index.js) | Triangle meshes, motion, touch, two skins, rolled edges, fringe and visibility |
| [Shawl model](src/shawl-model.js) | Optional centre mesh and three motion clips for the fabric engine |
| [Shawl design](src/shawl-design.js) | Inlay, groom, motion timing and shot composition |
| [Motion](assembly) | Constrained drape fitting, WebAssembly playback, surface strain and lighting |
| [Cashmere](materials/cashmere) | Directional yarn scattering, pile coverage, backlight and focus |
| [Shawl study](demo) | Art direction, colour choices, Chinese typography, controls and shareable shots |
| [Comparison viewer](https://rockiez.github.io/Pashmina/tests/optical-comparison.html) | Synchronized views with a draggable divider, difference images and probes |

Clips need fixed topology. Closed skins require consistently wound panels. The inlay, groom and shot timings travel with the shawl design. Garment sewing, collision handling and topology changes remain out of scope.

[Architecture and references](docs/architecture.md) · [Reproduction and tests](docs/verification.md) · [Contributing](CONTRIBUTING.md) · [Build status](https://github.com/Rockiez/Pashmina/actions/workflows/pages.yml)

## License

Original code and documentation are available under [MIT](LICENSE). The [third-party notices](THIRD_PARTY_NOTICES.md) cover the sheen data, runtime licenses and the motion study of Daniel Wurtzel’s *Air Fountain*.
