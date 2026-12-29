import assert from 'node:assert/strict'
import { PlaneGeometry, Vector3 } from 'three/webgpu'
import { createFabricMesh, gridIndices } from '../engine/geometry.js'
import { createFabricSurface } from '../engine/surface.js'
import { boundaryLoops, createFabricConstruction } from '../engine/construction.js'

const near = (value, expected, tol = 1e-6) =>
  assert(Math.abs(value-expected) <= tol, value + ' ≠ ' + expected)
const xyz = (attr,i) => new Vector3().fromBufferAttribute(attr,i)
let largestError = 0, triangles = 0

// Count both incidence and orientation. At a joined UV seam the two copies
// must agree exactly in XYZ, even with independent material coordinates.
function closed(shell, euler, welded = false) {
  const {geometry,source} = shell
  const {position,normal,warp} = geometry.attributes, index = geometry.index.array
  const points = new Map(), edges = new Map(), count = position.count
  const ids = new Uint32Array(count)
  for (const attr of Object.values(geometry.attributes)) {
    assert.equal(attr.count,count)
    assert(attr.array.every(Number.isFinite))
  }
  assert.equal(source.length,count)
  for (let i=0; i<count; i++) {
    const p = xyz(position,i), n = xyz(normal,i)
    assert(geometry.boundingSphere.containsPoint(p) ||
      p.distanceTo(geometry.boundingSphere.center) <= geometry.boundingSphere.radius+1e-12)
    near(n.length(),1)
    if (warp.getW(i)) {
      near(xyz(warp,i).length(),1)
      near(xyz(warp,i).dot(n),0)
    }
    const key = welded ? p.toArray().join(',') : i
    if (!points.has(key)) points.set(key,points.size)
    ids[i] = points.get(key)
  }
  for (let k=0; k<index.length; k+=3) {
    const a = xyz(position,index[k]), b = xyz(position,index[k+1]), c = xyz(position,index[k+2])
    const face = b.sub(a).cross(c.sub(a)), average = new Vector3()
    assert(face.lengthSq() > 0, 'collapsed triangle ' + k/3)
    for (let j=0; j<3; j++) {
      const i = index[k+j], u = ids[i], v = ids[index[k+(j+1)%3]]
      assert(i<count && u!==v)
      average.add(xyz(normal,i))
      const key = Math.min(u,v)*count+Math.max(u,v)
      const edge = edges.get(key) ?? {count:0, sum:0}
      edge.count++
      edge.sum += u<v ? 1 : -1
      edges.set(key,edge)
    }
    assert(face.dot(average)>0, 'inverted triangle ' + k/3)
  }
  for (const {count,sum} of edges.values()) {
    assert.equal(count,2)
    assert.equal(sum,0)
  }
  assert.equal(points.size - edges.size + index.length/3,euler)
  triangles += index.length/3
}

function gauge(shell, surface) {
  const n = surface.vertexCount, a = shell.geometry.attributes
  for (let i=0; i<n; i++) {
    const front = xyz(a.position,i), back = xyz(a.position,n+i)
    const error = Math.abs(front.distanceTo(back)-2*shell.radius[i])
    largestError = Math.max(largestError,error)
    assert(error<1.5e-7)
    assert(front.lerp(back,.5).distanceTo(xyz(surface.geometry.attributes.position,i)) < 1e-7)
    near(xyz(a.normal,i).dot(xyz(a.normal,i+n)),-1)
    near(a.warp.getW(i),-a.warp.getW(n+i))
    assert.equal(a.skinSide.getX(i),1)
    assert.equal(a.skinSide.getX(i+n),-1)
    for (const id of [i,n+i]) {
      assert.equal(shell.source[id],i)
      for (const field of ['uv','grain']) {
        assert.equal(a[field].getX(id),surface.geometry.attributes[field].getX(i))
        assert.equal(a[field].getY(id),surface.geometry.attributes[field].getY(i))
      }
    }
  }
}

// A perforated elliptical panel with no radial seam, plus a disconnected
// triangular patch winding in the opposite direction.
const positions = [], indices = [], grain = [], N = 31
for (let j=0; j<N; j++) {
  const angle = 2*Math.PI*j/N
  for (const radius of [.085,.19,.27]) {
    const x = radius*Math.cos(angle), y = radius*.68*Math.sin(angle)
    positions.push(x,y,0)
    grain.push(x*1000,y*1000)
  }
  for (let i=0; i<2; i++) {
    const a = 3*j+i, b = 3*((j+1)%N)+i
    indices.push(a,a+1,b, b,a+1,b+1)
  }
}
positions.push(.32,.03,0, .37,.13,0, .42,.025,0)
grain.push(320,30,370,130,420,25)
indices.push(3*N,3*N+1,3*N+2)
const mesh = createFabricMesh({positions, indices, grain})
const motion = {duration: 2, sample(t,p,out) {
  for (let i=0; i<p.length; i+=3) {
    out[i] = p[i]+.75*t
    out[i+1] = p[i+1]
    out[i+2] = p[i+2]+.04*Math.sin(14*p[i]+t*2*Math.PI)*Math.sin(Math.PI*t)
  }
}}
const surface = createFabricSurface(mesh,motion)
let calls = 0
const shell = createFabricConstruction(surface, {thicknessMM:.8, hem:({a,b,loop,edge}) => {
  calls++
  assert.notEqual(a,b)
  assert(Number.isInteger(loop) && Number.isInteger(edge))
  return a>=3*N ? false : a%3===0 ? .55 : true
}})
assert.deepEqual(boundaryLoops(mesh),shell.loops)
assert.deepEqual(shell.loops.map(x=>x.length).sort((a,b)=>a-b),[3,N,N])
assert.equal(calls,2*N+3)
const arrays = Object.values(shell.geometry.attributes).map(a => a.array)
const fixed = shell.geometry.index.array, initial = arrays[0].slice()
closed(shell,2)
gauge(shell,surface)
for (const [l,loop] of shell.loops.entries()) for (let j=0; j<loop.length; j++) {
  const v = loop[j]
  assert.equal(indices[shell.paths[l][j]],v)
  assert.equal(shell.rim(l,j,0),v)
  assert.equal(shell.rim(l,j,shell.segments),v+surface.vertexCount)
  const h = shell.radius[v], centre = xyz(surface.geometry.attributes.position,v)
  const eq = shell.rim(l,j), a = shell.geometry.attributes
  assert.equal(a.skinSide.getX(eq),0)
  assert.equal(shell.rolled[l][j],v>=3*N?0:1)
  const anchor=shell.rimAnchor(l,j,.25)
  const k=anchor.skin.triangle*3
  assert.equal(fixed[k],eq)
  assert.equal(fixed[k+2],shell.rim(l,j,shell.segments/2,true))
  assert.equal(shell.sourceFace(anchor.skin.triangle),anchor.triangle)
  assert.equal(anchor.weights[shell.paths[l][j]%3],.75)
  assert.deepEqual(anchor.skin.weights,[.75,0,.25])
  assert.equal(a.warp.getW(eq),0)
  if (v >= 3*N) {
    near(h,.0004,1e-9)
    near(xyz(a.position,eq).distanceTo(centre),0)
  } else {
    const inner = v%3===0
    near(h,inner ? .00055 : .0006,1e-9)
    const offset = xyz(a.position,eq).sub(centre)
    assert((offset.dot(centre)<0) === inner,'hole must roll towards its centre')
    for (let s=0; s<=shell.segments; s++) {
      const id = shell.rim(l,j,s)
      near(xyz(a.position,id).distanceTo(centre),h,4e-8)
      assert.equal(shell.source[id],v)
    }
    near(Math.hypot(a.grain.getX(eq)-grain[2*v],a.grain.getY(eq)-grain[2*v+1]),
      Math.PI*h*500,3e-5)
  }
}
for (const t of [.125,.31,.63,.83,1.03,1.23,1.45,1.83,2]) {
  surface.sample(t)
  assert.equal(shell.update(),shell.geometry)
  gauge(shell,surface)
  closed(shell,2)
  for (const [i,attr] of Object.values(shell.geometry.attributes).entries())
    assert.equal(attr.array,arrays[i])
  assert.equal(shell.geometry.index.array,fixed)
  near(shell.geometry.boundingSphere.center.x,.075+.75*(t%2),.001)
}
assert.deepEqual(arrays[0],initial)
assert.equal(calls,2*N+3)
const press = surface.pick([.15,0,.3],[0,0,-1])
assert(surface.press(press,.2,.004)>0)
surface.sample(0)
shell.update()
assert.notDeepEqual(arrays[0],initial)
closed(shell,2)
const variable = Float32Array.from({length:surface.vertexCount},(_,i)=>.3+.01*i)
shell.update(undefined,variable)
near(shell.radius[1],variable[1]*.0005,1e-9)
near(shell.radius[0],.00055,1e-9)
near(shell.radius[2],variable[2]*.00075,1e-9)
variable[1] *= 2
shell.update()
near(shell.radius[1],variable[1]*.0005,1e-9)
gauge(shell,surface)
closed(shell,2)
assert.throws(()=>shell.update(undefined,[1,2]),/thickness/)
assert.throws(()=>shell.update(undefined,NaN),/thickness/)
assert.throws(()=>shell.rim(0,9999),/rim/)
for (const t of [NaN,-1,1.01])assert.throws(()=>shell.rimAnchor(0,0,t),/rim/)
shell.dispose()
shell.dispose()
assert.throws(()=>shell.update(),/Disposed/)
surface.sample(0)
surface.dispose()

// A long thin strip, with a mirrored pattern. Only the lower edge rolls.
const p = [], uv = []
for (let y=0; y<2; y++) for (let x=0; x<8; x++) {
  p.push(.014*x,.00035*y,0)
  uv.push(-x/7,y)
}
const strip = createFabricMesh({positions:p, uv, indices:gridIndices(7,1)})
const cut = createFabricConstruction(strip,{segments:4,thicknessMM:.08,hem:({a,b})=>a<8 && b<8})
closed(cut,2)
near(cut.radius[3],.00006,1e-10)
near(cut.radius[12],.00004,1e-10)
const sample = createFabricSurface(strip,motion)
sample.sample(.4)
cut.update(sample.geometry,.06)
gauge(cut,sample)
closed(cut,2)
assert.equal(cut.geometry.attributes.warp.getW(1),-1)
assert.equal(cut.geometry.attributes.warp.getW(17),1)
cut.dispose()
sample.dispose()

// An OBJ-style print seam. Distinct artwork survives the explicit physical
// join. Opposite offsets on the split vertices exercise dynamic stitching.
const split = createFabricSurface({
  positions:[0,0,0, .2,0,0, .2,.1,0, 0,0,0, .2,.1,0, 0,.1,0],
  uv:[0,0, 1,0, 1,1, 4,0, 5,1, 4,1]
}, {sample(t,p,out) { out.set(p); out[11] += t*.015; out[14] -= t*.01 }})
const loose = createFabricConstruction(split)
assert.equal(loose.loops.length,2)
closed(loose,4)
loose.dispose()
const joined = createFabricConstruction(split,{weld:true})
assert.deepEqual(joined.loops,[Uint32Array.of(0,1,4,5)])
assert.deepEqual(joined.loops,boundaryLoops(split,{weld:true}))
assert.deepEqual(joined.rolled,[Uint8Array.of(1,1,1,1)])
// A crown ending at this joint must not cross to the adjacent print.
const left=joined.rim(0,1,4,true),right=joined.rim(0,2)
assert.equal(joined.source[left],2)
assert.equal(joined.source[right],4)
assert(Math.abs(joined.geometry.attributes.uv.getX(left)-1)<.01)
assert(Math.abs(joined.geometry.attributes.uv.getX(right)-5)<.01)
for (const t of [0,.1,.4,.9]) {
  split.sample(t)
  joined.update()
  closed(joined,2,true)
  const {position,uv} = joined.geometry.attributes
  assert.deepEqual(xyz(position,0),xyz(position,3))
  assert.deepEqual(xyz(position,left),xyz(position,right))
  assert.equal(uv.getX(0),0)
  assert.equal(uv.getX(3),4)
}
joined.dispose()
split.dispose()

const triangle = {positions:[0,0,0, .2,0,0, .2,.1,0, 0,.1,0, -.1,-.1,0]}
assert.throws(()=>boundaryLoops({...triangle,indices:[0,1,2, 0,1,3]}),/winding/)
assert.throws(()=>boundaryLoops({...triangle,indices:[0,1,2, 1,0,3, 0,1,4]}),/Non-manifold edge/)
assert.throws(()=>boundaryLoops({...triangle,indices:[0,1,2, 0,3,4]}),/Non-manifold boundary/)
for (const bad of [{segments:1},{segments:5},{segments:100},{hem:0},{hem:NaN},
  {thicknessMM:-1},{thicknessMM:[]},{weld:1}])
  assert.throws(()=>createFabricConstruction(strip,bad))
const large = new PlaneGeometry(.85,.41,200,165)
const full = createFabricConstruction(large)
assert(full.geometry.index.array instanceof Uint32Array)
assert(full.geometry.index.array.some(i=>i>=65535))
full.dispose()
large.dispose()
console.log('Fabric shell',triangles,'faces checked, max gauge error',largestError*1000,
  'mm. Holes, panels, contact, UV seams, selected rolls and 32-bit indices passed.')
