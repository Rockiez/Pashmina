import { flutes } from './flutes'
import { wrinkles } from './wrinkles'
import { stored, lift, breeze } from './poses'
import { relax, subdivide, center, align, warp } from './threads'

import { widths } from './tensions'
import { WIDTH } from './dimensions'
import { cols, rows, frames } from './pattern'
const guide=new StaticArray<f32>((cols+1)*(rows+1)*3)

const half=new StaticArray<f32>((2*cols+1)*(2*rows+1)*3)
// Periodic cubic B-splines carry position, velocity and acceleration across
// every control pose. A fold never brakes to hit a particular keyframe.
@inline
function spline(a:f32,b:f32,c:f32,d:f32,t:f32):f32 {
  return (a+4*b+c+t*(3*(c-a)+t*(3*(a-2*b+c)+t*(3*(b-c)+d-a))))*(1./6.)
}

export function shape(ptr: usize, nx: i32, ny: i32, t: f32, flight: f32, detail: f32): f32 {
  return drape(ptr,nx,ny,t,flight,detail,true)
}

// Paired geometry control for identical time, camera and contact inputs.
export function shapeWithoutWrinkles(ptr: usize, nx: i32, ny: i32, t: f32, flight: f32, detail: f32): f32 {
  return drape(ptr,nx,ny,t,flight,detail,false)
}

function drape(ptr:usize,nx:i32,ny:i32,t:f32,flight:f32,detail:f32,secondary:bool):f32 {

  // A single performance, with each lens lingering on a different turn.
  // Time only travels forwards, and the fringe and lens use that same clock.
  const sec:f32=((t%15)+15)%15
  const phase=sec*2*Mathf.PI/15
  const time=sec+flight*.31*Mathf.sin(phase*2)+detail*.46*Mathf.sin(phase)
  const n=frames, frame=time*f32(frames)/15
  const index=i32(frame),f=frame-f32(index)
  const count=(cols+1)*(rows+1)*3
  const target=changetype<usize>(guide)
  const a=stored+usize((index+n-1)%n*count*2)
  const b=stored+usize(index%n*count*2)
  const c=stored+usize((index+1)%n*count*2)
  const d=stored+usize((index+2)%n*count*2)
  for(let j:usize=0;j<usize(count*2);j+=2){
    const p0=f32(load<i16>(a+j)),p1=f32(load<i16>(b+j)),p2=f32(load<i16>(c+j)),p3=f32(load<i16>(d+j))
    const v=spline(p0,p1,p2,p3,f)
    store<f32>(target+j*2,v/6144)
  }
  const mid=changetype<usize>(half)
  subdivide(target,cols,rows,mid,cols*2,rows*2)
  const wind=spline(air(index-1),air(index),air(index+1),air(index+2),f)
  flutes(mid,time*2*Mathf.PI/15,wind)
  relax(mid,cols*2,rows*2,12)
  if(secondary)wrinkles(mid)
  subdivide(mid,cols*2,rows*2,ptr,nx,ny)
  relax(ptr,nx,ny,3)
  const stride=(nx+1)*12
  for(let pass=0;pass<5;pass++){
    widths(ptr,nx,ny,usize(stride),f32(WIDTH))
    if(pass==0)align(ptr,nx,ny)
    if(pass<4)warp(ptr,nx,ny)
  }
  // The observed slow lift is independent of local deformations. Keep it
  // in world space even as we correct small interpolation errors in the yarns.
  const x=travel(index,f,0), y=travel(index,f,4)
  center(ptr,nx,ny,x,y)
  return time
}

function air(i:i32):f32 {
  return load<f32>(breeze+usize(4*((i+frames)%frames)))
}

function offset(i:i32,axis:usize):f32 {
  // The measured outline contains the motion of individual flapping hems.
  // Only carry its slower component over to the centre of the whole cloth.
  const p=lift+axis
  let v:f32=0
  for(let j=-5;j<=5;j++){
    const k=abs(j)
    const w:f32=k==0?252:k==1?210:k==2?120:k==3?45:k==4?10:1
    v+=w*load<f32>(p+usize(8*((i+frames+j)%frames)))
  }
  return v/1024
}
function travel(i:i32, t:f32, axis:usize):f32 {
  return spline(offset(i-1,axis),offset(i,axis),offset(i+1,axis),offset(i+2,axis),t)
}
