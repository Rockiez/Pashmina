// Analog two-stream Monte Carlo: classify each complete photon by the
// boundary it actually crossed or by the collision that absorbed it.
// No evaluation of the LUT or of any analytic R/T or A is used here.
export function uniformSamples(seed=842627){
  let s=seed>>>0
  return ()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return ((s>>>0)+.5)*2**-32}
}
const reversal=.41
export function stratify(k,b,crossed=false){
  return [{a:k*.027,s:b*.072/reversal},
    {a:k*.94,s:b*.882/reversal,crossed},{a:k*.033,s:b*.046/reversal}]
}
const conditional=Array.from({length:32},(_,i)=>Math.pow(.12+.88*(i+.5)/32,-.5))
  .reduce((s,x)=>s+x/32,0)
export function launch(layers,N,seed,side=1){
  const rng=uniformSamples(seed)
  let collided=false
  // Each visit starts just inside its entry surface, in units of the
  // length of the local slab. Forward collisions are explicitly sampled.
  function flight(a,s){
    const ext=a+s
    if(!ext)return 1
    let u=0,d=1
    for(;;){
      u-=d*Math.log(rng())/ext
      if(u<0)return -1
      if(u>1)return 1
      collided=true
      if(rng()*ext<a)return 0
      if(rng()<reversal)d=-d
    }
  }
  function cross(a,s){
    if(rng()<Math.exp(-a-s))return 1
    const m=1+(conditional-1)*(1-Math.exp(-.5*s))
    // Condition on a collision. From hit 2 onward draw from the
    // broader-incidence ensemble until the ray escapes or is absorbed.
    do{
      collided=false
      let result=flight(.5*a,.5*s)
      if(result!==1)return result
      let sign=1
      for(;;){
        result=flight(.5*a*m,.5*s*m)
        if(result!==-1)break
        sign=-sign
      }
      if(collided)return sign*result
    }while(true)
  }
  const ends={R:0,T:0,A:0,C:0}
  for(let i=0;i<N;i++){
    let index=side>0?0:layers.length-1,dir=side,active=false
    while(index>=0&&index<layers.length){
      const {a,s,crossed}=layers[index]
      collided=false
      const d=crossed?cross(a,s):flight(a,s)
      active||=collided
      if(!d){dir=0;break}
      dir*=d
      index+=dir
    }
    if(!dir)ends.A++
    else if(dir!==side)ends.R++
    else{ends.T++;if(!active)ends.C++}
  }
  const outcome={}
  for(const k in ends){
    const p=ends[k]/N,h=1.96
    outcome[k]=p
    // Wilson half-width. Keep the asymmetric endpoints for p near 0 or 1.
    const centre=(p+.5*h*h/N)/(1+h*h/N)
    const radius=h*Math.sqrt(p*(1-p)/N+.25*h*h/(N*N))/(1+h*h/N)
    outcome[k+'95']=[Math.max(0,centre-radius),Math.min(1,centre+radius)]
  }
  return outcome
}
