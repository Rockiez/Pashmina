# Verification

[Architecture](architecture.md) · [API](api.md) · [Build and deployment logs](https://github.com/Rockiez/Pashmina/actions/workflows/pages.yml)

## Build a local release

Run these commands from a clean checkout using Node.js 24 or newer.

```sh
npm ci
npm test
npm run test:optics
npm run build
npm run test:engine
npm run preview
```

| Output | Contents |
| --- | --- |
| `lib/` | Portable ES module and collected license texts |
| `dist/` | Preview site and offline HTML files |
| `site/` | Explicitly selected files for GitHub Pages, including the minimal example |
| `npm pack` | Local package archive with TypeScript declarations |

The first build fits the constrained motion. Later builds reuse the fit in `node_modules/.cache/pashmina`. The package includes the fitted WebAssembly. A consumer does not need this build step.

## Check more than one frame

```sh
npm run test:loop
npm run test:follow
npm run test:shell
npm run test:edge
node tests/slack.mjs --loop
node tests/fuzz-flow.mjs
```

The sweeps cover continuous motion, tracking, shell intersections, the refined binding, touch and relative airflow. The strain test alternates the execution order of the JavaScript and WebAssembly paths on matching inputs and compares their complete output buffers.

## Test a browser

Use a separate Python environment with Playwright, and a hardware-enabled browser with WebGPU. These checks run headless. With a system Chromium build, pass its path via `--browser`.

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/consumer.py
python tests/performance-browser.py
python tests/motion-browser.py
```

- [Consumer](../tests/consumer.py) serves the Pages output under a subpath. A blank host loads one module, mounts two independent players, resizes them and reuses a disposed canvas. The test also opens the example, both gallery backends and two comparison pages. Use `--url https://rockiez.github.io/Pashmina/` to check the published site.
- [Frame capture](../tests/performance-browser.py) checks shader programs, source mip levels, buffers, draws and the screen separately. Use `--reference path/to/Pashmina.html` to compare another release. Without a reference the JS solver and disabled cache are the control. `--exact-screen` also requires byte equality of the final colour buffer.
- [Motion capture](../tests/motion-browser.py) holds the frame clock and 2D pattern rasterizer constant, then hashes GPU writes and draw arguments. `--reference` takes another standalone build. This measures submitted work. It does not compare final pixels or report frame rate.

The hosted workflow runs the Node suites and verifies the build. Browser and extended sweep results below are local hardware checks.

## Release check for 0.1.0

A Windows desktop with a GeForce RTX 5080 and Chromium 145.0.7632.6 ran the following comparisons against the pre-extraction build. Desktop tests used 1920 × 1080 at DPR 1. Portrait tests used a simulated 390 × 844 viewport. The latter do not establish performance on a physical phone.

| Comparison | Coverage | Result |
| --- | --- | --- |
| Drape module | Clean build against the previous wind binary | Byte-identical |
| Fixed views | 11 matched poses including the two portrait views | 7 identical screens. At most 18 changed pixels and one 8-bit code of difference in the other four first pairs. |
| 15 mm hem | 112 uploads, 35 shader programs, 76 source texture levels | All matched. A repeated reference render also showed one-code changes after blending. |
| Full loop | 900 matched frames | No changed GPU upload or draw signatures |
| Local drag | 240 matched frames, 42 pointer events | No changed signatures |
| Short fibres | 180 matched frames with the large folds held | No changed signatures |
| Strain solver | 6,360 updates over 2,194,165,440 output bytes | Byte-identical JS and WASM results, zero fallbacks in this sweep |

The isolated strain update averaged 1.250 ms in JavaScript and 0.296 ms in WebAssembly in one Node.js 24.12.0 run. This includes the copy, binding extension and reverse side. These times cover one CPU operation. They do not predict the renderer's frame rate, load time, or other devices' performance.

The fixed views used `shot=1&frame=276`, `sample=fly&mm=15&color=blue`, `sample=tufts`, `sample=ivory`, `sample=red`, `sample=fleece`, `film=wind&frame=99`, `shot=2&frame=544` and `film=beam&frame=187`. The first two were repeated at portrait size. Compare the same browser, dimensions, backend, pattern and phase. The GPU may produce slightly different results across repeated half-float additive passes.

## Offline pages

`Pashmina.html` opens the full study. `Pashmina-hem.html` and `Pashmina-15mm.html` start tracking. `Pashmina-tufts.html` holds the large folds. `Pashmina-lab.html` and `Pashmina-relief.html` open the comparison tools. Keep the files together for navigation back to the hem. External credit links still need a network connection.

`node scripts/optics/check-offline.mjs dist/isolated` writes extra copies with a restrictive content security policy. Disconnect the browser and open those copies to check that rendering has no network dependency.

## Working on the optical tables

The shipped [reference manifest](optical-data.json) records the atlas layout and payload digests. Normal builds use the committed tables. See the [calibration notes](../scripts/optics/README.md) for isolated generation and validation.
