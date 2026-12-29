import { Vector3 } from 'three/webgpu'
import { Brush } from '../src/brush.js'

// Sweep across both free ends and the tight turns with a pressed fingertip.
// Resolve contact on each moving surface, as the raycaster does in the viewer.
export function pressurePath(nx,ny,p) {
  const brush=new Brush(nx,ny), stride=3*(nx+1)
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  return (t,dt)=>{
    const u=.5+.498*Math.sin(3.7*t),v=.5+.5*Math.cos(5.9*t)
    const i=Math.min(nx-1,Math.floor(nx*u)),j=Math.min(ny-1,Math.floor(ny*v))
    const k=j*stride+3*i
    a.fromArray(p,k);b.fromArray(p,k+3).sub(a);c.fromArray(p,k+stride).sub(a)
    const normal=b.cross(c).normalize()
    if(normal.z<0)normal.negate()
    const hit={normal,face:{normal},uv:{x:u,y:v}}
    brush.stroke(hit,5*dt*Math.cos(3.7*t),-4*dt*Math.sin(5.9*t),true,dt)
    brush.apply(dt,p)
  }
}
