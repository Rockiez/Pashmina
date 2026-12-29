// Recover the optical mass of one and two yarn events from both faces
// of the shipped relief. Do not treat two yarns as two full cloth slabs.
import {DataUtils} from 'three/webgpu'
import {yarnHeights,COURSES,RELIEF_MM,SAMPLES} from '../../materials/cashmere/yarn-relief.js'
import {opticalAtlas,ATLAS_WIDTH,GAUGE} from '../../materials/cashmere/optics/optical-atlas.js'
import {THICKNESS} from '../../materials/cashmere/loft.js'
import {writeFileSync} from 'node:fs'
const tex=yarnHeights(true),g=opticalAtlas().image.data,N=GAUGE*GAUGE
const decode=DataUtils.fromHalfFloat
const soft=x=>{const u=Math.min(1,Math.max(0,x));return u*u*(3-2*u)}
let count=0,mean=0,high=0,warp=0,weft=0,inclined=0,conditional=0,hits=0,hi=0,lo=0
for(let j=0;j<GAUGE;j++)for(let i=0;i<GAUGE;i++){
  const k=((j+1)*ATLAS_WIDTH+i+1025)*4
  const a=(i+.5)*COURSES/GAUGE+decode(g[k])
  const b=(j+.5)*COURSES/GAUGE+decode(g[k+1])
  const x=Math.abs(a-Math.round(a)),y=Math.abs(b-Math.round(b))
  const u=soft((decode(g[k+2])+.086-y)/.202)*soft((.5-y)/.076)
  const v=soft((decode(g[k+3])+.085-x)/.201)*soft((.5-x)/.076)
  const both=u*v,hit=u+v-both
  let h=-2*tex.userData.pivot
  for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
    const t=4*((j*2+dy)*SAMPLES*COURSES+i*2+dx)
    h+=.25*(decode(tex.image.data[t])+decode(tex.image.data[t+1]))
  }
  const mass=1+h*RELIEF_MM/THICKNESS
  const q=both/Math.max(1e-6,hit)
  warp+=u;weft+=v;hits+=hit;count+=both
  inclined+=q+.49*(1-q)*soft(q/.649)
  conditional+=q;mean+=mass;high+=mass*q
  if(q>.995)hi++
  if(q<.005)lo++
}
tex.dispose()
const data={version:1,count:N,thickness:THICKNESS,relief:RELIEF_MM,
  warp:warp/N,weft:weft/N,open:1-hits/N,crossMean:conditional/N,grazing:inclined/N,occupiedMean:count/hits,
  singleMass:(mean-high)/(N-conditional)*N/mean,doubleMass:high/conditional*N/mean,
  single:lo/N,both:hi/N}
console.log(data)
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(data,null,2)+'\n')
