import { LENGTH, WIDTH, MM } from './dimensions.js'
import { generator, field, filtered } from './cashmere.js'

// 8.55 × 2.48 model units correspond to 2137.5 × 620 mm.
// Sofi et al. (2017): samples of finished handmade Kashmiri Pashmina,
// not measurements of this particular pattern. Distances are in mm.
export { MM }
export const THICKNESS=.49
export const ENDS=55.30/25.4, PICKS=55.40/25.4
export const CLOTH_MM=[LENGTH*MM,WIDTH*MM]
export const gauge=r=>.25+1.5*r
const sat=x=>Math.min(1,Math.max(0,x))
const byte=x=>Math.round(sat(x)*255)

// Sparse local marks in rest coordinates. Each decal is a tapered group
// of plies, a fleck or a small combed patch, with broken and bent flanks.
// Bake once, so a mark cannot swim across the folds or receive a highlight
// of its own. Positive values raise the nap, negative ones lay it down.
function decals(w,h,sample,random){
  const layer=new Float32Array(w*h)
  const px=w/CLOTH_MM[0]
  function mark(x,y,angle,length,radius,strength,bend){
    const ax=Math.cos(angle),ay=Math.sin(angle)
    const l=px*length,r=px*radius
    const width=Math.abs(ax)*l+Math.abs(ay)*r*1.8
    const height=Math.abs(ay)*l+Math.abs(ax)*r*1.8
    const phase=random()*6.28
    for(let j=Math.max(0,Math.floor(y-height));j<=Math.min(h-1,y+height);j++)
      for(let i=Math.max(0,Math.floor(x-width));i<=Math.min(w-1,x+width);i++){
        const t=((i-x)*ax+(j-y)*ay)/l
        if(Math.abs(t)>=1)continue
        const side=((j-y)*ax-(i-x)*ay)/r-bend*(1-t*t)
        const inside=1-t*t-side*side
        if(inside<=0)continue
        const fibre=.8+.2*Math.cos(10*side+phase+2*t)
        layer[j*w+i]+=strength*inside*inside*fibre
      }
  }
  for(let i=0;i<520;i++){
    const x=random()*w,y=random()*h
    const a=sample(x,y),age=random()
    const r=2.4+random()**2*13
    // Soft changes in brushing cover several yarns. Some plies in a
    // lock carry a short, finer height mark in the same direction.
    const tone=(age>.42?1:-1)*(.23+.67*random())
    // The broad pass describes a change in brushing. Give it less
    // contrast than the individual plies laid into it below.
    mark(x,y,a,r*(1.36+random()*2.7),r,tone*.48,(random()-.5)*1.16)
    for(let j=0;j<5;j++){
      const angle=random()<.18?a+1.57:a
      mark(x+(random()-.5)*r*px*2,y+(random()-.5)*r*px*2,
        angle+.33*(random()-.5),1.5+random()*7,.42+random()*.82,
        tone*(.4+.6*random()),random()-.5)
    }
  }
  for(let i=0;i<1280;i++){
    const x=random()*w,y=random()*h
    mark(x,y,sample(x,y),.7+random()*3.1,.42+.62*random(),(random()-.26)*.95,random()-.5)
  }
  return layer
}

// A single clamped atlas for the full, relaxed shawl. R relative gauge,
// G lean away from the soft weft, B pile coverage, A signed local marks.
// These data feed the actual cross section, depth passes and free fibres.
export function motifPixels(motif){
  const source=motif?.image
  return source?.getContext?.('2d')?.getImageData(0,0,source.width,source.height).data
}

export function loftMap(motif,mobile=false,inputs){
  const w=mobile?1024:2048, h=Math.round(w*WIDTH/LENGTH)
  const rng=generator(762833)
  const wide=field(rng,16,8),comb=field(rng,64,32),locks=field(rng,128,64)
  const slub=field(rng,1024,16),draw=field(rng,128,256),soft=field(rng,256,64)
  const xScale=973/w,yScale=932/h
  const turn=(x,y)=>.45*wide(x,y)+.36*comb(x+63,y)+.19*locks(x,y-83)
  const detail=decals(w,h,(i,j)=>Math.PI/2+1.08*turn(i*xScale,j*yScale),rng)
  const source=motif?.image
  const mask=inputs?.mask??motifPixels(motif)
  // The only dependence on the painted motif is the saturated sum of three
  // 8-bit thread counts at this exact texel. Preserve the integer before
  // normalizing so a change of canvas rasterizer can be handled losslessly.
  const previous=inputs?.previous?.loft
  const data=previous?previous.data.slice():new Uint8Array(4*w*h)
  const counts=inputs?inputs.counts=new Uint8Array(w*h):null
  // These binding falloffs are separable. Keep both factors in binary64.
  const endWeight=new Float64Array(w),hemWeight=new Float64Array(h)
  for(let i=0;i<w;i++){
    const u=(i+.5)/w,end=Math.min(u,1-u)*CLOTH_MM[0]
    endWeight[i]=.26*Math.exp(-((end/2.6)**2))
  }
  for(let j=0;j<h;j++){
    const v=(j+.5)/h,hem=Math.min(v,1-v)*CLOTH_MM[1]
    hemWeight[j]=.46*Math.exp(-((hem/2.1)**2))
  }
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const u=(i+.5)/w,v=(j+.5)/h
    let threads=0
    if(mask){
      const k=4*(Math.floor(v*source.height)*source.width+Math.floor(u*source.width))
      threads=Math.min(255,mask[k]+mask[k+1]+mask[k+2])
    }
    if(counts)counts[j*w+i]=threads
    if(previous&&previous.counts[j*w+i]===threads)continue
    const x=(i+.5)*xScale,y=(j+.5)*yScale
    const drift=wide(x+328,y+321)
    const a=x+1.3*drift,b=y+3.4*comb(x,y)
    const mark=Math.tanh(detail[j*w+i]*1.7)
    const lock=locks(a,b),streak=.64*slub(a,b)+.36*draw(a,b)
    const bundle=.47*comb(a-461,b)+.33*soft(a,b)+.2*streak
    // The painted inlay is already stored in three linear thread counts.
    // Increase thickness where weft changes, particularly at the border.
    const inlay=threads/255
    const end=Math.min(u,1-u)*CLOTH_MM[0],hem=Math.min(v,1-v)*CLOTH_MM[1]
    const binding=hemWeight[j]+endWeight[i]
    const seam=.12*Math.exp(-(((hem-5.4-.4*drift)/.95)**2))
      +.10*Math.exp(-(((end-6.8-.35*lock)/1.34)**2))
    const thick=1+.080*drift+.119*bundle+.054*streak+.041*lock+.127*mark
      +.153*inlay+binding+seam
    const p=.5+.46*bundle+.147*lock+.28*mark-.139*inlay-.17*binding
    const k=4*(j*w+i)
    data[k]=byte((thick-.25)/1.5)
    data[k+1]=byte(.5+.49*turn(a,b)+.091*mark)
    data[k+2]=byte(p)
    data[k+3]=byte(.5+.5*mark)
  }
  const map=filtered(data,w,h)
  map.name='Cloth loft · gauge, lay, coverage, decals'
  return map
}

// Integrate density over a simulation vertex's area of influence. Read the
// edge row separately so sub-cell binding yarns survive on the actual rim.
export function measureLoft(map,nx,ny){
  const {width:w,height:h,data}=map.image
  const n=(nx+1)*(ny+1),density=new Float32Array(n),thickness=new Float32Array(n)
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const k=j*(nx+1)+i
    const xa=Math.max(0,Math.round((i-.5)*w/nx)),xb=Math.min(w,Math.round((i+.5)*w/nx))
    const ya=Math.max(0,Math.round((j-.5)*h/ny)),yb=Math.min(h,Math.round((j+.5)*h/ny))
    const cut=i===0||i===nx,hem=j===0||j===ny
    let total=0,weight=0
    for(let y=ya;y<yb;y++)for(let x=xa;x<xb;x++){
      const p=4*(y*w+x)
      total+=gauge(data[p]/255)
      weight+=.17*(data[p+2]/255-.5)
    }
    const count=(xb-xa)*(yb-ya)
    let ratio=total/count
    density[k]=ratio+weight/count
    if(cut||hem){
      const x=Math.round(i*(w-1)/nx),y=Math.round(j*(h-1)/ny)
      ratio=.84*gauge(data[4*(y*w+x)]/255)+.16*ratio
    }
    thickness[k]=ratio*THICKNESS/MM
  }
  return {density,thickness}
}
