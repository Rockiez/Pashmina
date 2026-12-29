import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping,
} from 'three/webgpu'
import { LENGTH, WIDTH, MM } from './dimensions.js'

import { generator,field,cashmerePixels,size } from './spun-data.js'
export { generator,field,MEAN_COVERAGE } from './spun-data.js'
export const FIBRE_SPAN = .327, NAP_SPAN = .478, DRIFT = .052
export const SLOPE_VARIANCE = .39

export function filtered(data, width, height) {
  const map = new DataTexture(data, width, height)
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

// This small, clamped map spans the entire piece. Stop short of a full
// lattice period so the two hems and cut ends have independent markings.
// RG displaces the fine textures in rest space. B is dye, A is local loft.
export const shawlWidth=512,shawlHeight=Math.round(shawlWidth*WIDTH/LENGTH)
export function shawlMap() {
  const random = generator(170938)
  const w = shawlWidth, h = shawlHeight
  const data = new Uint8Array(w * h * 4)
  const broad = field(random, 16, 8), locks = field(random, 32, 16)
  const wisps = field(random, 64, 32)
  const shift = (x, y) => .73 * broad(x, y) + .19 * locks(x, y) + .08 * wisps(x, y)
  const warp = field(random, 64, 64), weft = field(random, 256, 16)
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + .5) * .83 * size / w, y = (j + .5) * .77 * size / h
      const dx = shift(x, y), dy = shift(x + 391, y + 237)
      const u = x + dx * 8, v = y + dy * 21
      const dye = .51 * warp(u, v) + .31 * weft(u, v) + .18 * wisps(u, v)
      const loft = .65 * locks(u + 80, v) + .35 * wisps(u, v - 113)
      const k = (j * w + i) * 4
      data[k] = Math.round(127.5 * (1 + dx))
      data[k+1] = Math.round(127.5 * (1 + dy))
      data[k+2] = Math.round(127.5 * (1 + dye))
      data[k+3] = Math.round(127.5 * (1 + loft))
    }
  }
  const map=filtered(data,w,h)
  map.name='Full shawl · variation'
  return map
}

export function cashmereTile(data=cashmerePixels()) {
  const tile = filtered(data, size, size)
  tile.name = 'Spun cashmere · normal XY, fibre tone, coverage'
  tile.wrapS = tile.wrapT = RepeatWrapping
  return tile
}

// Micro-bundles are wider than one down fibre, but short enough to
// break up the parallel courses. Splat each tapered lock at a fixed
// physical scale, with sibling hairs following the same combed curve.
function raisedLocks(w,h,comb){
  const out=new Float32Array(w*h)
  if(!comb)return out
  const {data,width,height}=comb.image
  const rnd=generator(35536), px=w/(LENGTH*MM)
  for(let i=0;i<23840;i++){
    const x=rnd()*w,y=rnd()*h
    const k=4*(Math.floor(x*width/w)+Math.floor(y*height/h)*width)
    const angle=(data[k+1]/255-.5)*2.16+(rnd()<.77?Math.PI/2:0)
    const a=Math.cos(angle),b=Math.sin(angle)
    const bent=(rnd()-.5)*1.72
    const polarity=rnd()<.59?1:-1
    const weight=(.21+.67*data[k+2]/255)*polarity
    const n=2+Math.floor(rnd()*6)
    for(let j=0;j<n;j++){
      const span=1.5+6*rnd()**1.46,lean=(rnd()-.5)*.55
      const offset=(rnd()-.5)*2.95,reach=(rnd()-.5)*5
      const shade=weight*(.21+.79*rnd())
      // Sample in millimetres even on the smaller atlas. Integrate
      // subpixel coverage rather than clamping the line to a texel.
      const steps=Math.ceil(span*2)
      for(let m=0;m<steps;m++){
        const t=(m+.5)/steps-.5,along=reach+t*span
        const arc=1-4*t*t,side=offset+lean*t*span+bent*arc
        const u=x+px*(along*a-side*b),v=y+px*(along*b+side*a)
        const ix=Math.floor(u),iy=Math.floor(v)
        if(ix<0||iy<0||ix>=w-1||iy>=h-1)continue
        const index=ix+iy*w,r=u-ix,s=v-iy
        const amp=shade*arc*px*px*span/steps
        out[index]+=amp*(1-r)*(1-s)
        out[index+1]+=amp*r*(1-s)
        out[index+w]+=amp*(1-r)*s
        out[index+w+1]+=amp*r*s
      }
    }
  }
  return out
}

/*
 * The fine normal map is subpixel at a medium camera distance. The relief
 * beneath it is not. Irregular groups of warp and weft form a second,
 * non-tiling fabric across the entire shawl. A course covers a few plies,
 * with slightly unequal spacing and small slubs carried along each yarn.
 * R height, G warp exposure, B roughness moment, A packing fraction.
 * All four channels are linear data. Bilinear and mip filtering should
 * average them together as a pixel comes to cover several crossings.
 */
// Replaying the complete lock splat preserves overlapping contributions in
// their original order. Compare the resulting Float32 values, not a threshold.
// The second moment reads the four adjacent height samples as well.
function changedLocks(w,h,locks,previous){
  const before=raisedLocks(w,h,{image:previous.loft})
  const changed=new Uint8Array(w*h)
  for(let i=0;i<locks.length;i++)if(before[i]!==locks[i]){
    changed[i]=1
    if(i%w!==0)changed[i-1]=1
    if(i%w!==w-1)changed[i+1]=1
    if(i>=w)changed[i-w]=1
    if(i+w<locks.length)changed[i+w]=1
  }
  return changed
}

export function yarnStructure(mobile=false,comb,previous) {
  const w=mobile?2048:3072,h=Math.round(w*WIDTH/LENGTH)
  const locks=raisedLocks(w,h,comb)
  const changed=previous?changedLocks(w,h,locks,previous):null
  const rng=generator(18273653)
  const data=previous?previous.structure.data.slice():new Uint8Array(4*w*h)
  // Aperiodic groups of plies, never a second enlarged weave. The
  // actual 2/2 repeat is evaluated in physical units in the shader.
  const surface=field(rng,2048,512),balance=field(rng,1024,512)
  const lean=field(rng,64,32),meander=field(rng,32,64)
  const along=field(rng,256,512),cross=field(rng,2048,128)
  const tuft=field(rng,512,256),curl=field(rng,128,64)
  const pack=x=>Math.round(255*Math.max(0,Math.min(1,x)))
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    if(changed&&!changed[j*w+i])continue
    const x=(i+.5)*size/w,y=(j+.5)*size/h
    const nap=curl(x,y)
    const u=x+.75*lean(x,y)+.72*nap
    const v=y+3.94*meander(x,y)+1.7*nap
    const warp=along(u,v),weft=cross(u,v)
    const down=tuft(u,v)
    const top=balance(u,v)
    const yarn=warp*(.5+.5*top)+weft*(.5-.5*top)
    const loft=.22*warp+.40*weft+.24*yarn
    const crest=surface(u,v)
    const brush=Math.tanh(locks[j*w+i]*2.3)
    const k=(j*w+i)*4
    data[k]=pack(.50+.344*loft+.102*crest+.157*down+.051*nap+.297*brush)
    data[k+1]=pack(.5+top*.31+.143*(warp-weft))
    data[k+2]=pack(.707+.108*down+.053*loft+.059*nap-.057*crest+.102*brush)
    data[k+3]=pack(.5+.264*loft+.131*yarn+.125*crest+.104*down+.18*brush)
  }
  // Store the second moment so a mip does not discard the roughness
  // of unresolved yarns. The resolved squared slope is removed at draw.
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    if(changed&&!changed[j*w+i])continue
    const k=4*(j*w+i),r=data[k+2]/255
    const dx=(data[i===0?k:k-4]-data[i===w-1?k:k+4])/255
    const dy=(data[j===0?k:k-4*w]-data[j===h-1?k:k+4*w])/255
    data[k+2]=pack(r*r+SLOPE_VARIANCE*(dx*dx+dy*dy))
  }
  const map=filtered(data,w,h)
  map.name='Yarn structure · height, warp, roughness, density'
  return map
}
