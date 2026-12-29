import type { OpticalFinish, Pigment } from './fabric.js'

export interface CashmereOptions {
  /** Multiplier for the warm ivory yarn in the calibrated 2/2 twill. */
  color?: Pigment
  /** Use smaller light targets and the compact texture set. */
  compact?: boolean
  /** Model individual returning picks on rolled edges at macro scale. Default true. */
  binding?: boolean
}
export interface CashmereFinish extends OpticalFinish {
  readonly family: 'cashmere'
  readonly weave: 'twill'
  readonly compact: boolean
  readonly binding: boolean
}
/** Use as the material of createFabric or FabricPlayer.setMaterial. */
export function cashmere(options?: CashmereOptions): CashmereFinish
