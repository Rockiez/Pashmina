"""Read both 1080p presentation textures for every frame of a synchronized replay."""
import argparse
import hashlib
import json
import runpy
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright
from fabric_console import monitor, assert_valid

HERE = Path(__file__).resolve().parent
CASES = runpy.run_path(str(HERE / 'motion-browser.py'))['CASES']


def replay(browser, args, case, query, n, hz):
    page = browser.new_page(viewport={'width': 1920, 'height': 1080}, device_scale_factor=1,
                            reduced_motion='no-preference')
    errors = []
    monitor(page, errors)
    hook = (HERE / 'capture-motion.js').read_text(encoding='utf-8')
    probe = (HERE / 'capture-pixels.js').read_text(encoding='utf-8')
    settings = json.dumps(dict(n=n, hz=hz, touch=case == 'stroke'))
    page.add_init_script(probe + '\nif (window === parent) pair(); else (' +
                         hook + ')(' + settings + ', pixels())')
    urls = {'/before': args.reference, '/after': args.page}
    def serve(route):
        key = urlparse(route.request.url).path
        if key == '/':
            return route.fulfill(content_type='text/html',body='<!DOCTYPE html><body></body>')
        if key in urls:
            return route.fulfill(content_type='text/html',path=urls[key].resolve())
        route.abort()
    page.route('**/*',serve)
    page.goto('http://127.0.0.1/')
    # Share only an origin and a comparison function. Each instance owns its
    # adapter, queue, motion worker, action history and time. Avoid shared IDB.
    page.evaluate("""query => {
      for (const name of ['before','after']) {
        const frame = document.createElement('iframe')
        frame.name = name
        frame.style = 'position:absolute;inset:0;border:none;width:100%;height:100%;opacity:.995'
        frame.src = '/' + name + '?' + query
        document.body.appendChild(frame)
      }
    }""",query + '&play=1&perf=1&textureCache=0&replay=' + case)
    page.wait_for_function("""() => {
        const list=[frames.before.__moves,frames.after.__moves]
        return list.some(r=>r?.errors.length) || list.every(r=>r?.done)
    }""", polling=150, timeout=240000)
    assert_valid(page, errors)
    a,b = page.evaluate("""() => [frames.before,frames.after].map(f=>({
      ...f.__moves, api:f.document.body.dataset.api, optics:f.document.body.dataset.optics,
      strain:f.document.body.dataset.strain, fallbacks:f.paperPerformance?.fallbacks
    }))""")
    for side in [a,b]:
        assert not side['errors'],side['errors']
        assert side['api']=='WebGPU' and side['optics']=='hybrid' and not side['adapter'][2]
        assert len(side['rows'])==n and len({x['sha'] for x in side['rows']})>1
        if case=='stroke':
            assert side['events']==42 and any(x['stroke'] for x in side['rows'])
    assert b['strain']=='wasm' and b['fallbacks']==0
    assert a['format']==b['format'] and a['adapter']==b['adapter']
    pixels = page.evaluate('images')
    page.close()
    assert len(pixels)==n
    assert all((x['left']==x['right'])==(x['changed']==0) for x in pixels)
    assert all(len({x[k] for x in pixels})>1 for k in ('left','right'))
    stats = dict(frames=n,hz=hz,adapter=b['adapter'],format=b['format'],
                 mismatchedSubmissions=sum(left!=right for left,right in zip(a['rows'],b['rows'])),
                 uniqueFrames=[len({p[k] for p in pixels}) for k in ('left','right')],
                 exactFrames=sum(x['changed']==0 for x in pixels),
                 changedPixels=sum(x['changed'] for x in pixels),
                 maxPixels=max(x['changed'] for x in pixels),
                 maxCode=max(x['peak'] for x in pixels),
                 aboveOne=sum(x['aboveOne'] for x in pixels))
    print(case, json.dumps(stats),flush=True)
    return dict(stats=stats,pixels=pixels)


def run(args):
    def digest(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()
    result = dict(reference=digest(args.reference),candidate=digest(args.page),size=[1920,1080],cases={})
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True, executable_path=args.browser,
            args=['--enable-gpu','--disable-accelerated-2d-canvas','--disable-extensions','--mute-audio'])
        result['browser']=browser.version
        try:
            for case,query,n,hz in CASES:
                result['cases'][case]=replay(browser,args,case,query,n,hz)
        finally:
            browser.close()
    if args.output:
        args.output.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
    for name,case in result['cases'].items():
        stats=case['stats']
        assert stats['mismatchedSubmissions']==stats['aboveOne']==0, (name,stats)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference',required=True,type=Path)
    parser.add_argument('--page',type=Path,default=HERE.parent/'dist/Pashmina.html')
    parser.add_argument('--output',type=Path)
    parser.add_argument('--browser')
    run(parser.parse_args())
