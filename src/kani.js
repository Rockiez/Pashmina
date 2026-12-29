import { CanvasTexture, LinearMipmapLinearFilter } from 'three/webgpu'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

// A single drawing for the whole shawl. RGB records proportions of three
// spun colours, not screen colours. Black leaves the undyed ground visible.
// The narrow borders run in continuous courses. Small changes to the
// plant drawings are seeded once, never regenerated while the shawl moves.
export function kaniDesign(mobile=false) {
  const canvas=document.createElement('canvas')
  const W=1000*LENGTH/WIDTH,H=1000
  canvas.width=mobile?3072:4096
  canvas.height=Math.round(canvas.width*H/W)
  const g=canvas.getContext('2d',{alpha:false})
  g.scale(canvas.width/W,canvas.height/H)
  g.lineCap='round'
  g.lineJoin='round'
  let seed=36893
  const rnd=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  const tau=Math.PI*2
  const bare='#000000',cream='#0a0407',ink='#11d112',leaf='#0d9632'
  const ochre='#190ad8',straw='#10097c',red='#e4070b',rose='#98051f'
  function place(x,y,angle,sx,sy,fn) {
    g.save()
    g.translate(x,y)
    g.rotate(angle)
    g.scale(sx,sy)
    fn()
    g.restore()
  }
  function fill(path,c){g.fillStyle=c;g.fill(path)}
  function line(path,c,width=1){
    g.strokeStyle=c
    g.lineWidth=width
    g.stroke(path)
  }
  function ellipse(x,y,w,h,angle,c) {
    g.beginPath()
    g.ellipse(x,y,w,h,angle,0,tau)
    g.fillStyle=c
    g.fill()
  }
  function dot(x,y,r,c){ellipse(x,y,r,r,0,c)}
  const blade=new Path2D('M0 0 Q10 -7 23 -3 Q16 5 0 0Z')
  const vein=new Path2D('M1 0 Q11 -2.6 19 -2.8')
  function lance(x,y,angle,len,c=leaf,turn=1) {
    place(x,y,angle,len/23,turn*len/23,()=>{
      fill(blade,c)
      if(len>14)line(vein,cream,1.13)
    })
  }
  // Tapered petals are individually offset like a hand-drawn flower head.
  const petal=new Path2D('M0 0 C-3 -4 -6 -13 -1.6 -12 Q.4 -15 2.1 -12 C6 -12 3 -3 0 0Z')
  const pollen=new Path2D('M-.35 -2 Q1 -5 0 -10')
  function flower(x,y,r,c=red,n=7) {
    place(x,y,tau*rnd(),r/13,r/13,()=>{
      for(let j=0;j<n;j++){
        g.rotate(tau/n)
        place(0,0,(rnd()-.5)*.09,6.1/n,.86+.25*rnd(),()=>{
          fill(petal,c)
          if(r>=11)line(pollen,cream,1)
        })
      }
      dot(0,0,4.2,c===ochre?ink:ochre)
      dot(.15,0,2.4,bare)
      dot(.2,0,1.32,ink)
    })
  }
  function bud(x,y,angle,r,c) {
    place(x,y,angle,r/20,r/20,()=>{
      fill(new Path2D('M0 0 Q-4 -14 6 -17 Q4 -11 11 -13 Q10 -7 17 -9 Q17 -3 23 -1 Q18 8 0 0Z'),c)
      line(new Path2D('M2 0 Q4 -7 7 -9 M2 1 Q10 -4 14 -4 M5 2 L16 0'),cream,1.18)
      lance(-4,0,-.68,10,leaf)
      lance(-4,0,.39,12,leaf,-1)
    })
  }
  // One curved stem with tapering pairs of leaves, some in bud.
  function spray(x,y,angle,length,bend,colour=leaf,c=red) {
    const l=length,s=bend
    place(x,y,angle,1,1,()=>{
      line(new Path2D('M0 0 Q'+l*.48+' '+2*s+' '+l+' 0'),colour,Math.min(2.6,l/54))
      const count=Math.ceil(l/21)
      for(let i=1;i<count;i++){
        const t=i/count,sign=i%2?1:-1
        const a=Math.atan2(4*s*(1-2*t),l)
        const k=l*t*(.96+.04*t),h=4*s*t*(1-t)
        const extent=(.8+.35*rnd())*(1-.55*t)*Math.min(50,l*.34)
        lance(k,h,a+sign*(.52+.28*rnd()),extent,colour,-sign)
        if(i%4===1)bud(k,h,a-sign*.95,extent*.6,c)
        else lance(k,h,a-sign*(.53+.42*rnd()),extent*.62,straw,sign)
      }
      flower(l,0,Math.min(18,l*.14),c,6+Math.floor(rnd()*2))
    })
  }
  const boteh=new Path2D('M 282 -64 C313 -62 318 -21 291 -5 C259 15 219 -16 196 -3 C162 16 160 80 94 88 C31 97 -6 44 5 -10 C18 -76 110 -103 180 -74 C218 -59 248 -20 273 -28 C289 -32 287 -47 276 -45 C263 -40 262 -63 282 -64 Z')
  const spine=new Path2D('M20 16 C61 -34 109 -69 168 -57 C212 -48 240 -6 278 -17')
  function plume(x,y,angle,scale,dir,tone=rose) {
    place(x,y,angle,scale,dir*scale,()=>{
      line(boteh,ochre,14)
      line(boteh,bare,11.6)
      line(boteh,tone,7.5)
      g.setLineDash([1.3,5.3])
      line(boteh,cream,3.7)
      g.setLineDash([])
      fill(boteh,cream)
      g.save()
      g.clip(boteh)
      line(boteh,leaf,4)
      line(spine,ochre,2.7)
      for(let j=0;j<17;j++){
        const t=j/16
        const k=57+154*t,h=-33-34*Math.sin(Math.PI*t*.94)
        lance(k,h,-1.14+1.42*t,13+6*rnd(),j%3?leaf:tone)
      }
      spray(45,33,-.46,135,-29,tone,ochre)
      spray(41,36,.03,89,21,leaf,red)
      spray(124,-49,.28,113,5,leaf,tone)
      flower(68,7,32,tone,10)
      flower(119,12,21,ochre)
      flower(93,-33,17,leaf)
      flower(36,-12,12,ochre)
      flower(102,66,11,leaf)
      flower(288,-40,15,red)
      for(let j=0;j<85;j++){
        const k=rnd()*302,h=rnd()*174-84
        dot(k,h,.75+1.18*rnd(),j%3===0?tone:straw)
      }
      g.restore()
      for(let j=0;j<22;j++){
        const t=(j/21)*2.55+.36
        const X=87+93*Math.cos(t),Y=4+96*Math.sin(t)
        if(j<4||j>18)continue
        lance(X,Y,t-.5,10+rnd()*9,j%3===1?tone:ochre)
      }
    })
  }
  function braid(length,step) {
    const rule=(y,h,c)=>{
      g.fillStyle=c
      g.fillRect(0,y,length,h)
    }
    rule(0,1.8,straw)
    rule(4,1.4,ink)
    rule(8,3,rose)
    rule(11,23,'#17051a')
    rule(35,1.8,ochre)
    rule(39,1,ink)
    const n=Math.round(length/step),w=length/n
    for(let i=0;i<n;i++){
      const k=i*w,d=i%2?-1:1
      line(new Path2D('M'+k+' 23 q'+(w*.5)+' '+(d*17)+' '+w+' 0'),leaf,1.9)
      lance(k+w*.52,23+d*8,-.42*d,w*.32,ink,-d)
      if(i%3===0)flower(k,23,8.2,red,7)
      else flower(k,23,6.2,i%2?ochre:rose,5)
      for(let p=0;p<5;p++)dot(k+w*(p+.45)/5,9.2,.84,cream)
    }
  }

  // Sprays weave in and out of the two long borders.
  for(const side of [0,1]){
    place(side?W:0,side?H:0,side?Math.PI:0,1,1,()=>{
      for(let i=0;i<10;i++){
        const k=358+i*280+(i%2?42:-7)
        g.globalAlpha=.21+.11*rnd()
        spray(k,62,.38+.26*rnd(),155+88*rnd(),35+22*rnd(),i%3?straw:leaf,rose)
        g.globalAlpha=.58
        spray(k+22,62,.16,101+rnd()*77,6+22*rnd(),i%3?leaf:rose,ochre)
        g.globalAlpha=.46
        bud(k+53,106,.4,31,red)
      }
    })
  }
  // Leave the centre undyed. Resume the original pallav sequence at the
  // first stitch after the former field ornaments, keeping the braid,
  // border sprays and end panels registered to the same yarns.
  seed=2441239395
  g.globalAlpha=1
  for(const end of [0,1]){
    place(end?W:0,end?H:0,end?Math.PI:0,1,1,()=>{
      // Wide floral pallav, staggered across the width.
      const wash=g.createLinearGradient(28,0,590,0)
      wash.addColorStop(0,'#160414')
      wash.addColorStop(.32,'#0b020c')
      wash.addColorStop(1,bare)
      g.fillStyle=wash
      g.fillRect(12,55,570,H-110)
      for(let h=0;h<5;h++){
        const y=128+h*188
        g.globalAlpha=.43
        spray(130,y-.1,(h%2?.05:-.014),306+83*rnd(),(h%2?1:-1)*(58+16*rnd()),leaf,rose)
        g.globalAlpha=.65
        spray(123,y,.046,160+rnd()*58,-10,rose,straw)
      }
      g.globalAlpha=1
      const plumes=[[144,195,-.14,.91,1],[133,406,.06,.78,-1],[154,600,-.1,.77,1],[148,801,.15,.92,-1]]
      for(const [x,y,t,s,d] of plumes){
        const h=x+24*rnd()
        plume(h,y,t,s,d,y>450?rose:leaf)
        flower(h-34,y-19,27,ochre,9)
        lance(h-61,y-1,1.42,36,ink)
        lance(h-60,y+5,.84,37,rose,-1)
      }
      for(const mirror of [0,1]){
        place(0,mirror?H:0,0,1,mirror?-1:1,()=>{
          g.globalAlpha=.60
          spray(93,69,.09,552+60*rnd(),-16,leaf,red)
          spray(363,120,.24,334+rnd()*57,-57,rose,ochre)
          g.globalAlpha=.84
          spray(418,120,.69,164,12,leaf,rose)
          spray(494,181,-.23,122,17,ochre,rose)
          flower(528,157,18,red)
          flower(390,108,28,rose,11)
          flower(297,99,15,leaf)
        })
      }
      g.globalAlpha=.59
      spray(296,480,.1,271,28,leaf,red)
      spray(448,532,-.75,123,-20,rose,leaf)
      plume(391,347,-.32,.42,1,rose)
      plume(406,675,.19,.4,-1,leaf)
      g.globalAlpha=1
      place(86,57,Math.PI/2,1,1,()=>braid(H-114,48))
      g.fillStyle=rose
      g.fillRect(34,20,3.2,960)
      g.fillStyle=straw
      g.fillRect(25,19,1.2,962)
      place(32,16,0,1,1,()=>braid(W-64,62))
    })
  }
  return kaniTexture(canvas)
}

export function kaniTexture(canvas){
  const map=new CanvasTexture(canvas)
  map.name='Kashmir • three yarns'
  map.flipY=false
  map.anisotropy=8
  map.generateMipmaps=true
  map.minFilter=LinearMipmapLinearFilter
  return map
}
