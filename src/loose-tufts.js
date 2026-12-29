import {
  Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4
} from 'three/webgpu'
import {
  Fn, attribute, dot, float, fract, mix, positionGeometry, smoothstep, texture,
  varyingProperty, vec2, vec3, vec4
} from 'three/tsl'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { generator } from '../materials/cashmere/cashmere.js'
import { atKnot } from './knit-atlas.js'
import { airflow } from '../materials/cashmere/optics/fuzz-flow.js'
import { tuftMotion } from '../materials/cashmere/optics/tuft-motion.js'
import { fuzzPixelMM } from '../materials/cashmere/optics/fuzz-share.js'
import { tipFade,tipLimit } from '../materials/cashmere/optics/fuzz-lines.js'

// One instance covers part of a triangle. Several bent fibres fan out
// from each tuft. Rest-space seeds are independent of the visible list.
// The same two skins, angular scattering and moving occluders as the long
// guard hairs are used here. Positions come from the packed shell atlas.
export const groups=5,ends=4,segments=6
const mmU=LENGTH*MM,mmV=WIDTH*MM
function tuftShape(){
  const shape=new InstancedBufferGeometry()
  const points=[],strand=[],indices=[],rand=generator(713536)
  for(let g=0;g<groups;g++){
    const x=rand(),y=rand()
    for(let j=0;j<ends;j++){
      const a=rand(),b=rand(),c=rand(),d=rand()
      for(let k=0;k<=segments;k++){
        const i=points.length/3
        points.push(k/segments,x,y)
        strand.push(a,b,c,d)
        if(k)indices.push(i-1,i)
      }
    }
  }
  shape.setAttribute('position',new Float32BufferAttribute(points,3))
  shape.setAttribute('tipStrand',new Float32BufferAttribute(strand,4))
  shape.setIndex(indices)
  shape.instanceCount=0
  return shape
}

// Project all knots once per frame. Reject a triangle only if all its
// vertices are outside the SAME padded half space, or all past the fade.
// 2 mm encloses the skin offset, the strand and motion of its tip.
export function tipCells(core,shape){
  const uv=core.attributes.uv.array,index=core.index.array
  const rand=generator(4785583),anchors=[],roots=[],basis=[]
  for(let j=0;j<index.length;j+=3){
    const a=index[j]
    let b=index[j+1],c=index[j+2]
    const x=uv[2*a]*mmU,y=uv[2*a+1]*mmV
    let bx=uv[2*b]*mmU-x,by=uv[2*b+1]*mmV-y
    let cx=uv[2*c]*mmU-x,cy=uv[2*c+1]*mmV-y
    const area=(bx*cy-by*cx)*.5
    if(!area)continue
    // Keep the local warp and outward normal independent of index order.
    if(area<0){
      [b,c,bx,by,cx,cy]=[c,b,cx,cy,bx,by]
    }
    const edge=Math.min(y+(by+cy)/3,mmV-y-(by+cy)/3)
    const count=Math.floor(Math.abs(area)/25+rand()+(edge<4?.29:0))
    for(let k=0;k<count;k++){
      for(let side=0;side<2;side++){
        anchors.push(a,b,c,side)
        roots.push(x,y,rand(),rand())
        basis.push(bx,by,cx,cy)
      }
    }
  }
  const table=[anchors,roots,basis].map(v=>new Float32Array(v))
  const attrs=['tipKnots','tipLock','tipBasis'].map(key=>{
    const attr=new InstancedBufferAttribute(new Float32Array(anchors.length),4)
    shape.setAttribute(key,attr)
    return attr
  })
  const bits=new Uint8Array(uv.length/2)
  const modelView=new Matrix4(),clip=new Matrix4()
  const radius=2/MM,ids=table[0]
  return (mesh,lens)=>{
    const camera=lens.camera
    mesh.updateWorldMatrix(true,false)
    modelView.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld)
    clip.multiplyMatrices(camera.projectionMatrix,modelView)
    const m=clip.elements,p=camera.projectionMatrix.elements
    const scale=tipLimit*lens.screenHeight*Math.min(globalThis.devicePixelRatio||1,2)*p[5]/(2*MM)
    const limit=scale+radius
    if(m[15]>7+limit)return 0
    const mx=radius*(Math.abs(p[0])+Math.abs(p[8])+1),my=radius*(Math.abs(p[5])+Math.abs(p[9])+1)
    const pos=core.attributes.position.array
    let any=false
    for(let i=0,k=0;i<bits.length;i++,k+=3){
      const a=pos[k],b=pos[k+1],c=pos[k+2]
      const w=m[3]*a+m[7]*b+m[11]*c+m[15]
      const far=w>limit
      const x=m[0]*a+m[4]*b+m[8]*c+m[12],y=m[1]*a+m[5]*b+m[9]*c+m[13]
      bits[i]=(x<-w-mx?1:0)|(x>w+mx?2:0)|(y<-w-my?4:0)|(y>w+my?8:0)|(far?16:0)
      if(!far)any=true
    }
    if(!any)return 0
    let count=0
    for(let j=0;j<ids.length;j+=8){
      if(bits[ids[j]]&bits[ids[j+1]]&bits[ids[j+2]])continue
      for(let i=0;i<3;i++){
        const dest=attrs[i].array,src=table[i]
        for(let k=0;k<8;k++)dest[count+k]=src[j+k]
      }
      count+=8
    }
    if(count)for(const a of attrs){
      a.clearUpdateRanges();a.addUpdateRange(0,count);a.needsUpdate=true
    }
    return count/4
  }
}

// Integrate equal length straight chords. The cantilever term is zero
// at the root and builds towards the free end. Reorient the tangent used
// for light scattering by the same bend, including the underside.
export function tipBend({t,heading,curl,reach,arch,hook,stroke,rise,lean}){
  const pressure=stroke.length().min(1)
  const ortho=vec2(heading.y.negate(),heading.x)
  const press=pressure.mul(-.79).add(1)
  const sweep=lean.mul(.32).add(stroke.mul(.62))
  const open=rise.mul(.86).mul(press)
  function axis(q){
    const bend=ortho.mul(curl.mul(q.mul(2).sub(1)))
    const drag=sweep.mul(q)
    const up=arch.mul(hook.mul(q).add(1)).mul(press).add(open.mul(q))
    return vec3(heading.add(bend).add(drag),up).normalize()
  }
  let offset=vec3(0)
  for(let j=0;j<segments;j++){
    const s=axis(float((j+.5)/segments))
    offset=offset.add(s.mul(t.mul(segments).sub(j).saturate()))
  }
  return {position:offset.mul(reach.div(segments*MM)),direction:axis(t),pressure}
}

export function looseTufts(mesh,trace,motif,attachNap){
  const {coat}=mesh.userData,{pileAir:air,optics}=mesh.material.userData
  const shape=tuftShape(),select=tipCells(coat.surface,shape)
  const map=texture(coat.gpu.atlas)
  const surface=varyingProperty('vec4','vTuftLight')
  const mask=varyingProperty('vec2','vTuftMask')
  const direction=varyingProperty('vec4','vTuftDirection')
  const yarn=varyingProperty('vec2','vTuftUV')
  const material=attachNap(mesh,shape,motif,surface,mask,yarn,direction,optics,true)
  material.opacityNode=material.opacityNode.mul(tipFade(fuzzPixelMM()))
  material.positionNode=Fn(()=>{
    const ids=attribute('tipKnots','vec4'),cell=attribute('tipLock','vec4'),base=attribute('tipBasis','vec4')
    const whorl=positionGeometry.yz,t=positionGeometry.x
    const seed=attribute('tipStrand','vec4')
    const f=fract(vec4(whorl,whorl).mul(vec4(1,1,15.17,8.42))
      .add(vec4(cell.zw,cell.wz).mul(vec4(1,1,12.9,17.3)))).toVar()
    const jitter=fract(seed.add(vec4(f.zw,f.wz).mul(vec4(2.7,5.1,3.8,4.3)))).toVar()
    // Fold a square into a uniform triangle. A convex, time-independent
    // offset spreads the five roots, never moving them off the triangle.
    const weights=p=>mix(p,p.oneMinus(),p.x.add(p.y).greaterThan(1).select(1,0))
    const start=weights(f.xy)
    const footprint=base.xy.length().add(base.zw.length())
    const bary=mix(start,weights(jitter.xy),float(.27).div(footprint.max(.8)))
    const near=p=>base.xy.mul(p.x).add(base.zw.mul(p.y)).add(cell.xy)
    const at=near(start),coord=near(bary).div(vec2(mmU,mmV))
    const reverse=ids.w,side=reverse.mul(-2).add(1)
    const knot=i=>mix(atKnot(map,i,0),atKnot(map,i,1),reverse)
    const a=knot(ids.x),b=knot(ids.y),c=knot(ids.z)
    const affine=(x,y,z)=>x.add(y.sub(x).mul(bary.x)).add(z.sub(x).mul(bary.y))
    const point=affine(a,b,c).toVar(),root=point.xyz
    const e=b.xyz.sub(a.xyz),g=c.xyz.sub(a.xyz)
    const normal=e.cross(g).normalize().toVar()
    const u=e.mul(base.w).sub(g.mul(base.y)).normalize().toVar(),w=normal.cross(u).toVar()
    const n=normal.mul(side)
    const world=p=>u.mul(p.x).add(w.mul(p.y)).add(n.mul(p.z))
    const flux=affine(atKnot(map,ids.x,3),atKnot(map,ids.y,3),atKnot(map,ids.z,3))
    const tint=mix(flux.zw,flux.wz,reverse)
    surface.assign(vec4(n,point.w.mul(tint.x.mul(.605).add(tint.y.mul(.209)).add(.215))))
    yarn.assign(coord)
    const comb=trace&&texture(trace.texture,coord).level(0)
    const stroke=comb?mix(comb.rg,comb.ba,reverse):vec2(0)
    const drift=at.x.mul(.172).sub(at.y.mul(.083)).sin().mul(.32)
      .add(at.y.mul(.32).add(at.x.mul(.047)).cos().mul(.29))
    const lay=f.z.lessThan(.16).select(0,Math.PI*.5)
    const angle=lay.add(drift).add(f.z.mul(2).fract().sub(.5).mul(1.24))
      .add(f.z.lessThan(.5).select(Math.PI,0)).add(jitter.y.sub(.5).mul(.66))
    const heading=vec2(angle.cos(),angle.sin())
    const reach=f.w.mul(.71).add(.47).mul(jitter.x.mul(.44).add(.63))
    const arch=jitter.w.mul(.18).add(.17),hook=jitter.z.mul(1.54).sub(1.67)
    const curl=jitter.x.mul(.82).sub(.41)
    let rise=float(0),lean=vec2(0)
    if(air){
      const relative=airflow(root,air.clock.xyz).sub(air.flow.velocity(coord,.38))
      const delay=f.z.sub(.5).mul(.36).add(jitter.z.sub(.5).mul(.23))
      const motion=tuftMotion({at,clock:air.clock,relative,u,w,n,pressure:stroke.length(),delay})
      rise=motion.rise.mul(jitter.x.mul(.42).add(.84))
      lean=motion.lean
    }
    const curve=tipBend({t,heading,curl,reach,arch,hook,stroke,rise,lean})
    direction.assign(vec4(world(curve.direction),curve.pressure))
    const taper=smoothstep(0,.25,t).mul(smoothstep(.47,1,t).oneMinus())
    mask.assign(vec2(taper.mul(jitter.w.mul(.40).add(.41)),f.w.mul(-.26).sub(.62)))
    return root.add(world(curve.position))
  })()
  const strands=mesh.children.at(-1)
  strands.name='Cashmere · lifted short tufts'
  strands.renderOrder=1
  strands.visible=false
  return Object.assign((tint,lens)=>{
    material.color.copy(tint)
    const count=lens?select(mesh,lens):0
    shape.instanceCount=count
    strands.visible=count>0
  },{strands})
}
