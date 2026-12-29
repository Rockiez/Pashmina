import { Color } from 'three/webgpu'
import { orderedLayers, stackResponse, strata } from './optics/layer-stack.js'

const range = (x, low, high, name) => {
  if (!Number.isFinite(x) || x < low || x > high)
    throw new RangeError(name + ' must be between ' + low + ' and ' + high)
  return x
}

// The engine has no catalogue or implicit surface. Only the application
// knows the weave, yarn scale, optical depth and colour of its textile.
export function fabricMaterial(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || 'preset' in input)
    throw new TypeError('Pass an explicit material object. Named presets are not supported.')
  const p = { ...input }
  p.weft ??= p.color
  p.angle ??= 0
  for (const key of ['sheen', 'anisotropy', 'fuzz', 'relief', 'variation'])
    if (p[key] === undefined) p[key] = 0
  if (Array.isArray(p.weave)) {
    const width = p.weave[0]?.length
    if (!width || width > 64 || p.weave.length > 64 ||
        !Array.from(p.weave).every(row => typeof row === 'string' && row.length === width && /^[01]+$/.test(row)))
      throw new RangeError('A draft must be rectangular, contain 0 or 1 and fit in 64 × 64')
    p.weave = Object.freeze([...p.weave])
  } else if (!['plain', 'twill', 'satin'].includes(p.weave)) throw new RangeError('Unknown weave')
  for (const key of ['color', 'weft']) {
    if (typeof p[key] === 'string' ? !/^#[0-9a-f]{6}$/i.test(p[key]) :
      !(Number.isInteger(p[key]) && p[key] >= 0 && p[key] <= 0xffffff))
      throw new TypeError('Use an sRGB #rrggbb or 24-bit integer for ' + key)
  }
  for (const key of ['roughness', 'sheen', 'anisotropy', 'fuzz', 'relief', 'variation'])
    range(p[key], 0, 1, key)
  if (!Number.isFinite(p.angle)) throw new TypeError('angle must be a finite number of radians')
  if (p.layers !== undefined) {
    p.layers = orderedLayers(p.layers)
    // The visible shell and the optical calculation share one thickness.
    p.thicknessMM = p.layers.reduce((sum, layer) => sum + layer.thicknessMM, 0)
  }
  range(p.thicknessMM, .001, 100, 'thicknessMM')
  for (const key of ['absorption','scattering'])
    if (!p.layers || p[key] !== undefined) range(p[key], 0, 1000, key)
  if (!p.pitchMM || p.pitchMM.length !== 2) throw new TypeError('pitchMM requires two thread spacings')
  p.pitchMM = Object.freeze(Array.from(p.pitchMM, x => range(x, .01, 100, 'pitchMM')))
  return Object.freeze(p)
}

// Normal incidence. R and Rrev describe opposite faces. T includes the
// uncollided channel C. Dye and print colours are separate from this flux.
export function fabricResponse(p) {
  return stackResponse(strata(fabricMaterial(p)))
}

export function fabricColors(p) {
  return { warp: new Color(p.color), weft: new Color(p.weft) }
}
