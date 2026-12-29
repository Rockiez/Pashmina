import {updraftSpeed} from '../src/wind-profile.js'
import {track,centreX,centreY} from './travel.mjs'
import {pixelsPerUnit} from './air-poses.mjs'

// The reference supplies the outline, but two folds inside it can receive
// very different loads. Sample the relative air velocity on the provisional
// moving sheet. Use a pressure normal to the cloth with a small amount of
// viscous drag. Values are scaled to the compliance of the guide solver.
export function updraft(cloth,positions){
  const frames=+cloth.frames,cols=+cloth.cols,rows=+cloth.rows
  const stride=(cols+1)*3,size=stride*(rows+1),fps=frames/15
  const target=new Float32Array(cloth.memory.buffer,cloth.target(),positions.length)
  const load=new Float32Array(positions.length)
  const {sin,cos,exp,hypot}=Math
  const origin=Array.from({length:frames},(_,k)=>{
    let x=0,y=0,mass=0
    for(let j=-16;j<=16;j++){
      const a=track[(Math.round(k*450/frames)+450+j)%450]
      const w=exp(-j*j/54)
      x+=w*((a.left+a.right)*.5-centreX)
      y+=w*(centreY-(a.top+a.bottom)*.5)
      mass+=w
    }
    return [x/(mass*pixelsPerUnit),y/(mass*pixelsPerUnit)]
  })
  for(let k=0;k<frames;k++){
    const phase=2*Math.PI*k/frames
    const [mx,my]=origin[k],before=(k+frames-1)%frames,after=(k+1)%frames
    const du=origin[after][0]-origin[before][0]
    const dv=origin[after][1]-origin[before][1]
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      const index=j*stride+3*i,p=k*size+index
      const l=i>0?p-3:p,r=i<cols?p+3:p,t=j<rows?p+stride:p,b=j>0?p-stride:p
      const ux=positions[r]-positions[l],uy=positions[r+1]-positions[l+1],uz=positions[r+2]-positions[l+2]
      const vx=positions[t]-positions[b],vy=positions[t+1]-positions[b+1],vz=positions[t+2]-positions[b+2]
      let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx
      const inv=1/(hypot(nx,ny,nz)+1e-8)
      nx*=inv;ny*=inv;nz*=inv
      const x=positions[p]+mx,y=positions[p+1]+my,z=positions[p+2]
      // Broad moving core, with two finer currents convected upwards at
      // different speeds. Pressure reaches the hem and crest at distinct times.
      const a=3*phase-.47*y+.32*z
      const c=7*phase-1.06*y-.58*x+.41*z+.64*cos(phase-.8*z)
      const d=11*phase-1.92*y+.92*x+.6*z+.28*sin(4*phase+.6*x)
      const cx=x-.74*sin(a)-.22*sin(c),cz=z-.94*cos(a-.6)-.4*sin(phase)
      const core=exp(-.38*cx*cx-.20*cz*cz)
      const I=before*size+index,J=after*size+index
      const sx=(positions[J]-positions[I]+du)*fps*.5,sy=(positions[J+1]-positions[I+1]+dv)*fps*.5
      const sz=(positions[J+2]-positions[I+2])*fps*.5
      // A rising front reaches the low, exposed hem first. Change the
      // air velocity before subtracting cloth velocity and integrating
      // pressure. The lee side and the sheltered folds receive less lift.
      const wind=updraftSpeed(k/fps-.126*y+.052*z)
      const swirl=.74+.26*wind
      const wx=swirl*(.75*cos(a)+.71*cos(c)-.38*sin(d)-.37*core*cz)-sx
      const wy=1.04+(wind-1)*.75+core*wind*(2.9-.17*y+.67*sin(c))+.54*cos(d)+.41*sin(a)-sy
      const wz=swirl*(.85*sin(a)+.48*sin(c+.6)+.46*cos(d)+.43*core*cx)-sz
      const vn=wx*nx+wy*ny+wz*nz
      const pressure=vn*Math.abs(vn)/(5+vn*vn)
      // The edges are free. Drag carries a slightly longer memory there.
      const hem=(2*i/cols-1)**6,lip=(2*j/rows-1)**6
      const strength=.34+.35*hem+.16*lip
      const drag=.058/(1+.11*hypot(wx,wy,wz))
      load[p]=strength*(pressure*nx+drag*wx)
      load[p+1]=strength*(pressure*ny+drag*wy)
      load[p+2]=strength*(pressure*nz+drag*wz)
    }
  }
  // A causal, critically damped response. Continue through the seam with
  // the pressure from the end of the previous period. Do not restart.
  for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
    const tau=.084+.056*(2*i/cols-1)**4+.015*(2*j/rows-1)**4
    const weights=Array.from({length:15},(_,k)=>(k+.5)*exp(-(k+.5)/(fps*tau)))
    const sum=weights.reduce((a,b)=>a+b,0)
    for(let k=0;k<frames;k++){
      const off=j*stride+i*3
      for(let axis=0;axis<3;axis++){
        let v=0
        for(let h=0;h<weights.length;h++)
          v+=weights[h]*load[((k+frames-h)%frames)*size+off+axis]
        target[k*size+off+axis]+=v/sum
      }
    }
  }
}
