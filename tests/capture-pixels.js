// Called inside each same-origin test frame. Copy the actual presentation
// texture before returning from the RAF that submitted the drawing commands.
function pixels() {
  if (window === parent) return
  const proto = GPUCanvasContext.prototype
  const {configure, getCurrentTexture} = proto
  let device, screen, readback, busy = false
  proto.configure = function (options) {
    if (this.canvas.id === 'stage') device = options.device
    return configure.call(this,options)
  }
  proto.getCurrentTexture = function () {
    const current = getCurrentTexture.call(this)
    if (this.canvas.id === 'stage') screen = current
    return current
  }
  // Let the slower of the two pages control the pace. The comparator holds
  // at most one mapped image per side, regardless of the replay length.
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = fn => raf(function resume(t) {
    if (busy) return raf(resume)
    fn(t)
  })
  return async index => {
    const {width,height,format} = screen
    const bytesPerRow = width * 4
    if (width !== 1920 || height !== 1080 || !['rgba8unorm','bgra8unorm'].includes(format))
      throw Error('Unexpected presentation texture')
    busy = true
    if (!readback) {
      const {vendor,architecture,isFallbackAdapter} = device.adapterInfo
      window.__moves.adapter = [vendor,architecture,isFallbackAdapter]
      window.__moves.format = format
      device.addEventListener('uncapturederror',e=>window.__moves.errors.push(e.error.message))
      readback = device.createBuffer({size:bytesPerRow * height, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ})
    }
    const commands = device.createCommandEncoder()
    commands.copyTextureToBuffer({texture:screen}, {buffer:readback,bytesPerRow}, [width,height])
    device.queue.submit([commands.finish()])
    screen = null
    await readback.mapAsync(GPUMapMode.READ)
    try {
      const words = new Uint32Array(readback.getMappedRange())
      await parent.compareFrame(window.name, index, words)
    } finally {
      readback.unmap()
      busy = false
    }
  }
}

// In the parent the mapped images are available together, without screenshots,
// PNG quantization, cross-process transfer of frame data or a video encoder.
function pair() {
  const result = window.images = []
  const waiting = {}
  const digest = async words => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',words)),
    x => x.toString(16).padStart(2,'0')).join('')
  window.compareFrame = (side, index, words) => new Promise((resolve,reject) => {
    waiting[side] = {index,words,resolve,reject}
    if (!waiting.before || !waiting.after) return
    const {before,after} = waiting
    delete waiting.before
    delete waiting.after
    async function compare() {
      const a = before.words, b = after.words
      if (before.index !== after.index || index !== result.length || a.length !== 1920*1080 || a.length !== b.length)
        throw Error('Frame alignment failed')
      let changed = 0, peak = 0, aboveOne = 0
      for (let k=0; k<a.length; k++) {
        const x = a[k], y = b[k]
        if (x === y) continue
        changed++
        let delta = 0
        for (let s=0;s<32;s+=8)
          delta = Math.max(delta,Math.abs((x>>>s & 255) - (y>>>s & 255)))
        if (delta > 1) aboveOne++
        peak = Math.max(peak,delta)
      }
      const [left,right] = await Promise.all([digest(a),digest(b)])
      result.push({changed,peak,aboveOne,left,right})
    }
    compare().then(() => {before.resolve();after.resolve()},
      error => {before.reject(error);after.reject(error)})
  })
}
