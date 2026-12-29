# Rendering a fabric surface

[Shawl page](../demo/main.js) · [TypeScript](../fabric.d.ts) · [Shawl film](api.md) · [中文研究与实测](fabric-engine.zh-CN.md)

A surface has one fixed vertex order, one set of triangles and a rest pattern. A motion writes the current XYZ coordinates. Lighting, touch and the camera all use that pose. You can change the weave without resetting the timeline or loading an asset again.

## Choose an entry

| Browser file | Package import | Contents |
| --- | --- | --- |
| `lib/fabric.js` | `@rockiez/pashmina/fabric` | Standalone renderer, geometry, motion, optical layers, custom material interface and OBJ/GLB readers |
| `lib/cashmere.js` | `@rockiez/pashmina/cashmere` | Optional 2/2 cashmere, returning yarns, fibre scattering and studio photography. Imports `fabric.js`. |
| `lib/shawl.js` | `@rockiez/pashmina/shawl` | Original design, fitted motion, editable pattern and three clips. Imports both modules above. |
| `lib/index.js` | `@rockiez/pashmina` | Compatibility entry for `createPashmina`. The single-file build of the same API is `lib/pashmina.js`. |

Use modules from the **same build**. They share Three.js classes, shader nodes and the renderer lifetime. Import only the documented names in the declarations. Internal bindings used between chunks may change on every build. The published v0.1.0 release predates these subpaths.

```sh
npm ci
npm run build
```

Run `npm run dev` and open the root URL for the complete shawl. Choose a colour in the lower right, or append `?sample=fly&mm=15&play=1` to follow the binding. Model loading remains available through the JavaScript API.

- **Plain web app.** Serve the files over HTTPS or localhost. `npm run fabric` skips the shawl build and prints the standalone file location. This is `lib/fabric.js` on a fresh checkout and `dist/sdk/fabric.js` beside an existing multi-module build.
- **Engine with cashmere only.** `npm run fabric:cashmere` writes a matched pair to `dist/sdk-cashmere/`. It skips the film sources, motion compiler and gallery. Use `python scripts/fabric-archives.py --cashmere` for `.local/fabric/Fabric-SDK.zip` with both modules and their declarations.
- **Local package.** `npm run pack:preview` creates `.local/fabric/pashmina-preview.tgz` with all entries and types. Install the archive with `npm install /path/to/pashmina-preview.tgz`. The package stays private.
- **Core SDK.** `python scripts/fabric-archives.py` after a core build creates `.local/fabric/Fabric-Core.zip` containing the engine, declarations, licences and [API notes](fabric-sdk.md). The core carries no ready-made material.
- **Offline shawl.** After `npm run build`, open `dist/Pashmina.html` or run `python scripts/fabric-archives.py --shawl` to package the artwork and notices in `.local/fabric/Pashmina.zip`. The page embeds all three colours, motion and optical data.

## Load your own geometry

This small page accepts a local File. It selects the first animation when present and lets the user replace the model on the same canvas.

```html
<input id="open" type="file" accept=".obj,.glb">
<canvas id="surface" style="display:block;width:100%;height:70vh"></canvas>
<script type="module">
  import { createFabric, loadFabricModel } from './lib/fabric.js'
  import { cashmere } from './lib/cashmere.js'

  const field = document.getElementById('open')
  const canvas = document.getElementById('surface')
  let player
  field.onchange = async () => {
    if (!field.files[0]) return
    const { mesh, clips } = await loadFabricModel(field.files[0])
    const motion = clips[0] ?? null
    if (player) player.setMesh(mesh, motion)
    else player = await createFabric(canvas, { mesh, motion, material: cashmere(), shell: false })
    if (motion) player.play()
  }
</script>
```

- `parseOBJ(text, { unitScale: .001 })` interprets one unit as one millimetre. The default is one metre. Faces can use shared indices, relative indices, concave outlines and UV seams.
- `await parseGLB(bytes)` reads a glTF 2.0 binary with a single embedded buffer. The active scene is flattened into one triangle mesh. Translation, rotation, scale, morph weights and skinned vertex positions are sampled in scene space. Zero-duration tracks have no playback interval and are omitted from the clip menu.
- Both readers import geometry. The textile specification supplies the material. External images, material libraries and adjacent resources are never requested. Use uncompressed triangles. Draco, meshopt compression, GPU instancing, changing topology, material animation and garment sewing are outside this importer.
- The readers keep distinct nodes and UV islands separate. Material groups that share position, UV, skin and morph accessors on the same glTF node keep shared indices. If a runtime seam must stay closed despite distinct UVs, bind both sides to a continuous driver. A nearest-position weld can attach two different fabric layers.

Pass raw XYZ triples, optional triangle indices, optional `uv` and optional `grain` arrays to `createFabricMesh`. A Three.js `BufferGeometry`, including interleaved attributes, also works. The caller keeps ownership. Draw groups, object transforms and morph state on a raw geometry must be handled by the caller. Missing indices mean consecutive triples. Use finite, non-degenerate rest triangles.

| Quantity | Representation |
| --- | --- |
| `positions` | Flat XYZ in metres. Right handed. Default camera looks down −Z. |
| `indices` | Three zero-based indices per triangle. The order determines the front face. |
| `uv` | Two print coordinates per vertex. Islands may overlap, tile or mirror. |
| `grain` | Two physical coordinates per vertex in mm. Increasing U follows the warp. Supply the uncut pattern for a draped mesh. |

Without `grain` the engine estimates metres per UV unit from area-weighted surface derivatives. Without usable UVs it projects the two largest bounding-box axes. Both are approximations. A finished 3D drape cannot uniquely determine its original flat pattern.

## Material interface

A custom integration supplies either `cashmere()` from the matching module or its own material object. The core takes no preset names. Omitting `material` or passing a `preset` field is an error.

Call `fabricMaterial(data)` to validate your data and `player.setMaterial(material)` to change it without resetting the active motion. The [type declarations](../fabric.d.ts) define the input contract.

| Data | Fields |
| --- | --- |
| Yarn | Supply `weave`, `color`, `pitchMM` and `roughness`. |
| Optical depth | Supply `thicknessMM`, `scattering` and `absorption`, or a nonempty, ordered `layers` array. |
| Optional effects | `sheen`, `anisotropy`, `fuzz`, `relief`, `variation` and `angle` default to zero. |

`weave` specifies the interlacing algorithm. It accepts `plain`, `twill`, `satin` or a rectangular repeat of up to 64 × 64 binary cells. A `1` puts warp above weft on the front. The reverse exchanges their order. The weave determines thread crossings only.

`color` and `weft` use sRGB hex or 24-bit integers. Setting only `color` dyes both systems the same colour. A separate `map: { width, height, data }` supplies RGBA bytes in print UV space, with alpha controlling the print strength. Pass a new map object after editing the bytes. Rotation uses radians. Scattering and absorption are inverse millimetres. Roughness, sheen, anisotropy, surface relief, fibre variation and fuzz range from 0 to 1.

`fabricResponse(cloth)` returns the normal-incidence front and rear reflectances `R` and `Rrev`, transmittances `T` and `Trev`, and unscattered flux `C`. `T` already includes `C`. The directional response uses a separate approximation.

## Close a cut and finish the edges

Start from a consistently wound, indexed centre sheet. `boundaryLoops(mesh)` returns cyclic lists of outgoing vertex IDs for holes and disconnected panels. Order follows the index buffer. Inspect the loops before choosing a number. The first loop can be a hole.

```js
import { boundaryLoops, createFabric } from './lib/fabric.js'
import { cashmere } from './lib/cashmere.js'

const loops = boundaryLoops(mesh)
if (!loops.length) throw Error('Choose a cut with a boundary')
const player = await createFabric(canvas, {
  mesh, motion, material: cashmere({ color: '#fff5ec' }),
  shell: { thicknessMM: .49, hem: ({ loop }) => loop === 0 ? .86 : false, segments: 8 },
  fringe: { boundary: 0, spacingMM: 5, lengthMM: 28, strands: 4 },
  viewLayers: true
})
const anchor = player.rim(0, 0, .35)
player.track(anchor)
// This player starts at zoom 1. Frame a 32 mm field across the focus plane.
player.setView({ zoom: player.viewWidth / .032 })
player.setConstruction({ fringe: false })
```

- `shell: false` draws the middle sheet. `true` adds opposite caps, with a closed wall at every physical cut. Custom materials start open and `cashmere()` starts closed. `thicknessMM` accepts a full gauge or one value per source vertex. The default follows the material.
- `hem: false` makes a straight wall, `true` rolls to 1.5 times the body radius, a positive number gives a radius in millimetres. A callback receives `{a, b, loop, edge}` for each directed edge. Use an even `segments` value from 2 to 64. Choose radii that fit the local curvature and distance between folds. Extrusion does not solve collisions.
- `weld: true` joins exactly coincident rest positions and keeps separate print coordinates. Use the same option for `boundaryLoops`. Coincident but unrelated panels should stay separate. Invalid winding, branching boundaries and non-manifold edges throw.
- A `fringe.select` callback filters individual edges. Spacing applies to bundles, `strands` counts threads per bundle. `fall` and `wind` scale the motion. The strand roots follow the animated cut. The default length is 37 mm and the spacing is 5 mm.
- `rim(loop, edge, amount)` interpolates along the actual wall between 0 and 1 and returns an anchor. The default is .5. On an open sheet it returns `null`. `point(anchor)` reports its position in metres. Re-select after changing topology. `setConstruction` accepts a partial top-level patch. Supply the full new `shell` or `fringe` object when replacing either one.
- `createFabricConstruction(surface, options)` and `createFringeCurves(surface, options, construction)` work without a canvas. After `surface.sample(t)`, call `construction.update()` then `curves.update(surface.positions, t, period)`. A rim sample at a split UV uses `construction.rim(loop, edge, step, true)` for the ending copy on the current island. Dispose all three objects when done.

## Separate layers inside a yarn from folds in space

Order `layers` from front to back. They form a two-port stack whose total thickness supplies the default shell gauge. The lookup samples 257 optical path lengths. A shell gauge override changes the geometry independently. Use matching layer parameters to change absorption or transmission. Reversing an asymmetric stack exchanges its front and rear response.

Each portable softbox reads one to four successive blockers, three by default. The light uses the moving centre sheet, so an extruded wall cannot count as two folds. The camera samples the nearest surface behind the visible one and sums the optical depths of further intersections. `viewLayers` defaults on for closed shapes. This pass works within one textile and cannot see arbitrary objects from a host scene.

`cashmere()` selects the original calibrated material family. It supplies its own layer tables, two-depth rear window, air, bounce and focus. The rear window has a fixed direction. Rim direction scales power by its alignment with that window. `blockers` applies to the portable lights. `compact` selects the smaller atlas and render targets. `binding: false` disables resolved returning picks and their short fibres while retaining the actual rolled geometry. `player.info.visibleTurns` reports how many picks the last view submitted.

A cut provides its own metric yarn chart and local strain. Its short fibres use the shared curl and light response, with a procedural current. The authored design also supplies the original inlay, refined edge samples, directed groom, relative velocity field and contact trace. Use the complete design for the reference image.

## Drive the surface

```js
import { createFabric, createFabricMesh, createWindMotion, gridIndices } from './lib/fabric.js'
import { cashmere } from './lib/cashmere.js'

const columns = 20, rows = 14
const xyz = []
for (let y = 0; y <= rows; y++) {
  for (let x = 0; x <= columns; x++) xyz.push(x * .04, y * .04, 0)
}
const mesh = createFabricMesh({ positions: xyz, indices: gridIndices(columns, rows) })
const motion = createWindMotion(mesh, {
  pins: [rows * (columns + 1), (rows + 1) * (columns + 1) - 1],
  wind: [.5, 0, 1.8], density: .18, duration: 12
})
const viewer = await createFabric(canvas, { mesh, motion, material: cashmere() })
```

| Source | Contract |
| --- | --- |
| Static | Omit `motion` or call `setMotion(null)` |
| Custom | `{ sample(seconds, rest, out), duration?, loop?, vertexCount?, assertMesh? }`. Write every XYZ in `out`. Keep `rest` read-only. |
| Vertex cache | `createFrameMotion(mesh, { frames, times, loop })`. Absolute positions, strictly increasing seconds starting at zero, linear interpolation. Repeat the first pose at the end for a seamless loop. |
| Pinned cloth | `createWindMotion(mesh, options)`. Fixed 180 Hz Verlet integration and distance projections. `pins` are fixed rest vertices. Acceleration in m/s², wind in m/s, surface density in kg/m². |
| GLB | Choose `clips[i]`. Seeking and switching clips is deterministic. A non-looping clip holds its last pose. |
| Coarse driver | `bindMotion(driverMesh, motion, { triangles, weights, offsets, smooth, target })` returns a normal motion source for the detailed mesh. |

For each target vertex provide one driver face ID and three barycentric weights in index order. Signed offsets follow the face normal in metres. Supply `target` to reject accidental replacement with a different mesh of the same size. `smooth` blends into the three corner tangent planes before applying the offset. It preserves driver vertices. See the [binding tests](../tests/fabric-motion.mjs) for driver and target checks.

The pressure solver takes a finite duration up to 120 s and stores checkpoints as it runs. A first seek to a distant time advances every intervening step. For detailed meshes, drive a low-resolution pattern or play an offline cache. The solver has no body collision, self-collision or automatic stitching.

## Control the view

- `pause()`, `play()` and `seek(seconds)` control the pose. `setMaterial` and `setLight` preserve time. `setMesh(mesh, motion?, finishing?)` clears old tracking and contact. Switching motion starts at zero. Use `play()` after changing a static view to an animated one.
- `pick(x, y)` takes normalized canvas coordinates from the top left. Use `track(hit)` to follow a material point. `point(hit)` gives its current XYZ. `track(null)` releases tracking. Re-pick after changing the mesh.
- `setView({yaw, pitch, zoom, target})` uses radians, optical magnification and an optional XYZ centre. `fit()` frames the current pose once. The first pose is framed on load. The camera stays fixed as the fabric moves unless tracking is enabled.
- `stroke(x, y, radius, depth)` uses metres for radius and depth. Contact follows connected edges and recovers on a separate clock. A brush smaller than the distance to the closest vertex may move no vertices. Use a subdivided render mesh for fine touch.
- `render()` draws the current pose immediately. The viewer automatically draws on playback and when controls change. `resize(width, height, pixelRatio)` takes CSS pixels. The shared runtime limits the ratio to 2 and the drawing buffer to 3.95 Mpx. `await dispose()` releases the canvas and GPU resources.
- `createFabricSurface(mesh, motion)` works without a canvas for testing, baking or integration with an external renderer. `sample(time, recoverySeconds)` returns its reusable position buffer. Copy the values if you keep a frame. The surface ray uses an origin and direction in model space.

## Mount the original design

```js
import { createFabric } from './lib/fabric.js'
import { shawlDesign } from './lib/shawl.js'

const film = await createFabric(canvas, shawlDesign({ hemMM: 15 }))
film.trackHem(32)
```

This is the gallery entry without the text or controls. It exposes the [film controls](api.md) and uses the same engine assembly and render passes. The original `createPashmina` function forwards to this call.

## Reuse the editable shawl mesh

```js
import { createShawlModel } from './lib/shawl.js'
import { createFabric } from './lib/fabric.js'
import { cashmere } from './lib/cashmere.js'

const { mesh, clips } = await createShawlModel()
const cloth = await createFabric(canvas, {
  mesh, motion: clips[0], material: cashmere(),
  view: { yaw: 1.37, pitch: .25 }
})
cloth.setMotion(clips[1])
```

The editable asset supplies metre-space geometry and motion for new designs. [Verification](verification.md) covers mesh equivalence, actual light and camera buffers, and the complete film.
