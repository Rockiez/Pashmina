// Keep the 900 authored poses addressable even when the wind changes pace.
// Only fabric and optics share this clock. Touch always runs in real time.
import { SOURCE_SECONDS } from '../materials/cashmere/air-period.js'
export { SOURCE_SECONDS }
export const LOOP_SECONDS=30

// Time spent per source second. The lift arrives in two impulses, the
// head catches the air and the train keeps moving through the high point.
// Integrate a positive, C1 rate instead of easing poses to a stop.
const pace=[
  [0,1],[.98,.84],[2.32,.93],[3.42,1.02],[4.04,.82],[4.54,1.04],
  [5.55,.675],[6.33,.745],[6.95,.93],[7.12,.99],[7.82,1.86],
  [8.68,1.11],[9.17,1.03],[10.23,1.4],[11.13,1],[11.93,.845],
  [12.87,.795],[13.5,.95],[14.53,1],[SOURCE_SECONDS,1]
]
let total=0
const spans=pace.slice(1).map(([end,next],i)=>{
  const [start,weight]=pace[i]
  const length=end-start,offset=total
  total+=length*(weight+next)/2
  return {start,end,length,weight,delta:next-weight,offset,until:total}
})
const duration=(s,u)=>s.offset+s.length*(s.weight*u+s.delta*u*u*u*(1-.5*u))

export function presentationTime(pose){
  const s=spans.find(s=>pose<=s.end)
  return duration(s,(pose-s.start)/s.length)/total*LOOP_SECONDS
}

// Speed relative to the mean. Use this to keep changes of shot from
// overtaking the drape while the tips are suspended.
export function motionRate(pose){
  const s=spans.find(s=>pose<=s.end)
  const u=(pose-s.start)/s.length
  return (total/SOURCE_SECONDS)/(s.weight+s.delta*u*u*(3-2*u))
}

export function poseAtTime(seconds){
  const t=seconds%LOOP_SECONDS
  const goal=(t<0?t+LOOP_SECONDS:t)/LOOP_SECONDS*total
  const s=spans.find(s=>goal<=s.until)
  let lo=0,hi=1
  for(let i=0;i<48;i++){
    const u=(lo+hi)/2
    if(duration(s,u)<goal)lo=u
    else hi=u
  }
  return s.start+s.length*lo
}

export function advancePose(time,elapsed){
  return elapsed===0?time:poseAtTime(presentationTime(time)+elapsed)
}

// Crossfade the geometry and the lens together, starting and landing at
// rest. A second click starts from the current pose, even mid-transition.
export class ShotBlend {
  constructor(shot){
    this.flight=Number(shot===1)
    this.detail=Number(shot===2)
    this.shot=shot
    this.progress=1
  }
  get moving(){return this.progress<1}
  to(shot){
    if(shot===this.shot)return
    this.shot=shot
    this.fromFlight=this.flight
    this.fromDetail=this.detail
    this.progress=0
  }
  advance(dt,rate=1){
    if(!this.moving)return
    const t=this.progress=Math.min(1,this.progress+dt*Math.min(1,rate)/2.4)
    const w=t*t*(3-2*t)
    this.flight=(1-w)*this.fromFlight+w*Number(this.shot===1)
    this.detail=(1-w)*this.fromDetail+w*Number(this.shot===2)
  }
}
