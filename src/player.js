import { createFabric } from '../engine/renderer.js'
import { shawlDesign } from './shawl-design.js'

// Compatibility for v0.1 embeds. The artwork has no renderer of its own.
export function createPashmina(canvas,options={},host={}) {
  return createFabric(canvas,shawlDesign(options,host))
}
