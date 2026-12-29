import {LENGTH, WIDTH} from '../materials/cashmere/dimensions.js'

// A point is a view-space landmark on the *same* piece of material across
// poses. Coordinates use the 136 × 200 measuring window, y increasing down.
// They are an interpretation of the folds and occlusion in a single view.
// The final five angles steer the cross section at two hems and three
// interior stations. There is no clock-driven rotation of the whole shawl.
const marks = [
  // time, eight intervals from the initially high end to the tail, bank angles
  [  0,   56,96, 63,103,66,116,76,126,88,132,94,143,93,154,96,165,94,175,     73, 17,  1, 52, 23],
  [ 15,   67,97, 64,107,69,118,80,125,86,135,91,143,96,151,95,164,95,170,    102, 35, 32, 74, -8],
  [ 31,   57,109,71,106,67,117,71,130,82,138,91,145,91,156,93,163,89,172,    125, 72,  7, 62,-34],
  [ 46,   73,94, 58,98, 51,109,55,124,67,135,78,146,84,158,87,166,73,179,     48, 10,-25, 24,-72],
  [ 61,   69,93, 53,98, 49,109,55,125,65,137,74,150,81,163,77,178,63,186,    -25,-38,-18, 68,-12],
  [ 78,   43,102,54,99, 52,114,54,128,65,140,71,155,73,171,66,183,74,176,    -73, 18, 49, 82, 39],
  [ 94,   41,111,49,118,56,128,62,143,66,157,65,173,71,182,71,167,80,155,    -24, 40, 80, 48, 31],
  [109,   40,120,52,129,64,138,66,151,61,166,65,172,73,160,76,145,86,136,     25, 70, 54, -8, 64],
  [123,   46,126,50,141,54,156,65,165,76,155,79,143,71,132,61,132,63,148,     62, 72,  2,-15, 88],
  [132,   44,148,48,137,53,128,65,126,75,128,78,138,73,146,62,151,61,158,    110, 32,-35,-67, 33],
  [140,   40,144,38,131,47,121,58,117,72,118,82,125,81,137,75,143,67,141,    133,-13,-78,-52,-19],
  [149,   40,146,38,133,43,120,54,110,69,106,84,110,89,122,82,137,68,149,    142, 22,-72, 12,-62],
  [164,   39,141,41,126,48,113,60,104,73,97, 88,99, 86,113,74,129,72,149,    115, 48, -1, 43,-17],
  [180,   42,125,45,110,55,94, 68,82, 82,91, 86,108,81,124,79,142,71,159,     87,  6, 49, 92, 42],
  [195,   46,110,53,98, 62,86, 77,84, 75,98, 78,112,88,123,78,130,65,130,     34,-38, -3, 53,  5],
  [210,   48,102,52,90, 62,80, 76,86, 77,99, 69,114,72,121,85,117,92,104,     -2,-74,-30, 38,-44],
  [230,   51,81, 62,78, 73,87, 78,99, 73,113,68,123,74,116,83,117,93,109,    -53,-33, 28, 93, 54],
  [243,   61,74, 73,81, 78,94, 77,105,69,117,63,122,66,112,81,110,95,113,   -104, 43, 77, 51,  5],
  [255,   82,81, 83,93, 72,96, 61,101,54,107,66,116,76,122,86,113,88,108,    -54, 18, 59,-10,-68],
  [265,   91,110,78,99, 69,93, 54,93, 49,104,53,116,63,120,71,126,78,133,     13,-25, 87, 21,-30],
  [279,   96,103,83,96, 72,86, 57,84, 49,96, 51,110,61,120,69,132,74,145,     43,-35, 67, 58, 28],
  [295,  101,90, 86,90, 70,84, 55,81, 49,96, 55,113,63,128,72,145,82,159,      9,-31, 34, 72, 68],
  [308,   95,84, 79,84, 61,80, 49,88, 52,106,61,124,70,141,80,156,91,173,    -40, 19, 81, 54, 15],
  [323,   88,80, 70,82, 51,79, 49,98, 55,116,62,134,70,151,82,167,87,184,    -83,-22, 70, 32,-47],
  [334,   81,79, 64,79, 47,82, 52,100,59,119,64,137,75,152,82,167,66,177,    -40,-76, 29, 58, 15],
  [348,   64,77, 48,79, 52,93, 55,110,61,128,63,145,70,162,74,153,62,139,     16,-67, 73, 12, 47],
  [362,   43,83, 50,96, 53,111,61,125,70,139,68,155,60,160,59,144,74,132,     67, -2, 64,-43, 13],
  [374,   45,92, 51,105,60,115,69,129,70,145,63,160,56,148,57,131,72,120,     88, 53, 44,-21,-18],
  [387,   57,102,47,112,56,125,63,138,60,152,66,162,72,149,64,133,68,117,    106, 31, 80, 46,-45],
  [401,   75,113,65,110,54,117,51,130,52,146,61,161,70,169,71,154,68,139,     75,  5, 61, 91, 31],
  [415,   74,99, 64,103,54,112,52,128,56,142,61,155,67,170,65,180,61,164,      7,-24, 22, 73, 87],
  [429,   68,97, 53,104,49,116,51,129,59,143,67,155,70,168,67,181,63,186,    -33, 25, 54, 26, 69],
  [440,   53,95, 50,107,51,121,56,135,64,143,70,156,65,168,66,178,69,186,     25, 65, 45,-16, 51],
]
const {sin,cos,PI,hypot,max,min,sqrt}=Math
const clamp=(x,a,b)=>max(a,min(b,x))
const hermite=(a,b,c,d,f)=>b+.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))
function curve(points,u) {
  const n=points.length-1, x=clamp(u,0,1)*n, j=min(n-1,x|0)
  const b=points[j],c=points[j+1]
  return hermite(j===0?2*b-c:points[j-1],b,c,j+1===n?2*c-b:points[j+2],x-j)
}
function pose(k) {
  const n=marks.length, i=marks.findLastIndex(row=>row[0]<=k)
  const a=marks[(i+n-1)%n],b=marks[i],c=marks[(i+1)%n],d=marks[(i+2)%n]
  const dt=(c[0]-b[0]+450)%450, f=(k-b[0])/dt
  const v=b.map((p,j)=>{
    const u=2*dt/((c[0]-a[0]+450)%450),v=2*dt/((d[0]-b[0]+450)%450)
    return hermite(c[j]-u*(c[j]-a[j]),p,c[j],p+v*(d[j]-p),f)
  })
  return [v.slice(1,19).filter((_,j)=>j%2===0),v.slice(1,19).filter((_,j)=>j%2===1),v.slice(19)]
}

// Integrate the centreline at constant 3D arclength. Short projected
// segments travel into depth. Smoothing near vertical tangents prevents
// snapping when a tip doubles back. The two lobes have independent gusts.
export const pixelsPerUnit=16.55
function guide(buffer,cols,rows,k,power) {
  const [xs,ys,banks]=pose(k).map(list=>list.map(()=>0))
  for(let i=-9;i<=9;i++){
    const sample=pose((k+i+450)%450),weight=Math.exp(-i*i/26)/8.98
    for(const [j,list] of [xs,ys,banks].entries())
      for(let h=0;h<list.length;h++)list[h]+=sample[j][h]*weight
  }
  const phase=k*2*PI/450
  const step=LENGTH/cols, across=WIDTH/rows, pitch=LENGTH*pixelsPerUnit*.91/8
  let x=0,y=0,z=0, prev=[0,0,0]
  const sum=[0,0,0]
  for(let i=0;i<=cols;i++) {
    const s=i/cols, u=(s-.5)*LENGTH
    const radius=.102+.095*(1-power),a=max(0,s-radius),b=min(1,s+radius), d=1/((b-a)*8)
    const dx=(curve(xs,b)-curve(xs,a))*d,dy=(curve(ys,a)-curve(ys,b))*d
    const l=hypot(dx,dy)/pitch
    const q=1-l*l, dz=pitch*sqrt(.5*(q+hypot(q,.31)))
    const p=[power*(dx+1.10*cos(2.65*u-4*phase)),power*(dy+1.3*sin(2.1*u+5*phase))-4*(1-power),
       max(2.35,dz+power*(2.9*sin(u*1.34+phase*3-.6)+1.62*sin(u*2.45-phase*4+.45)))+14*(1-power)]
    const inv=1/hypot(...p), [tx,ty,tz]=p.map(v=>v*inv)
    const ds=step*(.975-.066*power)*.5
    if(i){x+=ds*(tx+prev[0]);y+=ds*(ty+prev[1]);z+=ds*(tz+prev[2])}
    prev=[tx,ty,tz]

    // A smooth frame based on the direction of travel. No longitude
    // singularity as the cloth folds towards the viewer.
    const ex=1-tx*tx/(1+tz),ey=-tx*ty/(1+tz),fy=1-ty*ty/(1+tz)
    // At the high release the upper hem unrolls first. The body
    // streams edge-on through the draft until the lower hem billows.
    const stream=Math.exp(-(((k-314)/51)**2))
    const edge=stream*(.31+.68*sin(PI*.74*s))
    const bankAngle=.66*curve(banks,s)*PI/180
    const roll=power*((1-edge)*bankAngle+1.76*edge+.23*sin(1.13*u-3*phase+.5))
    const ripple=.64*sin(1.27*u+phase*3+.7)+.44*cos(2.2*u-4*phase+.45)
    const fullness=1.31+.23*sin(.93*u+2*phase)+.20*cos(.77*u-4*phase)
    let h=0,g=0,sh=0,sg=0
    for(let j=0;j<=rows;j++) {
      const at=3*(j*(cols+1)+i), v=(j+.5)*across-WIDTH*.5
      buffer[at]=h; buffer[at+1]=g;sh+=h;sg+=g
      const bank=roll+(.24+.76*power)*(
        .78*sin(2.74*v+.71*ripple+.37*u-2*phase)
        +fullness*cos(4.68*v-.34*u+2*phase+ripple*.50)
        +.74*sin(8.21*v+.42*u+4*phase+.52*cos(u*1.1-v))
        +.33*sin(12.3*v+.85*u-4*phase+1.8)
        +.13*cos(17.58*v-.7*u-6*phase))
      h+=across*cos(bank)
      g+=across*sin(bank)
    }
    sh/=rows+1;sg/=rows+1
    for(let j=0;j<=rows;j++){
      const at=3*(j*(cols+1)+i), h=buffer[at]-sh,g=buffer[at+1]-sg
      sum[0]+=buffer[at]=x+ex*h+ey*g
      sum[1]+=buffer[at+1]=y+ey*h+fy*g
      sum[2]+=buffer[at+2]=z-tx*h-ty*g
    }
  }
  for(let i=0;i<buffer.length;i++)buffer[i]-=sum[i%3]/(buffer.length/3)
}

export function attract(cloth,power) {
  const cols=+cloth.cols,rows=+cloth.rows,frames=+cloth.frames,count=(cols+1)*(rows+1)*3
  for(let t=0;t<frames;t++) {
    const frame=new Float32Array(cloth.memory.buffer,cloth.target()+t*count*4,count)
    guide(frame,cols,rows,t*450/frames,power)
  }
}
