import assert from 'node:assert/strict'
import {measureSequence,compare} from '../scripts/measure.mjs'
import {track} from '../scripts/travel.mjs'
const sim=await measureSequence(undefined,216,104),scores=compare(sim)
assert.equal(sim.length,450)
assert.equal(new Set(track.map(v=>v.player)).size,450)
assert(track.every((v,i)=>v.index===i&&v.bands.length===7))
for(const [channel,[correlation,error]] of Object.entries({
  height:[.94,5.5],width:[.8,4.2],top:[.95,3.5],bottom:[.95,3.5],y:[.9,5]
})){
  const {corr,mae}=scores[channel]
  console.log(channel,'correlation',corr.toFixed(3),'mean absolute error',mae.toFixed(2))
  assert(corr>correlation&&mae<error,'Check timing or projected size of '+channel)
}
// A height correlation alone would allow postponing the short canopy lift.
function turningPoint(poses,a,b,sign){
  const values=poses.slice(a,b).map(p=>sign*(p.bottom-p.top))
  return values.indexOf(Math.max(...values))+a
}
for(const [a,b,sign] of [[90,150,-1],[142,200,1],[280,370,1]]){
  const original=turningPoint(track,a,b,sign),projected=turningPoint(sim,a,b,sign)
  console.log('Turning point, frame indices',original,projected)
  assert(Math.abs(projected-original)<13,'An opening or gathering is more than 0.4 s off the source')
}
