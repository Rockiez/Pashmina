# Rendering a moving edge

[API](api.md) · [Verification](verification.md) · [Inspect the material](https://rockiez.github.io/Pashmina/tests/optical-comparison.html)

A folded edge is a useful test of a textile renderer. The front, back, binding and loose fibres are all visible in the same few millimetres. The camera must follow one material point as the fold turns, and light that passes through a single layer must change when another layer moves behind it.

![Backlit yarn and fibres captured from the renderer](images/hem.webp)

## Where the boundary sits

[`src/index.js`](../src/index.js) exports `createPashmina` and `LOOP_SECONDS`. The [player](../src/player.js) owns the renderer, time, camera, animation loop and pointer listeners. The [surface](../src/surface.js) binds a private wind instance to the geometry, yarns, fringe, nap and render passes. The [comparison viewer](../tests/stage.js) uses that same surface with two independently controlled clocks and materials.

The [gallery](../demo/main.js) chooses the shot, tint, study mode, language, labels and URL state. Its optional hooks let the [lettering](../demo/ink.js) respond to the brightness behind it. None of those selectors or routes are required by the [standalone module](../scripts/build-engine.mjs). The [minimal page](../examples/minimal/index.html) consumes the compiled module without importing the gallery.

| Phase | Main data | Entry points |
| --- | --- | --- |
| Build | Motion fit, registration, two WASM kernels | [Fit](../scripts/compile.mjs) · [Registration](../scripts/registration.mjs) · [Strain](../scripts/compile-slack.mjs) |
| Mount | Yarn mask, loft, optical atlas and worker setup | [Mask](../src/kani.js) · [Loft](../src/loft.js) · [Atlas](../src/optics/optical-atlas.js) |
| Each frame | Timed pose, local contact, shell, camera, fibres and light | [Player](../src/player.js) · [Surface](../src/surface.js) · [Camera pass](../src/focus.js) |

## Motion and touch

The [control grid](../assembly/pattern.ts) has 72 × 24 cells and 180 samples over a closed 15-second source cycle. At build time a [constrained fit](../assembly/choreography.ts) penalizes stretch, shear, bending and acceleration, including across the seam. [Timing](../src/timing.js) redistributes this motion over 30 seconds. A 900-frame comparison samples that continuous presentation at 30 Hz.

At runtime, [wind.wasm](../assembly/wind.ts) reconstructs the surface. A [worker](../src/wind-buffer.js) can prepare one exact pose ahead. If the time or shot differs, the active thread computes the requested pose. The [hem rig](../src/hem-rig.js) follows the deformed edge in material coordinates. A ray cast against the visible shell drives a [local brush](../src/brush.js) and a [nap trace](../src/nap-trace.js). Contact decays on a separate clock, including while the large folds are paused.

## From the weave to the room

1. **Thickness.** The [rest dimensions](../src/dimensions.js) describe a 2,137.5 × 620 mm woven region before fringe. The model starts with a nominal 0.49 mm thickness. Local loft, the inlay and the rounded [binding](../src/border.js) shape the two sides of a [closed shell](../src/shell.js).
2. **Reflection and transmission.** A [yarn frame](../src/optics/yarn-frame.js) orients the directional response. The [slab model](../src/optics/textile-slab.js) accounts for front and back flux, extinction and crossings. [Ply scattering](../src/optics/ply-scattering.js) reads fitted angular responses from an atlas. Subpixel structure is filtered as the view changes.
3. **Fibre coverage.** [Explicit hairs](../src/nap-gpu.js) and the [statistical layer](../src/optics/fuzz-share.js) share a coverage budget so that resolved tips do not receive a second highlight. [Local airflow](../src/optics/tuft-motion.js) uses relative velocity and contact, keeping the roots tied to the cloth.
4. **Light and focus.** The [rear window](../src/shadow.js), [underlying folds](../src/underlayer.js) and [room response](../src/optics/bounce.js) feed the cloth and [air](../src/atmosphere.js). The [camera pass](../src/focus.js) reconstructs defocus over sparse fibres before applying the final blur.

This is a real-time approximation. The drape is authored, multiple scattering uses fitted responses and flux models, and room lighting uses a bounded set of passes. The renderer does not trace every fibre or infer a measured material from a photograph. The default hybrid profile keeps the optional diffraction experiment off.

## Caching and fallback

The [texture cache](../src/texture-cache.js) keys the recipe by sources, dependencies, preset, browser and the actual mask pixels. A change in the mask can reuse six independent images while rebuilding the two that depend on the inlay. A rejected or unavailable cache falls back to generation. The [WASM strain solver](../src/slack-kernel.js) retains a [JavaScript reference](../src/crease-weights.js).

The [capability selection](../src/optics/config.js) checks the texture budget. The hybrid path uses up to 16 fragment textures. Insufficient slots or an unavailable atlas select the legacy path. Inspect `player.info` when comparing devices.

## Research and provenance

- [Realistic Cloth Rendering with a Ray-Wave Hybrid Shading Model](https://research.nvidia.com/labs/rtr/publication/yu2025realistic/) informed the separation of yarn, ply and fibre responses. This implementation uses Three.js shader nodes and local fit tables.
- [Epic's Substrate overview](https://dev.epicgames.com/documentation/unreal-engine/overview-of-substrate-materials-in-unreal-engine) informed the layer and coverage model. The renderer implements its own limited set of textile layers.
- [Practical Multiple-Scattering Sheen Using Linearly Transformed Cosines](https://github.com/tizian/ltc-sheen) supplies the volume coefficients. See the [data license and modifications](../public/ltc-sheen-LICENSE.txt).
- [Air Fountain by Daniel Wurtzel](https://www.youtube.com/watch?v=Cnpo_OfqclU&t=4s) was the visual reference for the motion study. [Third-party notices](../THIRD_PARTY_NOTICES.md) describe the numerical observations and their use.
