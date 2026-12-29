"""Reintegrate packed ply BSDFs against independent ray holdouts."""
from argparse import ArgumentParser
from hashlib import sha256
from importlib import import_module
from pathlib import Path
from base64 import b64decode, b64encode
import os
import json

for key in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[key] = '1'
import numpy as np
from scipy.ndimage import gaussian_filter

pack = import_module('ply-pack')
asg = pack.asg
ROOT = pack.ROOT
OUT = asg.OUT


def quantiles(values):
    x = np.abs(values)
    q = np.percentile(x, [50, 95, 99, 100])
    return dict(mean=float(x.mean()), p50=float(q[0]), p95=float(q[1]), p99=float(q[2]),
                max=float(q[3]), over1pct=int(np.count_nonzero(x > .01)), count=x.size)


def load(path):
    with np.load(path) as data:
        values = dict(data)
    values['metadata'] = json.loads(str(values['metadata']))
    return values


def interpolate(field, x, y):
    a, b = np.floor(x).astype(int), np.floor(y).astype(int)
    c, d = np.minimum(a+1, field.shape[1]-1), np.minimum(b+1, field.shape[0]-1)
    u, v = [(k-j).reshape((-1,)+(1,)*(field.ndim-2)) for k, j in ((x, a), (y, b))]
    return ((1-u)*field[b, a]+u*field[b, c])*(1-v) + ((1-u)*field[d, a]+u*field[d, c])*v


def decode(table, spec, angles, index, n, alpha):
    """Independent lookup in packed atlas. angles use the canonical positive octant."""
    nx, ny = spec['nx'], spec['ny']
    cx = (nx+1)//2
    x = angles[:, 0]*(nx-1)/spec['maxTheta']
    y = np.arcsin(angles[:, 1])*(ny-1)*2/np.pi
    def az_block(slot, row, count):
        az = (alpha/np.pi+.5)*(count-1)
        i = np.minimum(np.floor(az), count-2)
        u, v = x+(slot*count+i)*nx, y+row*ny
        f = (az-i)[:, None]
        return (1-f)*interpolate(table, u, v)+f*interpolate(table, u+nx, v)
    d = az_block(index, pack.SHAPES.index(n), spec['normAz'])
    blocks = [az_block(j % 3, 3+j//3, spec['fluxAz']) for j in range(index*4, index*4+4)]
    flux = np.concatenate(blocks, axis=-1).reshape(len(x), 2, -1)
    extra = interpolate(table, x+(2*spec['fluxAz']+index)*nx, y+ny*5)
    def lobe(j):
        u, v = x/2 + 2*(index*15+j)*cx, y/2 + ny*6
        a, b = interpolate(table, u, v), interpolate(table, u+cx, v)
        return np.concatenate((a[:, :3], b[:, :3], a[:, 3:4], b[:, 3:4]), axis=-1)
    terms = np.stack([lobe(0)]+[lobe(j+n-1) for j in range(n)], axis=1)
    return d, flux, extra, terms


def absorption_at(flux, knots, sigma):
    knots = np.log1p(knots / pack.SIGMA_OFFSET)
    sigma = np.log1p(sigma / pack.SIGMA_OFFSET)
    i = np.clip(np.searchsorted(knots, sigma)-1, 0, len(knots)-2)
    f = np.clip((sigma-knots[i])/(knots[i+1]-knots[i]), 0, 1)
    return flux[..., i]*(1-f)+flux[..., i+1]*f


def offset_sweep(train):
    """Remove each interior sigma knot and recover it from its neighbours.

    Select the log-coordinate offset on the training split, using the
    smallest worst absolute flux discrepancy across both types of yarn.
    """
    a = train['groups'].mean(1)[..., 5]
    sigma = train['sigma']
    errors = {}
    for scale in (0., .3, .5, .7, 1., 1.5, 2., 2.5, 3., 4., 5., 6., 8., 12.):
        x = sigma if scale == 0 else np.log1p(sigma/scale)
        t = (x[1:-1]-x[:-2])/(x[2:]-x[:-2])
        pred = a[:, :-2]*(1-t) + a[:, 2:]*t
        errors[str(scale) if scale else 'linear'] = quantiles(pred-a[:, 1:-1])
    return errors


def field(c, w):
    # Each packed lobe is an ASG plus its reserved isotropic tail.
    return asg.lobes(c, w)+c[..., 7:8]


def projected(c, d, w, domega, alpha):
    dirs = np.stack((-np.sin(alpha), np.cos(alpha), np.zeros_like(alpha)), -1)
    vals = np.empty((len(c), 3))
    for i in range(0, len(c), 8):
        sl = slice(i, i+8)
        f = field(c[sl], w)
        cos = (dirs[sl] @ w.T)*(domega/np.pi)
        sr, high = f[:, 0], f[:, 1:].sum(axis=1)
        ir, it = np.maximum(cos, 0), np.maximum(-cos, 0)
        vals[sl] = np.stack(((ir*sr).sum(-1), (ir*high).sum(-1), (it*(sr+high)).sum(-1)), -1)
    return vals/np.maximum(1.e-8, d[:, :3])


def quantized_shapes(packed, exact, nt, nphi):
    w, domega = asg.quadrature(nt, nphi)
    a = field(packed[-1], w).sum(1)
    b = field(exact[-1], w).sum(1)
    tv = .5*np.abs(normalized(a*domega)-normalized(b*domega)).sum(-1)
    rms = np.sqrt(((a-b)**2)@domega/np.maximum((b*b)@domega, 1.e-9))
    return dict(angularTV=quantiles(tv), relativeL2=quantiles(rms))


def energy(decoded, values, sigma, moments, knots):
    d, flux, extra, _ = decoded
    r, t = np.moveaxis(absorption_at(flux, knots, sigma), 1, 0)
    frac = np.minimum(1., (d[:, 3:4]*flux[:, 0, 0:1])/np.maximum(r, 1.e-8))
    mr = moments[:, 0:1]*frac + moments[:, 1:2]*(1-frac)
    # Independent path absorption term. Includes neither the fitted fluxes
    # nor the difference between the incident and emergent energy.
    a = values[..., 5]
    clear = extra[:, 0:1]
    err = r*mr + t*moments[:, 2:3] + clear + a - 1
    return err, r+t+clear+a-1, r, t


def stats(values, meta):
    # Geometry groups are disjoint and their Monte Carlo estimates independent.
    # t_(.975,7)=2.36462. Intervals here concern the path reference only.
    means = values.mean(1)
    totals = means[:, 0].mean(0)
    groups = values.mean(0)
    ci = groups.std(0, ddof=1)*2.364624/np.sqrt(len(groups))
    absorbed_ci = values[..., 5].std(1, ddof=1)*2.364624/np.sqrt(values.shape[1])
    return {
        'photons': int(meta['samplesPerSlice']*len(values)),
        'terminations': round(float(totals[-1])*meta['samplesPerSlice']*len(values)),
        'mean': dict(zip(meta['fields'], totals.tolist())),
        'ci95Half': dict(zip(meta['fields'], ci[0].tolist())),
        'absorptionCi95Half': quantiles(absorbed_ci),
        'maxEnergyError': float(np.abs(means[..., :6].sum(-1)-1).max()),
        'maxOrderPartitionError': float(np.abs(means[..., :4].sum(-1)-means[..., 6:9].sum(-1)).max())
    }


def normalized(mass):
    return mass/np.maximum(mass.sum(-1, keepdims=True), 1.e-10)


def shapes(data, fit, n, decoded, spec):
    """Compare full-sphere angular density and the elevation marginal.

    Peak/width are measured in *elevation* after summing the azimuth bins,
    avoiding a noisy maximum over a nearly uniform ring.
    """
    nx, ny = spec['nx'], spec['ny']
    hist, angles = data['hist'].astype(float), data['angles']
    nt, nphi = hist.shape[-2:]
    w, domega = asg.quadrature(nt, nphi)
    ref = hist[:, 0:1] + hist[:, 1:]
    smooth = gaussian_filter(ref, (0, 0, .55, .6), mode=('nearest','nearest','reflect','wrap'))
    target = normalized(smooth.reshape(len(angles), len(data['sigma']), -1))
    terms = decoded[-1]
    packed = field(terms, w)
    predicted = normalized(packed.sum(1)*domega)
    # Measured surface and higher fields have different angular support.
    # Keep their shape errors separate to expose the single-lobe compromise.
    sr_target = normalized(gaussian_filter(hist[:, 0], (0, .55, .6),
                          mode=('nearest','reflect','wrap')).reshape(len(angles), -1))
    sr_model = normalized(packed[:, 0]*domega)
    h_target = normalized(gaussian_filter(hist[:, 1], (0, .55, .6),
                         mode=('nearest','reflect','wrap')).reshape(len(angles), -1))
    h_model = normalized(packed[:, 1:].sum(1)*domega)
    def width(p):
        theta = np.arcsin(w[:, 2])
        return np.rad2deg(np.sqrt(np.maximum(0, p@(theta*theta)-(p@theta)**2)))
    def peak(p):
        marginal = p.reshape(len(p), nt, nphi).sum(-1)
        return (marginal.argmax(-1)+.5)*(180/nt)-90
    def tv(a, b):
        return np.abs(a-b).sum(-1)*.5
    # Independent direct comparison of absorptive ASG scales. The shipped
    # evaluator shares direction across RGB, so also report its separate
    # sigma=24 shape discrepancy, without quietly crediting the richer fit.
    x = angles[:, 0]*(nx-1)/spec['maxTheta']/2
    y = np.arcsin(angles[:, 1])*(ny-1)/np.pi
    c = fit[f'coeff{n}']
    scaled = c[..., 6:7]*fit[f'scales{n}']
    amps = interpolate(scaled, x, y)
    base = interpolate(c, x, y).copy()
    base[..., 6] = 1.
    angular_high = np.einsum('nlk,nlm->nkm', amps, asg.lobes(base, w))*domega
    h_ref = normalized(gaussian_filter(hist[:, 1:], (0, 0, .55, .6),
                       mode=('nearest','nearest','reflect','wrap')).reshape(len(angles), len(data['sigma']), -1))
    tv_scales = tv(h_ref, normalized(angular_high))
    metrics = dict(surfaceTV=quantiles(tv(sr_target, sr_model)),
                   higherTV=quantiles(tv(h_target, h_model)),
                   totalTV=quantiles(tv(target[:, 0], predicted)),
                   peakElevationDeg=quantiles(peak(target[:, 0])-peak(predicted)),
                   widthElevationDeg=quantiles(width(target[:, 0])-width(predicted)),
                   highTVWithScales=quantiles(tv_scales[:, -1]),
                   highTVFixedDirection=quantiles(tv(h_ref[:, -1], normalized(angular_high[:, 0]))))
    return metrics, target[:, 0], predicted


def validate(out, profile, table_path):
    spec = json.loads(table_path.read_text(encoding='utf-8'))
    payload = b64decode(spec.pop('half'))
    assert sha256(payload).hexdigest() == spec['sha256']
    arrays = load(out/(profile+'-atlas.npz'))
    dbl = arrays['atlas']
    half = np.frombuffer(payload, dtype='<f2').astype(float).reshape(dbl.shape)
    assert np.array_equal(dbl.astype('<f2'), half)
    knots = np.array(spec['sigma'])
    w, domega = asg.quadrature(96, 192)
    handle = dict(layout=spec, quantizationAbs=quantiles(half-dbl), geometry={})
    fixture, charts = [], {}
    for index, name in enumerate(('single', 'multi')):
        def source(which):
            return load(out/(profile+'-'+name+'-'+which+'.npz'))
        train, held, fit, spectral = map(source, ['train', 'held', 'fit', 'spectral'])
        angles = held['angles']
        assert np.allclose(angles, spectral['angles'])
        assert len(set(s['metadata']['seed'] for s in [train, held, spectral])) == 3
        meta = held['metadata']
        g = handle['geometry'][name] = {
            'train': stats(train['groups'], train['metadata']),
            'held': stats(held['groups'], meta),
            'spectral': stats(spectral['groups'], spectral['metadata']),
            'offsetSweep': offset_sweep(train),
            'byLobes': {}
        }
        charts[name] = dict(angles=angles)
        values = held['groups'].mean(1)
        required = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
        for i in range(len(angles)):
            if profile == 'full' and i % 4 != 0:
                continue
            theta, h = (float(z) for z in angles[i])
            fixture.append(dict(multi=bool(index), theta=theta, h=h,
                                reference=values[i][:, required].round(9).tolist()))
        for n in pack.SHAPES:
            alpha = (((np.arange(len(angles))+.25)*.61803398875)%1 - .5)*np.pi
            normal = np.zeros_like(alpha)
            query = np.concatenate((angles, angles))
            azimuth = np.concatenate((normal, alpha))
            decoded = decode(half, spec, query, index, n, azimuth)
            exact = decode(dbl, spec, query, index, n, azimuth)
            di = tuple(d[:len(angles)] for d in decoded)
            mass = projected(decoded[-1], decoded[0], w, domega, azimuth)
            mass64 = projected(exact[-1], exact[0], w, domega, azimuth)
            def compare(data):
                val = np.tile(data['groups'].mean(1), (2, 1, 1))
                return energy(decoded, val, data['sigma'], mass, knots)
            balance, flux_err, r, t = compare(held)
            between, off_flux, _, _ = compare(spectral)
            worst = np.unravel_index(np.argmax(np.abs(balance)), balance.shape)
            i, j = worst
            theta, h = query[i]
            shape, target, pred = shapes(held, fit, n, di, spec)
            charts[name]['target'] = target
            charts[name][n] = pred
            rr, tt = values[..., :2].sum(-1), values[..., 2:4].sum(-1)
            top = quantiles(balance)
            metrics = dict(shape=shape, angularEnergy=quantiles(mass-1),
                           projectedEnergy=top, fluxEnergy=quantiles(flux_err),
                           offKnotEnergy=quantiles(between), offKnotFlux=quantiles(off_flux),
                           reflection=quantiles(rr-r[:len(angles)]),
                           transmission=quantiles(tt-t[:len(angles)]),
                           clear=quantiles(values[:, 0, 4]-di[2][:, 0]),
                           halfVsFloat64=quantiles(mass-mass64),
                           quantization=quantized_shapes(di, tuple(d[:len(angles)] for d in exact), 40, 64),
                           worst=dict(thetaDeg=float(np.rad2deg(theta)), h=float(h),
                                      azimuthDeg=float(np.rad2deg(azimuth[i])), sigma=float(knots[j]),
                                      signedError=float(balance[worst])))
            g['byLobes'][str(n)] = metrics
            print(f"{name} 1+{n}: P95/max E {top['p95']:.5f}/{top['max']:.5f}, "
                  f"off-knot max {metrics['offKnotEnergy']['max']:.5f}, "
                  f"flux max {metrics['fluxEnergy']['max']:.5f}, "
                  f"TV {shape['totalTV']['p50']:.3f}, "
                  f"peak P95 {shape['peakElevationDeg']['p95']:.2f}°, "
                  f"width P95 {shape['widthElevationDeg']['p95']:.2f}°", flush=True)
    groups = handle['geometry']
    fit_error = {c: max(g['offsetSweep'][c]['max'] for g in groups.values())
                 for c in groups['single']['offsetSweep']}
    handle['leastWorstTrainingOffset'] = min(fit_error, key=fit_error.get)
    if profile == 'full' and spec['seed'] == 20261227:
        assert handle['leastWorstTrainingOffset'] == str(spec['sigmaOffset'])
    return handle, dict(sigma=knots.tolist(), seed=spec['seed'],
                        fields=meta['fields'][:10], held=fixture), charts


def publish_slices(out):
    """Compact raw browser comparison. The histograms are the original
    float32 *bin masses* from held rays, not model evaluations or PNGs.
    """
    result = dict(indices=[24, 4, 8, 0], sigma=[0, 5, 15], samples=[])
    for name in ('single', 'multi'):
        raw = load(out/('full-'+name+'-held.npz'))
        sigma = list(raw['sigma'])
        selected = [sigma.index(s) for s in result['sigma']]
        result['bins'] = raw['metadata']['bins']
        result['photons'] = raw['metadata']['samplesPerSlice']
        for i in result['indices']:
            angle, h = raw['angles'][i]
            hist = raw['hist'][i, [0]+[j+1 for j in selected]]
            values = raw['groups'][i].mean(0)[selected, :6]
            result['samples'].append(dict(index=i, multi=name == 'multi',
                                          theta=float(angle), h=float(h),
                                          flux=values.tolist(),
                                          raw=b64encode(hist.astype('<f4').tobytes()).decode()))
    (ROOT/'tests/ply-rays.json').write_text(json.dumps(result, separators=(',', ':'))+'\n',
                                           encoding='utf-8')


def main():
    p = ArgumentParser(description=__doc__)
    p.add_argument('--profile', choices=('smoke', 'full'), default='smoke')
    p.add_argument('--out', type=Path, default=OUT)
    p.add_argument('--publish', action='store_true', help='Refresh repository metrics and fixtures')
    p.add_argument('--table', type=Path)
    args = p.parse_args()
    profile, out = args.profile, args.out
    path = args.table or (ROOT/'materials/cashmere/optics/ply-table.json' if profile == 'full'
                          else out/'smoke-ply-table.json')
    handle, fixture, charts = validate(out, profile, path)
    txt = json.dumps(handle, ensure_ascii=False, indent=2)+'\n'
    (out/(profile+'-accuracy.json')).write_text(txt, encoding='utf-8')
    if args.publish:
        assert profile == 'full'
        publish_slices(out)
        (ROOT/'docs/ply-accuracy.json').write_text(txt, encoding='utf-8')
        (ROOT/'tests/ply-fixture.json').write_text(json.dumps(fixture, separators=(',', ':'))+'\n',
                                                 encoding='utf-8')


if __name__ == '__main__':
    main()
