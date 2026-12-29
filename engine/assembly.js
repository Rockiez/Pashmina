import { Mesh } from 'three/webgpu'
import { fabricPasses } from './passes.js'

// All assets, from a single triangle to a groomed, refined textile, use this
// owner. Components supply attributes and individual stages, never a second
// renderer, scene loop or canvas. The mount order matters for shared maps.
export function assembleFabric(context, recipe) {
  const {scene, camera, renderer} = context
  const {geometry, material, afterPass} = recipe
  const background=scene.backgroundNode
  const cloth = new Mesh(geometry, material)
  const body = {cloth, geo: geometry, pos: geometry.attributes.position.array}
  let released = false
  function dispose() {
    if (released) return
    released = true
    body.wind?.dispose?.()
    body.render?.dispose()
    body.updateYarns?.dispose?.()
    if (recipe.release) recipe.release()
    else {
      cloth.traverse(node => {
        node.geometry?.dispose()
        if (node.material !== material) node.material?.dispose()
      })
      material.dispose()
    }
    scene.remove(cloth)
  }
  try {
    const coat = recipe.construct?.(cloth)
    if (coat) {
      cloth.userData.coat = coat
    }
    body.coat = coat
    const wind = body.wind = recipe.driver?.(cloth, coat)
    scene.add(cloth)
    const lens = body.lens = recipe.lens?.(camera, cloth)
    const optics = recipe.optics?.(renderer,scene,camera,cloth)
    body.render = fabricPasses(context, cloth, optics, afterPass)
    body.tassels = recipe.fringe?.(cloth,coat)
    body.fibres = recipe.pile?.(cloth,coat)
    body.updateYarns = recipe.binding?.(cloth,coat)
    recipe.ready?.(body)
    // Preserve the unsmoothed normals for extrusion. The optical normal
    // and any filtered lighting are written afterwards, before yarns move.
    function pose(frame) {
      const {time,dt,flight,detail,record} = frame
      const cue = wind.read(time,flight,detail,dt)
      record?.('drape')
      lens?.compose?.(dt,cue,flight,detail)
      frame.afterMotion?.(body)
      const touched = recipe.contact?.(dt)
      wind.surface(touched,record)
      if (body.tassels) body.tassels(cue,frame.tint)
      record?.('fringe')
      if (body.fibres) {
        body.fibres(frame.tint,frame.shortOnly?time:frame.airTime??time,lens,frame.airTime!==undefined)
        if (frame.shortOnly && frame.airTime!==undefined) body.fibres.tuftBreeze?.(frame.airTime)
      }
      record?.('nap')
      body.updateYarns?.(lens)
      record?.('selvedge')
    }
    return Object.assign(body,{pose,dispose})
  } catch (error) {
    dispose()
    scene.backgroundNode=background
    throw error
  }
}

// Drive both precomputed grids and indexed free-form surfaces through the
// same extrusion/illumination order. A pose may already have normals, or
// bring exact prepared fields from a worker.
export function finishFabric(coat, fields, touched, record) {
  fields.normals?.(touched)
  record?.('lensNormals')
  coat?.extrude()
  record?.('shell')
  fields.illuminate?.()
  coat?.shade?.()
  record?.('lighting')
}
