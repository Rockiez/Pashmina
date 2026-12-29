import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three/webgpu'

// The topology and the lagged, arc-length preserving integration are shared
// by every grooming pattern. Each pattern only supplies root frames, fall,
// and coefficients for its own yarn. Store a tangent only when it is shaded.
export function strandGeometry(count,steps,axes=false) {
  const n=count*(steps+1)
  const geometry=new BufferGeometry()
  const attr=()=>new BufferAttribute(new Float32Array(n*3),3)
  geometry.setAttribute('position',axes?attr().setUsage(DynamicDrawUsage):attr())
  if(axes)geometry.setAttribute('fringeAxis',attr().setUsage(DynamicDrawUsage))
  const index=new (n>65535?Uint32Array:Uint16Array)(count*2*steps)
  for(let i=0,k=0;i<n;i++)if(i%(steps+1)){
    index[k++]=i-1
    index[k++]=i
  }
  geometry.setIndex(new BufferAttribute(index,1))
  return geometry
}

export function bindStrands(geometry,groups,steps,frame,profile) {
  const {position,fringeAxis}=geometry.attributes
  return (angle,gust,down)=>{
    let k=0
    for(const group of groups){
      const {phase,lean,arch,bend,twist,threads}=group
      const wave=3*angle+phase, ripple=5*angle-phase*1.7
      const sway=lean+gust*profile.sway*Math.sin(wave)
      const rise=arch+gust*profile.rise*Math.cos(wave)
      const trail=profile.trail*gust*(Math.sin(ripple)-Math.cos(wave))
      const flick=profile.flick*gust*(Math.cos(ripple)+Math.sin(wave))
      for(const thread of threads){
        const {root,outward,along,normal}=frame(group,thread,k/3)
        k=writeStrand(position.array,k,steps,root,outward,along,normal,down,thread.fall,
          thread,bend,twist,sway,rise,trail,flick,fringeAxis?.array)
      }
    }
    position.needsUpdate=true
    if(fringeAxis)fringeAxis.needsUpdate=true
  }
}

// Both authored and procedurally spaced yarns use the same material frame.
// Each segment consumes its rest length. Optional bisected tangents drive
// cylinder highlights. All distances are in the caller's local coordinates.
function writeStrand(xyz, offset, steps, root, outward, along, normal,
  down, fall, thread, bend, twist, sway, rise, trail, flick, tangents) {
  let x=root.x, y=root.y, z=root.z
  let px=0, py=0, pz=0
  const {gather,side,lift,crimp,step}=thread
  for (let j=0; j<steps; j++) {
    const t=(j+.5)/steps, arc=4*t*(1-t)
    const sweep=gather*(1-t)**2+arc*bend+t*(sway+t*(side+trail))
    const loft=arc*(twist+crimp*(1-2*t))+t*(rise+t*(lift+flick))
    const gravity=fall*t
    const dx=outward.x+along.x*sweep+normal.x*loft+down.x*gravity
    const dy=outward.y+along.y*sweep+normal.y*loft+down.y*gravity
    const dz=outward.z+along.z*sweep+normal.z*loft+down.z*gravity
    const scale=1/(Math.sqrt(dx*dx+dy*dy+dz*dz)||1)
    const ax=dx*scale, ay=dy*scale, az=dz*scale
    xyz[offset]=x; xyz[offset+1]=y; xyz[offset+2]=z
    if (tangents) {
      tangents[offset]=j?.5*(ax+px):ax
      tangents[offset+1]=j?.5*(ay+py):ay
      tangents[offset+2]=j?.5*(az+pz):az
      px=ax; py=ay; pz=az
    }
    x+=ax*step; y+=ay*step; z+=az*step
    offset+=3
  }
  xyz[offset]=x; xyz[offset+1]=y; xyz[offset+2]=z
  if (tangents) {
    tangents[offset]=px; tangents[offset+1]=py; tangents[offset+2]=pz
  }
  return offset+3
}
