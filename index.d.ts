/** Duration of one complete presentation, in seconds. */
export const LOOP_SECONDS: 30

export type Shot = 'spiral' | 'gust' | 'detail'
export type Dye = string | number
export type View = 'wide' | 'close' | 'detail'

export interface PashminaOptions {
  /** Initial composition. Default 'spiral'. */
  shot?: Shot
  /** sRGB CSS colour or hex integer. Default 0xffffff. */
  color?: Dye
  /** Readable 2D canvas containing three yarn weights in RGB. */
  pattern?: HTMLCanvasElement
  /** Open tracking the folded edge over a 15–180 mm field. */
  hemMM?: number
  autoplay?: boolean
  interactive?: boolean
  autoResize?: boolean
  /** Defaults to the display ratio, capped at 2 and 3.95 Mpx. */
  pixelRatio?: number
  /** Choose the smaller mesh at creation. Default width <= 700 CSS pixels. */
  compact?: boolean
  /** Enable solving the next pose in a dedicated worker. */
  worker?: boolean
  /** Allow persistent, validated texture reuse. */
  cache?: boolean
  /** Prefer WebAssembly or request the JS reference strain solver. */
  strain?: 'wasm' | 'js'
  /** Force the WebGL 2 backend for compatibility testing. */
  webgl?: boolean
  /** Optional compatible wind module, or a URL from which to fetch it. */
  motion?: string | URL | WebAssembly.Module
}

export interface PashminaInfo {
  readonly backend: 'WebGPU' | 'WebGL 2'
  readonly optics: 'legacy' | 'substrate' | 'hybrid'
  readonly textureSlots: number
  readonly cache: string
  readonly cacheWrite: string
  readonly strain: 'wasm' | 'js'
  readonly fallbacks: number
}

export interface PashminaPlayer {
  readonly info: PashminaInfo
  readonly playing: boolean
  readonly time: number
  readonly shot: Shot
  readonly view: View
  readonly tracking: boolean
  readonly airOnly: boolean
  play(): void
  pause(): void
  /** Presentation seconds. Negative and out-of-range values wrap. */
  seek(seconds: number): void
  setShot(shot: Shot): void
  setColor(color: Dye): void
  trackHem(mm?: number): void
  releaseHem(): void
  setZoom(value: number): void
  /** Normalized screen coordinates from the top left. Deltas point right and up, in CSS pixels. */
  stroke(u: number, v: number, dx: number, dy: number, pressed?: boolean): void
  resize(width?: number, height?: number, pixelRatio?: number): void
  /** Await before reusing the same canvas. */
  dispose(): Promise<void>
}

/** Mount one renderer on an HTML canvas. Resolves after the first frame is submitted. */
export function createPashmina(canvas: HTMLCanvasElement, options?: PashminaOptions): Promise<PashminaPlayer>
