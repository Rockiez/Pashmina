import { WebGPURenderer } from 'three/webgpu'

// One owner per canvas, including when two independently bundled entry points
// are on the same page. No shared scene state, clocks or GPU caches.
const owner = Symbol.for('@rockiez/pashmina.canvas')

export function finite(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(name + ' must be a finite number')
  return value
}

export function checkCanvas(canvas) {
  if (!canvas?.getContext || !canvas?.getBoundingClientRect) throw new TypeError('Expected an HTML canvas')
  if (canvas[owner]) throw Error('Dispose the current textile instance before reusing its canvas')
}

// A profile supplies just the viewport transform, timeline and render passes.
// Wait for the first actual draw before handing the controller to the caller.
export async function mountTextile(canvas, options, setup) {
  checkCanvas(canvas)
  const inherited = canvas.computedStyleMap?.()
  const intrinsic = ['width', 'height'].every(k => inherited ? String(inherited.get(k)) === 'auto' :
    !canvas.style[k] && canvas[k] === canvas[k === 'width' ? 'clientWidth' : 'clientHeight'])
  const original = intrinsic ? { width: canvas.width, height: canvas.height } : null
  const events = new AbortController()
  const { signal } = events
  const renderer = new WebGPURenderer({
    canvas, antialias: true, alpha: true, powerPreference: 'high-performance', forceWebGL: options.webgl === true
  })
  canvas[owner] = true
  let observer, cleanup, view, width, height, closing
  function resize(w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height,
    ratio = options.pixelRatio ?? devicePixelRatio) {
    if (signal.aborted) return
    if (finite(w, 'width') <= 0 || finite(h, 'height') <= 0 || finite(ratio, 'pixelRatio') <= 0)
      throw new RangeError('width, height and pixelRatio must be positive')
    width = w
    height = h
    view.resize(w, h)
    renderer.setPixelRatio(Math.min(ratio, 2, Math.sqrt(3950000 / (w * h))))
    renderer.setSize(w, h, false)
  }
  async function close() {
    events.abort()
    observer?.disconnect()
    try {
      try {
        if (renderer.hasInitialized()) await renderer.setAnimationLoop(null)
      } finally { await cleanup?.() }
    } finally {
      try { await renderer.dispose() }
      finally {
        if (original) {
          for (const key of ['width', 'height']) {
            canvas[key] = original[key]
            if (canvas.style[key] === original[key] + 'px') canvas.style[key] = ''
          }
        }
        delete canvas[owner]
      }
    }
  }
  function dispose() { return closing ??= close() }
  try {
    view = await setup({
      renderer, signal, resize, dispose,
      onDispose(fn) { cleanup = fn }
    })
    if (original) {
      canvas.style.width = original.width + 'px'
      canvas.style.height = original.height + 'px'
    }
    resize()
    if (options.autoResize !== false) {
      window.addEventListener('resize', () => resize(), { signal })
      observer = new ResizeObserver(entries => {
        const { width: w, height: h } = entries[0].contentRect
        if (w && h && (w !== width || h !== height)) resize(w, h)
      })
      observer.observe(canvas)
    }
    document.addEventListener('visibilitychange', view.resetClock, { signal })
    view.start?.()
    await new Promise((resolve, reject) => {
      let started = false
      renderer.setAnimationLoop(now => {
        if (started) { view.tick(now); return }
        try {
          if (!view.tick(now)) return
          started = true
          view.ready?.()
          resolve()
        } catch (error) { reject(error) }
      }).catch(reject)
    })
    return view.player
  } catch (error) {
    try { await dispose() } catch (cleanup) { console.warn('Textile cleanup failed', cleanup) }
    throw error
  }
}
