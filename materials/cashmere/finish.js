import { createWeave } from './weave.js'
import { cameraOptics } from './focus.js'

// Keep the optical graph, exposure, rear window and camera together. Both
// a metered mesh and a precomputed loom can supply this finish to a recipe.
export function wovenFinish(tint,trace,motif,settings) {
  const material=createWeave(tint,trace,motif,settings)
  return {
    material,
    optics:(renderer,scene,camera,cloth)=>cameraOptics(renderer,scene,camera,settings.mobile,cloth)
  }
}
