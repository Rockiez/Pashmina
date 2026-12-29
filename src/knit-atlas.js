import { DataTexture, FloatType, RGBAFormat, Sphere, Vector3 } from 'three/webgpu'
import { Fn, attribute, ivec2, mix, normalLocal, positionGeometry, select, texture, varying, vec2 } from 'three/tsl'

// One 64-byte record per knot, shared by both skins, all eight arcs of
// the binding and every lighting pass. The final texels contain a radial
// offset for each point of the rim. No half precision for positions.
const width=1024
function coord(texel){
  const y=texel.div(width).floor()
  return ivec2(texel.sub(y.mul(width)),y)
}
export function atKnot(map,index,k){
  return map.load(coord(index.mul(4).add(k)))
}
export function atRim(map,rim,count){
  return map.load(coord(rim.add(4*count)))
}

export function knitAtlas(mesh,core,rim,count,steps,skin){
  const g=mesh.geometry,p=g.attributes.position
  const size=width*Math.ceil((count*4+rim.length)/width)
  const data=new Float32Array(size*4)
  const atlas=new DataTexture(data,width,size/width,RGBAFormat,FloatType)
  atlas.name='Cashmere · closed shell, two faces and binding'
  const map=texture(atlas)
  const start=count*16
  for(let i=0;i<count;i++){
    p.setXYZ(i,i,0,0)
    p.setXYZ(count+i,i,0,0)
  }
  for(let i=0;i<rim.length;i++)data[start+4*i+3]=rim[i]
  for(let k=1;k<steps;k++)for(let i=0;i<rim.length;i++){
    p.setXYZ(count*2+(k-1)*rim.length+i,rim[i],4*count+i,Math.sin(k*Math.PI/steps))
  }
  // Vertex positions now carry lookup coordinates. Keep a physical bound
  // for sorting. NormalLocal is explicitly populated by the vertex graph.
  g.boundingSphere=new Sphere(new Vector3(),7)
  const at=positionGeometry
  const side=attribute('skinSide','float')
  const get=id=>atKnot(map,at.x,id)
  const a=get(0),b=get(1),n=get(2),ray=get(3)
  const radial=map.load(coord(at.y)).xyz.mul(at.z)
  const position=Fn(()=>{
    const axis=a.xyz.sub(b.xyz).mul(side.mul(.5)).add(radial)
    normalLocal.assign(select(at.z.greaterThan(0),axis.normalize(),n.xyz.mul(side)))
    return mix(b.xyz,a.xyz,side.mul(.5).add(.5)).add(radial)
  })()
  const source=mesh.material.colorNode
  const fields={studio:varying(ray),contact:varying(n.w),horizon:varying(vec2(a.w,b.w))}
  function apply(material){
    material.positionNode=position
    const attrs={getAttribute:name=>fields[name]}
    for(const stage of ['colorNode','outputNode','fragmentNode','maskNode']){
      if(material[stage])material[stage]=material[stage].context(attrs)
    }
  }
  apply(mesh.material)
  g.addEventListener('dispose',()=>atlas.dispose())

  function finish(){
    const att=core.attributes,normal=att.normal.array,h=att.horizon.array
    const flux=att.studio.array,contact=att.contact?.array
    for(let i=0,k=0,f=0;i<count;i++,k+=3,f+=16){
      const j=k+count*3
      data[f]=skin[k];data[f+1]=skin[k+1];data[f+2]=skin[k+2]
      data[f+3]=h[i*2]
      data[f+4]=skin[j];data[f+5]=skin[j+1];data[f+6]=skin[j+2]
      data[f+7]=h[i*2+1]
      data[f+8]=normal[k];data[f+9]=normal[k+1];data[f+10]=normal[k+2]
      data[f+11]=contact?contact[i]:0
      data[f+12]=flux[i*4];data[f+13]=flux[i*4+1]
      data[f+14]=flux[i*4+2];data[f+15]=flux[i*4+3]
    }
    atlas.needsUpdate=true
  }
  return {atlas,source,apply,outer:data.subarray(start),finish}
}
