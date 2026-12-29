import { attribute, dot, smoothstep, texture, vec2 } from 'three/tsl'
import { generator, filtered, shawlWidth, shawlHeight, shawlMap } from '../cashmere.js'
import { LENGTH, WIDTH, MM } from '../dimensions.js'

// The real drape resolves spacing down to a few mesh cells. Shorter
// creases use prefiltered transverse slopes in rest space, never a
// travelling phase or noise attached to the lens. All lengths are mm.
const w=1792,h=Math.round(w*WIDTH/LENGTH),px=w/(LENGTH*MM)
const axis=[0,Math.PI/2,Math.PI/4,-Math.PI/4]
export const originalCreases=1380
export const keptCreases=originalCreases*2/5
const firstPass=272
export function creaseField(pressed=false,sparse=false){
  const sample=new Float32Array(w*h*4),random=generator(8536719)
  function flank(x,y,family,angle,radius,length,bow,gain){
    const ax=Math.cos(angle),ay=Math.sin(angle)
    const x0=(Math.abs(ay)*length+Math.abs(ax)*radius*1.6)*px
    const y0=(Math.abs(ax)*length+Math.abs(ay)*radius*1.6)*px
    const drift=(random()-.5)*.56,skew=(random()-.5)*.57
    for(let j=Math.max(0,Math.ceil(y-y0));j<=Math.min(h-1,y+y0);j++){
      for(let i=Math.max(0,Math.ceil(x-x0));i<=Math.min(w-1,x+x0);i++){
        const u=(i-x)/px,v=(j-y)/px
        const a=(ax*v-ay*u)/length
        if(Math.abs(a)>=1)continue
        const b=((ax*u+ay*v)/radius+a*a*(bow+a*drift))/(1+skew*a)
        if(Math.abs(b)>=1)continue
        // A tapered ridge with two opposite slopes and no step in height.
        const end=1-a*a,side=1-b*b
        sample[(j*w+i)*4+family]+=gain*4.25*b*side*side*side*end*end
      }
    }
  }
  // A few remnants of being folded lengthwise and gathered near the
  // ends. Each memory fades out and only answers to new compression in
  // the corresponding yarn family. Leave the centres of most panels free.
  if(!pressed){
    const mmW=w/px,mmH=h/px
    // Keep the old long fold lines intact, then let shorter, secondary
    // marks appear around gathers. The added marks do not run the full
    // length of the old fold, so nearby strokes rarely form a comb.
    const count=sparse?firstPass:keptCreases
    for(let k=0;k<count;k++){
      const family=k%4,along=family===1,across=family===0
      const left=random()<.5
      // Handling is more frequent near an end or just inside the binding.
      // Neither the folds nor their bends repeat along a straight line.
      const end=.5*random()**(across?1.6:1.13)
      const x=mmW*(left?end:1-end)
      const centre=mmH*(random()<.5?.314:.672)
      const y=along&&random()<.55?centre+42*Math.sin(x*.008)+67*(random()-.5):mmH*random()
      const angle=axis[family]+(random()-.5)*.32
      const radius=14+15*random()**1.4,length=45+109*random()**1.42
      const strength=(random()<.5?-1:1)*(.36+.44*random())
      const turn=(random()-.5)*1.29
      const handled=k>=firstPass
      flank(x*px,y*px,family,angle,radius*(handled?.81:1),length*(handled?.79:1),turn,strength)
    }
    return {sample,w,h,count}
  }
  // Thin shoulders sometimes branch from a longer line. Their position,
  // direction and relative depth stay with the same patch of the cloth.
  for(let k=0;k<originalCreases;k++){
    const family=k%4,angle=axis[family]+(random()-.5)*.46
    const x=random()*w,y=random()*h,bow=(random()-.5)*1.44
    const r=9+15.5*random()**1.45,len=27+random()**1.25*97
    const strength=(random()<.5?1:-1)*(.32+.6*random())
    flank(x,y,family,angle,r,len,bow,strength)
    if(random()<.44){
      const d=(random()<.5?-1:1)*r*(.79+.48*random())*px
      const t=(random()-.5)*len*px
      const u=x+d*Math.cos(angle)-t*Math.sin(angle)
      const v=y+d*Math.sin(angle)+t*Math.cos(angle)
      flank(u,v,family,angle+(random()-.5)*.36,r*.72,len*.71,bow*.52,strength*.58)
    }
  }
  return {sample,w,h,count:originalCreases}
}

// Share one texture binding with the original full-length dye variation.
// Keep a gutter around its clamped edges, including the minified levels.
function packCreases(original,pressed,sparse){
  const {width,height,data}=original.image
  const {sample}=creaseField(pressed,sparse)
  const top=24,bottom=height+3*top,H=bottom+h+top
  const out=new Uint8Array(w*H*4)
  for(let y=0;y<height+top*2;y++){
    const offset=Math.min(height-1,Math.max(0,y-top))*width*4
    const k=y*w*4
    out.set(data.subarray(offset,offset+4*width),k)
    for(let i=width;i<width+top;i++)for(let j=0;j<4;j++)out[k+4*i+j]=out[k+4*width-4+j]
  }
  const field=out.subarray(bottom*w*4)
  for(let i=0;i<sample.length;i++)field[i]=128+Math.round(127*sample[i]/Math.sqrt(1+sample[i]*sample[i]))
  for(let y=0;y<top;y++){
    out.copyWithin((bottom-y-1)*4*w,bottom*4*w,(bottom+1)*4*w)
    out.copyWithin((bottom+h+y)*4*w,(bottom+h-1)*4*w,(bottom+h)*4*w)
  }
  const map=filtered(out,w,H)
  map.name='Shawl · dye and four directions of small creases'
  return map
}
export function creasedVariation(original,pressed=false,sparse=false,image){
  const {width=shawlWidth,height=shawlHeight}=original?.image??{}
  const build=()=>packCreases(original??=shawlMap(),pressed,sparse)
  const map=image?image('crease',build,2*Number(pressed)+Number(sparse)):build()
  original?.dispose()
  const top=24,bottom=height+3*top,H=map.image.height
  const dataMap=texture(map)
  return {
    map,
    patch:st=>dataMap.sample(st.mul(vec2(width/w,height/H)).add(vec2(0,top/H))),
    tilt(st,edgeMM,side){
      const at=st.mul(vec2(1,h/H)).add(vec2(0,bottom/H))
      const relief=dataMap.sample(at).sub(128/255).mul(255/127)
      const slack=attribute('slack','vec4').saturate()
      const b=relief.mul(slack)
      const s=b.xy.add(vec2(b.z.add(b.w),b.z.sub(b.w)).mul(Math.SQRT1_2))
      const taper=smoothstep(1.8,13,edgeMM)
      // Softer shoulders and a lower ceiling where several strains meet.
      const bend=dot(s,s).mul(pressed?.83:2.4).add(1).inverseSqrt()
      return s.mul(side).mul(taper).mul(pressed?.343:.168).mul(bend)
    }
  }
}
