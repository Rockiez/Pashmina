import {
  HalfFloatType, LinearMipmapLinearFilter, MeshBasicNodeMaterial, QuadMesh, RenderTarget
} from 'three/webgpu'
import { Fn, dot, mix, screenUV, smoothstep, texture, vec2, vec3, vec4 } from 'three/tsl'

// The back window is upstream of the cloth. Its shadow cannot land directly
// on the wall behind it. Capture the light escaping towards a large pale
// reflector on the camera side instead. All coordinates are in the window
// frame, including the part of the cloth that is outside the camera crop.
const exitPlane=-4.86

// Only the surrounding air and reflected light are changed in this
// experiment. Leave the two surface shadow maps and their shading intact.
export function surroundLayers(optics){
  if(!optics?.atelier||optics.surround==='previous')return null
  if(optics.surround==='open')return 0
  if(optics.surround==='single')return 1
  return 2
}

export function makeReturnKernel(count){
  const points=[]
  for(let i=0;i<count;i++){
    const angle=i*2.39996323
    const r=Math.sqrt(-2*Math.log(1-.969*(i+.5)/count))
    points.push([Math.cos(angle)*r,Math.sin(angle)*r])
  }
  // Recenter the finite disk so a change of quality cannot steer the light.
  const mean=axis=>points.reduce((s,p)=>s+p[axis],0)/count
  const x=mean(0),y=mean(1)
  return points.map(([u,v])=>[u-x,v-y])
}

export function roomReturn(light,mobile,layers){
  const {front,fold}=light.targets
  const {span,unproject,project}=light.projection
  const dim=front.width/4
  const flux=new RenderTarget(dim,dim,{
    type:HalfFloatType,depthBuffer:false,generateMipmaps:true,minFilter:LinearMipmapLinearFilter
  })
  const size=mobile?96:144
  const spread=new RenderTarget(size,size,{type:HalfFloatType,depthBuffer:false})
  flux.texture.name='Window • transmitted field'
  spread.texture.name='Window • diffuse return'
  const draw=(target,node)=>{
    const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false})
    material.fragmentNode=node
    const q=new QuadMesh(material)
    q.name=target.texture.name
    return q
  }
  const first=texture(front.texture),second=texture(fold.texture)
  const passThrough=(map,uv)=>{
    // The two peels clear to black. At a silhouette the resolved depth
    // is also weighted by coverage. Taper partial samples towards air
    // instead of interpreting an empty pixel as a completely black yarn.
    const v=map.sample(uv).level(1)
    return mix(vec3(1),v.rgb,smoothstep(.06,2.42,v.a))
  }
  const incident=draw(flux,Fn(()=>{
    const p=unproject(screenUV,exitPlane)
    const source=light.stop.profile(p).incident
    let sum=vec3(0)
    // Every sample covers a 2 by 2 block in the original maps. Multiply
    // the two transmissions before integrating over the diffusing panel.
    for(const i of [-1,1])for(const j of [-1,1]){
      const st=screenUV.add(vec2(i,j).div(front.width))
      let t=layers?passThrough(first,st):vec3(1)
      if(layers>1)t=t.mul(passThrough(second,st))
      sum=sum.add(t)
    }
    const energy=source.mul(sum.mul(.25))
    return vec4(energy,1)
  })())
  const field=texture(flux.texture)
  const taps=makeReturnKernel(mobile?13:24)
  const diffuse=draw(spread,Fn(()=>{
    // Two angular scales approximate the broad panel and adjacent room.
    // Explicit mip widths are in studio units for both profiles.
    const blurred=(sigma)=>{
      const lod=Math.log2(sigma*.82*dim/span)
      let power=vec3(0)
      for(const [x,y] of taps){
        const uv=screenUV.add(vec2(x,y).mul(sigma/span))
        power=power.add(field.sample(uv).level(lod).rgb)
      }
      return power.div(taps.length)
    }
    const wide=blurred(1.54).toVar()
    return vec4(mix(blurred(.49),wide,.57),dot(wide,vec3(.2126,.7152,.0722)))
  })())
  const blurred=texture(spread.texture)
  function at(wall){
    // The reflector is tilted to throw light up onto the return. Use a
    // directional spread instead of projecting a second cloth silhouette.
    const uv=project(wall.sub(vec2(1.54,.85)),exitPlane)
    const fade=st=>{
      const edge=st.min(st.oneMinus())
      return smoothstep(0,.105,edge.x.min(edge.y))
    }
    // A second, wider return wraps into the wood on the shadow side.
    // Keep the spatial variation of the incident field. The finish
    // determines the hue of this very diffuse part of the reflection.
    const low=project(wall.mul(.49).sub(vec2(2.86,.96)),exitPlane)
    const wood=blurred.sample(low).level(0).a.mul(fade(low))
    return {panel:blurred.sample(uv).level(0).rgb.mul(fade(uv)),wood}
  }
  function render(renderer){
    const saved=renderer.getRenderTarget()
    renderer.setRenderTarget(flux)
    incident.render(renderer)
    renderer.setRenderTarget(spread)
    diffuse.render(renderer)
    renderer.setRenderTarget(saved)
  }
  return {at,render,targets:{flux,spread},dispose(){
    incident.material.dispose()
    diffuse.material.dispose()
    flux.dispose()
    spread.dispose()
  }}
}
