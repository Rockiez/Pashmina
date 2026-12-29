"""Production WebGPU consistency check. Requires Playwright and a hardware browser.
Example: python tests/performance-browser.py --browser PATH_TO_CHROME
An optional --reference points to a pre-change standalone HTML file.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CAPTURE = ROOT / 'tests' / 'capture-webgpu.js'
DEFAULT = ROOT / 'dist' / 'Pashmina.html'


def frame(page, html, query, log):
    page.goto(html.as_uri() + '?' + query, wait_until='domcontentloaded')
    page.wait_for_function('window.__cap?.captured && document.body.dataset.textureWrite!=="pending"',
                           timeout=45000)
    result = page.evaluate('__cap')
    result['app'] = page.evaluate('()=>({...document.body.dataset})')
    assert not log and not result['errors'], (log, result['errors'])
    assert result['app']['api'] == 'WebGPU' and not result['adapter'][2]
    assert result['app']['optics'] == 'hybrid'
    assert result['outputs'][-1]['id'] == 'screen'
    assert result['outputs'][-1]['format'] in ('bgra8unorm', 'rgba8unorm')
    # The real CanvasTexture uses an additional sampler compared to the
    # DataTexture used by the offline shader fixture. Check both cloth and rim.
    full = [s for s in result['programs'] if s['textures'] == 16 and s['samplers'] == 16]
    assert len(full) >= 2, full
    screen = base64.b64decode(page.evaluate('__pixels64()'))
    assert len(screen) == 1920 * 1080 * 4
    assert hashlib.sha256(screen).hexdigest() == result['outputs'][-1]['sha']
    return result, screen


def compare(first, other, label):
    a, left = first
    b, right = other
    for key in ('programs', 'pipeline', 'textures', 'buffers', 'samplers', 'inputs', 'passes', 'draws', 'ink'):
        assert a[key] == b[key], (label, key)
    assert len(a['outputs']) == len(b['outputs'])
    ids = {item['id'] for item in a['inputs'] if item['kind'] == 'texture'}
    ids.update(item['id'] for item in a['outputs'] if item['label'].startswith('Kashmir'))
    checked, changed = 0, []
    for x, y in zip(a['outputs'], b['outputs']):
        if x['id'] in ids:
            assert x == y, (label, x['id'], x['level'], x['label'])
            checked += 1
        elif x != y:
            changed.append([x['id'], x['level']])
    # Include the signed nap trace and both layers of the groomed yarn.
    source = [x for x in a['outputs'] if x['id'] in ids]
    assert any(x['format'] == 'rgba8snorm' for x in source)
    assert any(x['d'] == 2 for x in source)
    assert ids == {x['id'] for x in source}
    assert checked and len(left) == len(right)
    # Half-float additive passes can vary between two identical draws.
    # Report this independently of the exact shader and input gate.
    count, peak = 0, 0
    if left != right:
        for x, y in zip(left, right):
            if x != y:
                count += 1
                peak = max(peak, abs(x - y))
    print(json.dumps(dict(label=label, inputs=len(a['inputs']), shaders=len(a['programs']),
                          sourceLevels=checked, changedTargets=changed, screenBytes=len(left),
                          changedBytes=count, maxCodeDifference=peak), ensure_ascii=False))
    assert peak <= 1, (label, 'Unexplained change above one 8-bit code value', peak)
    return count


def run(cfg):
    flags = 'sample=fly&mm=15&color=blue'
    source = cfg.reference or cfg.page
    ref = flags if cfg.reference else flags + '&textureCache=0&strain=js'
    with sync_playwright() as p:
        options = ['--enable-gpu', '--disable-extensions', '--mute-audio']
        if cfg.stable_mask:
            # Fix the independent 2D inlay rasterizer for the input comparison.
            # Shaders, geometry, GPU attachments and all equality gates stay live.
            options.append('--disable-accelerated-2d-canvas')
        browser = p.chromium.launch(headless=True, executable_path=cfg.browser, args=options)
        try:
            page = browser.new_page(viewport={'width': 1920, 'height': 1080}, device_scale_factor=1)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.add_init_script(path=CAPTURE)
            # Same device, same pattern. Exercise repeatability separately.
            first = frame(page, source, ref, errors)
            second = frame(page, source, ref, errors)
            cold = frame(page, cfg.page, flags, errors)
            assert cold[0]['app']['textureCache'] == 'miss', cold[0]['app']
            assert cold[0]['app']['textureWrite'] == 'stored'
            warm = frame(page, cfg.page, flags, errors)
            assert warm[0]['app']['textureCache'] == 'hit', warm[0]['app']
            assert cold[0]['app']['strain'] == warm[0]['app']['strain'] == 'wasm'
            get_pattern = lambda sample: next(o['sha'] for o in sample[0]['outputs']
                                              if o['label'].startswith('Kashmir') and o['level'] == 0)
            if get_pattern(first) != get_pattern(second):
                print('Canvas pattern changed between reference visits. Rechecking both references.')
                first, second = second, frame(page, source, ref, errors)
            changes = [compare(first, second, 'reference-repeat'),
                       compare(second, cold, 'first-generation'),
                       compare(second, warm, 'validated-reuse')]
            if cfg.exact_screen:
                assert not any(changes), 'Final color bytes differ, see per-pair diagnostics'
        finally:
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--page', type=Path, default=DEFAULT)
    parser.add_argument('--reference', type=Path)
    parser.add_argument('--browser')
    parser.add_argument('--exact-screen', action='store_true')
    parser.add_argument('--stable-mask', action='store_true',
                        help='Use the same Canvas 2D mask backend as motion-browser and shawl-views')
    args = parser.parse_args()
    args.page = args.page.resolve()
    if args.reference:
        args.reference = args.reference.resolve()
    run(args)
