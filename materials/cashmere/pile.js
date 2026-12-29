import { mix, step } from 'three/tsl'

// Finite Kubelka–Munk slab for the diffuse body of a yarn. See Hébert &
// Becker (2008), sections 5–6, doi:10.1088/1464-4258/10/3/035006.
// The caller allocates separate energy to exposed tips and clear weave gaps.
// This model averages fibre directions into two opposing fluxes. Obliquity
// changes the effective thickness, bounded by the finite width of a yarn.
export function pileTransport(dye, density, nv, bias=null) {
  const mu = nv.abs().saturate()
  // Choose six extinction lengths at normal view and unit packing so an
  // undyed yarn reflects 6/(2+6) = 75%. This is an appearance calibration.
  const depth = density.max(0).mul(6).div(mu.mul(mu).mul(.88).add(.12).sqrt())
  const clear = depth.negate().exp()

  // Invert R∞ for the isotropic yarn. The angular variant redistributes
  // its scattering between continuing and reversing paths, without
  // changing absorption or the probability of a collision-free flight.
  const r = dye.saturate(), sum = r.add(1)
  const scatter = r.mul(2).div(sum.mul(sum))
  const loss = r.oneMinus().div(sum)
  const g=bias?.clamp(0,.55)
  const backward=g?scatter.mul(g.oneMinus()):scatter
  const forward=g?scatter.mul(g.add(1)):scatter
  const k=loss.mul(loss)
  const decay=g?k.mul(k.add(backward.mul(2))).sqrt():loss
  // Stable (K+S−γ)/S = S/(K+S+γ), valid down to zero absorption.
  const limit=g?backward.div(k.add(backward).add(decay).max(.000001)):r
  const z = decay.mul(depth), attenuation = z.negate().exp()

  // Solve the coupled flux equations with no reflection at the boundaries.
  // Factor out exp(z) to stay finite at high density. Use the Taylor limit
  // of (1 - exp(-x))/x near white dye or zero thickness, including x = 0.
  const x = z.mul(2), h = x.min(.05)
  const series = h.mul(-1/24).add(1/6).mul(h).sub(.5).mul(h).add(1)
  const ratio = attenuation.mul(attenuation).oneMinus().div(x.max(.05))
  const integral = depth.mul(mix(series, ratio, step(.05, x)))
  const coupling = backward.mul(integral)
  const denominator = coupling.mul(limit).add(1)
  const reflection = coupling.div(denominator)
  const transmission = attenuation.div(denominator).sub(clear).max(0)

  // One reversal at optical depth u travels 2u. One forward scatter
  // anywhere in the slab travels the full depth. Subtract those paths
  // to isolate all orders >= 2. These are subsets of the diffuse totals.
  const singleR = backward.mul(clear.mul(clear).oneMinus()).mul(.5)
  const singleT = forward.mul(depth).mul(clear)
  return {
    reflection, transmission, clear,
    multipleReflection: reflection.sub(singleR).max(0),
    multipleTransmission: transmission.sub(singleT).max(0)
  }
}
