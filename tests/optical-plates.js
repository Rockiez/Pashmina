import * as T from 'three/webgpu'
import { screenUV,vec2,vec3,vec4 } from 'three/tsl'
import { rendererLimits,chooseOptics } from '../materials/cashmere/optics/config.js'
import { diffractionKernel,diffractedWindow } from '../materials/cashmere/optics/diffraction-kernel.js'
import { disk, comparePly } from './optical-disk.js'

function nearest(w,h,x,y,t,field){
  const a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b
  const sample=(i,j)=>field[3*((i+w)%w+w*Math.min(h-1,Math.max(0,j)))+t]
  return ((1-u)*sample(a,b)+u*sample(a+1,b))*(1-v)+((1-u)*sample(a,b+1)+u*sample(a+1,b+1))*v
}

// Two Lambert disks. The same polar sample, scale, palette and exposure
// are used for both methods. The error readout uses the original linear
// angular values before this display transform.
export function projectPlate(canvas,plate,mode,gain=1){
  const {w,h,fields:[a,b],gap}=plate
  const ctx=canvas.getContext('2d'),W=canvas.width,H=canvas.height
  const radius=Math.floor(Math.min(W*.196,H*.361))
  const cy=H*.487
  const x0=W*.276,x1=W*.724
  ctx.fillStyle='#1e2120'
  ctx.fillRect(0,0,W,H)
  const area=ctx.createImageData(radius*2,radius*2)
  for(let t=0;t<2;t++){
    const centre=field=>{
      let mean=0
      for(let i=0;i<w;i++)mean+=field[i*3+t]/w
      return mean
    }
    const axis=new Map([[a,centre(a)],[b,centre(b)]])
    const cx=t===0?x0:x1
    for(let j=-radius,k=0;j<radius;j++)for(let i=-radius;i<radius;i++,k+=4){
      const u=(i+.5)/radius,v=(j+.5)/radius,q=u*u+v*v
      if(q>1){
        area.data[k]=30;area.data[k+1]=33;area.data[k+2]=32;area.data[k+3]=255
        continue
      }
      const x=gap?(u*.5+.5)*w-.5:Math.atan2(-v,u)/(2*Math.PI)*w-.5
      const y=gap?(v*.5+.5)*h-.5:q*h-.5
      const value=field=>{
        const val=nearest(w,h,x,y,t,field)
        return gap||y>=0?val:axis.get(field)+(val-axis.get(field))*Math.sqrt(2*q*h)
      }
      const val=mode==='A'?value(a):mode==='B'?value(b):Math.abs(value(a)-value(b))*gain
      const z=mode==='delta'?Math.min(1,val):1-Math.exp(-val*(gap?2.8:1.65))
      area.data[k]=24+231*Math.pow(z,.62)
      area.data[k+1]=29+218*Math.pow(z,.78)
      area.data[k+2]=30+193*Math.pow(z,.97)
      area.data[k+3]=255
    }
    ctx.putImageData(area,Math.round(cx)-radius,Math.round(cy)-radius)
    ctx.strokeStyle='#d5ccb14d';ctx.lineWidth=Math.max(1,W/2100)
    ctx.beginPath();ctx.arc(cx,cy,radius,0,2*Math.PI);ctx.stroke()
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12
      ctx.beginPath()
      for(const r of [radius*1.018,radius*(i%6===0?1.065:1.035)])ctx.lineTo(cx+r*Math.cos(a),cy+r*Math.sin(a))
      ctx.stroke()
    }
    ctx.textAlign='center'
    ctx.fillStyle='#dcd2bf';ctx.font='normal '+Math.max(14,W/63)+'px "Songti SC",serif'
    const labels=gap?['窄光源  ·  0.004 rad','宽窗  ·  0.16 rad']:['反射  ·  R','散射透射  ·  T']
    ctx.fillText(labels[t],cx,cy+radius+H*.084)
  }
}

// Same incoming aperture and total incident peak radiance. Only the angular
// domain of the plotted lamp changes between the left and right disks.
async function gapPair(v){
  const wi=vec3(0,-1,0)
  const weights=[.004,.16].map((sourceRad,i)=>{
    const slope=screenUV.sub(.5).mul(i?1.16:.105)
    const wo=vec3(slope.x,1,slope.y).normalize()
    const kernel=diffractionKernel({wo,gapWidthMM:vec2(.020),offsetMM:vec2(0),edgeDistanceMM:-.01})
    return [null,kernel].map(k=>diffractedWindow({kernel:k,wi,wo,sourceRad}))
  })
  const fields=[]
  for(let i=0;i<2;i++)fields.push(await v.quad(vec4(weights[0][i],weights[1][i],0,1))())
  const index=3*(Math.floor(v.width/2)+v.width*Math.floor(v.height/2))
  const peaks=fields.map(p=>[p[index],p[index+1]])
  return {a:fields[0],b:fields[1],description:{peaks,apertureMM:.02}}
}
export async function coupon({gl,optics,index,sigmaA,gap}){
  const renderer=new T.WebGPURenderer({forceWebGL:gl})
  await renderer.init()
  const limits=rendererLimits(renderer)
  const chosen=chooseOptics({...optics,diffraction:gap},limits)
  if(!chosen.active)throw Error(chosen.reason)
  const v=gap?disk(renderer,512,511):disk(renderer)
  try{
    const {a,b,description}=gap?await gapPair(v):await comparePly(v,chosen,{index,sigmaA})
    let mae=0,max=0
    for(let i=0;i<a.length;i++)if(i%3<2){
      const error=Math.abs(a[i]-b[i])
      mae+=error;max=Math.max(max,error)
    }
    return {fields:[a,b],gap,w:v.width,h:v.height,description,limits,mae:mae*1.5/a.length,peak:max}
  }finally{v.dispose();renderer.dispose()}
}
