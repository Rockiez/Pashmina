# Embedding Pashmina

[Running example](https://rockiez.github.io/Pashmina/examples/minimal/) · [Example source](../examples/minimal/index.html) · [Types](../index.d.ts) · [Back to README](../README.md)

The [fabric API](fabric.md) mounts both the complete artwork and imported meshes. The camera and timeline below belong to the shawl design.

## Run the complete design

Build this checkout with `npm run engine`. Serve the matching `fabric.js`, `cashmere.js` and `shawl.js` modules together. For a bundler, install the tarball produced by `npm run pack:preview` and use the corresponding `@rockiez/pashmina/fabric` and `@rockiez/pashmina/shawl` imports.

```js
import { createFabric } from './lib/fabric.js'
import { shawlDesign, LOOP_SECONDS } from './lib/shawl.js'

const options = shawlDesign({ shot: 'gust', autoplay: false, hemMM: 15 })
const film = await createFabric(document.querySelector('#textile'), options)
film.seek(LOOP_SECONDS / 4)
film.play()
```

The package root keeps `createPashmina(canvas, options)` as a convenience function for this mount. The gallery calls `createFabric` directly. Both return the same controller. For a different material on the editable shawl, use [`createShawlModel`](fabric.md#reuse-the-editable-shawl-mesh).

## Install the original release

For a plain web page, download [the browser module](https://rockiez.github.io/Pashmina/lib/pashmina.js) and serve it with your application. For a bundler, install the versioned [release archive](https://github.com/Rockiez/Pashmina/releases/tag/v0.1.0).

```sh
npm install https://github.com/Rockiez/Pashmina/releases/download/v0.1.0/rockiez-pashmina-0.1.0.tgz
```

```js
import { createPashmina, LOOP_SECONDS } from '@rockiez/pashmina'

const player = await createPashmina(document.querySelector('#textile'), {
  autoplay: false,
  color: '#a4513f',
  shot: 'gust'
})
player.seek(LOOP_SECONDS / 4)
player.play()
```

This distribution targets browsers. Use `./pashmina.js` as the import specifier for a local copy. The package includes its own Three.js build and owns the canvas context. In a server-rendered app, import and mount the player on the client. Give the canvas a nonzero layout size. For a dedicated touch surface, use `touch-action: none`.

## Creation

`createPashmina(canvas, options?)` returns a promise for a player after the first frame is submitted. Browsers may defer animation frames in hidden tabs. Catch the promise to show an alternative when graphics initialization fails.

| Option | Default | Behaviour |
| --- | --- | --- |
| `shot` | `'spiral'` | `'spiral'`, `'gust'` or `'detail'`. Each has its own opening pose. |
| `color` | `0xffffff` | An sRGB hex integer or Three.js colour string. The calibrated anchors are ivory `#ffffff`, madder `#a4513f` and blue `#495f6f`. |
| `pattern` | Built-in border | A readable canvas with a 2D context. See the yarn mask below. |
| `hemMM` | Off | Start on a tracked edge. The field width must be between 15 and 180 mm. |
| `autoplay` | `true` | Advance the drape clock. The host can use the viewer's reduced motion preference. |
| `interactive` | `true` | Bind pointer, pinch and wheel controls to this canvas. Set to `false` for application-managed gestures. |
| `autoResize` | `true` | Observe canvas layout changes and window resizes. |
| `pixelRatio` | Device ratio | Capped at 2 and 3.95 million drawing-buffer pixels. |
| `compact` | Width ≤ 700 CSS px | Select the 144 × 72 control grid at creation. The larger grid has 216 × 104 cells. |
| `worker` | `true` | Allow a dedicated worker to solve one pose ahead. Texture preparation uses separate helpers. |
| `cache` | `true` | Allow validated texture reuse in IndexedDB. Disable for sensitive custom designs. |
| `strain` | `'wasm'` | Use `'js'` to run the reference crease solver. The main motion module still needs WebAssembly SIMD. |
| `webgl` | `false` | Request WebGL 2 explicitly. Otherwise Three.js tries WebGPU first. |
| `motion` | Bundled module | Advanced use only. Accepts a compatible `WebAssembly.Module`, URL or string with the wind module's exports and memory layout. |

The dye control interpolates the renderer's pigment recipes. A CSS colour is a control value. Illumination, yarn weights and the available recipes determine the pixels on screen.

## Control and lifecycle

| Method | Effect |
| --- | --- |
| `play()`, `pause()` | Start or hold the drape. Camera and colour transitions can settle while paused. |
| `seek(seconds)` | Wrap the presentation clock over `LOOP_SECONDS` (30). Negative values are supported. |
| `setShot(name)` | Blend into a new composition at the current phase. This releases tracking. |
| `setColor(value)` | Ease toward a new dye. |
| `trackHem(mm?)`, `releaseHem()` | Follow the folded edge or return to the normal lens. An omitted field uses the original tracking preset or 99 mm. |
| `setZoom(factor)` | Frame the subject from 0.4 (wide) through 1 (close) to 2.65 (detail). At or below 1 the camera leaves tracking. |
| `stroke(u, v, dx, dy, pressed?)` | Pick the visible shell and apply a local drag. Coordinates are normalized from the top left. Deltas are CSS pixels, positive right and up. Pressed strokes are deeper. |
| `resize(width?, height?, ratio?)` | Update projection and drawing-buffer resolution. CSS owns the layout. Omitted dimensions use the current canvas size. |
| `await dispose()` | Stop rendering, remove listeners, disconnect the observer, stop the motion worker and release the renderer. Await before mounting another player on the canvas. |

Read `playing`, `time`, `shot`, `view` and `tracking` to drive application controls. The study's isolated hair view also exposes `airOnly`. `info` reports the active backend, optical variant, texture slot limit, cache read and write states, strain solver and fallback count. The cache write may finish after the first frame.

## Draw a different yarn mask

The mask follows the material coordinates. Black leaves the ground exposed. Red, green and blue are quantities of three inlay yarns. Use opaque pixels, keep the source readable, and finish drawing before creating the player. A width-to-height ratio near 3.45 preserves the shawl's proportions.

```js
const pattern = document.createElement('canvas')
pattern.width = 2048
pattern.height = 594
const ink = pattern.getContext('2d', { alpha: false })
ink.fillStyle = '#000000'
ink.fillRect(0, 0, pattern.width, pattern.height)
for (const x of [28, 2016]) {
  ink.fillStyle = '#ad2310'
  ink.fillRect(x, 0, 4, pattern.height)
}

const player = await createPashmina(canvas, { pattern, cache: false })
```

The player reads the mask during initialization to derive yarn relief and thickness. Remount to change the pattern. A tainted canvas cannot be read. The default cache stores derived images for one compact and one full-size preset per origin.

## Delivery

Use HTTPS or localhost. Sites with a content security policy need to allow the module, WebAssembly compilation, blob workers and fetching the embedded `data:` payload. The downloadable offline pages include their own code and resources. The separate ES module is intended for normal web serving.

The drop-in file is about 10.5 MB uncompressed and includes its motion module. Use the split modules when a page also imports other fabrics, so the page can share one copy of Three.js. The gallery loads its wind module separately. See [architecture](architecture.md) and [verification](verification.md).
