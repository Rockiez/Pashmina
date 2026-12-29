import { FrontSide, Mesh } from 'three/webgpu'

// Both the light and the view see entering intersections of a solid
// shell. A centre sheet is intentionally two-sided. Apply exactly the
// displacement program of the visible cloth in every depth material.
export function entryProxy(cloth,passes) {
  const coat=cloth.userData.coat
  const stream=coat?.gpu??cloth.userData.stream
  for(const material of passes){
    if(coat?.closed)material.side=FrontSide
    stream?.apply(material)
  }
  const proxy=new Mesh(coat?.closed?coat.mesh.geometry:cloth.geometry,passes[0])
  proxy.frustumCulled=false
  return proxy
}

// Draw successive blocker depths into distinct attachments. A sample
// reads only the preceding attachment. Resolve before filtering: Three
// r188 on WebGL 2 otherwise builds the mip chain before resolving MSAA.
export function drawCrossings(renderer,scene,eye,mesh,passes,targets,filtered=false) {
  const saved=renderer.getRenderTarget()
  const manual=filtered && renderer.backend.isWebGLBackend===true
  try {
    for(let i=0;i<targets.length;i++){
      const target=targets[i]
      if(filtered){
        target.texture.mipmapsAutoUpdate=!manual
        scene.name=target.texture.name
      }
      mesh.material=passes[i]
      renderer.setRenderTarget(target)
      renderer.render(scene,eye)
      if(filtered)renderer.setRenderTarget(saved)
      if(manual)renderer.backend.generateMipmaps(target.texture)
    }
  } finally {
    if(renderer.getRenderTarget()!==saved)renderer.setRenderTarget(saved)
  }
}
