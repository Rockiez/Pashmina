"""Instrument a single active surface. Times are wall clock, not GPU timestamps."""
import argparse
import json
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright
from consumer import serve
from fabric_console import monitor, assert_valid


def main(args):
    with serve(None) as url, sync_playwright() as p:
        browser = p.chromium.launch(executable_path=args.browser, headless=True,
                                    args=['--enable-gpu', '--disable-extensions', '--mute-audio'])
        try:
            page = browser.new_page(viewport={'width': 1280, 'height': 720}, device_scale_factor=1)
            errors = []
            monitor(page, errors)
            host = urljoin(url, 'benchmark.html')
            page.route(host, lambda r: r.fulfill(content_type='text/html',
                body='<!doctype html><link rel="icon" href="data:,"><canvas width="1280" height="720"></canvas>'))
            page.goto(host)
            result = page.evaluate("""async () => {
              let queue, adapter
              const original = GPUAdapter.prototype.requestDevice
              GPUAdapter.prototype.requestDevice = async function(...args) {
                const device = await original.apply(this,args)
                queue = device.queue
                const info = this.info
                adapter = [info.vendor,info.architecture,info.isFallbackAdapter]
                return device
              }
              const {createFabric,boundaryLoops}=await import('./lib/fabric.js')
              const {createShawlModel}=await import('./lib/shawl.js')
              const {cashmere}=await import('./lib/cashmere.js')
              const table = []
              const {mesh,clips} = await createShawlModel()
              const canvas = document.querySelector('canvas')
              const p = await createFabric(canvas,{mesh,material:cashmere(),autoplay:false,interactive:false})
              if (p.info.backend !== 'WebGPU' || !queue || adapter[2]) throw Error('Hardware WebGPU required')
              const stats = a => {
                a.sort((x,y)=>x-y)
                const at = t => a[Math.ceil(t*a.length)-1].toFixed(2)
                return {p50:+at(.5),p95:+at(.95)}
              }
              const view={yaw:1.37,pitch:.25,zoom:1.26}
              const edge=i=>mesh.uv[2*i]===0 || mesh.uv[2*i]===1
              const fringe={lengthMM:37,spacingMM:4.8,strands:4,select:({a,b})=>edge(a)&&edge(b)}
              for (const shape of ['shawl','binding']) {
                p.setMesh(mesh,clips[0],{shell:{hem:.86},fringe,viewLayers:true})
                p.setView(view)
                if (p.material.family!=='cashmere') throw Error('Unexpected material')
                if(!p.info.strands || p.info.skins!==2 || !p.info.viewLayers) throw Error('Incomplete geometry')
                if(shape==='binding'){
                  const [rim]=boundaryLoops(mesh)
                  p.track(p.rim(0,Math.floor(rim.length/6)))
                  p.setView({zoom:view.zoom*p.viewWidth/.032})
                }
                const solve=[], draw=[], drain=[], interval=[]
                let last
                for(let i=-30;i<180;i++){
                  await new Promise(resolve=>requestAnimationFrame(resolve))
                  const start = performance.now()
                  p.seek((i+30)/60)
                  const solved = performance.now()
                  p.render()
                  const submitted = performance.now()
                  await queue.onSubmittedWorkDone()
                  if(i>=0){
                    drain.push(performance.now()-start)
                    solve.push(solved-start)
                    draw.push(submitted-solved)
                    interval.push(start-last)
                  }
                  last=start
                }
                if(shape==='binding' && !(p.info.visibleTurns && Math.abs(p.viewWidth-.032)<1e-6))
                  throw Error('Unresolved binding')
                table.push({shape,mat:p.material.family,...p.info,frames:draw.length,pose:stats(solve),draw:stats(draw),
                            throughQueue:stats(drain),interval:stats(interval)})
              }
              await p.dispose()
              return {adapter, width:canvas.width, height:canvas.height, table}
            }""")
            assert_valid(page, errors)
            print(json.dumps({'browser':browser.version, **result}, indent=2))
        finally:
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser')
    main(parser.parse_args())
