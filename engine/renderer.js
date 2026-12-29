import { PerspectiveCamera, Scene } from 'three/webgpu'
import { assembleFabric } from './assembly.js'
import { checkCanvas, mountTextile } from './runtime.js'
import { fabricView } from './viewer.js'

// One public entry, one canvas owner and one submission loop. A design
// supplies a mesh recipe, controller and framing data. It cannot replace
// the stage scheduler or the WebGPU/WebGL renderer.
export async function createFabric(canvas, options = {}) {
  checkCanvas(canvas)
  const design = options.design?.(canvas) ?? fabricView(options)
  const scene = new Scene()
  const camera = new PerspectiveCamera(...design.projection)
  return mountTextile(canvas, options, async runtime => {
    const {renderer, onDispose, signal} = runtime
    const context = {...runtime, canvas, scene, camera}
    const recipe = await design.prepare(context)
    let body
    try { body=assembleFabric(context,recipe) }
    catch (error) { recipe.surface?.dispose(); throw error }
    onDispose(() => { body.dispose(); body.surface?.dispose() })
    function replace(next) {
      const replacement = assembleFabric(context,next)
      body.dispose()
      if (body.surface !== replacement.surface) body.surface?.dispose()
      body = replacement
      return body
    }
    function present() { body.render(body.lens) }
    const control = design.controls(context,body,replace,present)
    function tick(now) {
      if (signal.aborted || document.hidden) {
        control.resetClock()
        return
      }
      const frame = control.advance(now)
      if (!frame) return
      if (frame.pose) body.pose(frame.pose)
      if (frame.breeze !== undefined) {
        if (frame.shortOnly) body.fibres.tuftBreeze(frame.breeze)
        else body.fibres.breeze(frame.breeze)
      }
      present()
      control.presented?.(now,frame)
      return true
    }
    return {...control, tick}
  })
}
