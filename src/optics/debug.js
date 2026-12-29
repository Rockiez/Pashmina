import { dot, float, mix, smoothstep, vec3 } from 'three/tsl'

export const tone=t=>mix(mix(vec3(.011,.017,.045),vec3(.155,.396,.418),smoothstep(0,.50,t)),
  vec3(1,.78,.411),smoothstep(.50,1,t))
const mean=c=>dot(c,vec3(.2126,.7152,.0722))
export function opticalDebug(key,f,light){
  switch(key){
    case 'coverage':return vec3(f.openFraction)
    case 'thickness':return tone(f.thicknessMM.div(.9))
    case 'yarnDirection':return tone(f.warpWeight)
    case 'crossing':return vec3(f.crossMass)
    case 'phase':{
      const p=f.warp.twistPhase,q=f.weft.twistPhase
      const id=f.warp.yarnId.x.mul(.618033989).fract()
      return vec3(p.sin().mul(.5).add(.5),q.sin().mul(.5).add(.5),id)
    }
    case 'opticalDepth':return tone(mean(light.tau).div(12))
    case 'transmission':return light.T
    case 'reflection':return light.R
    case 'waveNoise':return tone(light.wave.sub(.84).div(.32))
    case 'fibreShare':return tone(light.resolved)
    default:return vec3(0)
  }
}
