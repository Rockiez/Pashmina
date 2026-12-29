// A cubic through exactly four authored controls. Extrapolate each end
// linearly, with virtual endpoints P[-1]=-P[1] and P[4]=2P[3]-P[2].
// The attached root P[0] is always zero in the yarn's coordinate frame.
// Store the three non-zero basis weights once for all instances.
export function weights(t){
  const knot=Math.min(2,Math.floor(t*3)),f=3*t-knot
  const w=new Float64Array(6)
  w[knot]=-.5*f*(1-f)**2
  w[knot+1]=1-2.5*f*f+1.5*f*f*f
  w[knot+2]=.5*f+2*f*f-1.5*f*f*f
  w[knot+3]=-.5*f*f*(1-f)
  return [w[2]-w[0],w[3]-w[5],w[4]+2*w[5]]
}
