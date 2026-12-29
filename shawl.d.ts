import type { FabricDesign, FabricModel, FabricMesh } from './fabric.js'
import type { PashminaOptions, PashminaPlayer } from './index.js'

export const LOOP_SECONDS: 30
export interface ShawlOptions {
  compact?: boolean
  motion?: string | URL | WebAssembly.Module
}
/** The art-directed garment, with its original hem, lighting, motion and camera. */
export function shawlDesign(options?: PashminaOptions): FabricDesign<PashminaPlayer>
/** The editable pattern and three 30-second clips, in metres. */
export function createShawlModel(options?: ShawlOptions): Promise<FabricModel & { mesh: FabricMesh }>
