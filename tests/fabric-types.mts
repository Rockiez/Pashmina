// Copy into an empty consumer that has installed the local package tarball.
// npx tsc --noEmit --strict --target es2022 --module nodenext fabric-types.mts
import { createPashmina, LOOP_SECONDS } from '@rockiez/pashmina'
import {
  createFabric, createFabricMesh, createFabricSurface, createFrameMotion, createWindMotion,
  bindMotion, fabricMaterial, fabricResponse, gridIndices, loadFabricModel, parseOBJ, parseGLB,
  boundaryLoops, createFabricConstruction, createFringeCurves, type FabricMotion, type FabricOptions
} from '@rockiez/pashmina/fabric'
import { createShawlModel, shawlDesign } from '@rockiez/pashmina/shawl'
import { cashmere } from '@rockiez/pashmina/cashmere'

const canvas = document.createElement('canvas')
const film = await createPashmina(canvas, {hemMM:15})
film.seek(LOOP_SECONDS/2)
await film.dispose()
const production=await createFabric(canvas,shawlDesign({hemMM:15,autoplay:false}))
production.setShot('gust')
production.trackHem(21)
await production.dispose()
const mesh = createFabricMesh({positions:[0,0,0, 1,0,0, 0,1,0, 1,1,0], indices:gridIndices(1,1)})
const wind = createWindMotion(mesh,{pins:[2,3],wind:[0,0,1],duration:4})
const motion = bindMotion(mesh,wind,{
  triangles:[0,0,0,1], weights:[1,0,0, 0,1,0, 0,0,1, 0,0,1], smooth:.45, target:mesh
})
const material = fabricMaterial({weave:['110','001'], color:0xffffff, pitchMM:[1,1], roughness:.5,
  thicknessMM:1, absorption:1, scattering:1})
// @ts-expect-error the core has no default material
fabricMaterial()
// @ts-expect-error a mesh needs an explicit material
const missing: FabricOptions = {mesh}
// @ts-expect-error a string cannot describe an optical surface
fabricMaterial('any')
// @ts-expect-error a yarn definition alone has no optical depth
fabricMaterial({weave:'plain',color:0xffffff,pitchMM:[1,1],roughness:.5})
const response:number = fabricResponse(material).T
const args:FabricOptions = {mesh, motion, material, light:{rimPower:response}}
const viewer = await createFabric(canvas,args)
const clip = createFrameMotion(mesh,{times:[0,2], frames:[mesh.positions,viewer.positions()]})
const authored:FabricMotion = {sample(t,rest,out) {out.set(rest); out[1] += Math.sin(t)*.01}}
viewer.setMotion(clip)
const data = createFabricSurface(mesh,authored)
const gauge = [1,1.1,.9,.6]
const shell=createFabricConstruction(data,{hem:({edge})=>edge===0?false:1,thicknessMM:gauge})
const trim=createFringeCurves(data,{select:edge=>edge.loop===0,spacingMM:5},shell)
const loops: Uint32Array[]=boundaryLoops(data)
data.sample(.6)
shell.update(data.geometry)
trim.update(data.positions,.6)
viewer.setConstruction({shell:{hem:.83,segments:12},fringe:{boundary:0},blockers:3,viewLayers:true})
viewer.setMaterial(cashmere({color:0xfaf2e0,binding:true}))
viewer.track(viewer.rim(0,0,.4))
viewer.setView({zoom:viewer.viewWidth/.025})
viewer.point(shell.rimAnchor(0,0))
viewer.setMaterial({weave:'plain',color:0xffffff,pitchMM:[1,1],roughness:.5,layers:[{thicknessMM:.5,scattering:3,absorption:.6,phaseG:.18}]})
trim.dispose()
shell.dispose()
data.dispose()
const hit = viewer.pick(.5,.5)
if (hit) viewer.track(hit)
viewer.fit()
const model = await createShawlModel()
viewer.setMesh(model.mesh,model.clips[1])
const file = new File(['v 0 0 0'],'local.obj')
const imported = await loadFabricModel(file)
viewer.setMesh(imported.mesh)
const obj = parseOBJ(await file.text())
const glb = await parseGLB(await file.arrayBuffer())
viewer.setMesh(obj.mesh)
viewer.setMotion(glb.clips[0])
await viewer.dispose()
