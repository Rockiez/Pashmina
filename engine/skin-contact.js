import { Triangle, Vector3 } from 'three/webgpu'

// A lip has no area in the middle sheet. Remember the visible triangle for
// tracking, and collapse its vertices to their original knots only for touch.
export function skinContact(surface, skin) {
  const {index, attributes:{position,skinSide}} = skin.geometry
  const ids = index.array, source = surface.geometry.index.array
  const tri = new Triangle(), p = new Vector3(), w = new Vector3()
  const load = k => tri.setFromAttributeAndIndices(position,ids[k],ids[k+1],ids[k+2])
  function pick(ray) {
    let best=Infinity, id=-1
    for (let k=0; k<ids.length; k+=3) {
      load(k)
      if (!ray.intersectTriangle(tri.a,tri.b,tri.c,true,p)) continue
      const d=ray.origin.distanceToSquared(p)
      if (d<best) { best=d; id=k }
    }
    if (id < 0) return null
    load(id)
    ray.intersectTriangle(tri.a,tri.b,tri.c,true,p)
    if (!tri.getBarycoord(p,w)) return null
    const triangle=skin.sourceFace(id/3), weights=[0,0,0]
    let side=0
    for(let k=0; k<3; k++) {
      const v=ids[id+k], j=skin.source[v]
      const on=source[triangle*3]===j ? 0 : source[triangle*3+1]===j ? 1 : 2
      weights[on]+=w.getComponent(k)
      side+=skinSide.getX(v)*w.getComponent(k)
    }
    return {triangle,weights,point:p.toArray(),side:side<0?-1:1,
      skin:{triangle:id/3,weights:w.toArray()}}
  }
  function point(hit) {
    if (!hit.skin) return surface.point(hit)
    const {triangle,weights}=hit.skin
    if (!Number.isInteger(triangle) || triangle<0 || 3*triangle>=ids.length ||
        weights?.length!==3 || !Array.from(weights).every(x=>Number.isFinite(x) && x>=-1e-6) ||
        Math.abs(weights[0]+weights[1]+weights[2]-1)>1e-5) throw new RangeError('Invalid shell anchor')
    load(3*triangle)
    return p.copy(tri.a).multiplyScalar(weights[0]).addScaledVector(tri.b,weights[1])
      .addScaledVector(tri.c,weights[2]).toArray()
  }
  return {pick,point,rim:skin.rimAnchor}
}
