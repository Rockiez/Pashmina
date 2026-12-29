import { parallaxPan } from './parallax-pan.js'
import { Euler, Quaternion, Vector3 } from 'three/webgpu'
import { onHem } from './border.js'
import { courses } from './hem-angles.js'
import { sampleGuide } from './guide.js'

// The live mount stays on a single material coordinate, independent of
// the phone/desktop grid. Its angular guide comes from the smoothed moving
// frame of that piece of edge. A curl can overtake the mount, then release.
export class HemRig {
  constructor(nx){
    this.nx=nx
    this.anchor=new Vector3()
    this.temp=new Vector3()
    this.angles=new Euler()
    this.rotation=new Quaternion()
    this.bank=new Quaternion()
    this.relative=new Quaternion()
    this.last=new Quaternion()
    this.blending=false
  }
  aim(pos,inspect,time,base,amount){
    const {anchor,bank,rotation}=this
    onHem(pos,inspect.u*this.nx,this.nx,anchor)
    sampleGuide(courses[inspect.path]||courses.fly,time,rotation)
    parallaxPan(inspect.path||'fly',time,rotation,this.angles,bank)
    if(amount===1){
      this.blending=false
      base.copy(rotation)
    }else{
      // Follow a continuous arc during a manual change of magnification.
      // Picking a new shortest arc each frame can snap at 180 degrees.
      const q=this.relative.copy(base).invert().premultiply(rotation)
      const flip=this.blending?this.last.dot(q)<0:q.w<0
      if(flip)q.set(-q.x,-q.y,-q.z,-q.w)
      this.last.copy(q)
      this.blending=true
      const sine=Math.hypot(q.x,q.y,q.z)
      if(sine>.000001){
        this.temp.set(q.x,q.y,q.z).multiplyScalar(1/sine)
        base.premultiply(bank.setFromAxisAngle(this.temp,amount*2*Math.atan2(sine,q.w)))
      }
    }
    return anchor
  }
}
