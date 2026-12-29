"""Package the standalone engine, cashmere SDK or the original single-page shawl."""
import argparse
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / '.local' / 'fabric'


def archive(name, files):
    output = OUTPUT / name
    OUTPUT.mkdir(exist_ok=True, parents=True)
    with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=7) as package:
        for filename, data in files.items():
            package.writestr(filename, data)
    with ZipFile(output) as package:
        if set(package.namelist()) != files.keys() or package.testzip() is not None:
            raise RuntimeError('Archive integrity check failed')
        for filename, data in files.items():
            if package.read(filename) != data:
                raise RuntimeError('Archive mismatch for ' + filename)
    print(name, len(files), 'files,', output.stat().st_size, 'bytes')


def sdk(cashmere=False):
    # A standalone rebuild beside a complete module graph lives in dist/sdk
    # to avoid replacing the matching core consumed by the other bundles.
    bundle = ROOT / 'lib'
    standalone = ROOT / 'dist/sdk'
    if (standalone / 'fabric.js').is_file() and (
            not (bundle / 'fabric.js').is_file() or
            (standalone / 'fabric.js').stat().st_mtime_ns > (bundle / 'fabric.js').stat().st_mtime_ns):
        bundle = standalone
    if cashmere:
        bundle = ROOT / 'dist/sdk-cashmere'
    module = (bundle / 'fabric.js').read_bytes()
    if any(x in module for x in (b'data:application/wasm;base64,', b'createPashmina', b'wind.wasm')):
        raise RuntimeError('The independent module contains a shawl dependency')
    files = {
        'fabric.js': module,
        'fabric.d.ts': (ROOT / 'fabric.d.ts').read_bytes(),
        'NOTICE.txt': (bundle / 'NOTICE.txt').read_bytes(),
        'LICENSE': (ROOT / 'LICENSE').read_bytes(),
        'README.md': (ROOT / 'docs/fabric-sdk.md').read_bytes()
    }
    if cashmere:
        module = (bundle / 'cashmere.js').read_bytes()
        if b'./fabric.js' not in module or b'application/wasm;base64' in module:
            raise RuntimeError('Check the independent material dependencies')
        files['cashmere.js'] = module
        files['cashmere.d.ts'] = (ROOT / 'cashmere.d.ts').read_bytes()
    archive('Fabric-SDK.zip' if cashmere else 'Fabric-Core.zip', files)


def shawl():
    archive('Pashmina.zip', {
        'Pashmina.html': (ROOT / 'dist/Pashmina.html').read_bytes(),
        'NOTICE.txt': (ROOT / 'lib/NOTICE.txt').read_bytes(),
        'LICENSE': (ROOT / 'LICENSE').read_bytes()
    })


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--shawl', action='store_true', help='package the standalone Pashmina.html after npm run build')
    mode.add_argument('--cashmere', action='store_true', help='package the independent npm run fabric:cashmere build')
    args = parser.parse_args()
    if args.shawl:
        shawl()
    else:
        sdk(args.cashmere)
