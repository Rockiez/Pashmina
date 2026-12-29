"""A/A, B/B and A/B against a preserved standalone shawl on the same GPU."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CASES = {
    'hero': 'shot=1&frame=276',
    'micro': 'sample=fly&mm=15&color=blue',
    'tufts': 'sample=tufts',
    'ivory': 'sample=ivory',
    'red': 'sample=red',
    'fleece': 'sample=fleece',
    'wind': 'film=wind&frame=99',
    'fold': 'shot=2&frame=544',
    'backlight': 'film=beam&frame=187',
    'portrait': 'shot=1&frame=276',
    'phoneMacro': 'sample=fly&mm=15&color=blue'
}

SDK_CASES = {
    'spiral':'shot=spiral',
    'gust':'shot=gust&color=0xa4513f',
    'detail':'shot=detail&color=0x495f6f',
    'micro':'shot=spiral&hem=15',
    'phoneMacro':'shot=spiral&hem=15'
}


def sdk_host(page, legacy):
    # A blank consumer imports either the archived drop-in or the three
    # current public modules. No site script, hidden preview or GPU mock.
    url='http://127.0.0.1:5199/'
    boot=("""
      import {createPashmina} from './pashmina.js'
      const mount=createPashmina
    """ if legacy else """
      import {createFabric} from './fabric.js'
      import {shawlDesign} from './shawl.js'
      const mount=(c,o)=>createFabric(c,shawlDesign(o))
    """)
    html="""<!doctype html><link rel="icon" href="data:,">
    <style>*{margin:0}canvas{display:block;width:100vw;height:100vh}</style>
    <canvas id="stage"></canvas><script type="module">"""+boot+"""
    const q=new URLSearchParams(location.search)
    const options={shot:q.get('shot'),autoplay:false,worker:false,cache:false}
    if(q.has('hem')) options.hemMM=Number(q.get('hem'))
    if(q.has('color')) options.color=Number(q.get('color'))
    // Signal the capture hook in the exact frame that submitted the draw.
    const context=GPUCanvasContext.prototype, original=context.getCurrentTexture
    context.getCurrentTexture=function(){
      const texture=original.call(this)
      if(this.canvas.id==='stage') document.body.classList.add('ready')
      return texture
    }
    const p=await mount(document.getElementById('stage'),options)
    const d=document.body.dataset
    d.api=p.info.backend
    d.optics=p.info.optics
    d.strain=p.info.strain
    d.tracking=String(p.tracking)
    </script>"""
    def serve(route):
        name=urlparse(route.request.url).path.lstrip('/')
        if not name:
            return route.fulfill(content_type='text/html',body=html)
        if legacy and name=='pashmina.js':
            return route.fulfill(content_type='text/javascript',path=legacy)
        if not legacy and name in ('fabric.js','cashmere.js','shawl.js'):
            return route.fulfill(content_type='text/javascript',path=ROOT/'lib'/name)
        route.abort()
    page.route('**/*',serve)
    return url


def digest(data):
    return hashlib.sha256(data).hexdigest()


def capture(page, html, query, errors):
    url=html if isinstance(html,str) else html.resolve().as_uri()
    page.goto(url+'?'+query, wait_until='domcontentloaded')
    if isinstance(html,str):
        page.wait_for_function("document.body.dataset.api!==undefined")
        assert page.evaluate("document.body.dataset.strain==='wasm'")
        assert page.evaluate("document.body.dataset.tracking==='true'")==('hem=' in query)
    page.wait_for_function('window.__cap?.captured && document.body.dataset.textureWrite!=="pending"',
                           timeout=45000)
    data = page.evaluate('__cap')
    assert not data['errors'] and not errors, (data['errors'], errors)
    assert page.evaluate("document.body.dataset.api==='WebGPU' && document.body.dataset.optics==='hybrid'")
    assert not data['adapter'][2]
    screen = data['outputs'][-1]
    assert screen['id']=='screen' and screen['format'] in ('bgra8unorm','rgba8unorm')
    size = page.viewport_size
    assert (screen['w'],screen['h']) == (size['width'],size['height'])
    pixels = base64.b64decode(page.evaluate('__pixels64()'))
    assert len(pixels)==screen['w']*screen['h']*4 and digest(pixels)==screen['sha']
    return data,pixels


def compare(a,b):
    first,left = a
    second,right = b
    for key in ('programs','samplers','pipeline','draws','inputs','buffers','textures','passes','ink'):
        assert first[key] == second[key], key
    ids = {x['id'] for x in first['inputs'] if x['kind']=='texture'}
    ids.update(x['id'] for x in first['outputs'] if x['label'].startswith('Kashmir'))
    assert len(first['outputs']) == len(second['outputs'])
    changed = []
    for x,y in zip(first['outputs'],second['outputs']):
        if x['id'] in ids:
            assert x == y, (x['id'],x['label'],x['level'])
        elif x != y:
            changed.append([x['id'],x['level']])
    assert ids and ids == {x['id'] for x in first['outputs'] if x['id'] in ids}
    different,peak = 0,0
    if left != right:
        for i,(x,y) in enumerate(zip(memoryview(left).cast('I'),memoryview(right).cast('I'))):
            if x != y:
                different += 1
                for j in range(4*i,4*i+4):
                    peak=max(peak,abs(left[j]-right[j]))
    assert peak <= 1, (different,peak)
    return dict(pixels=different, maxCode=peak, changedTargets=changed)


def run(args):
    result={'reference':digest(args.reference.read_bytes()),'candidate':digest(args.page.read_bytes()),'scenes':{}}
    errors=[]
    plates={}
    if args.report:
        from fabric_proof import plate, report
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.browser,headless=True,
            args=['--enable-gpu','--disable-accelerated-2d-canvas','--disable-extensions','--mute-audio'])
        result['browser']=browser.version
        try:
            pages=[]
            for _ in range(2):
                page = browser.new_page(device_scale_factor=1,reduced_motion='no-preference')
                page.add_init_script(path=ROOT/'tests'/'capture-webgpu.js')
                page.on('pageerror',lambda e:errors.append(str(e)[:350]))
                page.on('console',lambda m:errors.append(m.text[:350]) if m.type=='error' else None)
                pages.append(page)
            source, target, cases=args.reference,args.page,CASES
            if args.sdk:
                source=sdk_host(pages[0],args.reference)
                target=sdk_host(pages[1],None)
                result['candidate']={name:digest((ROOT/'lib'/name).read_bytes())
                                     for name in ('fabric.js','cashmere.js','shawl.js')}
                cases=SDK_CASES
            for name, query in cases.items():
                width,height=(390,844) if name in ('portrait','phoneMacro') else (1920,1080)
                for page in pages:
                    page.set_viewport_size({'width':width,'height':height})
                a=capture(pages[0],source,query,errors)
                b=capture(pages[1],target,query,errors)
                c=capture(pages[1],target,query,errors)
                d=capture(pages[0],source,query,errors)
                stats={'query':query,'size':[width,height],'adapter':a[0]['adapter'],
                       'inputs':len(a[0]['inputs']),'shaders':len(a[0]['programs']),
                       'AA':compare(a,d),'AB':compare(a,b),'BB':compare(b,c),'AB2':compare(d,c)}
                result['scenes'][name]=stats
                if args.report:
                    plates[name]=plate(a,b)
                print(name,{k:stats[k]['pixels'] for k in ['AA','AB','BB','AB2']},flush=True)
        finally:
            browser.close()
    if args.report:
        report(args.report,result,plates,args.playback)
    if args.output:
        args.output.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference',required=True,type=Path)
    parser.add_argument('--page',type=Path,default=ROOT/'dist'/'Pashmina.html')
    parser.add_argument('--output',type=Path)
    parser.add_argument('--report',type=Path,help='Save a local split view of the original GPU readbacks')
    parser.add_argument('--playback',type=Path,nargs=3,metavar=('AB','AA','BB'),
                        help='add motion-pixels JSON for cross-build, reference repeat and candidate repeat')
    parser.add_argument('--sdk',action='store_true',
                        help='compare split modules against --reference path/to/archived/lib/pashmina.js')
    parser.add_argument('--browser')
    args=parser.parse_args()
    if args.playback and (args.sdk or not args.report):
        parser.error('--playback requires a standalone HTML comparison with --report')
    run(args)
