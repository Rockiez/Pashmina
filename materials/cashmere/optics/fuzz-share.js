import { cameraProjectionMatrix, dot, float, positionView, screenSize, vec4 } from 'three/tsl'
import { MM } from '../dimensions.js'
import { FIBRE_MM, lineMMNode, tipFade } from './fuzz-lines.js'
import fit from './fuzz-coefficients.json' with { type: 'json' }

// Isotropic camera-plane millimetres per raster pixel, including the
// actual framebuffer height. The tilt of the backing is accounted for
// separately through its projected area. Do not apply the cosine twice.
export function fuzzPixelMM(){
  return positionView.z.negate().max(.1).mul(2*MM)
    .div(screenSize.y.mul(cameraProjectionMatrix.element(1).y))
}

// Integrated coverage from the measured root populations. Density is
// the groom's .40+1.12*comb.b, independent of the slab packing density.
// The finite backing was sampled down to cos θ = .125. Keep that last
// footprint at the silhouette; never extrapolate a 1/cos singularity.
export function projectedFuzz({pixelMM=fuzzPixelMM(),nv,density,edgeMM,side,
  mobile=false,underfur=true,brim=true,pileTips=false}){
  const {tables}=fit
  const id=mobile?144:216
  const d=density.clamp(.4,1.52),offset=d.sub(1)
  const mu=nv.abs().clamp(.125,1),q=mu.oneMinus(),q2=q.mul(q)
  const area=vec4(1,q,q2,q2.mul(q)),spread=vec4(1,q,q2,mu.reciprocal().sub(1))
  const px=float(FIBRE_MM).div(pixelMM.max(1e-6))
  const distance=edgeMM.max(0)
  function sample(basis,coeff){
    const a=dot(basis,vec4(...coeff.slice(0,4)))
    return coeff.length===4?a:a.add(offset.mul(dot(basis,vec4(...coeff.slice(4)))))
  }
  function edge(kind){
    const table=tables[kind+id]
    const extent=sample(spread,table.spread).max(.01)
    // Exponential profile matching the measured zero and first moments.
    return sample(area,table.area).mul(distance.negate().div(extent).exp()).div(extent)
  }
  const base=sample(area,tables['body'+id].area).mul(d)
  let sheet=base.add(edge('hem')).mul(lineMMNode(px,'body'))
  if(underfur)sheet=sheet.add(edge('down').mul(lineMMNode(px,'down')))
  if(pileTips){
    // ~0.2 tufts/mm² x 4 free ends x 0.70 mm of mean length, weighted
    // by the taper, alpha and projection. More locks survive at the hem.
    const strands=distance.mul(-.32).exp().mul(.29).add(.132)
    sheet=sheet.add(strands.mul(lineMMNode(px,'down')).mul(tipFade(pixelMM)).div(d))
  }
  const arc=side.mul(side).saturate().oneMinus()
  const turned=underfur&&brim?sample(area,tables.turn.area).mul(lineMMNode(px,'turn')):float(0)
  const tau=sheet.mul(d).mul(arc.oneMinus()).add(turned.mul(arc)).div(mu)
  return tau.negate().exp().oneMinus()
}

// If a hardware line with mean alpha g is drawn OVER the statistical
// shader, the surviving base is (1-g)(1-remaining). Set that to 1-f.
// The line shader already accounts for g and must never multiply by it
// again. The two ablations keep one or neither representation.
export function resolvedFuzz({coverage,representation='both',...params}){
  const f=coverage.saturate()
  if(representation==='statistical'||representation==='none'){
    return {resolved:float(0),geometric:float(0),
      remaining:representation==='none'?float(0):f}
  }
  const geometric=projectedFuzz(params)
  const resolved=geometric.div(f.max(1e-7)).saturate()
  const remaining=representation==='geometry'?float(0):
    f.sub(geometric).max(0).div(geometric.oneMinus().max(1e-7))
  return {resolved,geometric,remaining}
}
