import {
  DataTexture, Float32BufferAttribute, FloatType,
  Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh,
  MeshBasicNodeMaterial, RGBAFormat, Sphere, Vector3
} from 'three/webgpu'
import {
  Fn, attribute, cameraProjectionMatrix, dot, float, ivec2, mix, modelViewMatrix, normalLocal,
  positionGeometry, positionView, screenSize, smoothstep, texture, textureLoad,
  transformNormalToView, varying, vec2, vec4
} from 'three/tsl'
import { LENGTH, WIDTH, MM } from './dimensions.js'
import { atKnot, atRim } from './knit-atlas.js'
import { PICKS } from './loft.js'
import { rimDown } from './rim-down.js'
import { generator } from './cashmere.js'

const pitch=1/(MM*PICKS)
const turns=Math.floor(LENGTH/pitch)
const across=6,around=12

// One rounded, flattened weft crown. Continue it a little way under
// each face so that no open end can be seen as the cloth turns over.
function profile(arcs){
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

// Each edge knot stores the two *extruded* positions, the outer point of
// the rolled section, and its two-sided incident flux. Interpolation on
// an edge is exactly the barycentric interpolation of the shell's border.
function edgeAtlas(cloth,nx,ny){
  const coat=cloth.userData.coat
  const span=coat.fine?.span??nx,stride=span+1
  if(coat.gpu)return {map:coat.gpu.atlas,span,shared:true}
  const data=new Float32Array(4*8*stride)
  const map=new DataTexture(data,stride,8,RGBAFormat,FloatType)
  map.name='Selvedge · compressed faces, outside and incident flux'
  const {studio,horizon,contact}=coat.surface.attributes
  const p=coat.position,perimeter=2*span+2*ny
  function update(){
    for(let edge=0;edge<2;edge++)for(let x=0;x<=span;x++){
      const id=coat.fine?coat.fine.edge(edge,x):edge*ny*stride+x
      const rim=edge ? span+ny+span-x : x
      const a=3*id,b=a+3*coat.count,o=3*(2*coat.count+(coat.steps/2-1)*perimeter+rim)
      const dst=4*(4*edge*stride+x),row=stride*4
      for(let d=0;d<3;d++){
        data[dst+d]=p[a+d]
        data[dst+row+d]=p[b+d]
        data[dst+2*row+d]=p[o+d]
      }
      data[dst+3]=horizon.array[2*id]
      data[dst+row+3]=horizon.array[2*id+1]
      data[dst+2*row+3]=contact?.array[id]??0
      for(let d=0;d<4;d++)data[dst+3*row+d]=studio.array[4*id+d]
    }
    map.needsUpdate=true
  }
  return {map,update,span}
}

// The crown and the loose nap sample the same two extruded skins,
// contact, radial offset and illumination. No extra per-frame stream.
function edgeSampler(cloth,map,nx,ny){
  const pick=attribute('turn','vec4')
  const shared=cloth.userData.coat.gpu?texture(map):null
  function load(x,row){
    if(!shared)return textureLoad(map,ivec2(x,pick.y.mul(4).add(row)))
    const i=mix(x,x.negate().add(2*nx+ny),pick.y)
    const offset=atRim(shared,i,cloth.userData.coat.count)
    const get=channel=>atKnot(shared,offset.w,channel)
    if(row!==2)return get(row)
    const centre=get(0).xyz.add(get(1).xyz).mul(.5)
    return vec4(centre.add(offset.xyz),get(2).w)
  }
  return (i,h)=>{
    const next=i.add(1)
    return {
      topA:load(i,0),topB:load(next,0),backA:load(i,1),backB:load(next,1),
      outerA:load(i,2),outerB:load(next,2),studio:mix(load(i,3),load(next,3),h)
    }
  }
}

function yarnMaterial(cloth,edgeSample,nx){
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const pick=attribute('turn','vec4'),section=attribute('section','vec2')
  const sign=pick.y.mul(2).sub(1),tail=section.x,chord=section.y
  // Reverse the sweep on the second hem so both strips face outwards.
  const s=positionGeometry.x.mul(sign),c=positionGeometry.y,q=positionGeometry.z
  const bend=pick.w.mul(q).add(c.mul(pick.z.sub(.37).mul(2.35))).add(c.mul(q).mul(pick.w))
  const course=pick.x.add(bend).add(s.mul(pick.z))
  const u=course.mul(pitch/LENGTH).saturate()
  const cell=u.mul(nx),left=cell.floor().min(nx-1)
  const t=cell.sub(left)
  const {topA,topB,backA,backB,outerA,outerB,studio}=edgeSample(left,t)
  const front=mix(topA,topB,t),back=mix(backA,backB,t),outside=mix(outerA,outerB,t)
  const centre=front.xyz.add(back.xyz).mul(.5)
  const up=front.xyz.sub(centre),out=outside.xyz.sub(centre)
  const radial=up.mul(c).add(out.mul(q))
  const along=topB.xyz.sub(topA.xyz).normalize()
  const z=modelViewMatrix.mul(vec4(centre,1)).z.negate().max(.1)
  const pixels=screenSize.y.mul(cameraProjectionMatrix.element(1).y).mul(pitch*.5).div(z)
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
    return centre.add(radial.mul(chord)).add(axis.mul(lift.div(MM)))
      .sub(out.normalize().mul(tail).mul(.065/MM))
  })()
  // Supply the live shell attributes to its own colour graph. Keeping
  // the same dye, aperture, multiple scattering, gap and nap response
  // prevents alternating dark teeth against a backlit binding.
  const rim=q.mul(chord).mul(up.length()).sub(tail.mul(.065/MM))
  const fields={
    uv:varying(vec2(u,pick.y.add(sign.mul(rim).div(WIDTH)))),
    skinSide:varying(c.mul(chord)),
    slack:vec4(0),
    studio:varying(studio),
    horizon:varying(vec2(front.w,back.w)),
    contact:varying(outside.w)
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

// Select complete simulation intervals, expanded by more than one yarn
// radius. Identity and spacing always come from material coordinates.
// No crop or camera movement can reseed a stitch or cut it in half.
export function selvedge(cloth,nx,ny){
  const atlas=edgeAtlas(cloth,nx,ny),geometry=profile(cloth.userData.coat.steps),rng=generator(1258)
  const tags=new Float32Array(2*turns*4)
  for(let i=0;i<2*turns;i++){
    tags[i*4]=i%turns+.5+(rng()-.5)*.218
    tags[i*4+1]=i<turns?0:1
    tags[i*4+2]=.295+rng()*.141
    tags[i*4+3]=(rng()-.5)*.319
  }
  const visible=new InstancedBufferAttribute(new Float32Array(tags.length),4)
  geometry.setAttribute('turn',visible)
  geometry.instanceCount=0
  const edgeSample=edgeSampler(cloth,atlas.map,atlas.span,ny)
  const down=rimDown(cloth,visible,pitch,atlas.span,edgeSample)
  const material=yarnMaterial(cloth,edgeSample,atlas.span)
  material.userData.edgeAtlas=atlas.map
  const mesh=new Mesh(geometry,material)
  mesh.name='Selvedge · returning weft'
  mesh.frustumCulled=false
  mesh.renderOrder=-1
  mesh.visible=false
  cloth.add(mesh)
  const frustum=new Frustum(),sphere=new Sphere(),p=new Vector3(),q=new Vector3()
  const mv=new Matrix4(),clip=new Matrix4()
  const stride=nx+1
  const start=i=>Math.min(turns,Math.round(i*LENGTH/(nx*pitch)))
  function update(lens){
    const camera=lens.camera,pos=cloth.geometry.attributes.position
    cloth.updateWorldMatrix(true,false)
    mv.multiplyMatrices(camera.matrixWorldInverse,cloth.matrixWorld)
    clip.multiplyMatrices(camera.projectionMatrix,mv)
    frustum.setFromProjectionMatrix(clip,camera.coordinateSystem)
    const m=mv.elements
    const pixels=lens.screenHeight*Math.min(globalThis.devicePixelRatio||1,2)
      *camera.projectionMatrix.elements[5]*pitch*.5
    let count=0
    for(let edge=0;edge<2;edge++)for(let i=0;i<nx;i++){
      const id=edge*ny*stride+i
      p.fromBufferAttribute(pos,id)
      q.fromBufferAttribute(pos,id+1)
      const centre=sphere.center.copy(p).lerp(q,.5)
      sphere.radius=.5*p.distanceTo(q)+(down?2.1:1.1)/MM
      const nearest=-(m[2]*centre.x+m[6]*centre.y+m[10]*centre.z+m[14])-sphere.radius
      if(pixels<=nearest*2.4||!frustum.intersectsSphere(sphere))continue
      const a=edge*turns+start(i),b=edge*turns+start(i+1)
      visible.array.set(tags.subarray(a*4,b*4),count*4)
      count+=b-a
    }
    if(down){
      down.visible=count>0&&!cloth.material.userData.optics?.debug&&!cloth.material.userData.optics?.probe
      down.geometry.instanceCount=count
    }
    mesh.visible=count>0
    geometry.instanceCount=count
    if(!count)return
    visible.clearUpdateRanges()
    visible.addUpdateRange(0,count*4)
    visible.needsUpdate=true
    atlas.update?.()
  }
  update.dispose=()=>{
    if(down){
      cloth.remove(down)
      down.geometry.dispose()
      down.material.dispose()
    }
    cloth.remove(mesh)
    geometry.dispose()
    material.dispose()
    if(!atlas.shared)atlas.map.dispose()
  }
  return update
}
