import assert from 'node:assert/strict'
import { Mesh, PlaneGeometry, Vector2, Vector3 } from 'three/webgpu'
import { Brush } from '../src/brush.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

// Cross a flat section of the weave in half a second, then leave it alone.
// The normal points towards the viewer, so a dip and its folds have opposite signs.
function profile(nx,ny,hz,side=1){
  const object=new Mesh(new PlaneGeometry(LENGTH,WIDTH,nx,ny).scale(1,-1,1))
  const p=object.geometry.attributes.position.array, rest=p.slice()
  const brush=new Brush(nx,ny), dt=1/hz
  const face={normal:new Vector3(0,0,1)},normal=new Vector3(0,0,side)
  const label=`${nx}×${ny} at ${hz} Hz, side ${side}`
  const depths=[]
  let left=0,right=0
  for(let frame=1-hz/2;frame<=2*hz;frame++){
    const x=Math.min(0,1.2*frame/hz)
    if(frame<=0){
      const uv=new Vector2(.5+x/LENGTH,.5)
      brush.stroke({object,uv,normal,face},1.2*dt,0,false,dt)
    }
    p.set(rest)
    brush.apply(dt,p)
    let depth=0, column=0
    for(let k=0;k<p.length;k+=3){
      if(p[k]===rest[k] && p[k+1]===rest[k+1] && p[k+2]===0)continue
      const u=rest[k], v=rest[k+1]
      assert(Math.hypot(Math.max(-.6-u,0,u-x),v)<.311,`${label} moved cloth beyond the stroke`)
      assert(Math.abs(brush.height[k/3]-p[k+2])<1e-6,'The shader must follow the constrained dip')
      if(v===0 && -side*p[k+2]>depth){
        depth=-side*p[k+2]
        column=k/3%(nx+1)
      }
    }
    if(frame===0){
      for(let j=0;j<=ny;j++){
        const h=side*p[3*(j*(nx+1)+column)+2]
        if(j<ny/2)left=Math.max(left,h)
        if(j>ny/2)right=Math.max(right,h)
      }
    }
    if(frame===0 || frame===hz/10 || frame===3*hz/10)depths.push(depth)
  }
  const [dip,early,late]=depths
  for(const crest of [left,right])assert(crest>.12*dip && crest<.7*dip,`${label} expected two gentle raised folds`)
  assert(dip>.007 && dip<.018,`${label} hover should leave a shallow, visible dip`)
  assert(dip>early && early>late && late>.025*dip && late<.22*dip,`${label} expected gradual recovery, saw ${depths}`)
  assert.deepEqual(p,rest,`${label} left a permanent displacement`)
  assert(brush.height.every(h=>h===0),`${label} left a shadow after recovery`)
  assert(!brush.active,`${label} was still active after two seconds`)
  return dip
}

for(const [nx,ny] of [[144,72],[216,104]]){
  const dips=[30,60,120].map(hz=>profile(nx,ny,hz))
  assert(Math.abs(dips[1]-profile(nx,ny,60,-1))<1e-6,'Unequal pressure on the reverse')
  assert(Math.max(...dips)<1.25*Math.min(...dips),`Hover pressure varied with frame rate (${dips})`)
}
console.log('Local dip, raised fold and gradual recovery passed at 30, 60 and 120 Hz.')
