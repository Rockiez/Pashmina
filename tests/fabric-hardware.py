"""Real render-target checks for moving folds. Requires npm ci and Playwright."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from fabric_console import monitor, assert_valid

ROOT = Path(__file__).resolve().parents[1]
SITE = 'http://127.0.0.1:5173/'
HTML = """<!doctype html><link rel="icon" href="data:,"><canvas></canvas>
<script type="importmap">{"imports":{
"three/webgpu":"/node_modules/three/build/three.webgpu.js",
"three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>"""


def serve(route):
    file = urlparse(route.request.url).path.lstrip('/')
    if not file:
        return route.fulfill(content_type='text/html', body=HTML)
    path = (ROOT/file).resolve()
    if not path.is_relative_to(ROOT) or not file.startswith(('node_modules/three/build/', 'engine/',
            'tests/fabric-crossings.js', 'tests/fabric-finish.js', 'lib/')):
        return route.abort()
    route.fulfill(path=path, content_type='text/javascript' if path.suffix=='.js' else 'application/json')


def main(args):
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=args.browser, headless=True,
            args=['--enable-gpu','--mute-audio','--disable-extensions','--disable-background-networking'])
        errors = []
        try:
            for gl in [False,True]:
                page = b.new_page(viewport={'width':1000,'height':800})
                page.route('**/*',serve)
                monitor(page, errors)
                page.goto(SITE)
                report = page.evaluate("""async gl=>{
                    const {crossings}=await import('./tests/fabric-crossings.js')
                    return crossings(document.querySelector('canvas'),gl)
                }""",gl)
                print(json.dumps(report),flush=True)
                assert report['backend']==('WebGL 2' if gl else 'WebGPU')
                assert_valid(page, errors)
                page.close()
                # The production bundles ship their own Three instance.
                # Use a new document, independent of the numerical harness.
                page=b.new_page()
                page.route('**/*',serve)
                monitor(page, errors)
                page.goto(SITE)
                report=page.evaluate("""async gl=>{
                    const {finishes}=await import('./tests/fabric-finish.js')
                    return finishes(document.querySelector('canvas'),gl)
                }""",gl)
                print(json.dumps(report),flush=True)
                assert report['backend']==('WebGL 2' if gl else 'WebGPU')
                assert_valid(page, errors)
                page.close()
        finally:
            if errors:
                print('Hardware errors',errors[:3])
            b.close()


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser')
    main(parser.parse_args())
