import { nextCorner } from './boundaries.js'

// Four distances, one per oriented edge family in the cut pattern. Take
// their minimum *after* interpolation. A single interpolated distance is
// zero throughout a two-triangle rectangle because all four corners sit on
// the selvage. Rest-space lengths also keep light from jumping between
// folds merely because two panels come close together in the camera.
export function cutDistances(surface,skin) {
  const {reference:p,geometry,vertexCount:n}=surface
  const index=geometry.index.array,grain=geometry.attributes.grain.array
  const d=new Float64Array(4*n).fill(Infinity)
  const queue=[]
  function relax(i,lane,value) {
    const k=4*i+lane
    if(d[k]<=value)return
    d[k]=value
    // The widest optical taper is 13 mm. Keep a full extra edge on coarse
    // triangles so interpolation takes place at the correct physical scale.
    if(value<.032)queue.push(k)
  }
  function length(i,j) {
    return Math.hypot(p[3*j]-p[3*i],p[3*j+1]-p[3*i+1],p[3*j+2]-p[3*i+2])
  }
  const head=new Int32Array(n).fill(-1),to=new Uint32Array(2*index.length)
  const next=new Int32Array(to.length),dist=new Float32Array(to.length)
  let count=0
  function link(i,j,r) {
    next[count]=head[i]
    to[count]=j
    dist[count]=r
    head[i]=count++
  }
  for(let k=0;k<index.length;k++){
    const i=index[k],j=index[nextCorner(k)]
    const r=length(i,j)
    link(i,j,r)
    link(j,i,r)
  }
  const used=new Uint8Array(index.length/3)
  for(const path of skin.paths)for(let j=0;j<path.length;j++){
    const k=path[j], f=Math.floor(k/3)
    const a=index[k],b=index[nextCorner(k)],c=index[nextCorner(nextCorner(k))]
    const x=grain[2*b]-grain[2*a],y=grain[2*b+1]-grain[2*a+1]
    let lane=Math.abs(x)>Math.abs(y)?(x>0?0:2):(y>0?1:3)
    while(used[f]&(1<<lane))lane=(lane+1)%4
    used[f]|=1<<lane
    relax(a,lane,0)
    relax(b,lane,0)
    // Two outgoing boundary edges may have distinct UV indices at a weld.
    relax(index[path[(j+1)%path.length]],lane,0)
    const previous=path[(j+path.length-1)%path.length]
    relax(index[nextCorner(previous)],lane,0)
    const ab=length(a,b),ac=length(a,c),bc=length(b,c)
    if(ab>0){
      const along=Math.min(ab,Math.max(0,(ab*ab+ac*ac-bc*bc)/(2*ab)))
      const gap=Math.sqrt(Math.max(0,ac*ac+along*along-(ab*ab+ac*ac-bc*bc)*along/ab))
      relax(c,lane,gap)
    }
  }
  for(let j=0;j<queue.length;j++){
    const k=queue[j]
    for(let e=head[k>>2];e!==-1;e=next[e])relax(to[e],k&3,d[k]+dist[e])
  }
  const mm=new Float32Array(4*skin.source.length)
  for(let i=0;i<skin.source.length;i++){
    for(let s=0;s<4;s++)mm[4*i+s]=Math.min(4000,1000*d[4*skin.source[i]+s])
  }
  return mm
}
