# Contributing

Run `npm ci` on Node.js 24 or newer. The first `npm run dev` fits the motion and builds the browser library. The gallery uses the live sources during development. Rebuild with `npm run engine` after library changes to test the [compiled example](examples/minimal/index.html).

## Choose the right layer

- Change gallery copy, keyboard controls, shareable views and CSS in [demo](demo) and [index.html](index.html).
- Keep general mesh, material and motion code in [engine](engine). The core owns the renderer, geometry kernels and pass order. The fabric entry must build with no `src/`, `assembly/`, WASM or study data.
- Keep the calibrated material, binding and photographic light in [materials/cashmere](materials/cashmere). It imports the engine and contains no model loader or film controls.
- Keep the fitted shawl, its groom, motion and camera cues in [src](src). Use `createFabric` for every design. All entries must work without gallery elements or URL parameters.
- Run `npm run engine` to refresh all linked entries. `npm run fabric` also works with no profile sources. Run `npm run test:fabric` for mesh, optics and motion checks.
- Change the motion and strain kernels in [assembly](assembly). Compile them with `npm run wasm`. Document any updated motion fit or reference data.
- Treat [optical reference data](docs/optical-data.json) as test inputs. Include provenance and explain numerical changes when replacing a table.

## Before a pull request

```sh
npm test
npm run test:optics
npm run build
npm run test:engine
```

For visual changes include the shot URL or frame number, browser, GPU backend, viewport and pixel ratio. Compare at a fixed phase. A small video is useful for motion or temporal artefacts. For performance changes report cold and warm results separately, and distinguish a kernel timer from a full frame.

The [verification guide](docs/verification.md) lists the longer sweeps and browser checks. State which checks ran and which require hardware you did not have. Keep build output, local profiles and reference videos out of commits. Include source and license information for any new asset.
