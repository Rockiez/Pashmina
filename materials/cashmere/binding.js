import {
  Float32BufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial
} from 'three/webgpu'
import {
  Fn, attribute, cameraProjectionMatrix, dot, float, mix, modelViewMatrix, normalLocal,
  positionGeometry, positionView, screenSize, smoothstep, transformNormalToView, varying, vec2, vec4
} from 'three/tsl'
import { LENGTH, WIDTH, MM } from './dimensions.js'
import { PICKS } from './loft.js'

export const pitch=1/(MM*PICKS)
const across=6,around=12

// One rounded, flattened weft crown. Continue it a little way under
// each face so that no open end can be seen as the cloth turns over.
export function profile(arcs){
  const g=new InstancedBufferGeometry(),points=[],normals=[],section=[],indices=[]
  for(let j=-1;j<=around+1;j++){
    const theta=Math.PI*Math.min(1,Math.max(0,j/around))
    // Meet the same circular section that closes the two skins.
    const step=Math.PI/arcs
    const chord=Math.cos(step/2)/Math.cos(theta%step-step/2)
    for(let i=0;i<=across;i++){
      const k=points.length/3
      points.push(i*2/across-1,Math.cos(theta),Math.sin(theta))
      normals.push(0,Math.sin(theta),Math.cos(theta))
      section.push(j===-1||j===around+1?1:0,chord)
      if(i&&j>=0){
        const a=k-across-2
        indices.push(a,a+1,k,a,k,k-1)
      }
    }
  }
  g.setAttribute('position',new Float32BufferAttribute(points,3))
  g.setAttribute('normal',new Float32BufferAttribute(normals,3))
  g.setAttribute('section',new Float32BufferAttribute(section,2))
  g.setIndex(indices)
  return g
}

// Both the atlas and an indexed cut supply endpoints, the centre of
// the rolled arc, incident flux and yarn coordinates. Shading is the
// cloth's own graph, including its pile, depth and scattering tables.
export function yarnMaterial(cloth,edgeSample,nx,metric=null){
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const pick=attribute('turn','vec4'),section=attribute('section','vec2')
  const sign=metric?float(-1):pick.y.mul(2).sub(1),tail=section.x,chord=section.y
  // Reverse the sweep on the second hem so both strips face outwards.
  const s=positionGeometry.x.mul(sign),c=positionGeometry.y,q=positionGeometry.z
  const bend=pick.w.mul(q).add(c.mul(pick.z.sub(.37).mul(2.35))).add(c.mul(q).mul(pick.w))
  const course=pick.x.add(bend).add(s.mul(pick.z))
  const u=metric?course.mul(pick.y).saturate():course.mul(pitch/LENGTH).saturate()
  const cell=metric?null:u.mul(nx),left=metric?null:cell.floor().min(nx-1)
  const t=metric?u:cell.sub(left)
  const {topA,topB,backA,backB,outerA,outerB,studio,chart,offset}=edgeSample(left,t)
  const front=mix(topA,topB,t),back=mix(backA,backB,t),outside=mix(outerA,outerB,t)
  const middle=front.xyz.add(back.xyz).mul(.5)
  const centre=metric?middle.sub(metric.origin):middle
  const up=front.xyz.sub(middle),out=outside.xyz.sub(middle)
  const radial=up.mul(c).add(out.mul(q))
  const along=topB.xyz.sub(topA.xyz).normalize()
  const z=modelViewMatrix.mul(vec4(centre,1)).z.negate().max(.1)
  const mm=metric?1000:MM
  const projectedPitch=metric?modelViewMatrix.element(0).xyz.length().mul(.5/(mm*PICKS)):pitch*.5
  const pixels=screenSize.y.mul(cameraProjectionMatrix.element(1).y).mul(projectedPitch).div(z)
  const fade=smoothstep(2.4,7.5,pixels)
  const square=s.mul(s)
  const height=q.mul(pick.w.mul(.069).add(.020)).add(.008)
  const peak=height.mul(square.oneMinus()).sub(square.mul(square).mul(.041)).sub(tail.mul(.044))
  const lift=mix(float(-.043),peak,fade)
  const axis=radial.normalize()
  const tilt=s.mul(square.mul(.125).add(.085))
  const normal=axis.add(along.mul(tilt)).normalize()
  material.positionNode=Fn(()=>{
    normalLocal.assign(normal)
    return centre.add(radial.mul(chord)).add(axis.mul(lift.div(mm)))
      .sub(out.normalize().mul(tail).mul(.065/mm))
  })()
  // Supply the live shell attributes to its own colour graph. Keeping
  // the same dye, aperture, multiple scattering, gap and nap response
  // prevents alternating dark teeth against a backlit binding.
  const rim=q.mul(chord).mul(up.length()).sub(tail.mul(.065/mm))
  const coord=metric?chart.add(offset.mul(q.mul(chord))):null
  const fields={
    uv:varying(metric?coord.xy:vec2(u,pick.y.add(sign.mul(rim).div(WIDTH)))),
    skinSide:varying(c.mul(chord)),
    slack:vec4(0),
    studio:varying(studio),
    horizon:varying(vec2(front.w,back.w)),
    contact:varying(outside.w)
  }
  if(metric){
    fields.grain=varying(coord.zw)
    fields.edgeMM=vec4(0)
  }
  const colour=cloth.userData.coat.gpu?.source??cloth.material.colorNode
  material.colorNode=colour.context({getAttribute:name=>fields[name]})
  // Only a narrow, partially covered silhouette separates these crowns
  // from the closed, already-shaded binding. Keep the buried flanks clear.
  const facing=dot(varying(transformNormalToView(axis)).normalize(),positionView.negate().normalize())
  const outsideView=smoothstep(.12,.82,facing).oneMinus()
  const skirt=smoothstep(.13,.81,varying(s).abs()).oneMinus()
  const weight=varying(fade.mul(tail.oneMinus()).mul(pick.w.mul(.52).add(.94)))
  material.opacityNode=skirt.mul(weight).mul(outsideView.mul(.54).add(.135))
  return material
}

export function mountBinding(cloth,geometry,material){
  const mesh=new Mesh(geometry,material)
  mesh.name='Selvedge · returning weft'
  mesh.frustumCulled=false
  mesh.renderOrder=-1
  mesh.visible=false
  cloth.add(mesh)
  return mesh
}
