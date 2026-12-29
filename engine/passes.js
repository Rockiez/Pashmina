// A pass only receives its current input. A rear light sees the finished
// skins first, the view-ray stack sees the lit backdrop, and the camera
// sees the same surface and fibre transforms, all in one frame.
export function fabricPasses({renderer,scene,camera}, cloth, optics = {}, afterPass) {
  const {prepare, illumination, backdrop, depth, air, lens} = optics
  function draw(view) {
    prepare?.(view)
    illumination?.render(renderer, cloth)
    backdrop?.render?.(renderer)
    afterPass?.('shadow')
    depth?.render(renderer, cloth, camera, backdrop?.radiance)
    afterPass?.('underlayer')
    air?.render(renderer, cloth, view)
    afterPass?.('air')
    if (lens) lens.render()
    else renderer.render(scene, camera)
    afterPass?.('camera')
  }
  draw.dispose = () => optics.dispose?.()
  if (optics.linearTarget) draw.linearTarget = optics.linearTarget
  if (optics.surroundTargets) draw.surroundTargets = optics.surroundTargets
  return draw
}
