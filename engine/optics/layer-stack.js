import { medium, vertical } from './flux.js'

// Layer order is physical front to back. A sheet folded through a light ray
// several times is handled by light.js, independently of this internal stack.
export function orderedLayers(input) {
  if (!Array.isArray(input) || !input.length) throw new TypeError('Expected at least one fabric layer')
  return Object.freeze(Array.from(input, (part, index) => {
    function value(name, lo, hi, x = part?.[name]) {
      if (!Number.isFinite(x) || x < lo || x > hi)
        throw new RangeError('layers[' + index + '].' + name + ' must be between ' + lo + ' and ' + hi)
      return x
    }
    return Object.freeze({
      thicknessMM: value('thicknessMM', .001, 100),
      absorption: value('absorption', 0, 1000),
      scattering: value('scattering', 0, 1000),
      phaseG: value('phaseG', -1, 1, part?.phaseG === undefined ? .18 : part.phaseG)
    })
  }))
}

export function strata(material) {
  if (material.layers) return material.layers
  // Split the supplied bulk medium into a loose cover and a denser yarn.
  const { thicknessMM, absorption, scattering, fuzz } = material
  const loose = .18 * fuzz
  return [
    { thicknessMM: thicknessMM * loose, absorption: absorption * .43, scattering: scattering * .74 },
    { thicknessMM: thicknessMM * (1 - loose), absorption, scattering }
  ]
}

export function stackResponse(layers, scale = 1) {
  let result
  for (const p of layers) {
    const port = medium(p.absorption, p.scattering, p.thicknessMM * scale, p.phaseG)
    result = result ? vertical(result, port) : port
  }
  const { R, Rrev, T, Trev, C } = result
  return { R, T, Rrev, Trev, C }
}

// The path is a finite chord through a yarn. Bound its grazing limit to
// 1/sqrt(.12) as in the cloth reference. The shader uses the same constants.
// Density lies in [.48,1.35], so the full range fits in [0,4]. A 1/64 step
// includes normal incidence at unit density exactly. T includes clear C.
export const chordFloor = .12, pathSteps = 64, pathWidth = 4 * pathSteps + 1
export function pathTable(material) {
  const layers = strata(material)
  const data = new Float32Array(4 * pathWidth)
  for (let j = 0; j < pathWidth; j++) {
    const { R, Rrev, T, C } = stackResponse(layers, j / pathSteps)
    data.set([R, Rrev, T, C], 4 * j)
  }
  return data
}
