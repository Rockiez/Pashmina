import { skinMesh } from './skin.js'
import { createFabricConstruction } from './construction.js'
import { skinContact } from './skin-contact.js'
import { finishFabric } from './assembly.js'
import { createFringe } from './fringe.js'
import { createPile } from './pile.js'
import { createShading } from './shading.js'
import { softBox } from './light.js'

// All sampled meshes share the same construction, motion and hit mapping.
// An optical finish can supply materials and pass inputs, never its own
// frame loop, canvas or alternate geometry driver.
export function standardRecipe(surface, spec, settings, light, frame, renderer) {
  const {shell = spec?.shell ?? false, fringe} = settings
  let skin, finish, trim, pile, cloth, released = false
  const gauge=()=>shell?.thicknessMM??finish.spec.thicknessMM
  function release() {
    if (released) return
    released=true
    trim?.dispose()
    pile?.dispose()
    skin?.dispose()
    finish?.dispose()
  }
  function update(layer) {
    layer?.update(surface.positions,surface.time,surface.motion?.duration)
  }
  function refreshPile() {
    if (finish.spec.fuzz>=.1 && !pile && finish.pile) {
      pile=finish.pile(surface,skin)
      cloth.add(pile.lines)
    }
    if (!pile) return
    pile.set(finish.spec)
    if (pile.lines.visible) update(pile)
  }
  try {
    const create=spec?.createFinish ?? standardFinish
    finish=create({surface,spec,settings,renderer,closed:!!shell})
    finish.setLight(light)
    if (shell) skin=createFabricConstruction(surface,{...shell,thicknessMM:gauge()})
    const contact=skin?skinContact(surface,skin):null
    const driver={
      read(time,_flight,_detail,dt) { surface.sample(time,dt) },
      surface() { finishFabric(cloth.userData.coat,finish) }
    }
    return {
      surface,geometry:surface.geometry,material:finish.material,release,
      construct(base) {
        cloth=base
        const coat=skin?{
          mesh:skinMesh(cloth,skin.geometry),closed:true,
          extrude() { skin.update(undefined,gauge()) }
        }:undefined
        finish.bind?.(cloth,skin,coat)
        return coat
      },
      driver:()=>driver,
      lens:finish.lens,
      optics:(r,scene,camera)=>finish.optics(r,scene,camera,cloth,frame),
      fringe() {
        if (fringe) {
          trim=finish.fringe(cloth,surface,fringe===true?{}:fringe,skin)
          trim.set(finish.spec)
          if (trim.lines.parent!==cloth) cloth.add(trim.lines)
          finish.depth?.includeFringe(trim.lines.geometry)
          return ()=>update(trim)
        }
      },
      pile() {
        refreshPile()
        return ()=>{ if (pile?.lines.visible) update(pile) }
      },
      ready(body) {
        body.surface=surface
        body.shading=finish
        body.contact=contact
        body.setLight=finish.setLight
        body.stats={skins:skin?2:1,loops:skin?.loops.length??0,strands:trim?.count??0,
          renderedTriangles:(skin?.geometry??surface.geometry).index.count/3,...finish.stats}
        body.setMaterial=material=>{
          finish.set(material)
          skin?.update(undefined,gauge())
          trim?.set(finish.spec)
          update(trim)
          refreshPile()
          finish.illuminate?.()
        }
      }
    }
  } catch (error) {
    release()
    throw error
  }
}

// The portable two-softbox setup is one material family. The same mesh
// can also use a calibrated finish loaded from an optional asset package.
function standardFinish({surface,spec,settings,closed}) {
  const {blockers=3}=settings
  let key, rim, shading, dirty=true
  function dispose() {
    shading?.dispose()
    key?.dispose()
    rim?.dispose()
  }
  try {
    key=softBox(1024,blockers)
    rim=softBox(1024,blockers)
    shading=createShading(key,rim,spec,closed,settings.viewLayers??closed)
    return {
      get spec(){return shading.spec},
      stats:{blockers,optics:'layered',viewLayers:settings.viewLayers??closed},
      material:shading.material, set:shading.set, depth:shading.depth, dispose,
      setLight(config) {
        key.set(config.key,config.keyPower)
        rim.set(config.rim,config.rimPower)
        shading.fill.value=config.fill
        dirty=true
      },
      illuminate(){dirty=true},
      optics:(_r,_scene,_camera,_cloth,frame)=>({
        prepare:frame,depth:shading.depth,
        illumination:{render(renderer) {
          if (!dirty) return
          const geometry=surface.geometry
          key.render(renderer,geometry,geometry.boundingSphere)
          rim.render(renderer,geometry,geometry.boundingSphere)
          dirty=false
        }}
      }),
      pile:(surface,skin)=>createPile(surface,key,rim,shading.fill,skin),
      fringe:(_,surface,options,skin)=>createFringe(surface,key,rim,shading.fill,options,skin)
    }
  } catch (error) {
    dispose()
    throw error
  }
}
