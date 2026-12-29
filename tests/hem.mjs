import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { fringe, nap } from '../src/fringe.js'
import { NapTrace } from '../src/nap-trace.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

const {instance:{exports:wasm}}=await WebAssembly.instantiate(
  await readFile(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
const tint=new T.Color(), point=new T.Vector3(), other=new T.Vector3()

function check(nx,ny){
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2,nx,ny)), cloth=mesh.geometry
  const trace=new NapTrace()
  const tassels=fringe(mesh,nx,ny), fibres=nap(mesh,nx,ny,trace)
  tassels(0,tint)
  fibres(tint)
  // Recover each attachment from a flat rest pose independently of the
  // random seeds, then follow the same triangle through the performance.
  const roots=[], lengths=[]
  for(const {geometry} of mesh.children){
    const {position,color,napCoverage}=geometry.attributes, index=geometry.index.array
    const unique=new Set()
    for(let i=0;i<index.length;i+=2){
      const first=index[i]
      point.fromBufferAttribute(position,first)
      assert(!unique.has(point.toArray().join()),'Duplicate root')
      unique.add(point.toArray().join())
      const u=(point.x+1)*nx/2, v=(1-point.y)*ny/2
      if(color) assert(u===0 || u===nx,'Fringe must start on a short edge')
      const x=Math.min(nx-1,Math.floor(u)), y=Math.min(ny-1,Math.floor(v))
      const s=u-x, t=v-y, reverse=s+t>1
      const a=y*(nx+1)+x+(reverse ? nx+2 : 0), step=reverse ? -1 : 1
      roots.push({position,first,a,b:a+step,c:a+step*(nx+1),s:reverse ? 1-s : s,t:reverse ? 1-t : t})
      let length=0
      do {
        other.fromBufferAttribute(position,index[i+1])
        const segment=other.distanceTo(point)
        assert(segment>0,'Collapsed fibre segment')
        length+=segment
        point.copy(other)
        if(index[i+2]!==index[i+1]) break
        i+=2
      } while(i<index.length)
      const tip=index[i+1]
      assert.equal(color ? color.getW(tip) : napCoverage.getX(tip),0,'Tips should fade away')
      if(color) lengths.push(length)
    }
  }
  const longest=Math.max(...lengths)
  assert(longest>=.20 && longest<.24 && Math.min(...lengths)<.10,'Missing length variation')
  // On the flat sheet the sign of the free tip identifies its face.
  // Hold the supporting mesh fixed to isolate the motion of the pile.
  const hair=mesh.children[1].geometry.attributes.position.array
  const neutral=hair.slice()
  for(const back of [false,true]){
    trace.stroke({x:.5,y:.5},.11,0,true,back)
    trace.step(1/60)
    fibres(tint)
    let moved=0
    for(let k=0;k<hair.length;k+=12){
      for(let j=0;j<3;j++)assert.equal(hair[k+j],neutral[k+j],'A hair root slid')
      if(neutral[k+11]===hair[k+11])continue
      moved++
      assert((neutral[k+11]<0)===back,'A stroke laid down a fibre on the reverse')
      assert(Math.hypot(hair[k]*LENGTH/2,hair[k+1]*WIDTH/2)<.22,'A remote fibre moved')
      assert(Math.abs(hair[k+11])<Math.abs(neutral[k+11]),'A brushed tip should lie lower')
      const reach=a=>Math.hypot(a[k+9]-a[k],a[k+10]-a[k+1],a[k+11]-a[k+2])
      assert(Math.abs(reach(hair)-reach(neutral))<1e-6,'A tip stretched')
    }
    assert(moved>0,'No loose fibres responded')
    for(let i=0;i<60;i++)trace.step(1/60)
    fibres(tint)
    assert.deepEqual(hair,neutral,'Loose fibres did not recover')
  }
  const ptr=wasm.__new(cloth.attributes.position.array.byteLength,1)
  const surface=new T.BufferAttribute(new Float32Array(wasm.memory.buffer,ptr,(nx+1)*(ny+1)*3),3)
  cloth.setAttribute('position',surface)
  function frame(time){
    const cue=wasm.shape(ptr,nx,ny,time,.3,.4)
    mesh.rotation.z=Math.cos(2*Math.PI*cue/15)
    cloth.computeVertexNormals()
    tassels(cue,tint)
    fibres(tint)
    for(const {position,first,a,b,c,s,t} of roots){
      point.fromBufferAttribute(surface,a).multiplyScalar(1-s-t)
        .addScaledVector(other.fromBufferAttribute(surface,b),s)
        .addScaledVector(other.fromBufferAttribute(surface,c),t)
      assert(point.distanceTo(other.fromBufferAttribute(position,first))<1e-6,'Detached fibre')
    }
    return mesh.children.map(({geometry})=>{
      const array=geometry.attributes.position.array
      assert(array.every(Number.isFinite))
      return array.slice()
    })
  }
  const start=frame(0), saved=frame(4.125)
  frame(9.75)
  assert.deepEqual(saved,frame(4.125),'Seeking changed the fibre positions')
  assert.deepEqual(start,frame(15),'Loop seam')
  assert.deepEqual(saved,frame(19.125),'Clock drift')
  console.log(nx+'×'+ny+': '+roots.length+' attached roots, longest fringe '+longest.toFixed(3)+', loop and scrub passed')
}

check(144,72)
check(216,104)
