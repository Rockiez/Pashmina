import { prepareAtlas } from './optical-atlas.js'
// Settings are immutable per material. A label on a capture never changes
// the shader. The old graph remains available to every test and viewer.
export const defaultOptics='hybrid'
export const channels=Object.freeze({
  thickness:['厚度','0','0.9 mm'],opticalDepth:['直通光学深度','0','12'],
  yarnDirection:['经纬朝向','纬向','经向'],transmission:['透射通量','0','1'],
  reflection:['反射通量','0','1'],waveNoise:['角度变化','0.84','1.16'],
  coverage:['穿孔面积','0','1'],crossing:['经纬重叠','0','1'],
  fibreShare:['可分辨的毛羽','0','1'],phase:['捻向与纱号','−1','+1']
})
const choose=(v,values,fallback)=>values.includes(v)?v:fallback
export function opticalSettings(params=new URLSearchParams(),experiment=false){
  const p=k=>params.get(k),on=k=>p(k)!=='0'
  const debug=choose(p('debug'),Object.keys(channels),null)
  const requested=choose(p('optics'),['legacy','substrate','hybrid'],debug?'hybrid':defaultOptics)
  const variant=experiment&&!on('energy')?'legacy':requested
  const hybrid=variant==='hybrid',active=variant!=='legacy'
  const strength=choose(p('strength'),['0','0.04','0.08','0.14'],'.08')
  const representation=choose(p('coat'),['both','geometry','statistical','none'],'both')
  return {
    variant,active,hybrid,debug:active?debug:null,
    asg:hybrid&&on('asg'),lobes:Number(choose(p('lobes'),['2','4','8'],'4')),
    multi:hybrid&&on('multi'),direct:hybrid&&on('asg')&&p('transport')==='direct',
    balanced:hybrid&&on('asg')&&on('balance')&&p('transport')!=='direct',
    pairedNoise:hybrid&&p('waveMode')!=='outgoing',
    filtered:hybrid&&on('asg')&&on('filter')&&p('transport')!=='direct',
    wave:hybrid&&on('wave')&&+strength>0,strength:+strength,
    joint:hybrid&&on('joint'),
    interreflection:hybrid&&on('interreflection'),localThickness:on('thickness'),
    diffraction:hybrid&&p('diffraction')==='1',kernel:p('kernel')==='sinc'?'sinc':'beam',
    fibreSteps:hybrid&&on('fuzz')&&p('tips')!=='9'?18:9,
    geometry:on('geometry'),fuzz:hybrid&&on('fuzz'),representation,
    surfacePile:hybrid&&on('surfacePile'),
    pileTips:hybrid&&on('stream')&&on('round')&&!debug&&!(experiment&&p('probe'))&&
      on('pileTips')&&on('surfacePile')&&on('geometry')&&on('fuzz')&&representation==='both',
    tuftWind:hybrid&&on('tuftWind'),softCreases:on('softCreases'),
    sparseFolds:p('folds')==='sparse',atelier:p('lighting')!=='daylight',
    surround:choose(p('surround'),['previous','open','single','folded'],'folded'),
    centroid:p('edgeSampling')!=='center',
    black:experiment&&on('black')&&p('black')==='1',
    blackCloth:experiment&&p('blackCloth')==='1',
    preview:experiment,probe:experiment?p('probe'):null,
    blend:active&&p('blend')==='1',
    table:hybrid&&p('table')==='storage'?'storage':'texture'
  }
}
export function rendererLimits(renderer){
  const gpu=renderer.backend.device
  if(gpu)return {api:'WebGPU',textures:gpu.limits.maxSampledTexturesPerShaderStage,
    samplers:gpu.limits.maxSamplersPerShaderStage,storage:gpu.limits.maxStorageBuffersPerShaderStage}
  const gl=renderer.backend.gl
  return {api:'WebGL 2',textures:gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),storage:0}
}
export function chooseOptics(request,limits,atlas){
  const reason=[]
  const chosen={...request}
  const backToOriginal=()=>{
    const reference=opticalSettings(new URLSearchParams('optics=legacy'),request.preview)
    Object.assign(chosen,reference,{black:request.black,blackCloth:request.blackCloth,
      atelier:request.atelier,surround:request.surround,centroid:request.centroid,sparseFolds:request.sparseFolds,softCreases:request.softCreases})
  }
  if(request.active&&limits.textures<16){
    reason.push('片元纹理槽不足 16 个，使用原版织样')
    backToOriginal()
  }
  if(chosen.table==='storage'&&!limits.storage){
    chosen.table='texture'
    reason.push('当前后端不提供片元存储缓冲，使用半精度纹理')
  }
  if(chosen.active)try{
    chosen.loadMS=prepareAtlas(chosen,atlas)
  }catch(error){
    reason.push('织样数据不可用，回到原版。'+error.message)
    backToOriginal()
  }
  return {...chosen,reason:reason.join('。')}
}
