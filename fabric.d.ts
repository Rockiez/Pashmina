/** SI metres for XYZ, seconds for time, millimetres for grain and yarn dimensions. */
export type Vec3 = readonly [number, number, number]
export type Numeric = readonly number[] | Float32Array | Float64Array | Uint32Array | Uint16Array | Uint8Array | Int32Array | Int16Array | Int8Array
export interface FabricMeshInput {
  positions: Numeric
  /** Shared vertices use shared indices. Defaults to non-indexed triangles. */
  indices?: Numeric
  /** Pattern coordinates. Tiling, overlaps and mirrored islands are allowed. */
  uv?: Numeric
  /** Physical warp and weft coordinates, two millimetre values per vertex. */
  grain?: Numeric
}
export interface IndexedMesh {
  positions: Float32Array
  indices: Uint32Array
  uv?: Float32Array
  grain?: Float32Array
}
export interface FabricMesh extends IndexedMesh {
  uv: Float32Array
  grain: Float32Array
}
/** Structural subset of a Three.js BufferGeometry. The input remains caller-owned. */
export interface BufferMesh {
  readonly isBufferGeometry: boolean
  readonly attributes: object
  readonly index: object | null
}
export type MeshSource = FabricMeshInput | BufferMesh
export function createFabricMesh(source: MeshSource): FabricMesh
export function gridIndices(columns: number, rows: number): Uint32Array

export interface FabricMotion {
  readonly name?: string
  readonly duration?: number
  /** Finite clips repeat by default. Set false to hold the end pose. */
  readonly loop?: boolean
  readonly vertexCount?: number
  assertMesh?(mesh: IndexedMesh): void
  /** Fill every XYZ coordinate in out. Never mutate rest. */
  sample(seconds: number, rest: Float32Array, out: Float32Array): void
}
export interface TimedMotion extends FabricMotion {
  readonly duration: number
  readonly loop: boolean
  readonly vertexCount: number
  assertMesh(mesh: IndexedMesh): void
}
export interface ModelClip extends TimedMotion { readonly name: string }
export interface FabricModel {
  name?: string
  mesh: IndexedMesh
  clips: ModelClip[]
}
export interface ImportOptions { unitScale?: number }
export function loadFabricModel(file: Blob | {name?: string, arrayBuffer(): Promise<ArrayBuffer>}, options?: ImportOptions): Promise<FabricModel>
export function parseOBJ(text: string, options?: ImportOptions): FabricModel
export function parseGLB(bytes: ArrayBuffer | ArrayBufferView, options?: ImportOptions): Promise<FabricModel>
export interface FrameOptions {
  frames: readonly Numeric[]
  times: Numeric
  loop?: boolean
}
export function createFrameMotion(mesh: IndexedMesh, options: FrameOptions): TimedMotion
export interface WindOptions {
  /** Indices of vertices fixed to their rest positions. No automatic pins. */
  pins?: Numeric
  gravity?: Vec3
  wind?: Vec3
  /** kg per square metre */
  density?: number
  /** inverse seconds */
  damping?: number
  bend?: number
  gust?: number
  iterations?: number
  /** Finite simulation in (0, 120] seconds. Default 30. */
  duration?: number
}
export function createWindMotion(mesh: IndexedMesh, options?: WindOptions): TimedMotion
export interface Binding {
  /** One source face index, three barycentric weights and an optional normal offset per output vertex. */
  triangles: Numeric
  weights: Numeric
  offsets?: Numeric
  /** Optional tangent-plane interpolation strength in [0,1]. Defaults to 0. */
  smooth?: number
  /** Provide the render mesh to reject equal-length layouts with a different order. */
  target?: IndexedMesh
}
export function bindMotion(driver: IndexedMesh, motion: TimedMotion, binding: Binding): TimedMotion
export function bindMotion(driver: IndexedMesh, motion: FabricMotion, binding: Binding): FabricMotion

/** A rectangular binary draft has one row per V and one column per U. 1 puts warp above weft. */
export type Weave = 'plain' | 'twill' | 'satin' | readonly string[]
export type Pigment = string | number
export interface DyeMap {
  data: Uint8Array | Uint8ClampedArray
  width: number
  height: number
}
export interface OpticalLayer {
  thicknessMM: number
  absorption: number
  scattering: number
  /** Mean cosine in [-1,1]. Default .18. */
  phaseG?: number
}
interface YarnProperties {
  weave: Weave
  /** sRGB #rrggbb or 24-bit integer. Weft inherits this colour unless supplied. */
  color: Pigment
  weft?: Pigment
  /** Physical thread spacing along U and V in millimetres. */
  pitchMM: readonly [number, number]
  roughness: number
  /** Each optional effect is off unless provided. */
  anisotropy?: number
  sheen?: number
  fuzz?: number
  relief?: number
  variation?: number
  /** Rotation in radians relative to the mesh grain. */
  angle?: number
  map?: DyeMap
}
/** Supply bulk coefficients in inverse mm, or front-to-back layers whose thicknesses add. */
type OpticalDepth =
  | { layers?: undefined, thicknessMM: number, scattering: number, absorption: number }
  | { layers: readonly OpticalLayer[], thicknessMM?: number, scattering?: number, absorption?: number }
export type FabricMaterial = YarnProperties & OpticalDepth
export type Textile = Required<Omit<YarnProperties, 'map'>> & { map?: DyeMap, thicknessMM: number } & OpticalDepth
export function fabricMaterial(input: FabricMaterial): Readonly<Textile>
export function fabricResponse(material: FabricMaterial): {R: number, T: number, Rrev: number, Trev: number, C: number}

export interface Anchor {
  triangle: number
  weights: Vec3
  /** Optional location on the visible cap or lip. Valid for this construction. */
  skin?: {triangle:number, weights:Vec3}
}
export interface Contact extends Anchor { point: Vec3, side: -1 | 1 }
export interface SampledGeometry extends BufferMesh {
  readonly index: {readonly count:number, readonly array:Uint32Array | Uint16Array}
  readonly attributes: Record<string,{readonly count:number, readonly itemSize:number, readonly array:Float32Array}>
}
export interface FabricSurface {
  readonly geometry: SampledGeometry
  readonly reference: Float32Array
  readonly vertexCount: number
  readonly triangleCount: number
  /** Borrowed buffers, valid through the next pose. */
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly time: number
  readonly motion: FabricMotion | null
  readonly touched: boolean
  setMotion(motion?: FabricMotion | null): void
  sample(seconds: number, recoverySeconds?: number): Float32Array
  pick(origin: Vec3, direction: Vec3): Contact | null
  point(anchor: Anchor): Vec3
  press(hit: Contact, radius: number, depth: number): number
  dispose(): void
}
export function createFabricSurface(mesh: MeshSource, motion?: FabricMotion | null): FabricSurface

export interface ViewSettings {
  /** Radians. The camera looks down -Z at yaw=pitch=0. */
  yaw?: number
  pitch?: number
  zoom?: number
  target?: Vec3 | null
}
export interface LightSettings {
  key?: Vec3
  rim?: Vec3
  keyPower?: number
  rimPower?: number
  fill?: number
}
export interface BoundaryEdge {a:number, b:number, loop:number, edge:number}
export type Gauge = number | ArrayLike<number>
/** true rolls the edge. A number specifies a radius in mm. */
export type Hem = number | boolean
export interface ConstructionOptions {
  thicknessMM?: Gauge
  hem?: Hem | ((edge:BoundaryEdge) => Hem)
  /** Even, 2–64. Default 8. */
  segments?: number
  /** Join edges with exactly coincident rest vertices across UV seams. */
  weld?: boolean
}
export interface FabricConstruction {
  readonly geometry: SampledGeometry
  readonly loops: Uint32Array[]
  readonly paths: Uint32Array[]
  /** One flag per directed edge, following the order of each loop. */
  readonly rolled: Uint8Array[]
  readonly radius: Float32Array
  readonly source: Uint32Array
  readonly segments: number
  sourceFace(triangle:number): number
  rim(loop:number,edge:number,step?:number,atEnd?:boolean): number
  rimAnchor(loop:number,edge:number,amount?:number): Anchor
  update(pose?:SampledGeometry,thicknessMM?:Gauge): SampledGeometry
  dispose(): void
}
export interface FringeOptions {
  lengthMM?: number
  spacingMM?: number
  strands?: number
  fall?: number
  wind?: number
  /** Optional zero-based loop number. */
  boundary?: number
  select?: (edge: BoundaryEdge) => boolean
}
export interface FringeCurves {
  readonly geometry: SampledGeometry
  readonly count: number
  update(positions: Float32Array, seconds?:number, period?:number): void
  dispose(): void
}
export function boundaryLoops(input:FabricSurface | MeshSource,options?:{weld?:boolean}): Uint32Array[]
export function createFabricConstruction(input:FabricSurface | MeshSource,options?:ConstructionOptions): FabricConstruction
export function createFringeCurves(surface:FabricSurface,options?:FringeOptions | true,construction?:FabricConstruction): FringeCurves
export interface Finishing {
  shell?: boolean | ConstructionOptions
  fringe?: boolean | FringeOptions
  /** Number of blocker depths per softbox. Defaults to three. */
  blockers?: 1 | 2 | 3 | 4
  /** Accumulate camera-ray crossings. Defaults to enabled with a shell. */
  viewLayers?: boolean
}
declare const designToken: unique symbol
declare const finishToken: unique symbol
export interface FabricDesign<Player> { readonly [designToken]: Player }
export interface OpticalFinish {
  readonly [finishToken]: true
  readonly family: string
  readonly color: Pigment
  readonly weave: Weave
  readonly pitchMM: readonly [number, number]
  readonly thicknessMM: number
}
export interface FabricOptions extends Finishing {
  mesh: MeshSource
  motion?: FabricMotion | null
  material: FabricMaterial | OpticalFinish
  view?: ViewSettings
  light?: LightSettings
  background?: Pigment
  autoplay?: boolean
  webgl?: boolean
  interactive?: boolean
  autoResize?: boolean
  pixelRatio?: number
}
export interface FabricPlayer {
  readonly info: {
    backend:'WebGPU' | 'WebGL 2'
    vertices:number
    triangles:number
    skins:1 | 2
    loops:number
    strands:number
    /** Number of instanced yarn crowns submitted in the last view. */
    visibleTurns:number
    renderedTriangles:number
    blockers:number
    viewLayers:boolean
    optics:string
  }
  readonly playing: boolean
  readonly time: number
  readonly duration: number | null
  readonly material: Readonly<Textile> | OpticalFinish
  /** Width in metres across the focal plane. */
  readonly viewWidth: number
  play(): void
  pause(): void
  seek(seconds: number): void
  setMesh(mesh: MeshSource, motion?: FabricMotion | null, finishing?: Finishing): void
  setConstruction(finishing: Finishing): void
  setMotion(motion?: FabricMotion | null): void
  setMaterial(spec: FabricMaterial | OpticalFinish): void
  setLight(patch: LightSettings): void
  setView(patch: ViewSettings): void
  /** Normalized canvas coordinates, origin top left. Radius and depth in metres. */
  stroke(x: number, y: number, radius?: number, depth?: number): number
  /** Point on the physical edge. Amount is in [0,1], default .5. Null on open sheets. */
  rim(loop:number,edge:number,amount?:number): Anchor | null
  pick(x: number, y: number): Contact | null
  point(anchor: Anchor): Vec3
  track(anchor: Anchor | null): void
  /** Frame the current pose once, clearing tracking and zoom. */
  fit(): void
  positions(): Float32Array
  /** Draw immediately. Normal playback and dirty state draw automatically. */
  render(): void
  resize(width?: number, height?: number, pixelRatio?: number): void
  dispose(): Promise<void>
}
export function createFabric<Player>(canvas: HTMLCanvasElement, options: FabricDesign<Player>): Promise<Player>
export function createFabric(canvas: HTMLCanvasElement, options: FabricOptions): Promise<FabricPlayer>
