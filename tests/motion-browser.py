"""Replay real WebGPU uploads and draws against a reference standalone page.

By default the reference uses the JS strain solver with caching disabled.
"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CASES = [
    ('loop', 'shot=1&frame=0', 900, 30),
    ('stroke', 'sample=fly&mm=15&color=blue', 240, 60),
    ('tuft', 'sample=tufts', 180, 60)
]


def replay(page, source, query, case, count, errors):
    page.goto(source.as_uri() + '?' + query + '&play=1&perf=1&replay=' + case,
              wait_until='domcontentloaded')
    page.wait_for_function('window.__moves?.done && document.body.dataset.textureWrite!=="pending"',
                           polling=200, timeout=180000)
    result = page.evaluate("""() => ({...__moves, app:{...document.body.dataset},
                               fallbacks:window.paperPerformance?.fallbacks})""")
    assert not errors and not result['errors'], (errors, result['errors'])
    assert result['app']['api'] == 'WebGPU' and result['app']['optics'] == 'hybrid'
    rows = result['rows']
    assert len(rows) == count and len({r['sha'] for r in rows}) > 1
    if case == 'stroke':
        assert result['events'] == 42 and any(row['stroke'] for row in rows)
    return result


def run(args):
    config = {name: dict(n=n, hz=hz, touch=name == 'stroke') for name, _, n, hz in CASES}
    hook = Path(__file__).with_name('capture-motion.js').read_text('utf8')
    runner = '(' + hook + ')(' + json.dumps(config) + '[new URLSearchParams(location.search).get("replay")])'
    with sync_playwright() as playwright:
        # Hold the 2D yarn-mask rasterizer constant. WebGPU renders every frame.
        browser = playwright.chromium.launch(
            headless=True, executable_path=args.browser,
            args=['--enable-gpu', '--disable-accelerated-2d-canvas', '--disable-extensions', '--mute-audio'])
        try:
            page = browser.new_page(viewport={'width': 1920, 'height': 1080}, device_scale_factor=1,
                                    reduced_motion='no-preference')
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.add_init_script(runner)
            for name, query, n, _ in CASES:
                reference = args.reference or args.page
                flags = query if args.reference else query + '&textureCache=0&strain=js'
                baseline = replay(page, reference.resolve(), flags, name, n, errors)
                candidate = replay(page, args.page.resolve(), query, name, n, errors)
                assert candidate['app']['strain'] == 'wasm' and candidate['fallbacks'] == 0
                if not args.reference:
                    assert baseline['app']['strain'] == 'js'
                    assert candidate['app']['textureCache'] == ('miss' if name == 'loop' else 'hit')
                changed = [i for i, (a, b) in enumerate(zip(baseline['rows'], candidate['rows'])) if a != b]
                print(name, n, 'frames,', sum(r['bytes'] for r in candidate['rows']),
                      'upload bytes, mismatched frames', len(changed), flush=True)
                assert not changed, changed[:20]
        finally:
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page', type=Path, default=ROOT / 'dist' / 'Pashmina.html')
    parser.add_argument('--reference', type=Path)
    parser.add_argument('--browser')
    run(parser.parse_args())
