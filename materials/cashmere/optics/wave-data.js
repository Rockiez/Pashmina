import { DataUtils } from 'three/webgpu'
import tile from './wave-tile.json' with { type: 'json' }

// At each level RG = reflection, higher order. BA is the next coarser
// *linear intensity*, upsampled on the same knots. One bilinear read then
// interpolates both levels exactly (before half-float quantization).
export const WAVE_WIDTH=512, WAVE_HEIGHT=256, WAVE_ROW=512, WAVE_LAST=6
export const SEGMENT_MM=.12, FIBRE_MM=.015

export function waveRegion(level){
  const w=WAVE_WIDTH>>level,h=WAVE_HEIGHT>>level
  // Include one periodic texel on the right and bottom of every region.
  return {w,h,x:level?WAVE_WIDTH+1:0,y:WAVE_ROW+(level?WAVE_HEIGHT-2*h+level-1:0)}
}

function decode(source){
  const codes=atob(source.rg)
  if(source.version!==1||source.width!==WAVE_WIDTH||source.height!==WAVE_HEIGHT||
    codes.length!==WAVE_WIDTH*WAVE_HEIGHT*2)throw new Error('Invalid 550 nm ply noise table')
  const values=new Float32Array(codes.length)
  let r=0,g=0
  for(let i=0;i<codes.length;i+=2){
    r+=values[i]=codes.charCodeAt(i)**2
    g+=values[i+1]=codes.charCodeAt(i+1)**2
  }
  if(!(r>0&&g>0))throw new Error('Empty angular intensity field')
  const scaleR=codes.length/(2*r),scaleG=codes.length/(2*g)
  for(let i=0;i<codes.length;i+=2){
    values[i]*=scaleR
    values[i+1]*=scaleG
  }
  return values
}

// Periodic [1,2,1]/4, with the coarse knots on even fine samples. Every
// input contributes exactly 1/4 total weight in 2D, preserving both means.
function coarsen(values,w,h){
  const result=new Float32Array(w*h/2)
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
    const i=y*w/2+x
    for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
      const q=2*(((y+j+h)%h)*w+(x+k+w)%w)
      const weight=(j?1:2)*(k?1:2)/16
      result[i]+=values[q]*weight
      result[i+1]+=values[q+1]*weight
    }
  }
  return result
}

export function writeWaveAtlas(data,width=2048,source=tile){
  if(width<770||data.length<770*width*4)throw new RangeError('Atlas cannot fit ply noise')
  const encode=data instanceof Uint16Array?DataUtils.toHalfFloat:v=>v
  let values=decode(source)
  for(let level=0;level<=WAVE_LAST;level++){
    const {x,y,w,h}=waveRegion(level)
    const coarse=coarsen(values,w,h)
    if(level===WAVE_LAST)coarse.fill(1) // Uniform illumination integrates to the mean.
    for(let v=0;v<=h;v++)for(let u=0;u<=w;u++){
      const i=4*((y+v)*width+x+u)
      const src=2*((v%h)*w+u%w)
      data[i]=encode(values[src])
      data[i+1]=encode(values[src+1])
      const a=(v>>1)%(h/2)*w,b=((v+1)>>1)%(h/2)*w
      const c=(u>>1)%(w/2)*2,d=((u+1)>>1)%(w/2)*2
      for(let j=0;j<2;j++)data[i+j+2]=encode(
        (coarse[a+c+j]+coarse[a+d+j]+coarse[b+c+j]+coarse[b+d+j])*.25)
    }
    values=coarse
  }
}
