# Verification

[Architecture](architecture.md) · [API](api.md) · [Build and deployment logs](https://github.com/Rockiez/Pashmina/actions/workflows/pages.yml)

## Build a local release

Run these commands from a clean checkout using Node.js 24 or newer.

```sh
npm ci
npm run fabric
npm run fabric:cashmere
npm test
npm run test:optics
npm run build
npm run test:engine
npm run preview
```

| Output | Contents |
| --- | --- |
| `lib/` | Core, optional cashmere, design, package shim and single-file compatibility build with notices |
| `dist/` | Preview site and offline HTML files |
| `site/` | Explicitly selected files for GitHub Pages, including the original player example |
| `npm run pack:preview` | Allowlisted local package at `.local/fabric/pashmina-preview.tgz` with TypeScript declarations |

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
python tests/fabric-browser.py
python tests/fabric-hardware.py
python tests/fabric-bench.py
python tests/shawl-views.py --reference /path/to/v0.1.0/Pashmina.html --output views.json --report comparison.html
python tests/shawl-views.py --sdk --reference /path/to/v0.1.0/pashmina.js --output sdk.json
python tests/performance-browser.py --reference /path/to/v0.1.0/Pashmina.html --stable-mask
python tests/motion-browser.py --reference /path/to/v0.1.0/Pashmina.html
python tests/motion-pixels.py --reference /path/to/v0.1.0/Pashmina.html --output playback.json
```

- [Fabric](../tests/fabric-browser.py) loads the core on a blank page, rejects implicit materials and switches between a skinned GLB and an OBJ. It also checks the original single page on WebGPU and WebGL 2, including all three colours, three shots, hem tracking and six viewport widths. Without `--url` it repeats the playback checks on `Pashmina.html` under `file://` with networking disabled. The [benchmark](../tests/fabric-bench.py) measures the editable shawl mesh at two viewing distances, separating pose, draw submission and time through GPU queue completion.
- [Crossings and finishes](../tests/fabric-hardware.py) reads the light and camera targets for 0, 1, 2, 3, 1 and 0 crossings. It also exercises public modules on a translated cut, a perforated panel and the moving shawl. Check the effect of reversing layers, switching the binding off and on, relighting the free ends and changing the camera peel. Console pipeline failures fail the check on both backends.
- [Fixed views](../tests/shawl-views.py) runs two independent browser contexts on one device, each twice per query. It compares all submitted inputs, programs and source texture levels, and reports changed pixels and intermediate attachments for each pair. The optional `--report` embeds the lossless first A/B pair, per-pixel difference positions and both repeat counts in a self-contained HTML file. The second command uses a blank page with only `createFabric` and `shawlDesign` from the compiled package. Compare against an independently archived module, never the candidate itself.
- [Consumer](../tests/consumer.py) serves the Pages output under a subpath. A blank host loads one module, mounts two independent players, resizes them and reuses a disposed canvas. The test also opens the example, both gallery backends and two comparison pages. Use `--url https://rockiez.github.io/Pashmina/` to check the published site.
- [Frame capture](../tests/performance-browser.py) checks shader programs, source mip levels, buffers, draws and the screen separately. Use `--reference path/to/Pashmina.html` to compare another release. Without a reference the JS solver and disabled cache are the control. The optional `--stable-mask` holds Canvas 2D rasterization constant just like the fixed views. This keeps WebGPU active for all 3D work. If even a repeat of the reference changes the inlay, report that separately and rerun. `--exact-screen` also requires byte equality of the final colour buffer.
- [Motion capture](../tests/motion-browser.py) holds the frame clock and 2D pattern rasterizer constant, then hashes GPU writes and draw arguments. `--reference` takes another standalone build. This measures submitted work. It does not compare final pixels or report frame rate.
- [Synchronized playback](../tests/motion-pixels.py) serves two standalone pages entirely from local files with Playwright routing. Each page runs the same motion capture and owns its own WebGPU device. The test holds the 2D mask rasterizer and clock fixed, disables the persistent texture cache and reads each 1920 × 1080 presentation texture before the browser composites the interface. It compares all four channels of every pixel across 900 loop frames, 240 touch frames and 180 independent fibre frames. A single channel delta above one 8-bit step or a single changed submission fails the run. The JSON records hashes, counts and the largest channel delta per frame. Readback pauses the faster page until its partner arrives, so use the separate benchmark for timings.

To see the motion chart below the split view, run the same synchronization on each build against itself. Pass the three JSON reports in cross-build, old/old and new/new order. The report checks the HTML hashes, GPU identity, browser and sample counts before combining the runs.

```sh
python tests/motion-pixels.py --reference old/Pashmina.html --output ab.json
python tests/motion-pixels.py --reference old/Pashmina.html --page old/Pashmina.html --output aa.json
python tests/motion-pixels.py --reference dist/Pashmina.html --output bb.json
python tests/shawl-views.py --reference old/Pashmina.html --report comparison.html --playback ab.json aa.json bb.json
```

The hosted workflow runs the Node suites and verifies the build. Browser and extended sweep results below are local hardware checks.

## Three-colour page against v0.1.0

The reference was `Pashmina.html` from the [v0.1.0 offline release](https://github.com/Rockiez/Pashmina/releases/tag/v0.1.0). The ZIP matched the SHA-256 published by GitHub, `71cfa57ed95eff1f62b4fdb4a02e6a79502d25aa38f82ab63694033e5118ca52`. These measurements used a GeForce RTX 5080, Windows and Chromium 145.0.7632.6. Both WebGPU instances used the same 2D inlay rasterizer. No browser controls were included in the screen buffer comparison.

| WebGPU check | Frames | Identical frames | Total differing pixel samples | Most differences in one frame |
| --- | ---: | ---: | ---: | ---: |
| Complete 30 s loop at 30 Hz | 900 | 704 | 278 | 7 |
| Stroke on a 15 mm hem at 60 Hz | 240 | 8 | 2,173 | 28 |
| Independent short fibres at 60 Hz | 180 | 61 | 265 | 7 |

All 1,320 pairs matched on uploads and draws. The largest absolute channel difference was one 8-bit code across 2,737,152,000 pixel samples. Of eleven fixed views, seven first pairs matched exactly. In the other four, 11, 5, 3 and 1 pixels differed. The 15 mm comparison matched 35 shader programs and 112 inputs. Repeating the same scene on the same build also produced one-code variation. Two portrait views used a 390 × 844 viewport on the desktop GPU.

The strain sweep compared 6,360 pairs of updates. All 2,194,165,440 output bytes matched with no fallback. JavaScript averaged 1.256 ms and WebAssembly 0.293 ms for this operation. This measures a single stage of the renderer.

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

Run `python scripts/fabric-archives.py --shawl` to package the single-page artwork, licence and notices in `.local/fabric/Pashmina.zip`. After a standalone core build, `python scripts/fabric-archives.py` creates the code-only `Fabric-Core.zip`.

`Pashmina.html` opens the full study. `Pashmina-hem.html` and `Pashmina-15mm.html` start tracking. `Pashmina-tufts.html` holds the large folds. `Pashmina-lab.html` and `Pashmina-relief.html` open the comparison tools. Keep the files together for navigation back to the hem. External credit links still need a network connection.

`node scripts/optics/check-offline.mjs dist/isolated` writes extra copies with a restrictive content security policy. Disconnect the browser and open those copies to check that rendering has no network dependency.

## Working on the optical tables

The shipped [reference manifest](optical-data.json) records the atlas layout and payload digests. Normal builds use the committed tables. See the [calibration notes](../scripts/optics/README.md) for isolated generation and validation.
