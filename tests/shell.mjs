import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import * as T from 'three/webgpu'
import {LENGTH,WIDTH} from '../materials/cashmere/dimensions.js'
import {MM,THICKNESS,ENDS,PICKS,loftMap} from '../materials/cashmere/loft.js'
import {nap} from '../src/fringe.js'
import {clothShell} from '../src/shell.js'

const {instance:{exports:wind}}=await WebAssembly.instantiate(
  await readFile(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
assert.equal(Math.round(WIDTH*MM*ENDS),1350)
assert(Math.abs(LENGTH*MM*PICKS-4662)<3)
const ranges=a=>[0,.05,.5,.95,1].map(q=>a[Math.floor((a.length-1)*q)].toFixed(3))
function inspect(nx,ny){
  const n=(nx+1)*(ny+1)
  const ptr=wind.__new(n*12,1),norm=wind.__new(n*12,1),studio=wind.__new(n*16,1)
  const horizons=wind.__new(n*8,1)
  const source=new T.PlaneGeometry(LENGTH,WIDTH,nx,ny)
  const field=(name,address,d)=>source.setAttribute(name,new T.BufferAttribute(
    new Float32Array(wind.memory.buffer,address,n*d),d))
  field('position',ptr,3)
  field('normal',norm,3)
  field('studio',studio,4)
  field('horizon',horizons,2)
  const contact=new Float32Array(n)
  source.setAttribute('contact',new T.BufferAttribute(contact,1))
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)source.attributes.uv.setY(j*(nx+1)+i,j/ny)
  const idx=source.index.array
  for(let k=0;k<idx.length;k+=3)[idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
  const mesh=new T.Mesh(source)
  const loft=loftMap(null,nx===144)
  const skin=clothShell(mesh,nx,ny,loft)
  const g=skin.mesh.geometry,V=g.attributes.position.count
  const {position,normal}=g.attributes
  const tri=g.index.array,edges=new Map()
  const observed=[],selvedge=[]
  for(let i=0;i<n;i++){
    const u=i%(nx+1),j=Math.floor(i/(nx+1))
    const t=MM*skin.thickness[i]
    if(u===0||u===nx||j===0||j===ny)selvedge.push(t)
    else observed.push(t)
  }
  observed.sort((a,b)=>a-b);selvedge.sort((a,b)=>a-b)
  const mean=a=>a.reduce((p,q)=>p+q)/a.length
  console.log(nx,ny,'gauge mm (min,p05,p50,p95,max)',ranges(observed), 'bound edges',ranges(selvedge))
  assert(Math.abs(mean(observed)-THICKNESS)<.015)
  assert(mean(selvedge)>mean(observed)*1.18)
  assert(observed.at(-1)-observed[0]>.13)
  // Every edge is shared by exactly two oppositely wound triangles, even
  // at the cut ends of the shawl. No double counting at the four corners.
  for(let k=0;k<tri.length;k+=3)for(let e=0;e<3;e++){
    const i=tri[k+e],j=tri[k+(e+1)%3]
    const key=Math.min(i,j)*V+Math.max(i,j)
    assert(i!==j && i<V && j<V)
    edges.set(key,(edges.get(key)??0)+(i<j?1:5))
  }
  for(const sum of edges.values())assert.equal(sum,6,'An edge is open or doubled')
  assert.equal(V-edges.size+tri.length/3,2)
  skin.bind(wind,studio)
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),q=new T.Vector3(),r=new T.Vector3()
  let minArea=Infinity,worst=0,flips=0
  function pose(time,f,d){
    wind.shape(ptr,nx,ny,time,f,d)
    wind.normals(ptr,norm,nx,ny)
    skin.extrude()
    wind.horizons(ptr,norm,horizons,nx,ny,studio)
    skin.shade()
    for(let i=0;i<n;i++){
      const front=a.fromBufferAttribute(position,i),back=b.fromBufferAttribute(position,i+n)
      const goal=skin.thickness[i]*(1-.16*Math.min(1,Math.abs(contact[i])/.012))
      worst=Math.max(worst,Math.abs(front.distanceTo(back)-goal)*MM)
      c.fromBufferAttribute(source.attributes.position,i)
      assert(a.lerp(b,.5).distanceTo(c)<.000001)
      assert(q.fromBufferAttribute(normal,i).dot(r.fromBufferAttribute(normal,i+n))<-.99)
      assert.equal(g.attributes.studio.getZ(i+n),source.attributes.studio.getZ(i))
    }
    // Test every rounded edge arc under deformation with geometric normals.
    for(let k=2*idx.length;k<tri.length;k+=3){
      a.fromBufferAttribute(position,tri[k])
      b.fromBufferAttribute(position,tri[k+1]).sub(a)
      c.fromBufferAttribute(position,tri[k+2]).sub(a)
      q.crossVectors(b,c)
      minArea=Math.min(minArea,q.length())
      if(q.dot(r.fromBufferAttribute(normal,tri[k]))<=0)flips++
    }
  }
  for(const [f,d] of [[0,0],[1,0],[0,1],[.3,.4]]){
    for(const t of [0,2.7,4.6,6.2,7.78,8.35,9.67,11.78,14.4])pose(t,f,d)
  }
  const centre=(n-1)/2
  contact[centre]=.012
  pose(7.78,0,0)
  assert(skin.radius[centre]<.43*skin.thickness[centre])
  // Recover the occupied face and point independently from each root UV.
  // Repeat the check after turnover and local compression, including a
  // sample per family of yarns in the area away from the binding.
  mesh.material.userData.loft=loft
  const place=nap(mesh,nx,ny)
  const hairs=mesh.children.at(-1).geometry.attributes
  const faceAt=[],tmp=new T.Vector3(),tip=new T.Vector3(),tangent=new T.Vector3()
  let gap=0,aligned=0,crossed=0,spread=0,fluff=0
  function checkNap(first){
    place(new T.Color(0xffffff))
    const {data,width,height}=loft.image
    for(let k=0;k<hairs.position.count;k+=4){
      const u=hairs.napUV.getX(k),v=hairs.napUV.getY(k)
      const x=u*nx,y=v*ny,i=Math.floor(x),j=Math.floor(y)
      const opposite=(x-i)+(y-j)>1,step=opposite?-1:1
      const s=opposite?1-x+i:x-i,t=opposite?1-y+j:y-j
      const id=j*(nx+1)+i+(opposite?nx+2:0)
      q.fromBufferAttribute(hairs.position,k)
      function error(face){
        const at=id+face*n
        a.fromBufferAttribute(position,at).multiplyScalar(1-s-t)
        a.addScaledVector(b.fromBufferAttribute(position,at+step),s)
        a.addScaledVector(c.fromBufferAttribute(position,at+step*(nx+1)),t)
        return a.distanceTo(q)*MM
      }
      const f=error(0),r=error(1),face=+(r<f)
      gap=Math.max(gap,Math.min(f,r))
      if(!first){assert.equal(face,faceAt[k/4]);continue}
      faceAt.push(face)
      if(y<.28||y>ny-.28)continue
      const at=4*(Math.floor(u*width)+Math.floor(v*height)*width)
      const yaw=(data[at+1]/255-.5)*2.16
      const pos=source.attributes.position
      a.fromBufferAttribute(pos,id)
      tangent.fromBufferAttribute(pos,id+step).sub(a).multiplyScalar(step)
      tmp.fromBufferAttribute(normal,id).multiplyScalar(1-s-t)
        .addScaledVector(b.fromBufferAttribute(normal,id+step),s)
        .addScaledVector(c.fromBufferAttribute(normal,id+step*(nx+1)),t).normalize()
      b.crossVectors(tmp,tangent).normalize()
      tangent.crossVectors(b,tmp)
      tip.fromBufferAttribute(hairs.position,k+3).sub(q)
      const dx=tangent.dot(tip),dy=b.dot(tip)
      const delta=Math.atan2(dy,dx)-yaw
      const alignment=Math.abs(Math.sin(delta))
      aligned+=+(alignment>.92)
      crossed+=+(alignment<.39)
      spread+=+(alignment>.39&&alignment<.92)
      fluff++
    }
  }
  pose(7.4,0,1);checkNap(true)
  pose(3.98,0,1);checkNap(false)
  for(let y=ny/2-4;y<=ny/2+4;y++)for(let x=nx/2-4;x<=nx/2+4;x++)
    contact[(nx+1)*y+x]=.012*Math.exp(-.14*((y-ny/2)**2+(x-nx/2)**2))
  pose(7.78,0,0);checkNap(false)
  const back=faceAt.filter(Boolean).length/faceAt.length
  console.log('Nap roots',faceAt.length,'max distance in mm',gap,'local weft, warp, other',
    [aligned,crossed,spread].map(n=>(n/fluff).toFixed(3)))
  assert(gap<.001&&back>.4&&back<.6)
  assert(aligned/fluff>.57&&crossed/fluff>.12&&spread/fluff>.045)
  console.log('Closed shell',V,'vertices,',tri.length/3,'triangles, min area ×2',minArea,'flips',flips,'max error mm',worst)
  assert(minArea>1e-9&&flips===0)
  assert(worst<.001)
}
inspect(144,72)
inspect(216,104)
