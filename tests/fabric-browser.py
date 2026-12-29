"""Hardware browser checks for the standalone engine and three-colour shawl.
Run npm run build first. No external models, URLs, credentials or screenshots required.
"""
import argparse
import json
import subprocess
from pathlib import Path
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright
from fabric_console import monitor, assert_valid
from consumer import serve

ROOT = Path(__file__).resolve().parents[1]


def binary():
    code = """import {fabricGLB} from './tests/fabric-glb.mjs'
              process.stdout.write(Buffer.from(fabricGLB({skin:true})))"""
    return subprocess.check_output(['node', '--input-type=module', '-e', code], cwd=ROOT)


def exercise(page, url, gl, glb):
    host = urljoin(url, 'unrelated.html')
    page.route(host, lambda r: r.fulfill(content_type='text/html', body="""<!doctype html>
      <link rel="icon" href="data:,"><canvas width="480" height="420"></canvas>
      <canvas width="240" height="200"></canvas>"""))
    traffic = []
    page.on('request', lambda r: traffic.append(r.url) if r.url.startswith('http') else None)
    page.goto(host)
    result = page.evaluate("""async ([gl, bytes]) => {
      const assert = (yes, message) => { if (!yes) throw Error(message) }
      const { createFabric, createFabricMesh, gridIndices, createFrameMotion, parseOBJ, loadFabricModel } =
        await import('./lib/fabric.js')
      const [a,b] = document.querySelectorAll('canvas')
      const mesh = createFabricMesh(parseOBJ('v -0.5 -0.5 0\\nv .5 -.5 0\\nv .5 .5 0\\nv -.5 .5 0\\nf 1 2 3 4').mesh)
      const mobile = {webgl: gl, autoplay:false, autoResize:false, interactive:false, pixelRatio:1}
      const raised = mesh.positions.map((x,i)=>i%3===2?.15*(i/3):x)
      const motion = createFrameMotion(mesh,{times:[0,1],frames:[mesh.positions,raised],loop:false})
      const input = {weave:'twill',color:0x808080,weft:0xb0b0b0,pitchMM:[.5,.5],
        thicknessMM:1,roughness:.4,absorption:1,scattering:1,anisotropy:.7,sheen:.5,relief:.3}
      let rejected=0
      for (const material of [undefined,'satin',{...input,preset:'x'}]) {
        try { await createFabric(a,{...mobile,mesh,motion,material}) }
        catch(error) { if (/material object/.test(error.message)) rejected++ }
      }
      assert(rejected===3,'missing or named material was accepted')
      const p = await createFabric(a,{...mobile,mesh,motion,material:input})
      const snapshot = document.createElement('canvas')
      snapshot.width = a.width
      snapshot.height = a.height
      const ctx = snapshot.getContext('2d',{willReadFrequently:true})
      const pixels = () => {
        p.render()
        ctx.clearRect(0,0,a.width,a.height)
        ctx.drawImage(a,0,0)
        return ctx.getImageData(0,0,a.width,a.height).data
      }
      function diff(x,y) {
        let count=0
        for (let i=0;i<x.length;i+=4) if (Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])>5) count++
        return count
      }
      const stats = x => {
        let n=0, black=0
        for (let i=0;i<x.length;i+=4) if (x[i+3]>250) {
          n++
          if (Math.max(x[i],x[i+1],x[i+2])<20) black++
        }
        return {n,black}
      }
      const shot = pixels(), hit=p.pick(.5,.5)
      assert(hit && Math.abs(hit.point[2])<1e-6,'ray missed the surface')
      assert(stats(shot).n > 20000,'empty draw')
      p.seek(.67)
      const pose = p.positions()
      const folded = pixels()
      assert(diff(folded,shot) > 5000 && p.point(hit)[2] > 0,'clip had no effect')
      p.setMaterial({...input,color:0xeeeeee,fuzz:.65})
      const raisedFibres = pixels()
      assert(p.positions().every((v,i)=>v===pose[i]) && p.time===.67,'dye reset the geometry')
      assert(diff(raisedFibres,folded)>5000 && stats(raisedFibres).black===0,'pile or dye failure')
      p.setMaterial(input)
      assert(diff(folded,pixels())<12,'round trip left ghost texture or fibres')
      p.setLight({keyPower:.05,rimPower:4})
      const relit=diff(folded,pixels())
      assert(relit>2000 && p.time===.67,'relighting failed')
      p.setLight({keyPower:1.32,rimPower:1.56})
      p.track(hit)
      assert(Math.abs(p.pick(.5,.5).point[2]-p.point(hit)[2])<1e-4,'wrong tracked point')
      p.track(null)
      p.setView({zoom:20})
      p.setMaterial({...input,angle:0})
      const aligned=pixels()
      p.setMaterial({...input,angle:Math.PI/2})
      const rotated=diff(aligned,pixels())
      assert(rotated>500,'yarn direction has no effect')
      const print={width:1,height:1,data:Uint8Array.of(5,80,220,255)}
      p.setMaterial({...input,weave:['100','011'], map:print})
      const printed=pixels()
      p.setMaterial({...input,weave:['100','011']})
      assert(diff(printed,pixels())>1000,'RGBA print has no effect')
      p.setView({zoom:1})
      let failed=0
      try {await createFabric(a,{...mobile,mesh})} catch (e) {if (/Dispose/.test(e.message)) failed++}
      try {p.setMesh({positions:[1]})} catch {failed++}
      try {p.setMaterial({weave:'invalid'})} catch {failed++}
      try {p.setMotion({sample(){}})} catch {failed++}
      const previous=p.material
      try {p.setMaterial('removed')} catch {failed++}
      try {p.setMaterial({...input,preset:'x'})} catch {failed++}
      assert(previous===p.material && failed===6 && p.time===.67,'failed updates must leave the last valid state in place')
      const nx=23,ny=15,positions=[]
      for(let i=0;i<=ny;i++)for(let j=0;j<=nx;j++)positions.push(j/nx-.5,i/ny-.5,0)
      const other={positions,indices:gridIndices(nx,ny)}
      const second = await createFabric(b,{...mobile,mesh:other,material:input})
      assert(second.info.vertices===384 && !second.playing,'second surface')
      second.resize(211,197,1)
      assert(b.width===211 && a.width===480,'cross-instance resize')
      const secondHit = second.stroke(.5,.5,.24,.03)
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      assert(secondHit && second.positions().some((x,i)=>x!==Math.fround(positions[i])),'stroke lost')
      await second.dispose()
      await second.dispose()
      assert(p.info.vertices===4 && p.time===.67,'clearing a neighbour changed playback')
      p.play()
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      p.pause()
      assert(p.time>.67,'clock did not resume')
      p.setMesh(other)
      assert(p.info.vertices===384 && p.duration===null && !p.playing,'old clip leaked onto a new mesh')
      const info=p.info
      p.setMotion({sample(t,rest,out){
        out.set(rest)
        for(let k=0;k<out.length;k+=3)out[k]+=10+t
      }})
      assert(Math.abs(p.pick(.5,.5).point[0]-10)<1e-5,'initial pose was off screen')
      p.seek(10)
      p.fit()
      assert(Math.abs(p.pick(.5,.5).point[0]-20)<1e-5,'fit failed')
      const rig = await loadFabricModel(new File([Uint8Array.from(bytes)],'square.glb'))
      assert(rig.clips.length===2,'lost local animation clips')
      p.setMesh(rig.mesh,rig.clips[0])
      const start=p.positions()
      p.seek(1)
      assert(p.info.triangles===2 && p.positions().some((x,i)=>x!==start[i]),'GLB skin did not move')
      p.setMotion(rig.clips[1])
      p.seek(1)
      assert(p.positions().some((x,i)=>x!==start[i]),'GLB clip switch')
      const flat=await loadFabricModel(new File(['v -1 0 0\\nv 1 0 0\\nv 0 0 2\\nf 1 2 3\\n'],'flat.obj'))
      p.setMesh(flat.mesh)
      assert(p.info.triangles===1 && !p.playing && !p.duration,'OBJ retained a clip')
      await p.dispose()
      const again = await createFabric(a,{...mobile,mesh,material:input})
      await again.dispose()
      assert(a.width===480 && a.height===420,'intrinsic size not restored')
      return {backend:info.backend,covered:stats(shot).n,posePixels:diff(folded,shot),
        materialPixels:diff(raisedFibres,folded),relit,rotated,touched:secondHit}
    }""", [gl, list(glb)])
    assert result['backend'] == ('WebGL 2' if gl else 'WebGPU'), result
    assert set(traffic) == {host, urljoin(url,'lib/fabric.js')}, traffic
    print('Independent', json.dumps(result), flush=True)


DYES = ['原绒白', '茜草红', '藏青蓝']


def shawl(page, url, gl):
    # The retired demo path may still be bookmarked under a project prefix.
    requests = []
    page.on('request', lambda r: requests.append(r.url) if r.url.startswith('http') else None)
    if not gl:
        page.goto(urljoin(url, 'examples/fabric/?material=cashmere'), wait_until='commit')
        page.wait_for_url(url)
    else:
        page.goto(url + '?renderer=webgl')
    page.wait_for_selector('body.ready #stage')
    assert not any('/examples/fabric/' in q and q.endswith(('.css', '.js')) for q in requests)
    assert not any('/lib/' in q for q in requests)
    check_film(page, gl)
    for w,h in [(320,720),(390,844),(610,840),(790,730),(820,800),(1366,768)]:
        page.set_viewport_size({'width':w,'height':h})
        page.wait_for_function("""() => {
          const c=document.querySelector('#stage').getBoundingClientRect()
          return c.width===innerWidth && c.height===innerHeight
        }""")
        assert page.evaluate("""document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.swatches button')].every(button=>{
              const b=button.getBoundingClientRect()
              return b.left>=0 && b.right<=innerWidth && b.bottom<=innerHeight && b.width>0
            })"""), (w,h)
    print('Single page',page.get_attribute('body','data-api'),'three dyes, three shots, hem tracking, six widths',flush=True)


def check_film(page, gl):
    assert page.get_attribute('body','data-api') == ('WebGL 2' if gl else 'WebGPU')
    assert page.get_attribute('body','data-strain')=='wasm'
    assert page.get_attribute('body','data-optics')=='hybrid'
    assert page.get_attribute('#toggle','aria-label')=='播放'
    assert page.locator('#models,#materials,#upload,#cloth').count()==0
    buttons = page.locator('.swatches button')
    assert buttons.evaluate_all('buttons=>buttons.map(b=>b.title)')==DYES
    assert page.inner_text('#dye')==DYES[0]
    # Exclude the labels and controls: require actual changes on the canvas.
    w,h=page.viewport_size.values()
    rect={'x':w*.3,'y':h*.2,'width':w*.6,'height':h*.6}
    def image():
        page.evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
        return page.screenshot(clip=rect,animations='disabled')
    frames=set()
    for index,name in enumerate(['回旋','临风','入微']):
        if index:
            page.click('#next')
        assert page.get_attribute('#name','aria-label')==name
        assert page.inner_text('#number')==f'0{index+1}'
        for i,dye in enumerate(DYES):
            buttons.nth(i).click()
            assert page.inner_text('#dye')==dye
            assert page.locator('.swatches [aria-pressed=true]').count()==1
            assert buttons.nth(i).get_attribute('aria-pressed')=='true'
            frames.add(image())
    assert len(frames)==9, 'repeated shot or dye'
    page.click('#macro')
    assert page.get_attribute('#macro','aria-pressed')=='true'
    still=image()
    assert still not in frames
    page.click('#toggle')
    assert page.get_attribute('#toggle','aria-label')=='暂停'
    page.wait_for_timeout(280)
    assert image()!=still
    page.click('#toggle')
    assert page.get_attribute('#macro','aria-pressed')=='true'
    page.click('#macro')
    page.click('#frame')
    assert page.get_attribute('#folio','data-view')=='wide'
    page.click('#frame')
    page.click('#next')
    assert page.get_attribute('#name','aria-label')=='回旋'
    assert page.inner_text('#dye')==DYES[2]


def offline(page, url, gl):
    page.context.set_offline(True)
    traffic = []
    page.on('request', lambda r: traffic.append(r.url[:120]) if r.url.startswith('http') else None)
    home = (ROOT / 'dist' / 'Pashmina.html').as_uri()
    page.goto(home + ('?renderer=webgl' if gl else ''))
    page.wait_for_selector('body.ready #stage')
    check_film(page, gl)
    assert not traffic, traffic
    print('Offline',page.get_attribute('body','data-api'),'original three-colour shawl, no HTTP requests',flush=True)


def main(args):
    with serve(args.url) as url, sync_playwright() as playwright:
        b=playwright.chromium.launch(executable_path=args.browser,headless=True,
            args=['--enable-gpu','--mute-audio','--disable-extensions','--disable-background-networking'])
        errors=[]
        try:
            glb=binary()
            for gl in (False,True):
                checks = [exercise,shawl]
                if not args.url:
                    checks.insert(0,offline)
                for check in checks:
                    page=b.new_page(viewport={'width':1200,'height':750},reduced_motion='reduce')
                    page.set_default_timeout(60000)
                    monitor(page, errors)
                    page.on('response',lambda r:errors.append(str(r.status)+' '+r.url[:100]) if r.status>=400 else None)
                    check(page,url,gl,*([glb] if check==exercise else []))
                    assert_valid(page, errors)
                    page.close()
        finally:
            if errors:
                print('Errors', errors[:3])
            b.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser')
    parser.add_argument('--url')
    main(parser.parse_args())
