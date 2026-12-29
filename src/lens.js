import { turn } from './studio.js'
import { HemRig } from './hem-rig.js'
import { SOURCE_SECONDS } from './timing.js'
import { CAMERA_DISTANCE as distance, MM } from '../materials/cashmere/dimensions.js'
import { MathUtils, Vector3 } from 'three/webgpu'

export const WIDE_HEIGHT=8.98
// Begin in shadow, one breath before the leading hem enters the light.
// Offsets are camera cues only. All three shots use the same source phase.
export const OPENINGS=[276/60, 658/60, 409/60]
// The detailed plates focus on the same point along the selvedge. Use
// a normalized length so 144- and 216-cell meshes share the target.
export const DETAILS=[
  {name:'fly',color:2,mode:2,time:7.40,zoom:2.65,inspect:{u:151/216,mm:99,path:'fly'}},
  {name:'edge',color:2,mode:0,time:7.78,zoom:2.65,inspect:{u:67/216,mm:34,path:'edge'}},
  {name:'local',color:0,mode:2,time:3.98,zoom:2.65,inspect:{u:93/216,mm:58,path:'local'}}
]
const { clamp, damp, lerp, smoothstep }=MathUtils

// Commit the exact rest pose on the last frame of a view transition.
// Otherwise brushing a paused frame continues the unfinished interpolation.
export function settle(value,target,rate,dt) {
  const next=damp(value,target,rate,dt)
  return Math.abs(next-target)<.00002?target:next
}

// Each shot has its own prime lens. The dolly moves along Z while the
// camera's lateral translation and orientation are applied inversely to
// the subject. This keeps picking, brushing and the light pass in the same
// coordinate system. The full-body setting retains the reference framing.
export class Lens {
  constructor(camera,cloth,nx,ny,onViewChange) {
    this.camera=camera
    this.cloth=cloth
    this.nx=nx
    this.ny=ny
    this.zoom=this.aim=1
    this.anchor=new Vector3()
    this.point=new Vector3()
    this.hem=new HemRig(nx,ny)
    this.enter=1
    this.optical=this.targetOptical=1
    this.focus=distance
    camera.position.z=distance
    camera.updateMatrixWorld()
    this.onViewChange=onViewChange
    this.onViewChange?.(this.view)
  }
  get moving(){return this.zoom!==this.aim || this.enter!==1 || this.optical!==this.targetOptical}
  track(inspect){
    // A second click during a retreat reverses the dolly in place.
    if(!this.inspect || this.inspect!==inspect){
      this.enter=0
      this.hem.blending=false
      this.optical=this.targetOptical=1
    }
    this.inspect=inspect
    this.to(2.65)
  }
  resize(w,h) {
    const aspect=w/h
    this.screenHeight=h
    this.screenPortrait=this.portrait=smoothstep(1/aspect,.88,1.91)
    this.camera.aspect=aspect
  }
  get view(){return this.aim<.7?'wide':this.aim>1.42?'detail':'close'}
  // Wheel and pinch change the focal length only while following.
  // Mixing back into an ordinary portrait would abandon the chosen yarn.
  magnify(factor){
    if(this.inspect&&!this.leaveStudy){
      const {mm}=this.inspect
      this.targetOptical=clamp(this.targetOptical*factor,mm/180,mm/15)
    }else this.to(this.aim*factor)
  }
  to(value){
    const previous=this.view
    this.aim=clamp(value,.4,2.65)
    if(this.inspect)this.leaveStudy=this.aim<=1
    if(previous!==this.view)this.onViewChange?.(this.view)
  }
  releaseStudy(){
    if(!this.inspect)return
    this.leaveStudy=true
    if(this.aim>1)this.to(1)
  }
  compose(dt,time,roll,calm){
    const {camera,cloth}=this
    this.zoom=settle(this.zoom,this.aim,this.inspect?2.55:5.7,dt)
    if(this.leaveStudy&&this.zoom<=1){
      this.inspect=null
      this.hem.blending=false
      this.enter=1
      this.optical=this.targetOptical=1
    }
    this.optical=settle(this.optical,this.targetOptical,8,dt)
    this.enter=settle(this.enter,1,2.55,dt)
    const study=this.inspect?smoothstep(this.zoom,1,2.65)*smoothstep(this.enter,0,1):0
    this.study=study
    // Keep the selvedge anchored to the same yarn on a phone. Restore
    // portrait composition as the viewer pulls back to the ordinary frame.
    const portrait=this.portrait=this.screenPortrait*(1-study)
    const detail=smoothstep(this.zoom,1,2.45)
    const near=smoothstep(this.zoom,.4,1)
    const phase=time*Math.PI*2/SOURCE_SECONDS
    const pan=Math.sin(phase-.77),lift=Math.cos(phase+.44)
    const hero=1-roll-calm
    turn(cloth.rotation,time,roll,calm,portrait,near)

    const pos=cloth.geometry.attributes.position
    if(study>0)this.hem.aim(pos,this.inspect,time,cloth.quaternion,study)
    const at=(this.ny/2)*(this.nx+1)+this.nx/2
    this.anchor.fromBufferAttribute(pos,at).applyQuaternion(cloth.quaternion)
    const a=this.point
    let cx=0,cy=0,cz=0,n=0
    for(let j=0;j<=this.ny;j+=8)for(let i=0;i<=this.nx;i+=9){
      a.fromBufferAttribute(pos,j*(this.nx+1)+i).applyQuaternion(cloth.quaternion)
      cx+=a.x;cy+=a.y;cz+=a.z;n++
    }
    const follow=.88+.02*portrait
    const approach=1-(1-calm)*(1-detail)
    // Leave headroom before the lift. The camera holds back as the
    // fabric rises, then catches up just as the light reaches the tip.
    const narrow=1-smoothstep(camera.aspect,1.16,1.78)
    const lead=(.5+.5*Math.cos(phase-2.1))**4
    const rising=hero*smoothstep(cy/n,-.61,.65)
    const composeX=(.72-.62*portrait)+.13*pan+.22*hero*(1-portrait)
      +rising*(.115+narrow*(.5-.07*portrait))
    const composeY=-.06-.13*portrait+.095*lift
      -hero*(.292+.894*portrait+(.052+.331*portrait)*lead)
    cloth.position.set(
      near*lerp(composeX-follow*cx/n,-.98*this.anchor.x+.15*(1-detail),approach),
      near*lerp(composeY-follow*cy/n,-.98*this.anchor.y-.04*pan,approach),
      -near*lerp(.95*cz/n,this.anchor.z,approach))
    const track=16.65*hero+8.85*roll+16.55*calm
    const travel=1.22*hero*Math.cos(phase+4)+.68*roll*pan-.38*calm*lift
    camera.position.z=lerp(distance,track+travel,near)
    camera.updateMatrixWorld()
    const wideHeight=Math.max(WIDE_HEIGHT+1.5*roll,(5.46+1.21*roll+2.38*calm)/camera.aspect)
    const height=hero*(3.47+3.295*portrait+.285*narrow*(1-portrait))+roll*(3.84+2.65*portrait)+calm*(2.32+.84*portrait)
    const prime=Math.min(height,(6.22+roll*.68-calm*1.96)/camera.aspect)/track
    const tangent=lerp(wideHeight/distance,prime/Math.max(this.zoom,1),near)
    camera.fov=2*Math.atan(.5*tangent)*180/Math.PI
    camera.updateProjectionMatrix()
    this.magnification=1
    this.aperture=lerp(.14,.36+.095*roll+.39*calm+.27*detail,near)
    this.phase=phase
    this.flight=roll
    this.detail=calm
    this.near=near

    // Meter on projected fabric near a moving third. Lateral swatches
    // just outside the frame cannot pull focus past the front layer.
    const u=(.095-.077*portrait)*(1-detail)+.034*pan
    const v=.058*lift
    let depth=0,weight=0
    for(let j=0;j<=this.ny;j+=4)for(let i=0;i<=this.nx;i+=6){
      a.fromBufferAttribute(pos,j*(this.nx+1)+i).applyQuaternion(cloth.quaternion).add(cloth.position)
      const span=tangent*(camera.position.z-a.z)
      const dx=a.x/(span*camera.aspect)-u,dy=a.y/span-v
      const w=Math.exp(1.94*a.z-32*dx*dx-23*dy*dy)
      weight+=w
      depth+=a.z*w
    }
    this.focus=camera.position.z-depth/weight
    if(study>0)this.followHem(pos,study,tangent)
  }
  // Material-space target, sampled before the brush deforms the surface.
  // Interpolate the optical field logarithmically and ease the projection
  // of the target towards the centre, avoiding a whip-pan at high zoom.
  followHem(pos,amount,tangent){
    const {camera,cloth,inspect}=this
    const target=this.point.copy(this.hem.anchor).applyQuaternion(cloth.quaternion)
    const focus=camera.position.z-cloth.position.z-target.z
    const field=inspect.mm/this.optical
    const finalSpan=field/MM/camera.aspect
    const scale=Math.pow(finalSpan/(tangent*focus),amount)
    const pan=1-(1-amount)*scale
    cloth.position.x=lerp(cloth.position.x,-target.x,pan)
    cloth.position.y=lerp(cloth.position.y,-target.y,pan)
    camera.fov=2*Math.atan(.5*tangent*scale)*180/Math.PI
    camera.updateProjectionMatrix()
    this.focus=lerp(this.focus,focus,amount)
    // As the field narrows, a millimetre of displacement subtends
    // many more pixels. Let the tail fall out of focus before the lip.
    this.magnification=lerp(1,8.9*Math.sqrt(99/field),amount)
    this.aperture=lerp(this.aperture,1.07,amount)
  }
  unitsPerPixel(z=0){
    return 2*(this.camera.position.z-z)*Math.tan(this.camera.fov*Math.PI/360)/this.screenHeight
  }
}
