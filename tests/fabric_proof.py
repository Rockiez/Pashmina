"""Write the two untouched colour readbacks as lossless PNGs in a local proof."""
import base64
import json
from pathlib import Path
import struct
import zlib


def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag+data))


def encode(frame):
    data, pixels = frame
    target = data['outputs'][-1]
    w,h = target['w'],target['h']
    if target['format'] == 'bgra8unorm':
        # The WebGPU surface can use BGRA. PNG colour type 6 stores RGBA.
        pixels=bytearray(pixels)
        pixels[::4], pixels[2::4] = pixels[2::4], pixels[::4]
    else:
        assert target['format']=='rgba8unorm'
    assert len(pixels)==4*w*h
    scanlines=b''.join(b'\0'+pixels[k:k+4*w] for k in range(0,len(pixels),4*w))
    header=struct.pack('>IIBBBBB',w,h,8,6,0,0,0)
    png=(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR',header) +
         chunk(b'IDAT',zlib.compress(scanlines,3)) + chunk(b'IEND',b''))
    return 'data:image/png;base64,'+base64.b64encode(png).decode('ascii')


def plate(left,right):
    width=left[0]['outputs'][-1]['w']
    assert left[0]['outputs'][-1]['format']==right[0]['outputs'][-1]['format']
    changed=[]
    if left[1]!=right[1]:
        a,b=[memoryview(x[1]).cast('I') for x in (left,right)]
        changed=[[i%width,i//width] for i,(u,v) in enumerate(zip(a,b)) if u!=v]
    return {'a':encode(left),'b':encode(right),'changed':changed}


def playback_data(paths, result):
    """A chart is valid only for the same builds, GPU and frame clock as its labels."""
    if not paths:
        return None
    a,b = result['reference'],result['candidate']
    data = {}
    adapter = next(iter(result['scenes'].values()))['adapter']
    for filename, pair in zip(paths, [(a,b),(a,a),(b,b)], strict=True):
        run = json.loads(filename.read_text('utf8'))
        assert (run['reference'],run['candidate']) == pair, 'Playback builds differ from the gallery'
        assert run['size'] == [1920,1080] and run['browser'] == result['browser']
        assert set(run['cases']) == {'loop','stroke','tuft'}
        for key, case in run['cases'].items():
            stats, frames = case['stats'], case['pixels']
            assert stats['adapter'] == adapter and stats['mismatchedSubmissions'] == 0
            assert stats['frames'] == len(frames) and len(frames)>1
            assert max(f['peak'] for f in frames) == stats['maxCode'] <= 1
            assert all((f['left'] == f['right']) == (f['changed'] == 0) for f in frames)
            entry = data.setdefault(key, dict(hz=stats['hz'], n=len(frames), runs=[]))
            assert (entry['hz'],entry['n']) == (stats['hz'],len(frames))
            entry['runs'].append(dict(changes=[f['changed'] for f in frames],peak=stats['maxCode']))
    return data


def report(path, result, plates, playback=None):
    for name, pair in plates.items():
        assert result['scenes'][name]['AB']['pixels']==len(pair['changed'])
    page=Path(__file__).with_name('fabric-proof.html').read_text('utf8')
    timeline=playback_data(playback,result)
    data=json.dumps(dict(result=result,plates=plates,playback=timeline),separators=(',',':')).replace('<','\\u003c')
    assert page.count('<!--captured-->')==1
    path.write_text(page.replace('<!--captured-->',data),encoding='utf8')
