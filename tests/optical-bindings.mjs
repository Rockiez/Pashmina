import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { uniform } from 'three/tsl'
import { writeFileSync, mkdirSync } from 'node:fs'
import { createWeave } from '../materials/cashmere/weave.js'
import { opticalSettings } from '../materials/cashmere/optics/config.js'
import { NapTrace } from '../src/nap-trace.js'
import { clothShell } from '../src/shell.js'
import { selvedge } from '../src/selvedge.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

const recordPath=process.env.OPTICAL_SHADERS
if(recordPath)mkdirSync(recordPath,{recursive:true})
const cases=process.argv.slice(2)
if(!cases.length)cases.push('optics=legacy','optics=substrate','optics=hybrid','optics=hybrid&edgeSampling=center','optics=hybrid&surfacePile=0','optics=hybrid&coat=geometry','optics=hybrid&lobes=8&diffraction=1','optics=hybrid&debug=coverage','optics=hybrid&table=storage','optics=hybrid&transport=direct','optics=hybrid&geometry=0&wave=0','optics=hybrid&blend=1&lobes=2&mobile=1')
for(const query of cases){
  const params=new URLSearchParams(query)
  const optics=opticalSettings(params,true)
  const mobile=params.has('mobile')
  const motif=new T.DataTexture(new Uint8Array(4*64*64).fill(33),64,64)
  const g=new T.PlaneGeometry(LENGTH,WIDTH,16,16)
  for(const [name,k] of [['studio',4],['horizon',2],['contact',1]]){
    g.setAttribute(name,new T.BufferAttribute(new Float32Array(17*17*k).fill(.5),k))
  }
  const material=createWeave(uniform(new T.Color(0x495f6f)),new NapTrace(),motif,{mobile,shell:true,optics})
  const tile=material.userData.tile
  const usesPile=optics.hybrid&&optics.geometry&&params.get('surfacePile')!=='0'&&
    ['both','statistical'].includes(optics.representation)
  assert.equal(!!tile.isDataArrayTexture,usesPile,query)
  const root=new T.Mesh(g,material),coat=clothShell(root,16,16,undefined,true,true)
  const {backWindow:window,underlayer}=material.userData
  const camera=new T.PerspectiveCamera()
  const meshes=[]
  const record={
    backend:{},getRenderTarget(){},setRenderTarget(){},getDrawingBufferSize:size=>size.set(1280,720),
    render(scene,eye){
      const mesh=scene.children.find(m=>m.geometry===coat.mesh.geometry)
      if(mesh)meshes.push([new T.Mesh(mesh.geometry,mesh.material),eye])
    }
  }
  window.render(record,root)
  underlayer.render(record,root,camera,new T.Color())
  assert.equal(meshes.length,5)
  const update=selvedge(root,16,16)
  meshes.push([coat.mesh,camera],[root.children.at(-1),camera])
  const names=['first','second','depth','peel','density','cloth','rim']
  for(const gl of [false,true]){
    if(gl&&optics.table==='storage')continue
    const canvas={width:1,height:1,style:{},getContext(){return null}}
    const renderer=new T.WebGPURenderer({canvas,forceWebGL:gl})
    renderer._bindings=undefined
    renderer.hasFeature=()=>false
    let summary=[]
    for(const [i,[mesh,eye]] of meshes.entries()){
      const b=new (gl?T.GLSLNodeBuilder:T.WGSLNodeBuilder)(mesh,renderer)
      b.scene=new T.Scene()
      b.camera=eye
      b.build()
      const fs=b.fragmentShader,vs=b.vertexShader,api=gl?'glsl':'wgsl'
      const uniforms=stage=>b.uniforms[stage].filter(t=>t.node.value?.isTexture).map(t=>t.node.value)
      const f=uniforms('fragment'),v=uniforms('vertex')
      const atlas=f.filter(t=>t.name.includes('Pashmina ·'))
      assert(f.length<=16&&v.length<=16,'Binding limit '+api+' '+names[i]+' '+f.length)
      if(i<5)assert(!f.some(t=>t.name.includes('2/2 twill')),'Prepass contains a parallax march')
      if(i>=5&&optics.variant==='legacy')assert.equal(f.length,15)
      assert(atlas.length<=1)
      if(i===5&&usesPile&&!optics.debug){
        assert.equal(f.filter(t=>t===tile).length,1,'One binding for the ground and its raised nap')
        assert(gl?fs.includes('sampler2DArray'):fs.includes('texture_2d_array'))
      }
      for(const output of [vs,fs])assert(!/\bNaN\b|\bInfinity\b|\bundefined\b/.test(output))
      const samples=fs.match(/\btexture(?:Sample(?:Level|Grad)?|Load|Grad|Lod)?\(|\btexelFetch\(/g)?.length??0
      const bindings=fs.match(/: sampler\b/g)?.length??0
      const storage=fs.match(/var<storage/g)?.length??0
      if(!gl){
        assert(bindings<=16)
        const expected=optics.table==='storage'&&optics.asg&&i>=5&&!optics.debug?1:0
        if(!optics.debug)assert.equal(storage,expected)
      }
      if(i>=5&&optics.hybrid&&!optics.debug){
        // The wall fraction and the normal must use the same covered
        // location. Centroid UVs would make mip derivatives unstable.
        const covered=fs.split('\n').filter(line=>/\bcentroid\b/.test(line))
        const expected=optics.centroid?['vStableNormal','vStableSide']:[]
        assert.equal(covered.length,expected.length,api+' '+names[i]+' centroid count')
        for(const field of expected)assert(covered.some(line=>line.includes(field)),api+' '+field)
      }
      if(query==='optics=hybrid'){
        assert.equal(f.length,[6,7,0,10,7,16,16][i])
        if(!gl&&i>=5)assert.equal(bindings,15)
      }
      summary.push([names[i],f.length,v.length,bindings,storage,samples,fs.length].join('/'))
      if(recordPath){
        const key=query.replace(/[^a-zA-Z0-9._-]/g,'_')
        for(const [stage,source] of Object.entries({vert:vs,frag:fs}))
          writeFileSync(recordPath+'/'+key+'-'+names[i]+'.'+stage+'.'+api,source)
      }
    }
    console.log(query,gl?'GLSL':'WGSL',summary.join(' '))
  }
  update.dispose()
  material.dispose()
}
