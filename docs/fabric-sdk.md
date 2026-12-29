# Fabric SDK

The core exports the rendering, geometry, motion and material interfaces. It contains no material presets. The cashmere edition also provides the original optical finish. Serve browser modules from the same build over HTTPS or localhost. Keep the included notices with redistributed files.

## Modules

| File | API |
| --- | --- |
| `fabric.js` | `createFabric`, `fabricMaterial`, `fabricResponse`, mesh readers, geometry, motion, picking and lighting |
| `fabric.d.ts` | Input and return types, physical units and player methods |
| `cashmere.js` and `cashmere.d.ts`, when included | `cashmere()` supplies the original optical finish |

## Material contract

`createFabric(canvas, options)` requires a mesh and an explicit material. Use the original `cashmere()` finish or your own `FabricMaterial` data. `fabricMaterial(data)` validates a custom material. `player.setMaterial(material)` preserves the current motion and frame. Strings and a `preset` field are rejected.

A custom material provides `color`, `roughness`, `weave` and `pitchMM`. Include a physical thickness, scattering and absorption, or supply ordered optical layers. Optional sheen, anisotropy, fuzz, relief, variation and rotation are disabled until specified. Weft inherits the warp colour. See `fabric.d.ts` for units and exact field types.

## Geometry and playback

`loadFabricModel(file)` reads a local OBJ or self-contained uncompressed GLB. It returns a mesh and any animation clips. Coordinates are in metres. Use `unitScale` when the source uses other units. Vertex order and triangle connectivity must stay fixed while the motion plays.

Use `setMesh` to switch geometry and `setMotion` to replace a clip. `setConstruction` controls the shell, roll, fringe and light crossings. For a single open surface, `rim` locates a point on its constructed edge and `track` follows the point. Set the canvas dimensions in CSS and await `dispose()` before reusing it.
