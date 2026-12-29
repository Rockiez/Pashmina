# Rendering a moving edge

[API](api.md) · [Verification](verification.md) · [Inspect the material](https://rockiez.github.io/Pashmina/tests/optical-comparison.html)

A folded edge is a useful test of a textile renderer. The front, back, binding and loose fibres are all visible in the same few millimetres. The camera must follow one material point as the fold turns, and light that passes through a single layer must change when another layer moves behind it.

![Backlit yarn and fibres captured from the renderer](images/hem.webp)

## One frame from model to lens

[`createFabric`](../engine/renderer.js) mounts either a sampled mesh or a design such as [`shawlDesign`](../src/shawl-design.js). Both use the same [canvas and clock](../engine/runtime.js), [assembly](../engine/assembly.js), [skin construction](../engine/skin.js), [strand integration](../engine/strand.js) and [render passes](../engine/passes.js). The [old entry](../src/player.js) only forwards a design. No model identifier is tested in the core.

1. A motion provider supplies positions. A design can also supply exact normals, exposure and strain fields from a worker. The camera follows a material location before contact updates the visible surface.
2. [`finishFabric`](../engine/assembly.js) extrudes both caps and closes each contour **before** the optical normals are filtered. A hole and an outer boundary therefore roll in opposite directions. A split UV retains its incident print island. The [sampled construction](../engine/construction.js) accepts arbitrary indexed panels. The [fitted loom](../src/shell.js) supplies extra boundary knots, a varying gauge, the pressure field and packed vertex storage to that same skin kernel.
3. The [strand driver](../engine/strand.js) steps along a fixed-length chain from its moving attachment. A cut can select part of a contour. The artwork supplies its hand-shaped bundle widths and end motion. At macro distance [returning yarns](../materials/cashmere/binding.js) and [loose tips](../materials/cashmere/rim-down.js) can read either streamed knots or [interleaved cut endpoints](../materials/cashmere/cut-binding.js).
4. The engine submits light visibility, the background, underlying folds, air and the final camera in that order. The [cashmere finish](../materials/cashmere/finish.js) builds the same colour graph, rear light, room and focus for a cut or the artwork. A portable material can omit the room and post-processing. Each stage has its own resources and disposal. The [comparison viewer](../tests/stage.js) also uses the shared assembly.

### Three distinct meanings of a layer

| Quantity | Evaluation |
| --- | --- |
| Material strata | [Ordered two-port slabs](../engine/optics/layer-stack.js) propagate front and rear reflectance, transmittance and clear flux inside one sheet. The cashmere material uses its fitted yarn coefficients. |
| Light crossings | [Depth targets](../engine/optics/crossings.js) keep successive blockers separate. The portable rig projects the centre sheet per light. The calibrated window reads closed skins with front-face entry tests. |
| Camera crossings | [View depth](../engine/optics/view-depth.js) keeps the first surface, resolves the next colour and accumulates further optical depths. An exit from a closed shell contributes no additional sheet. |

The core has no dependency on `materials/`, `src/` or the motion binary. The optional cashmere module depends only on that core. The design supplies the motif, groom, fitted trajectory and cinematography. See [mesh and design examples](fabric.md).

The [gallery](../demo/main.js) chooses the shot, tint, study mode, language, labels and URL state. Its optional hooks let the [lettering](../demo/ink.js) respond to the brightness behind it. None of those selectors or routes are required by the [standalone module](../scripts/build-engine.mjs). The [minimal page](../examples/minimal/index.html) consumes the compiled module without importing the gallery.

| Phase | Main data | Entry points |
| --- | --- | --- |
| Build | Motion fit, registration, two WASM kernels | [Fit](../scripts/compile.mjs) · [Registration](../scripts/registration.mjs) · [Strain](../scripts/compile-slack.mjs) |
| Mount | Yarn mask, loft, optical atlas and worker setup | [Mask](../src/kani.js) · [Loft](../materials/cashmere/loft.js) · [Atlas](../materials/cashmere/optics/optical-atlas.js) |
| Each frame | Timed pose, local contact, shell, camera, fibres and light | [Engine](../engine/renderer.js) · [Loom recipe](../src/surface.js) · [Camera pass](../materials/cashmere/focus.js) |

## Motion and touch

The [control grid](../assembly/pattern.ts) has 72 × 24 cells and 180 samples over a closed 15-second source cycle. At build time a [constrained fit](../assembly/choreography.ts) penalizes stretch, shear, bending and acceleration, including across the seam. [Timing](../src/timing.js) redistributes this motion over 30 seconds. A 900-frame comparison samples that continuous presentation at 30 Hz.

At runtime, [wind.wasm](../assembly/wind.ts) reconstructs the surface. A [worker](../src/wind-buffer.js) can prepare one exact pose ahead. If the time or shot differs, the active thread computes the requested pose. The [hem rig](../src/hem-rig.js) follows the deformed edge in material coordinates. A ray cast against the visible shell drives a [local brush](../src/brush.js) and a [nap trace](../src/nap-trace.js). Contact decays on a separate clock, including while the large folds are paused.

## From the weave to the room

1. **Thickness.** The [rest dimensions](../materials/cashmere/dimensions.js) describe a 2,137.5 × 620 mm woven region before fringe. The model starts with a nominal 0.49 mm thickness. Local loft, the inlay and the rounded [binding](../src/border.js) shape the two sides of a [closed shell](../engine/skin.js).
2. **Reflection and transmission.** A [yarn frame](../materials/cashmere/optics/yarn-frame.js) orients the directional response. The [slab model](../materials/cashmere/optics/textile-slab.js) accounts for front and back flux, extinction and crossings. [Ply scattering](../materials/cashmere/optics/ply-scattering.js) reads fitted angular responses from an atlas. Subpixel structure is filtered as the view changes.
3. **Fibre coverage.** [Explicit hairs](../src/nap-gpu.js) and the [statistical layer](../materials/cashmere/optics/fuzz-share.js) share a coverage budget so that resolved tips do not receive a second highlight. [Local airflow](../materials/cashmere/optics/tuft-motion.js) uses relative velocity and contact, keeping the roots tied to the cloth.
4. **Light and focus.** The [rear window](../materials/cashmere/shadow.js), [underlying folds](../engine/optics/view-depth.js) and [room response](../materials/cashmere/optics/bounce.js) feed the cloth and [air](../materials/cashmere/atmosphere.js). The [camera pass](../materials/cashmere/focus.js) reconstructs defocus over sparse fibres before applying the final blur.

This is a real-time approximation. The drape is authored, multiple scattering uses fitted responses and flux models, and room lighting uses a bounded set of passes. The renderer does not trace every fibre or infer a measured material from a photograph. The default hybrid profile keeps the optional diffraction experiment off.

## Caching and fallback

The [texture cache](../src/texture-cache.js) keys the recipe by sources, dependencies, preset, browser and the actual mask pixels. A change in the mask can reuse six independent images while rebuilding the two that depend on the inlay. A rejected or unavailable cache falls back to generation. The [WASM strain solver](../src/slack-kernel.js) retains a [JavaScript reference](../src/crease-weights.js).

The [capability selection](../materials/cashmere/optics/config.js) checks the texture budget. The hybrid path uses up to 16 fragment textures. Insufficient slots or an unavailable atlas select the legacy path. Inspect `player.info` when comparing devices.

## Research and provenance

- [Realistic Cloth Rendering with a Ray-Wave Hybrid Shading Model](https://research.nvidia.com/labs/rtr/publication/yu2025realistic/) informed the separation of yarn, ply and fibre responses. This implementation uses Three.js shader nodes and local fit tables.
- [Epic's Substrate overview](https://dev.epicgames.com/documentation/unreal-engine/overview-of-substrate-materials-in-unreal-engine) informed the layer and coverage model. The renderer implements its own limited set of textile layers.
- [Practical Multiple-Scattering Sheen Using Linearly Transformed Cosines](https://github.com/tizian/ltc-sheen) supplies the volume coefficients. See the [data license and modifications](../public/ltc-sheen-LICENSE.txt).
- [Air Fountain by Daniel Wurtzel](https://www.youtube.com/watch?v=Cnpo_OfqclU&t=4s) was the visual reference for the motion study. [Third-party notices](../THIRD_PARTY_NOTICES.md) describe the numerical observations and their use.
