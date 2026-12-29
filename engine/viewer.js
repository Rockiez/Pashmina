import { Color, Raycaster, Vector3 } from 'three/webgpu'
import { finite } from './runtime.js'
import { createFabricSurface } from './surface.js'
import { standardRecipe } from './standard.js'
import { fabricMaterial } from './textile.js'
import { lighting } from './light.js'

function viewState(input, current = {yaw: 0, pitch: 0, zoom: 1, target: null}) {
  const { yaw, pitch, zoom, target } = { ...current, ...input }
  finite(yaw, 'yaw')
  if (Math.abs(finite(pitch, 'pitch')) >= Math.PI / 2)
    throw new RangeError('Pitch must be between -π/2 and π/2')
  if (finite(zoom, 'zoom') <= 0) throw new RangeError('Zoom must be positive')
  if (target != null && (target.length !== 3 || !Array.from(target).every(Number.isFinite)))
    throw new TypeError('Target must be an XYZ point')
  return { yaw, pitch, zoom, target: target == null ? null : Array.from(target) }
}

// Model-independent interaction and camera policy. A fixed first-pose
// bound keeps a gust from changing focal length. Contact follows the
// visible cap or lip while pressure propagates over the source surface.
export function fabricView(options) {
  if (!options.mesh) throw new TypeError('Pass a mesh to createFabric')
  const material = options.material?.createFinish ? options.material : fabricMaterial(options.material)
  let view = viewState(options.view), lights = options.light ?? {}
  let settings = {shell:options.shell,fringe:options.fringe,blockers:options.blockers, viewLayers:options.viewLayers}
  let light = lighting(lights)
  let surface, body, camera, renderer, last, anchor
  let dirty = true, playing = options.autoplay !== false && !!options.motion
  const ray = new Raycaster(), focus = new Vector3()
  let bounds
  function frameBounds() {
    bounds=surface.geometry.boundingSphere.clone()
    if (bounds.radius <= 0) bounds.radius = surface.restBounds.radius
  }
  function point(hit) { return body.contact ? body.contact.point(hit) : surface.point(hit) }
  const make=(surface,material,settings)=>standardRecipe(surface,material,settings,light,frame,renderer)
  async function prepare(context) {
    const {scene}=context
    renderer=context.renderer
    camera=context.camera
    await renderer.init()
    if (options.background != null) scene.background = new Color(options.background)
    else renderer.setClearColor(0, 0)
    surface = createFabricSurface(options.mesh, options.motion)
    frameBounds()
    try { return make(surface,material,settings) }
    catch (e) { surface.dispose(); throw e }
  }
  function focusDistance() {
    const halfAngle = Math.atan(Math.tan(Math.PI * camera.fov / 360) * Math.min(1, camera.aspect))
    return 1.04 * bounds.radius / Math.sin(halfAngle)
  }
  function frame() {
    const {yaw, pitch, zoom, target} = view
    const {center, radius} = bounds
    const distance = focusDistance()
    if (anchor) focus.fromArray(point(anchor))
    else if (target) focus.fromArray(target)
    else focus.copy(center)
    camera.position.set(Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), Math.cos(yaw)*Math.cos(pitch))
      .multiplyScalar(distance).add(focus)
    camera.lookAt(focus)
    camera.near = radius * .012
    camera.far = distance + 10 * radius
    camera.zoom = zoom
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    return {focus,distance,bounds}
  }

  function controls({canvas,renderer,signal,resize,dispose}, initial, replace, present) {
    body=initial
    function check() { if (signal.aborted) throw new Error('Disposed textile viewer') }
    function pick(x, y) {
      check()
      frame()
      ray.setFromCamera({ x: 2 * finite(x,'x') - 1, y: 1 - 2 * finite(y,'y') }, camera)
      if (body.contact) return body.contact.pick(ray.ray)
      return surface.pick(ray.ray.origin.toArray(), ray.ray.direction.toArray())
    }
    function stroke(x, y, radius = surface.restBounds.radius * .11, depth = radius * .094) {
      const hit = pick(x, y)
      return hit ? surface.press(hit, radius, depth) : 0
    }
    function resetClock() { last = undefined }
    function pose(time,dt=0) {
      body.pose({time,dt})
      dirty=true
      if (surface.motion?.loop===false && surface.time>=surface.motion.duration) playing=false
    }
    function advance(now) {
      const dt = last == null ? 0 : Math.max(0, Math.min(.1, (now - last) * .001))
      last = now
      if ((playing && dt > 0) || surface.touched) pose(surface.time + (playing ? dt : 0), dt)
      if (!dirty) return
      dirty=false
      return {}
    }

    if (options.interactive !== false) canvas.addEventListener('pointermove', event => {
      if (!event.isPrimary) return
      const rect = canvas.getBoundingClientRect()
      if (rect.width && rect.height) stroke((event.clientX-rect.left)/rect.width, (event.clientY-rect.top)/rect.height)
    }, {signal, passive: true})

    function rebuild(material,next) {
      const previous=body
      body=replace(make(surface,material,next))
      // On a fixed mesh only welding and the number of edge strips can
      // change the cap/lip index layout. Preserve the exact barycentric
      // point across a change of fringe, lighting, gauge or rolled radius.
      if(anchor?.skin && (!body.contact || !previous.contact ||
        (settings.shell?.segments??8)!==(next.shell?.segments??8) ||
        !!settings.shell?.weld!==!!next.shell?.weld)) delete anchor.skin
      settings=next
      dirty=true
    }
    const player = {
      get info() {
        return {
          backend: renderer.backend.device ? 'WebGPU' : 'WebGL 2',
          vertices: surface.vertexCount, triangles: surface.triangleCount, ...body.stats,
          visibleTurns: body.shading.visibleTurns??0
        }
      },
      get material() { return body.shading.spec },
      get viewWidth() {
        return 2*focusDistance()*Math.tan(Math.PI*camera.fov/360)*camera.aspect/view.zoom
      },
      rim(loop,edge,amount) { check(); return body.contact?.rim(loop,edge,amount)??null },
      get time() { return surface.time },
      get duration() { return surface.motion?.duration ?? null },
      get playing() { return !signal.aborted && playing },
      play() {
        check()
        if (!surface.motion || playing) return
        if (surface.motion.loop === false && surface.time >= surface.motion.duration) pose(0)
        playing = true
        resetClock()
      },
      pause() { playing = false; resetClock() },
      seek(seconds) { check(); pose(seconds); resetClock() },
      setMotion(motion) {
        check()
        surface.setMotion(motion)
        frameBounds()
        body.wind.surface()
        body.tassels?.()
        body.fibres?.()
        if (!motion) playing = false
        resetClock()
        dirty=true
      },
      setMesh(mesh, motion = null, finishing = settings) {
        check()
        const next = createFabricSurface(mesh, motion)
        const nextSettings = {...settings,...finishing}
        try { body = replace(make(next,body.shading.spec,nextSettings)) }
        catch (e) { next.dispose(); throw e }
        surface = next
        settings = nextSettings
        frameBounds()
        if (!motion) playing = false
        anchor = null
        view.target = null
        resetClock()
        dirty=true
      },
      setConstruction(finishing) {
        check()
        rebuild(body.shading.spec,{...settings,...finishing})
      },
      setMaterial(material) {
        check()
        // A new optical model has a different set of render targets.
        // Keep the sampled surface, simulation, contact and camera anchor.
        if (material?.createFinish || body.shading.spec.createFinish) {
          rebuild(material,settings)
        } else body.setMaterial(material)
        dirty=true
      },
      setLight(patch) {
        check()
        const next = {...lights, ...patch}
        light=lighting(next)
        body.setLight(light)
        lights = next
        dirty=true
      },
      setView(patch) {
        check()
        view = viewState(patch, view)
        if (patch && Object.hasOwn(patch,'target')) anchor = null
        dirty = true
      },
      fit() {
        check()
        frameBounds()
        anchor = null
        view.target = null
        view.zoom = 1
        dirty = true
      },
      track(hit) {
        check()
        if (hit) point(hit)
        anchor = hit ? {triangle:hit.triangle,weights:Array.from(hit.weights)} : null
        if (hit?.skin && body.contact) anchor.skin={triangle:hit.skin.triangle,weights:Array.from(hit.skin.weights)}
        dirty=true
      },
      positions() { check(); return surface.positions.slice() },
      point(hit) { check(); return point(hit) },
      render() { check(); present(); dirty=false },
      stroke, pick, resize, dispose
    }
    return {
      player, advance, resetClock, ready: resetClock,
      resize(w,h) { camera.aspect=w/h; dirty=true }
    }
  }
  return {projection:[32,1,.01,100],prepare,controls}
}
