// Decompose the motion of a changing surface into angular velocity about
// its centre and the folds moving relative to it. Only the first component
// has the inertia of the whole shawl. Preserve the independent edge motion.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a]
function angularVelocity(p,before,after){
  let xx=0, yy=0, zz=0, xy=0, yz=0, zx=0, a=0, b=0, c=0
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2]
    const u=(after[i]-before[i])*.5,v=(after[i+1]-before[i+1])*.5,w=(after[i+2]-before[i+2])*.5
    xx+=x*x; yy+=y*y; zz+=z*z; xy+=x*y; yz+=y*z; zx+=z*x
    a+=y*w-z*v; b+=z*u-x*w; c+=x*v-y*u
  }
  const I=[[yy+zz,-xy,-zx],[-xy,xx+zz,-yz],[-zx,-yz,xx+yy]]
  const det=dot(I[0],cross(I[1],I[2]))
  return I.map((_,j)=>dot([a,b,c],cross(I[(j+1)%3],I[(j+2)%3]))/det)
}

export function softenTurns(frames,seconds){
  const n=frames.length, sigma=seconds*n/15
  const velocity=frames.map((p,k)=>angularVelocity(p,frames[(k+n-1)%n],frames[(k+1)%n]))
  // Integrate on either side of the pose with a periodic, symmetric kernel.
  // This reduces a sudden reversal without shifting the phase of the loop.
  for(let k=0;k<n;k++){
    const p=frames[k], turn=[0,0,0], integral=[0,0,0]
    let mass=1
    for(let j=1;j<sigma*3.5;j++){
      const q=Math.exp(-.5*(j/sigma)**2)
      const a=velocity[(k+j)%n],b=velocity[(k+j-1)%n]
      const c=velocity[(k+n-j)%n],d=velocity[(k+n-j+1)%n]
      mass+=2*q
      for(let axis=0;axis<3;axis++){
        integral[axis]+=.5*(a[axis]+b[axis]-c[axis]-d[axis])
        turn[axis]+=q*integral[axis]
      }
    }
    const magnitude=Math.hypot(...turn)
    if(magnitude<1e-8)continue
    const [i,j,h]=turn.map(t=>t/magnitude)
    const cos=Math.cos(magnitude/mass),sin=Math.sin(magnitude/mass)
    for(let a=0;a<p.length;a+=3){
      const x=p[a],y=p[a+1],z=p[a+2],m=(1-cos)*(i*x+j*y+h*z)
      const u=x*cos+i*m+sin*(j*z-h*y),v=y*cos+j*m+sin*(h*x-i*z),w=z*cos+h*m+sin*(i*y-j*x)
      if(Math.max(Math.abs(u),Math.abs(v),Math.abs(w))>32767)throw Error('Turn exceeds packed pose range')
      p[a]=Math.round(u);p[a+1]=Math.round(v);p[a+2]=Math.round(w)
    }
  }
}
