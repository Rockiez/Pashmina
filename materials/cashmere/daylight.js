import { Vector4 } from 'three/webgpu'
import { dot, float, mix, screenUV, smoothstep, texture, textureSize, uniform, vec2, vec3 } from 'three/tsl'

import { studioWall } from './optics/surround.js'
import { roomReturn } from './optics/bounce.js'

// Convert a soft source's spread to screen units. Keep the light broad
// when we pull out, and let it feather beyond the frame at macro scale.
export function lightFootprint(lens,target) {
  const {camera,cloth}=lens
  const height=2*(camera.position.z-cloth.position.z)*Math.tan(camera.fov*Math.PI/360)
  const radius=Math.min(.175,Math.max(.065,.43/height))
  return target.set(radius/camera.aspect,radius,lens.portrait,lens.near)
}

// A seamless, matte surround. The first fabric depth pass also records
// coverage. Gather its mip levels towards the key to soften the shadow
// and keep its movement registered to the real hem, even while brushing.
export function softDaylight(mask,tint,mobile=false,atelier=false,light=null,layers=null){
  const footprint=uniform(new Vector4())
  const coverage=texture(mask)
  const lod=float(textureSize(coverage).y).mul(footprint.y).mul(.74).max(1).log2()
  const centre=screenUV.sub(footprint.xy.mul(vec2(.91,.67)))
  const sample=uv=>coverage.sample(uv).level(lod).r
  const taps=mobile?6:12
  let penumbra=sample(centre).mul(2)
  for(let i=0;i<taps;i++){
    const a=i*2.39996323
    const r=Math.sqrt((i+.5)/taps)*1.38
    penumbra=penumbra.add(sample(centre.add(footprint.xy.mul(vec2(r*Math.cos(a),r*Math.sin(a))))))
  }
  penumbra=penumbra.div(taps+2)

  // Warm light falls from high on the right, cooler fill returns from
  // the opposite side. Only the cloth casts a shadow on the sweep.
  const x=screenUV.x,y=screenUV.y
  if(atelier){
    const relay=light&&layers!==null?roomReturn(light,mobile,layers):null
    const wall=studioWall(relay)
    const spill=tint.sub(dot(tint,vec3(.2126,.7152,.0722))).mul(.045)
    const fill=uniform(1)
    let radiance
    if(relay){
      const base=wall.light.mul(penumbra.mul(-.135).add(1)).add(spill.mul(penumbra).mul(.42))
      const panel=wall.bounce.panel.mul(wall.light.mul(.57).add(vec3(.279,.249,.218)))
      const wood=wall.bounce.wood.mul(vec3(.238,.146,.081))
      radiance=base.add(panel.add(wood).mul(fill))
    }else{
      radiance=wall.light.mul(penumbra.mul(-.34).add(1)).add(spill.mul(penumbra))
    }
    function update(lens){
      lightFootprint(lens,footprint.value)
      // Each camera setup uses its own flag. Hold its strength fixed
      // across the shot, even when the hem crosses the back window.
      fill.value=(1-.22*(lens.flight??0)-.12*(lens.detail??0))*(1-.728*(lens.study??0))
      wall.update(lens)
    }
    function dispose(){
      relay?.dispose()
      wall.dispose()
    }
    return {radiance,update,render:relay?.render,targets:relay?.targets,dispose}
  }
  const arch=x.sub(.494)
  const shade=smoothstep(-.414,.336,arch.mul(arch).mul(-2.58).sub(y).add(.482))
    .mul(mix(.84,1,footprint.w)).mul(mix(1,.916,footprint.z))
  const ground=mix(vec3(.787,.746,.697),vec3(.043,.054,.079),shade)
  const paper=ground.add(vec3(.131,.092,.051).mul(smoothstep(.18,.88,x)).mul(y.oneMinus()))
  const spill=tint.sub(dot(tint,vec3(.2126,.7152,.0722))).mul(.073)
  const radiance=paper.mul(penumbra.mul(-.35).add(1)).add(spill.mul(penumbra))
  return {radiance,update:lens=>lightFootprint(lens,footprint.value)}
}
