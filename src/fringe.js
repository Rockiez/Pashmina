import { updraftSpeed } from './wind-profile.js'
import * as T from 'three/webgpu'
import {
  attribute, cameraProjectionMatrix, dot, float, materialColor, positionView, screenSize,
  select, smoothstep, texture, transformNormalToView, vec3
} from 'three/tsl'
import { yarnDye } from './yarn.js'
import { asNode, studioPosition, skylightRGB, sun } from './aperture.js'
import { looseTufts } from './loose-tufts.js'
import { bindNap } from './nap-gpu.js'
import { key } from './studio.js'
import { softbox } from './optics/atelier.js'
import { freeFibreTint, lineOpacity, lineRadiance } from './optics/fuzz-lines.js'

// The loose fibres extend beyond the surface. Let the same aperture and
// moving blockers illuminate their actual positions, including free tips.
function downLight(mesh,dye,freeTint) {
  const window=mesh.material.userData.backWindow
  return window?.inAir
    ? (freeTint??dye.max(.014).pow(.471)).mul(window.atelier?vec3(1):skylightRGB()).mul(window.inAir(studioPosition()))
    : vec3(0)
}

function softIncident(mesh,level){
  if(!mesh.material.userData.backWindow?.atelier)return level
  return softbox(studioPosition()).mul(.85).add(vec3(.28,.229,.19)).mul(level)
}

function randomStream(seed) {
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
}

// How much of a pixel is covered by a yarn at this distance? Widths are
// in model units. The rasterised line itself stays one device pixel wide.
function projectedWidth(width){
  return screenSize.y.mul(cameraProjectionMatrix.element(1).y).mul(width/2)
    .div(positionView.z.negate().max(.1))
}

export function fringe(mesh,nx,ny) {
  const rnd=randomStream(391), signed=()=>rnd()*2-1
  const groups=123, steps=7, stride=nx+1, tufts=[], indices=[], colors=[]
  for(const sign of [-1,1]){
    // Divide each end into uneven bundles. Spread the roots over the cut
    // edge, draw them together briefly, then let the fibres come untwisted.
    const widths=Array.from({length:groups},()=>.5+1.1*rnd())
    const total=widths.reduce((sum,w)=>sum+w,0)
    let start=0
    for(const width of widths){
      const span=width/total, center=start+.5*span, fill=.55+.44*rnd()
      const phase=sign*1.8+center*6+.28*Math.sin(center*16)+.09*signed()
      const length=.148+.018*Math.sin(phase*2.3)+.031*signed()
      const lean=.17*Math.cos(phase*1.7)+.15*signed(), arch=.16*signed()
      const bend=.19*signed(), twist=.14*signed()
      const count=2+Math.floor(5*rnd()), threads=[]
      for(let i=0;i<count;i++){
        const offset=((i+.15+.7*rnd())/count-.5)*fill
        const row=(center+offset*span)*ny, index=Math.floor(row)
        const stray=rnd()<.15
        const size=length+(stray ? .05*signed()-.012 : .014*signed())
        const spread=stray ? .57 : .20
        threads.push({
          p:index*stride+(sign<0 ? 0 : nx), blend:row-index, step:size/steps,
          gather:-offset*(stray ? .12 : .32)*width, fall:2.7*size,
          side:spread*signed(), lift:spread*signed(), crimp:.072*signed()
        })
        const shade=.56+.31*rnd(), opacity=(stray ? .25 : .47)+.24*rnd()
        const first=colors.length/4
        for(let j=0;j<=steps;j++){
          const t=j/steps, light=shade*(.78+.32*t)
          colors.push(light,light*.958,light*.884,opacity*(1-t*t*t))
          if(j) indices.push(first+j-1,first+j)
        }
      }
      tufts.push({sign,phase,lean,arch,bend,twist,threads})
      start+=span
    }
  }
  const geo=new T.BufferGeometry(), vertices=colors.length/4
  const attr=new T.BufferAttribute(new Float32Array(vertices*3),3)
  geo.setIndex(indices)
  geo.setAttribute('position',attr)
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,4))
  const illumination=new T.BufferAttribute(new Float32Array(vertices),1)
  geo.setAttribute('tuftLight',illumination)
  const material=new T.LineBasicNodeMaterial({vertexColors:true,transparent:true,depthWrite:false})
  // These loose bundles contain many filaments. Follow the light at
  // their roots and let each taper disappear in a wider view.
  material.colorNode=materialColor.rgb.mul(softIncident(mesh,attribute('tuftLight','float'))).mul(.53)
    .add(downLight(mesh,materialColor.rgb).mul(.88))
  material.opacityNode=projectedWidth(.0019).min(1)
  const strands=new T.LineSegments(geo,material)
  strands.frustumCulled=false
  mesh.add(strands)
  mesh.material.userData.underlayer?.includeFringe?.(geo)
  const point=new T.Vector3(), tangent=new T.Vector3(), edge=new T.Vector3(), normal=new T.Vector3()
  const dir=new T.Vector3(), down=new T.Vector3(), inverse=new T.Quaternion()
  return (time,tint)=>{
    const {position:pos,studio,horizon}=mesh.geometry.attributes
    strands.material.color.copy(tint)
    const exposure=i=>{
      if(!studio||!horizon)return 1
      const incident=studio.getZ(i)+studio.getW(i)
      return (.45+.43*incident)*Math.max(horizon.getX(i),horizon.getY(i))
    }
    const gust=.49+.51*updraftSpeed(time-.15)
    const angle=(time%15)*Math.PI*2/15
    down.set(0,-1,0).applyQuaternion(inverse.copy(mesh.quaternion).invert())
    let k=0
    for(const {sign,phase,lean,arch,bend,twist,threads} of tufts){
      // The free ends follow a delayed phase of the same gust. Sampling
      // from the cue keeps the lag reproducible when seeking backwards.
      const wave=3*angle+phase, ripple=5*angle-phase*1.7
      const sway=lean+gust*.26*Math.sin(wave), rise=arch+gust*.23*Math.cos(wave)
      const trail=.14*gust*(Math.sin(ripple)-Math.cos(wave))
      const flick=.12*gust*(Math.cos(ripple)+Math.sin(wave))
      for(const {p,blend,step,gather,fall,side,lift,crimp} of threads){
        const base=k/3
        const light=exposure(p)*(1-blend)+exposure(p+stride)*blend
        illumination.array.fill(light,base,base+steps+1)
        point.fromBufferAttribute(pos,p)
        edge.fromBufferAttribute(pos,p+stride).sub(point)
        point.addScaledVector(edge,blend).toArray(attr.array,k)
        k+=3
        tangent.fromBufferAttribute(pos,p-sign).lerp(dir.fromBufferAttribute(pos,p+stride-sign),blend)
        tangent.subVectors(point,tangent).normalize()
        normal.crossVectors(tangent,edge).normalize()
        edge.crossVectors(normal,tangent)
        // Integrate equal lengths in the moving frame of the last warp.
        // Even a lifted, curling tip keeps the same amount of yarn.
        for(let j=0;j<steps;j++){
          const t=(j+.5)/steps, arc=4*t*(1-t)
          const across=gather*(1-t)**2+arc*bend+t*(sway+t*(side+trail))
          const loft=arc*(twist+crimp*(1-2*t))+t*(rise+t*(lift+flick))
          dir.copy(tangent).addScaledVector(edge,across).addScaledVector(normal,loft)
            .addScaledVector(down,fall*t).normalize()
          point.addScaledVector(dir,step).toArray(attr.array,k)
          k+=3
        }
      }
    }
    attr.needsUpdate=true
    illumination.needsUpdate=true
  }
}

export function attachNap(mesh,geo,motif,surface,coverage,coord,direction,optics,short=false) {
  const material=new T.LineBasicNodeMaterial({transparent:true,depthWrite:false})
  const mask=coverage??attribute('napCoverage','vec2')
  const normal=transformNormalToView(surface.xyz).normalize()
  const facing=dot(normal,positionView.normalize()).abs()
  const grazing=smoothstep(.04,.69,facing).oneMinus()
  // Hardware lines occupy one sample in width. Reduce their coverage by
  // the projected diameter instead of drawing pale, full-pixel scratches.
  // Approximately 15 micrometres for a 2.14 m long model.
  const diameter=projectedWidth(.000060)
  const threads=motif ? texture(motif,coord??attribute('napUV','vec2')).rgb : null
  const {dye,dense}=yarnDye(materialColor.rgb,threads,.85)
  if(direction){
    // The axial scattering follows the *bent* fibre. The skin normal
    // only describes sheltering, and is not a proxy for its tangent.
    material.colorNode=lineRadiance({axis:transformNormalToView(direction.xyz),
      view:positionView.negate().normalize(),key:asNode(key),sun:asNode(sun),
      incident:optics.black?float(0):softIncident(mesh,surface.w),
      rear:optics.black?vec3(0):downLight(mesh,dye,freeFibreTint(materialColor.rgb,threads,dense)),
      pressure:direction.w.saturate(),dye,width:mask.y.abs(),grazing})
    material.opacityNode=lineOpacity(diameter,mask,!!coord&&!short)
  }else{
    // Negative width marks the shorter population nestled against a roll.
    // Its statistics are already in the coat lobe below resolving distance.
    const fine=mask.y.lessThan(0),width=mask.y.abs()
    const resolve=select(fine,smoothstep(.045,.185,diameter),1)
    const exposed=grazing.mul(1.06).add(smoothstep(.77,1.8,width)).add(.09)
    const rim=downLight(mesh,dye).mul(exposed)
    const energy=dot(rim,vec3(.213,.715,.072))
    // A long exposed tip can catch the whole source. Roll off the lobe
    // before alpha compositing so that overlapping hairs keep their dye.
    const shine=rim.mul(1.78).div(energy.mul(.87).add(1))
    material.colorNode=dye.pow(.84).mul(surface.w.mul(.66).add(.069).add(grazing.mul(.11)))
      .add(shine)
    material.opacityNode=diameter.mul(grazing.mul(1.42).add(width)).mul(mask.x)
      .min(select(fine,.185,.28)).mul(resolve)
    if(coord){
      const turn=smoothstep(.082,.235,diameter)
      material.opacityNode=material.opacityNode.mul(turn).mul(.32)
    }
  }
  if(optics?.debug||optics?.black&&!direction||optics?.fuzz&&['statistical','none'].includes(optics.representation))
    material.visible=false
  const hairs=new T.LineSegments(geo,material)
  hairs.frustumCulled=false
  mesh.add(hairs)
  return material
}

// One deterministic groom for both paths. Only the CPU reference needs
// integer texel addresses; the vertex path filters the live stroke at UV.
function groom(mesh,nx,ny,trace,underfur=false) {
  const base=nx*83,count=base+(underfur?nx*96:0),geo=new T.BufferGeometry()
  const coverage=new T.BufferAttribute(new Float32Array(count*8),2)
  const yarn=new T.BufferAttribute(new Float32Array(count*8),2)
  geo.setAttribute('napUV',yarn)
  geo.setAttribute('napCoverage',coverage)
  const stride=nx+1, indices=[], rnd=randomStream(231)
  const roots=new Float32Array(count*5), offsets=new Float32Array(count*12)
  // A root never changes yarns, even as the whole sheet turns over.
  const loft=mesh.material.userData.loft?.image
  const texels=trace && new Uint32Array(count)
  let remain=0, cx, cy, hem, angle, direction, face, cover=1
  for(let f=0;f<count;f++){
    const k=f*5, first=f*4,fine=f>=base
    if(f===base)remain=0
    indices.push(first,first+1,first+1,first+2,first+2,first+3)
    // Occasional wisps lie together. At a selvedge their ends sweep
    // outwards, so they remain visible even against a flat stretch of cloth.
    if(!remain){
      remain=1+Math.floor(4*rnd()**2)
      cx=.22+rnd()*(nx-.44)
      cy=.18+rnd()*(ny-.36)
      hem=fine||rnd()<.34 ? (rnd()<.5 ? -1 : 1) : 0
      // Read the same local comb direction as the cloth. The small
      // family of tighter warp ends interrupts the softer weft locks.
      let lean=0
      if(loft){
        const x=Math.floor(cx*loft.width/nx),y=hem?(hem>0?loft.height-1:0):Math.floor(cy*loft.height/ny)
        const p=4*(x+y*loft.width)
        lean=(loft.data[p+1]/255-.5)*2.16
        cover=.40+1.12*loft.data[p+2]/255
      }
      const rare=rnd()
      angle=hem ? hem*(.56+.94*rnd())+.28*lean
        : lean+(rare<.20?0:Math.PI/2)+(rnd()-.5)*(rare>.92?2.8:.53)
      direction=rnd()<.5 ? -1 : 1
      face=rnd()<.5 ? 0 : 1
    }
    remain--
    const x=cx+.43*(rnd()-.5)
    const y=hem ? (hem<0 ? 0 : ny)-hem*(fine?.033:.22)*rnd()**1.9 : cy+.35*(rnd()-.5)
    const col=Math.floor(x), row=Math.floor(y), u=x-col, v=y-row
    // PlaneGeometry splits each cell along u+v=1. Use the actual triangle
    // so the root stays on the rendered surface even when the quad twists.
    const reverse=u+v>1
    roots[k]=row*stride+col+(reverse ? stride+1 : 0)
    roots[k+1]=reverse ? -1 : 1
    roots[k+2]=reverse ? 1-u : u
    roots[k+3]=reverse ? 1-v : v
    roots[k+4]=face
    if(trace){
      const {width,height}=trace.texture.image
      texels[f]=4*(Math.floor(x*width/nx)+Math.floor(y*height/ny)*width)+face*2
    }

    const length=(fine?.00084+.0043*rnd()**1.7:.0015+(hem ? .0115 : .0062)*rnd()**2.15)*cover
    const bend=(rnd()-.5)*(fine?.43:.26)
    const heading=angle+(rnd()-.5)*.48
    const dx=direction*length*Math.cos(heading), dy=(hem?1:direction)*length*Math.sin(heading)
    const lift=length*(fine?.18+.57*rnd():.12+.29*rnd())*(face ? -1 : 1)
    const ridge=.55+.55*rnd(), tip=.18+.93*rnd(), weight=.46+.54*rnd()
    const taper=.48+.38*rnd(), width=(hem ? 1.12+.87*rnd() : .42+.25*rnd())*cover
    for(let j=0;j<4;j++){
      yarn.setXY(first+j,x/nx,y/ny)
      coverage.setXY(first+j,(j===0 ? .12 : j===1 ? 1 : j===2 ? taper : 0)*weight,fine?-width*.77:width)
      if(j===0) continue
      const t=j/3, curve=4*t*(1-t)*bend, offset=(first+j)*3
      offsets[offset]=dx*t-dy*curve
      offsets[offset+1]=dy*t+dx*curve
      offsets[offset+2]=lift*(j===1 ? ridge : j===2 ? 1 : tip)
    }
  }
  geo.setIndex(indices)
  return {count,base,geo,roots,offsets,texels}
}

export function gpuNap(mesh,nx,ny,trace,motif,options={}) {
  const data=groom(mesh,nx,ny,null,options.underfur)
  const {atlas,surface,position,refresh,breeze,tuftBreeze,recouple,coverage,clock,direction,flow}=bindNap(mesh,nx,ny,data,trace,options)
  const {optics}=options
  const material=attachNap(mesh,data.geo,motif,surface,coverage,null,direction,optics)
  material.positionNode=position
  const panel=mesh.children.at(-1)
  const tips=optics?.pileTips&&mesh.userData.coat?.gpu&&mesh.material.userData.tile?.isDataArrayTexture&&
    !optics.debug&&!optics.probe&&options.surfacePile!==false?looseTufts(mesh,trace,motif,attachNap):null
  if(tips)panel.add(tips.strands)
  if(options.curves&&options.underfur&&options.brim!==false)mesh.material.userData.rimNap={clock,trace,motif,flow,optics}
  const shared=mesh.userData.coat?.gpu?.atlas===atlas
  if(!shared)material.addEventListener('dispose',()=>atlas.dispose())
  const update=(tint,time=0,lens,isolated=false)=>{
    material.color.copy(tint)
    if(data.base<data.count&&lens){
      const camera=lens.camera
      // Conservative closest point and upper bound on the output height.
      // No short hair becomes visible before its own coverage fades in.
      const px=lens.screenHeight*Math.min(globalThis.devicePixelRatio||1,2)
        *camera.projectionMatrix.elements[5]*.00003
      const near=Math.max(.1,camera.position.z-mesh.position.z-7)
      const count=px/near<.045?data.base:data.count
      if(data.geo.isInstancedBufferGeometry)data.geo.instanceCount=count
      else data.geo.setDrawRange(0,6*count)
    }
    refresh(time,lens,isolated)
    tips?.(tint,lens)
  }
  return Object.assign(update,{count:data.count,base:data.base,breeze,tuftBreeze,recouple,tips,atlas,uploadBytes:shared?0:atlas.image.data.byteLength})
}

// Keep the CPU implementation for comparison and independent root tests.
export function nap(mesh,nx,ny,trace,motif) {
  const {count,geo,roots,offsets,texels}=groom(mesh,nx,ny,trace)
  const stride=nx+1, coat=mesh.userData.coat
  const attr=new T.BufferAttribute(new Float32Array(count*12),3)
  const light=new T.BufferAttribute(new Int8Array(count*16),4,true)
  geo.setAttribute('position',attr)
  geo.setAttribute('napLight',light)
  const material=attachNap(mesh,geo,motif,attribute('napLight','vec4'))
  const root=new T.Vector3(), tangent=new T.Vector3(), across=new T.Vector3()
  const n=new T.Vector3(), point=new T.Vector3()
  // Copy the four packed light bytes as a single word along each strand.
  const packed=new Uint32Array(light.array.buffer)
  return tint=>{
    material.color.copy(tint)
    const {position,normal,horizon,studio}=mesh.geometry.attributes
    const field=trace?.active && trace.texture.image.data
    const lightAt=(i,face)=>{
      if(!studio || !horizon)return .85
      const flux=studio.array, k=4*i
      const incident=.215+.605*flux[k+2+face]+.209*flux[k+3-face]
      return horizon.array[2*i+face]*incident
    }
    for(let f=0;f<count;f++){
      const k=f*5, first=f*4, a=roots[k], sign=roots[k+1]
      const b=a+sign, c=a+sign*stride, u=roots[k+2], v=roots[k+3]
      root.fromArray(position.array,3*a)
      tangent.fromArray(position.array,3*b).sub(root)
      across.fromArray(position.array,3*c).sub(root)
      root.addScaledVector(tangent,u).addScaledVector(across,v)
      n.fromArray(normal.array,3*a).multiplyScalar(1-u-v)
        .addScaledVector(point.fromArray(normal.array,3*b),u)
        .addScaledVector(point.fromArray(normal.array,3*c),v).normalize()
      across.crossVectors(n,tangent).normalize().multiplyScalar(sign)
      tangent.crossVectors(across,n)
      const face=roots[k+4]
      const exposure=lightAt(a,face)*(1-u-v)+lightAt(b,face)*u+lightAt(c,face)*v
      light.setXYZW(first,n.x,n.y,n.z,exposure)
      packed[first+1]=packed[first+2]=packed[first+3]=packed[first]
      if(coat){
        // Interpolate the actual offset skin, not the coarser centre
        // plane, even when a finger compresses just one corner.
        const k=face*coat.count
        root.fromArray(coat.position,3*(a+k)).multiplyScalar(1-u-v)
          .addScaledVector(point.fromArray(coat.position,3*(b+k)),u)
          .addScaledVector(point.fromArray(coat.position,3*(c+k)),v)
      }
      root.toArray(attr.array,first*3)
      const texel=field && texels[f]
      const hx=field ? field[texel]/127 : 0, hy=field ? field[texel+1]/127 : 0
      const pressure=hx || hy ? Math.min(1,Math.sqrt(hx*hx+hy*hy)) : 0
      for(let j=1;j<4;j++){
        const offset=(first+j)*3
        let x=offsets[offset], y=offsets[offset+1], z=offsets[offset+2]
        if(pressure){
          // Lay the down in the stroke direction, more at the free tip.
          // Preserve each control point's reach from the attached root.
          const reach=x*x+y*y+z*z, comb=.12*j*Math.sqrt(reach)
          x+=hx*comb
          y+=hy*comb
          z*=1-.65*pressure
          const scale=Math.sqrt(reach/(x*x+y*y+z*z))
          x*=scale
          y*=scale
          z*=scale
        }
        point.copy(root).addScaledVector(tangent,x)
          .addScaledVector(across,y).addScaledVector(n,z)
          .toArray(attr.array,offset)
      }
    }
    attr.needsUpdate=true
    light.needsUpdate=true
  }
}
