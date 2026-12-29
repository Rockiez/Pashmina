import { SOURCE_SECONDS } from './timing.js'

// At high magnification a distant fold can cross the entire window while
// the target yarn moves by a fraction of a pixel. Pan with the rear edge
// briefly about the fixed material anchor. The camera marks are fitted to
// the projected swept area of the cloth for the prime and a 26 mm field.
// Each specifies pose time, width, angular rates (deg/s) then yaw and pitch
// offsets (degrees) in the camera plane. The optional last value lets
// the move end before the next distant fold crosses the frame.
const marks={
  fly:[
    [0.583558,0.289489,11.7651,28.9852,0.4511,-0.1727],
    [2.522447,0.171359,43.8189,-45.0712,-0.0343,0.2423],
    [2.808905,0.181295,3.6964,-25.052,1.3743,-1.8689],
    [4.412321,0.195909,-75.6774,97.5328,2.1779,1.3155],
    [4.970527,0.246745,-45.3125,25.4309,0.4882,-2.3769],
    [7.359177,0.15758,72.9845,-36.4836,-1.3089,-0.171],
    [10.192279,0.212176,-0.7126,21.2535,-0.143,0.8066],
    [13.114969,0.134798,-62.2551,-13.3859,3.0437,-2.6422]
  ],
  edge:[
    [3.132393,0.13383,-73.4112,-115.7378,0.2791,-0.7453],
    [4.553222,0.186613,-57.4957,4.4304,-0.02,-0.2651],
    [5.868868,0.208671,-4.7502,41.3814,-0.4661,-0.6083],
    [6.979782,0.123982,-4.355,-143.6825,-3.6284,0.1863],
    [7.370035,0.139878,-77.7932,-58.9365,0.154,-0.511],
    [8.696729,0.105934,46.5545,156.7269,1.351,-0.8142],
    [10.092826,0.185445,41.229,-69.6228,1.8971,-0.8367],
    [10.799444,0.223,13.262,-19.4285,-1.4741,1.6852],
    [11.814511,0.310005,-4.6843,30.9653,1.9212,1.3734],
    [12.182716,0.278301,12.5488,8.8946,-0.3102,-1.5702],
    [13.223868,0.11527,-70.5444,-126.1168,-0.5356,-0.4927]
  ],
  local:[
    [0.899706,0.359153,-29.103,24.3005,0.5611,1.6474],
    [6.743289,0.255131,-10.2481,-53.0171,-1.276,0.0183],
    // Two passes about the same yarn. Keep a distant pleat moving
    // gradually across the window, then turn with the rear silhouette.
    [8.23357,0.074169,-4.6049,50.1405,8.8157,-3.1593],
    [8.36849,0.10293,-93.42519,-2.17861,-11.57582,-0.74583,0.192],
    [8.538318,0.106843,-88.7214,112.0407,-1.1252,-2.0102],
    [10.41948,0.244701,-38.5637,7.209,1.6016,2.5116],
    [13.837675,0.310245,-22.8938,-12.4568,-0.0068,0.0023]
  ]
}
const openings={fly:7.419262409,edge:7.78000069,local:4.43786621}
const cycle=dt=>dt-Math.round(dt/SOURCE_SECONDS)*SOURCE_SECONDS
export function parallaxPan(path,time,rotation,angles,offset){
  let yaw=0,pitch=0
  for(const mark of marks[path]){
    const d=cycle(time-mark[0]),x=d/mark[1]
    let w=Math.exp(-.5*x*x)
    if(mark.length>6 && d>.016){
      const r=Math.min(1,(d-.016)/mark[6])
      w*=1-r*r*r*(10-15*r+6*r*r)
    }
    yaw+=w*(d*mark[2]+mark[4])
    pitch+=w*(d*mark[3]+mark[5])
  }
  // Match the exact still and its first two derivatives on both sides.
  const t=Math.min(1,Math.abs(cycle(time-openings[path]))/.065)
  const scale=Math.PI/180*t*t*t*(10-15*t+6*t*t)
  angles.set(pitch*scale,yaw*scale,0,'YXZ')
  return rotation.premultiply(offset.setFromEuler(angles))
}
