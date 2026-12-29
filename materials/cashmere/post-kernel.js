// These kernels are built once per camera or light. Their sampling
// footprints are also used by the numerical checks in tests/post-cost.mjs.
export function focusKernel(mobile){
  const n=mobile?6:7,reach=2.65
  const weights=Array.from({length:n},(_,i)=>Math.exp(-.5*(reach*(i+1)/n)**2))
  const norm=weights.reduce((sum,w)=>sum+2*w,1)
  const moment=weights.reduce((sum,w,i)=>sum+w*(i+1)/n,0)
  return {n,reach,weights,norm,moment}
}

export function shadowKernel(mobile){
  const count=mobile?21:24
  const disk=Array.from({length:count},(_,i)=>{
    const angle=i*2.39996323,r=Math.sqrt((i+.18)/count)
    return [Math.cos(angle)*r,Math.sin(angle)*r]
  })
  return {size:mobile?640:896,span:10,disk,minRadius:.070,growth:.048,
    frontLod:1.28,foldLod:1.35,airMip:4,foldMip:5}
}
