import defaultMotion from 'virtual:pashmina-motion'
import { loadMotion } from './loom.js'

// Keep the baked source in one module even when a consumer imports both
// the editable pattern and the art-directed design.
export function loadWovenMotion(motion) {
  return loadMotion(motion??defaultMotion)
}
