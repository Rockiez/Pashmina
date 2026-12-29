"""Exercise a clean embed, the minimal example, the demo and its A/B viewer.

Run npm run build first. Pass --url to check a published site in place.
Requires Playwright for Python and a hardware-enabled Chromium browser.
"""
import argparse
import contextlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright


@contextlib.contextmanager
def serve(url):
    if url:
        yield url.rstrip('/') + '/'
        return
    site = Path(__file__).resolve().parents[1] / 'site'
    assert (site / 'index.html').is_file(), 'Run npm run build first'

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args):
            super().__init__(*args, directory=str(site))

        def do_GET(self):
            if not self.path.startswith('/Pashmina/'):
                self.send_error(404)
                return
            self.path = self.path[len('/Pashmina'):]
            super().do_GET()

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}/Pashmina/'
        finally:
            server.shutdown()
            thread.join()


def embed(page, url):
    # Load the release as an external consumer. A real page can use any path or query.
    host = urljoin(url, 'blank.html?sample=tufts&strain=js&renderer=webgl')
    page.route(host, lambda route: route.fulfill(
        content_type='text/html',
        body='<!doctype html><link rel="icon" href="data:,"><canvas></canvas>'))
    requests = []
    page.on('request', lambda r: requests.append(r.url) if r.url.startswith('http') else None)
    page.goto(host)
    page.evaluate("""async () => {
      const {createPashmina, LOOP_SECONDS} = await import('./lib/pashmina.js')
      if (LOOP_SECONDS !== 30) throw Error('Unexpected duration')
      window.mount = createPashmina
      window.canvas = document.querySelector('canvas')
      window.a = await mount(canvas, {autoplay: false, cache: false})
    }""")
    page.wait_for_timeout(350)
    assert page.evaluate('[canvas.clientWidth,canvas.clientHeight,canvas.width,canvas.height]') == [300, 150, 600, 300]
    report = page.evaluate('({...a.info})')
    assert report['backend'] == 'WebGPU' and report['optics'] == 'hybrid', report
    assert report['strain'] == 'wasm' and report['cache'] == 'disabled', report
    assert page.evaluate('!a.playing && !a.tracking && a.shot==="spiral"')
    assert page.evaluate("""async () => {
      try { await mount(canvas) } catch (e) { return /Dispose/.test(e.message) }
      return false
    }""")
    page.evaluate("""async () => {
      const second = document.body.appendChild(document.createElement('canvas'))
      second.style.cssText = 'width: 320px; height: 200px'
      const pattern = document.createElement('canvas')
      const g = pattern.getContext('2d')
      g.fillStyle = 'black'
      g.fillRect(0,0,300,150)
      g.fillStyle = 'red'
      g.fillRect(20,4,260,6)
      window.b = await mount(second, {pattern, shot:'detail', hemMM:15, color:'#495f6f',
        autoplay:false, worker:false, cache:false, interactive:false, pixelRatio:1, strain:'js'})
      a.seek(-.5)
      a.setShot('gust')
      a.setColor(0xa4513f)
      a.setZoom(.4)
      b.seek(35)
      second.style.width = '400px'
    }""")
    page.wait_for_function("document.querySelectorAll('canvas')[1].width === 400")
    assert page.evaluate("""a.shot==='gust' && a.view==='wide' && Math.abs(a.time-29.5)<1e-6 &&
      b.shot==='detail' && b.tracking && Math.abs(b.time-5)<1e-6 && b.info.strain==='js'""")
    page.evaluate('a.play()')
    page.wait_for_function('a.time !== 29.5 && Math.abs(a.time-29.5)>.05')
    page.evaluate('a.pause(); b.stroke(.5,.5,12,3,true); b.releaseHem()')
    assert page.evaluate("!b.tracking && Math.abs(b.time-5)<1e-6")
    page.evaluate("a.trackHem(31)")
    assert page.evaluate('a.tracking')
    page.evaluate("async () => { await a.dispose(); await a.dispose(); b.play() }")
    page.wait_for_function('Math.abs(b.time-5)>.05')
    assert page.evaluate('[canvas.clientWidth,canvas.clientHeight,canvas.width,canvas.height]') == [300, 150, 300, 150]
    page.evaluate("""async () => {
      await b.dispose()
      window.c = await mount(canvas, {autoplay:false, autoResize:false, cache:false})
      c.resize(400,200,1)
    }""")
    assert page.evaluate('canvas.width===400 && canvas.height===200 && !c.playing')
    page.evaluate("async () => { await c.dispose() }")
    assert requests == [host, urljoin(url, 'lib/pashmina.js')], requests
    print('Embed', report, 'two independent canvases, resize, dispose and remount passed', flush=True)


def examples(page, url):
    page.goto(urljoin(url, 'examples/minimal/'))
    page.wait_for_selector('#toggle:enabled')
    assert 'WebGPU' in page.locator('output').inner_text()
    assert page.locator('#toggle').inner_text() == 'Play'
    page.click('#toggle')
    page.click('#hem')
    assert page.locator('#toggle').inner_text() == 'Pause'
    assert page.locator('#hem').inner_text() == 'Leave hem'
    page.click('#hem')
    page.click('#toggle')
    original = page.viewport_size
    for width in (320, 390, 760):
        page.set_viewport_size({'width': width, 'height': 844})
        positions = page.locator('header a').evaluate_all(
            'links => links.map(link => link.getBoundingClientRect().top)')
        assert len(positions) == 2 and positions[0] == positions[1], (width, positions)
        assert page.evaluate('document.documentElement.scrollWidth === innerWidth')
    page.set_viewport_size(original)
    print('Example controls, narrow layouts and reduced motion passed', flush=True)
    for query, api in [('?sample=fly&mm=15&play=1', 'WebGPU'), ('?renderer=webgl', 'WebGL 2')]:
        page.goto(url + query)
        page.wait_for_selector('body.ready #stage')
        info = page.evaluate('({...document.body.dataset})')
        assert info['api'] == api and info['strain'] == 'wasm', info
        assert page.get_attribute('#toggle', 'title') == '播放'
        if 'fly' in query:
            assert page.get_attribute('#macro', 'aria-pressed') == 'true'
        page.click('#toggle')
        page.wait_for_timeout(250)
        page.click('#toggle')
        print('Demo', info, flush=True)
    for query, total in [('?pair=1', '12'), ('?relief=1&pair=16', '27')]:
        page.goto(urljoin(url, 'tests/optical-comparison.html') + query)
        page.wait_for_function("document.querySelector('#curtain')?.hidden")
        assert page.inner_text('#caseCount') == total
        assert page.evaluate("document.querySelector('#home').href").startswith(url + '?sample=')
        assert 'WebGPU' in page.inner_text('#engine')
        print('Comparison', query, page.inner_text('#engine'), flush=True)


def main(args):
    with serve(args.url) as url, sync_playwright() as p:
        browser = p.chromium.launch(executable_path=args.browser, headless=True,
                                    args=['--enable-gpu', '--disable-extensions', '--mute-audio'])
        errors = []
        try:
            print('Chromium', browser.version, url, flush=True)
            for test, dpr in [(embed, 2), (examples, 1)]:
                page = browser.new_page(viewport={'width': 1080, 'height': 640},
                                        device_scale_factor=dpr, reduced_motion='reduce')
                page.set_default_timeout(60000)
                page.on('pageerror', lambda e: errors.append(str(e)[:600]))
                page.on('console', lambda msg: errors.append(msg.text[:600]) if msg.type == 'error' else None)
                page.on('response', lambda r: errors.append(f'{r.status} {r.url[:160]}') if r.status >= 400 else None)
                test(page, url)
                assert not errors, errors[:5]
                page.close()
        finally:
            if errors:
                print('Browser errors', errors[:5])
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser')
    parser.add_argument('--url')
    main(parser.parse_args())
