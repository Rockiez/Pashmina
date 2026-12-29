import { dot, mix, positionView, smoothstep, vec3 } from 'three/tsl'

const unit=x=>x.mul(dot(x,x).max(1e-18).inverseSqrt())

// Derive a view-space basis from rest coordinates in mm. The sign of the
// Jacobian handles mirrored islands. The caller supplies the facing normal.
export function yarnAxes(n,rest,backup){
  const du=rest.dFdx(),dv=rest.dFdy()
  const dx=positionView.dFdx(),dy=positionView.dFdy()
  const det=du.x.mul(dv.y).sub(du.y.mul(dv.x))
  const ax=dx.mul(dv.y).sub(dy.mul(du.y)).mul(det.sign())
  const ay=dy.mul(du.x).sub(dx.mul(dv.x)).mul(det.sign())
  const tangent=ax.sub(n.mul(dot(n,ax)))
  const scale=dot(tangent,tangent)
  // In the roundover the transverse coordinate may collapse to a line.
  // Preserve the longitudinal frame rather than normalizing a zero.
  const where=smoothstep(1e-21,2e-18,scale)
  const orthogonal=backup.sub(n.mul(dot(n,backup)))
  const fallback=mix(vec3(1,0,0),vec3(0,1,0),n.x.abs().greaterThan(.86).select(1,0))
  const alt=mix(unit(fallback.cross(n)),unit(orthogonal),smoothstep(.0001,.001,dot(orthogonal,orthogonal)))
  const t=unit(mix(alt,unit(tangent),where))
  const b=unit(n.cross(t))
  return {warp:t,weft:b.mul(dot(ay,b).lessThan(0).select(-1,1))}
}
