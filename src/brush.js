import { Vector3 } from 'three/webgpu'
import { NapTrace } from './nap-trace.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

// Integral of a critically damped impulse from time t to infinity.
const remaining=(t,tau)=>(1+t/tau)*Math.exp(-t/tau)
const minHeight=1e-7

// Contact travels with the weave. Only a moving finger supplies pressure.
export class Brush {
  constructor(nx,ny) {
    this.nx=nx
    this.ny=ny
    this.trace=new NapTrace()
    this.marks=[]
    this.height=new Float32Array((nx+1)*(ny+1))
    this.rest=new Float32Array(this.height.length*3)
    this.points=new Int32Array(this.height.length)
    this.origin=new Vector3()
    this.tangent=new Vector3()
    this.hand=new Vector3()
  }
  get active(){return this.trace.active || this.marks.length>0}

  stroke(hit,dx,dy,pressed,dt) {
    const d=Math.hypot(dx,dy)
    if(!d || dt<=0)return
    const {normal,face,uv,object}=hit
    if(object){
      // At first contact, and after crossing onto another fold, there is
      // no previous material point. Project the finger onto the two yarns
      // under it. A grazing pass barely disturbs a yarn seen edge-on.
      const {origin,tangent,hand,nx,ny}=this
      const p=object.geometry.attributes.position
      const i=Math.min(nx-1,Math.floor(uv.x*nx)),j=Math.min(ny-1,Math.floor(uv.y*ny))
      const k=j*(nx+1)+i
      origin.fromBufferAttribute(p,k)
      hand.set(dx,dy,0)
      const along=end=>tangent.fromBufferAttribute(p,end).sub(origin).normalize()
        .applyQuaternion(object.quaternion).dot(hand)
      dx=along(k+1)
      dy=along(k+nx+1)
    }
    const back=hit.back??(face.normal.dot(normal)<0)
    const dir=this.trace.stroke(uv,dx,dy,pressed,back)
    if(!dir)return
    // A grazing stroke combs the nap but carries less normal pressure.
    const facing=object?this.tangent.copy(normal).applyQuaternion(object.quaternion).z:1
    const depth=(.55+.45*facing*facing)*(pressed ? .021 : .0175)*d/Math.hypot(d,dt*.36)
    this.marks.push({x:uv.x*this.nx,y:uv.y*this.ny,u:dir.u,v:dir.v,
      depth:back?-depth:depth,age:0,weight:dt})
  }

  // The finger depresses a small valley. The excess fabric on its two
  // sides rises a little later. Both soften gradually in the trailing wake.
  apply(dt,positions) {
    this.trace.step(dt)
    if(!this.marks.length)return
    const {nx,ny,height,rest}=this
    const du=LENGTH/nx,dv=WIDTH/ny
    height.fill(0)
    let n=0
    for(const mark of this.marks){
      mark.age+=dt
      const t=mark.age
      if(t>=1)continue
      const from=Math.max(0,t-mark.weight)
      const impulse=tau=>remaining(from,tau)-remaining(t,tau)
      const tail=impulse(.12)
      const dip=.65*impulse(.035)+.35*tail
      const lift=.58*impulse(.046)+.42*tail
      const gain=mark.depth*Math.min(1,(1-t)/.24)
      const start=Math.max(0,Math.ceil(mark.x-.29/du))
      const end=Math.min(nx,mark.x+.29/du)
      for(let j=Math.max(0,Math.ceil(mark.y-.29/dv));j<=Math.min(ny,mark.y+.29/dv);j++){
        const y=(j-mark.y)*dv
        for(let i=start;i<=end;i++){
          const x=(i-mark.x)*du
          const a=(x*mark.u+y*mark.v)/.29, b=(y*mark.u-x*mark.v)/.25
          const w=1-a*a-b*b
          if(w<=0)continue
          const shoulders=7.8*b*b+1.55*a*a
          height[i+j*(nx+1)]+=gain*w*w*w*(lift*shoulders-dip)
        }
      }
      this.marks[n++]=mark
    }
    this.marks.length=n
    if(!n)return
    // Recover along each yarn intersection's *present* normal, even when
    // the shawl turns over while the impression is fading.
    rest.set(positions)
    const stride=(nx+1)*3
    const a=this.origin,b=this.tangent,c=this.hand
    let count=0
    for(let k=0;k<height.length;k++){
      const h=height[k]
      if(Math.abs(h)<minHeight)continue
      const x=k%(nx+1),p=3*k
      this.points[count++]=p
      a.fromArray(rest,x<nx?p+3:p).sub(c.fromArray(rest,x?p-3:p))
      b.fromArray(rest,p<rest.length-stride?p+stride:p).sub(c.fromArray(rest,p>=stride?p-stride:p))
      a.cross(b).setLength(h)
      positions[p]+=a.x
      positions[p+1]+=a.y
      positions[p+2]+=a.z
    }
    this.relax(positions,count)
    // The pile and the shallow contact shadow follow the displacement
    // that survived the length constraints, including at a taut hem.
    for(let i=0;i<count;i++){
      const p=this.points[i],x=p%stride
      a.fromArray(rest,x<nx*3?p+3:p).sub(c.fromArray(rest,x?p-3:p))
      b.fromArray(rest,p<rest.length-stride?p+stride:p).sub(c.fromArray(rest,p>=stride?p-stride:p))
      a.cross(b).normalize()
      height[p/3]=a.dot(b.fromArray(positions,p).sub(c.fromArray(rest,p)))
    }
  }

  // Share length corrections between both ends of each yarn. Where a
  // yarn leaves the brush patch its far end stays on the original drape.
  relax(p,count){
    const {rest,points,nx,height}=this
    const row=(nx+1)*3
    function pull(i,j,stiffness){
      const free=Math.abs(height[j/3])>=minHeight
      if(free && j<i)return // each internal edge once per pass
      const u=rest[j]-rest[i],v=rest[j+1]-rest[i+1],w=rest[j+2]-rest[i+2]
      const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2]
      const f=(free ? .5 : 1)*stiffness*(1-Math.sqrt((u*u+v*v+w*w)/(x*x+y*y+z*z+1e-18)))
      p[i]+=f*x
      p[i+1]+=f*y
      p[i+2]+=f*z
      if(free){
        p[j]-=f*x
        p[j+1]-=f*y
        p[j+2]-=f*z
      }
    }
    for(let pass=0;pass<8;pass++){
      for(let a=0;a<count;a++){
        const i=points[pass%2?count-1-a:a]
        const x=i%row
        for(let k=-1;k<=1;k+=2){
          if(x+k*3>=0 && x+k*3<row)pull(i,i+k*3,1)
          const j=i+k*row
          if(j<0 || j>=p.length)continue
          if(x>0)pull(i,j-3,.2)
          if(x<row-3)pull(i,j+3,.2)
          pull(i,j,1)
        }
      }
    }

    // A hem can be taut even before contact. Ease the impression as a
    // whole when it runs out of slack, preserving both raised shoulders.
    const du=LENGTH/nx,dv=WIDTH/this.ny
    const a=this.origin,b=this.tangent,c=this.hand
    const shear=.16*du*dv // dot product at just over 9° of shear at rest
    let scale=1
    function tension(i,j,v,d){
      const x=rest[j]-rest[i],y=rest[j+1]-rest[i+1],z=rest[j+2]-rest[i+2]
      const r2=x*x+y*y+z*z,l2=v.lengthSq()
      const max=d*1.029,min=d*.971
      if(l2>max*max && r2<max*max){
        const r=Math.sqrt(r2)
        scale=Math.min(scale,(max-r)/(Math.sqrt(l2)-r))
      }
      // A turning yarn can get shorter midway through the blend. Solve
      // |rest + scale*(v-rest)|² = min² for the first crossing.
      const approach=r2-x*v.x-y*v.y-z*v.z
      if(approach<=0)return
      const travel=l2-r2+2*approach,slack=r2-min*min
      const disc=approach*approach-travel*slack
      if(disc>0 && slack>0)scale=Math.min(scale,slack/(approach+Math.sqrt(disc)))
    }
    for(let n=0;n<count;n++){
      const i=points[n],x=i%row
      for(let d=-1;d<=1;d+=2){
        const j=x+d*3>=0 && x+d*3<row?i+d*3:i
        const k=i+d*row>=0 && i+d*row<p.length?i+d*row:i
        c.fromArray(p,i)
        a.fromArray(p,j).sub(c)
        b.fromArray(p,k).sub(c)
        if(i!==j)tension(i,j,a,du)
        if(i!==k)tension(i,k,b,dv)
        const skew=a.dot(b)
        if(Math.abs(skew)>shear){
          c.fromArray(rest,i)
          const before=a.fromArray(rest,j).sub(c).dot(b.fromArray(rest,k).sub(c))
          const sign=Math.sign(skew)
          if(sign*before<shear)scale=Math.min(scale,(sign*shear-before)/(skew-before))
        }
      }
    }
    if(scale<1)for(let n=0;n<count;n++){
      const i=points[n]
      a.fromArray(rest,i).lerp(b.fromArray(p,i),scale).toArray(p,i)
    }
  }
}
