import {readFileSync} from 'node:fs'
import {CAMERA_DISTANCE} from '../materials/cashmere/dimensions.js'
import {pixelsPerUnit as scale} from './air-poses.mjs'

export const centreX=67, centreY=130
// Measurements retain their original times, including the exposure ramp.
// Track both the bounding box and the visible area. The backlit tip is very
// faint near frame 300, so the centroid on its own biases the cloth upwards.
export const track = readFileSync(new URL('../docs/air-fountain.csv',import.meta.url),'utf8')
  .trim().split(/\r?\n/).slice(1).map(line=>{
    const [index,player,left,right,top,bottom,x,y,area,tilt]=line.split(',').map(Number)
    if(Math.abs(index/30+4-player)>.001)throw Error('Bad timestamp on '+index)
    const row=line.split(',')
    const bands=Array.from({length:7},(_,k)=>row[11+k*3]===''?null:{
      x:Number(row[11+k*3]),span:Number(row[12+k*3]),fill:Number(row[13+k*3])
    })
    return {index,player,left,right,top,bottom,x,y,area,tilt,bands}
  })
if(track.length!==450)throw Error('Expected 15 s at 30 frames/s')

export function travel(poses,frames) {
  const stride=poses.length/frames
  const path=[]
  for(let i=0;i<frames;i++){
    const frame=track[Math.round(450*i/frames)]
    const mx=(frame.left+frame.right)*.5, my=(frame.top+frame.bottom)*.5
    let x=(mx-centreX)/scale,y=(centreY-my)/scale
    for(let pass=0;pass<3;pass++){
      let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity
      let cx=0,cy=0
      for(let j=i*stride;j<(i+1)*stride;j+=3) {
        const q=1/(1-poses[j+2]/(CAMERA_DISTANCE*6144))
        const u=(x+poses[j]/6144)*q,v=(y+poses[j+1]/6144)*q
        left=Math.min(left,u);right=Math.max(right,u)
        bottom=Math.min(bottom,v);top=Math.max(top,v)
        cx+=u;cy+=v
      }
      const weight=.71+.22*Math.exp(-(((frame.index-297)/23)**2))
      x+=((mx-centreX)/scale-(left+right)*.5)*weight
         +((frame.x-centreX)/scale-3*cx/stride)*(1-weight)
      y+=((centreY-my)/scale-(top+bottom)*.5)*weight
         +((centreY-frame.y)/scale-3*cy/stride)*(1-weight)
    }
    path.push([x,y])
  }
  // The end of the source is left of its opening. Ease the join in world
  // space so returning to the opening doesn't require a cut or reversal.
  const result=[]
  for(let i=0;i<frames;i++) {
    const d=Math.min(i,frames-i)
    const sigma=1.32+2.2*Math.exp(-d*d/78)
    let w=0,x=0,y=0
    for(let j=-16;j<=16;j++){
      const s=Math.exp(-j*j/(2*sigma*sigma)),p=path[(i+j+frames)%frames]
      x+=p[0]*s;y+=p[1]*s;w+=s
    }
    result.push(x/w,y/w)
  }
  return result
}
