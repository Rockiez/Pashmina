import assert from 'node:assert/strict'
import {DataUtils} from 'three/webgpu'
import {COURSES,SAMPLES,yarnHeights} from '../materials/cashmere/yarn-relief.js'
import {pitch,yarnCoordinates} from '../materials/cashmere/optics/yarn-frame.js'
import {opticalAtlas,GAUGE,ATLAS_WIDTH} from '../materials/cashmere/optics/optical-atlas.js'
import {MM,LENGTH,WIDTH} from '../materials/cashmere/dimensions.js'
import {measureLoft,loftMap,THICKNESS} from '../materials/cashmere/loft.js'
const close=(a,b,t=1e-8)=>assert(Math.abs(a-b)<t,[a,b,t].join(' '))
assert.equal(MM,250)
close(LENGTH*MM,2137.5)
close(WIDTH*MM,620)
close(pitch[0]*55.4,25.4)
close(pitch[1]*55.3,25.4)
assert.equal(THICKNESS,.49)
for(const nx of [144,216]){
  const map=loftMap(null,nx===144),loft=measureLoft(map,nx,nx===144?72:104)
  const h=loft.thickness.map(v=>v*MM)
  const mean=h.reduce((a,b)=>a+b)/h.length
  assert(mean>.45&&mean<.65)
  for(const p of [0,.05,.5,.95,1]){
    const length=p*LENGTH*MM
    const coordinate=[length/pitch[0]-.5,(1-p)*WIDTH*MM/pitch[1]]
    const front=yarnCoordinates(coordinate)
    const back=yarnCoordinates(coordinate.map(x=>x+1e-12))
    if(!coordinate.some(q=>Math.abs(Math.round(q+.5)-q-.5)<1e-8))assert.deepEqual(front.id,back.id)
    assert.notEqual(front.warpId,front.weftId)
    for(let i=0;i<2;i++)assert(Math.abs(front.gapOffset[i])<=pitch[i]/2+1e-9)
  }
  console.log(nx,'pitch and thickness mm',pitch,mean,Math.min(...h),Math.max(...h))
  map.dispose()
}
const map=yarnHeights(true),atlas=opticalAtlas()
const tmp=atlas.image.data,k=(x,y)=>((y+1)*ATLAS_WIDTH+1025+x)*4
const value=(x,y,c)=>DataUtils.fromHalfFloat(tmp[k(x,y)+c])
for(let i=0;i<GAUGE;i++)for(let c=0;c<4;c++){
  close(value(-1,i,c),value(GAUGE-1,i,c))
  close(value(GAUGE,i,c),value(0,i,c))
  close(value(i,-1,c),value(i,GAUGE-1,c))
  close(value(i,GAUGE,c),value(i,0,c))
}
assert.equal(SAMPLES*COURSES,GAUGE*2)
let gum=0,mass=0,pore=0,xx=0,yy=0
const smooth=x=>(x=Math.min(1,Math.max(0,x)),x*x*(3-2*x))
for(let y=0;y<GAUGE;y++)for(let x=0;x<GAUGE;x++){
  const u=(x+.5)*COURSES/GAUGE+value(x,y,0),v=(y+.5)*COURSES/GAUGE+value(x,y,1)
  const a=Math.abs(u-Math.round(u)),b=Math.abs(v-Math.round(v))
  const r=value(x,y,2),s=value(x,y,3)
  const cu=smooth((r+.086-b)/.202)*smooth((.5-b)/.076)
  const cv=smooth((s+.085-a)/.201)*smooth((.5-a)/.075)
  const aperture=(1-cu)*(1-cv)
  gum+=aperture
  xx+=(1-2*(s-.0155))*pitch[0]
  yy+=(1-2*(r-.015))*pitch[1]
  mass+=cu*cv
  for(let j=2*y;j<2*y+2;j++)for(let i=2*x;i<2*x+2;i++)pore+=DataUtils.fromHalfFloat(map.image.data[(j*GAUGE*2+i)*4+3])
}
const n=GAUGE*GAUGE
close(pore/(4*n),map.userData.aperture,5e-5)
close(gum/n,map.userData.aperture,5e-4)
assert(xx/n>.05&&xx/n<.15&&yy/n>.05&&yy/n<.15)
assert(mass/n>.5&&mass/n<.7)
console.log('Open mean raw / half / reduced',map.userData.aperture,pore/(4*n),gum/n,'gaps mm',xx/n,yy/n,'both',mass/n)
