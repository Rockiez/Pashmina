import { SOURCE_SECONDS } from './timing.js'

// Uniform periodic cubic B-spline on sign-consistent quaternion components.
// Only the rotation is eased. The centre and the projection scale are
// recomputed from the actual cloth on this frame, with no temporal feedback.
export function sampleGuide(keys,time,out){
  const n=keys.length/4,frame=time*n/SOURCE_SECONDS
  const j=Math.floor(frame),u=frame-j,v=1-u,c=(j%n)*4
  let x=0,y=0,z=0,w=0
  for(let i=-1;i<=2;i++){
    const p=((j+i+n)%n)*4
    const weight=i===-1?v**3:i===0?4-6*u*u+3*u**3:i===1?4-6*v*v+3*v**3:u**3
    const dot=keys[p]*keys[c]+keys[p+1]*keys[c+1]+keys[p+2]*keys[c+2]+keys[p+3]*keys[c+3]
    const s=dot>=0?weight:-weight
    x+=s*keys[p];y+=s*keys[p+1];z+=s*keys[p+2];w+=s*keys[p+3]
  }
  return out.set(x,y,z,w).normalize()
}
