// Black-box tests of the packaged API, without a demo scene or private nodes.
import { createFabric, createFabricMesh, gridIndices, fabricResponse } from '../lib/fabric.js'
import { cashmere } from '../lib/cashmere.js'
import { createShawlModel } from '../lib/shawl.js'

function check(ok,message) { if(!ok)throw Error(message) }
function diff(a,b) {
  let changed=0
  for(let i=0;i<a.length;i+=4){
    const d=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])+Math.abs(a[i+3]-b[i+3])
    if(d>5)changed++
  }
  return changed
}

export async function finishes(canvas,gl) {
  const side=20,vertices=[]
  for(let y=0;y<=side;y++)for(let x=0;x<=side;x++)vertices.push(7+x/side,2+y/side,0)
  const mesh=createFabricMesh({positions:vertices,indices:gridIndices(side,side)})
  const opts={webgl:gl,autoplay:false,interactive:false,autoResize:false,pixelRatio:1}
  canvas.width=600
  canvas.height=480
  const input={weave:'plain',color:0xffffff,pitchMM:[1,1],roughness:.5,
    thicknessMM:1,absorption:1,scattering:1}
  const p=await createFabric(canvas,{...opts,mesh,shell:{hem:2,thicknessMM:1.5},
    material:input,blockers:4,fringe:{lengthMM:60,spacingMM:8,select:({a,b})=>a<=side && b<=side}})
  const copy=document.createElement('canvas')
  copy.width=canvas.width
  copy.height=canvas.height
  const ctx=copy.getContext('2d',{willReadFrequently:true})
  function pixels(){
    p.render()
    ctx.clearRect(0,0,copy.width,copy.height)
    ctx.drawImage(canvas,0,0)
    return ctx.getImageData(0,0,copy.width,copy.height).data
  }
  try {
    const hit=p.pick(.5,.5), first=pixels()
    check(p.info.skins===2 && p.info.loops===1 && p.info.strands===500,'selected boundary count')
    check(p.info.blockers===4 && p.info.viewLayers,'surface optics')
    check(hit?.skin && Math.abs(hit.point[2]-.00075)<1e-7 && Math.abs(hit.point[0]-7.5)<1e-5,'picked midplane')
    p.setView({yaw:Math.PI/2})
    const lip=p.pick(.5,.5)
    check(lip?.skin && Math.abs(lip.point[0]-8.002)<1e-5,'missed rounded wall')
    p.track(lip)
    p.setView({yaw:Math.PI/4,zoom:100})
    p.setConstruction({fringe:false})
    const centred=p.pick(.5,.5)
    const anchorError=Math.hypot(...centred.point.map((x,i)=>x-p.point(lip)[i]))
    check(anchorError<1e-6,'high-zoom anchor moved when trim changed '+anchorError)
    p.track(null)
    p.setView({yaw:0,zoom:1})
    const removed=diff(first,pixels())
    check(removed>120 && !p.info.strands,'no visible fringe')
    p.setConstruction({shell:false})
    check(!p.rim(0,1) && !p.pick(.5,.5).skin && p.info.skins===1,'open sheet retained a second cap')
    const mat={...input,layers:[
      // A strongly absorbing face and a scattering liner. Using nearly
      // identical layer albedos puts reversal below an 8-bit screen code.
      {thicknessMM:.1,scattering:.5,absorption:7},
      {thicknessMM:.57,scattering:3.2,absorption:.55,phaseG:.22}
    ]}
    p.setMaterial(mat)
    p.setConstruction({shell:{hem:true},blockers:3})
    check(Math.abs(p.pick(.5,.5).point[2]-.000335)<1e-7,'optical thickness did not drive the gauge')
    const flux=fabricResponse(p.material)
    check(flux.Rrev-flux.R>.2,'asymmetric ports must differ before quantisation')
    const base=pixels()
    p.setMaterial({...mat,layers:[...mat.layers].reverse()})
    const layered=diff(base,pixels())
    check(layered>1000,'front and rear ports indistinguishable')
    p.track(null)
    p.setMaterial(cashmere({compact:true}))
    const offCentre=pixels()
    check(p.info.optics==='hybrid' && p.material.family==='cashmere','cashmere downgrade')
    const irradiated=diff(offCentre,base)
    check(irradiated>5000 && offCentre[3]===255,'calibrated photography missing')
    check(p.info.visibleTurns===0,'unresolved binding was drawn')
    const selected=p.rim(0,29,1),width=p.viewWidth
    const pin=p.point(selected)
    check(Math.abs(pin[0]-(8+.00075*p.material.thicknessMM))<1e-5 && Math.abs(pin[1]-2.5)<1e-5,'wrong cut point '+pin)
    p.track(selected)
    p.setView({yaw:1.27,zoom:80})
    check(Math.abs(width/80-p.viewWidth)<1e-9,'wrong field of view')
    const binding=pixels(),visibleTurns=p.info.visibleTurns
    check(visibleTurns>12 && visibleTurns<350,'macro draw selected '+visibleTurns+' returning picks')
    p.setMaterial(cashmere({compact:true,binding:false}))
    const crowns=diff(binding,pixels())
    check(p.info.visibleTurns===0 && crowns>40,'returning yarn had no effect '+crowns)
    p.setMaterial(cashmere({compact:true}))
    const rebound=diff(binding,pixels())
    check(rebound<12,'binding changed on re-entry '+rebound)
    p.setView({yaw:0,zoom:1,target:null})
    p.setConstruction({fringe:{lengthMM:60,spacingMM:8,select:({a,b})=>a<=side && b<=side}})
    const litFringe=pixels()
    p.setLight({keyPower:.05,rimPower:0,fill:0})
    const dimFringe=pixels()
    let relitTips=0
    // The bottom of this one metre square projects to row 397. Count
    // only loose yarn samples that are outside the body and present in
    // the trim-on versus trim-off difference, not the overall exposure.
    for(let i=404*600*4;i<litFringe.length;i+=4) {
      if(Math.abs(litFringe[i]-offCentre[i])>3 && litFringe[i]-dimFringe[i]>3)relitTips++
    }
    check(relitTips>60,'free ends did not respond to light '+relitTips)
    p.setLight({keyPower:1.32,rimPower:1.56,fill:.22})
    p.setConstruction({fringe:false})
    p.setMotion({sample(t,rest,out){
      out.set(rest)
      for(let k=0;k<out.length;k+=3)out[k]+=10+t
    }})
    const shifted=pixels()
    check(Math.abs(p.pick(.5,.5).point[0]-17.5)<1e-5,'lost translated model')
    p.setConstruction({shell:{hem:true}})
    const shiftedDiff=diff(shifted,pixels())
    check(shiftedDiff<12,'origin jumped on rebuild '+shiftedDiff)
    p.seek(10)
    p.fit()
    const fitted=pixels()
    check(Math.abs(p.pick(.5,.5).point[0]-27.5)<1e-5,'lost refitted model')
    p.setMaterial(cashmere({compact:true}))
    const fittedDiff=diff(fitted,pixels())
    check(fittedDiff<12,'light changed on refit '+fittedDiff)
    // A square with one missing cell has two independent boundary loops.
    const indices=gridIndices(side,side)
    const hole=6*(side+1)*Math.floor(side/2)
    const open=[...indices.slice(0,hole),...indices.slice(hole+6)]
    p.setMesh({positions:vertices,indices:open},null,{fringe:{boundary:1,spacingMM:5}})
    check(p.info.loops===2 && p.info.strands>0 && p.rim(1,0),'lost inner loop')
    pixels()
    const shawl=await createShawlModel({compact:true})
    const edge=i=>shawl.mesh.uv[2*i]===0 || shawl.mesh.uv[2*i]===1
    const trim={lengthMM:37,spacingMM:4.8,strands:4,select:({a,b})=>edge(a)&&edge(b)}
    const view={yaw:1.37,pitch:.25,zoom:1.26}
    p.setMesh(shawl.mesh,shawl.clips[0],{fringe:trim,shell:{hem:.86}})
    p.setView(view)
    p.seek(2.3)
    const before=pixels(),pose=p.positions(),stats=p.info
    check(stats.loops===1 && stats.strands>900 && stats.renderedTriangles>stats.triangles*2,'shawl edge missing')
    let failed=0
    for(const patch of [{shell:{segments:5}},{fringe:{boundary:4}}]){
      try{p.setConstruction(patch)}catch{failed++}
    }
    check(failed===2 && diff(before,pixels())<12,'failure changed the previous lens or surface')
    p.setConstruction({viewLayers:false})
    const single=diff(before,pixels())
    check(single>10 && !p.info.viewLayers,'layer toggle changed '+single+' pixels at RGB difference > 5')
    p.setConstruction({viewLayers:true})
    const roundTrip=diff(before,pixels())
    check(roundTrip<12,'peel did not round trip, changed '+roundTrip+' pixels')
    p.setLight({rimPower:.2,keyPower:2})
    const illumination=diff(before,pixels())
    check(illumination>1000,'calibrated light controls '+illumination)
    const h=p.pick(.5,.5)
    check(h?.skin && p.stroke(.5,.5,.045,.005)>0,'contact missed outer shell')
    p.track(h)
    p.setView({zoom:4})
    const focus=pixels()
    check(p.time===2.3 && p.positions().every((v,i)=>v===pose[i]),'swap reset motion or disturbed the solver')
    p.seek(3.6)
    const moved=diff(focus,pixels())
    check(moved>1000 && p.point(h).every(Number.isFinite),'moving anchor did not follow')
    p.setConstruction({shell:false,fringe:false})
    pixels()
    p.setMaterial(input)
    p.setView({...view,target:null})
    const final=pixels()
    check(final[3]===0 && p.info.optics==='layered','calibrated background leaked')
    return {backend:p.info.backend,anchorError,removed,visibleTurns,crowns,rebound,relitTips,layered,irradiated,single,roundTrip,shiftedDiff,fittedDiff,illumination,moved,
      strands:stats.strands,triangles:stats.renderedTriangles}
  } finally {await p.dispose()}
}
