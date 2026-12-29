"""Pack the geometric-response region of the shared RGBA16F optics atlas."""
from argparse import ArgumentParser
from base64 import b64encode
from hashlib import sha256
from importlib import import_module
from pathlib import Path
import json
import os
for key in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[key] = '1'
import numpy as np

asg = import_module('ply-asg')
ROOT = Path(__file__).resolve().parents[2]
WIDTH = 1024
NORM_AZ, FLUX_AZ = 15, 9
SIGMA_OFFSET = .7  # mm^-1, selected by train-only leave-one-knot-out error
LOBE_BASE = {1: 0, 2: 1, 4: 3, 8: 7}
SHAPES = (2, 4, 8)


def azimuth_weights(nphi, count):
    """Fraction of each azimuth bin in the positive *fabric* hemisphere.

    In beam coordinates the fabric normal is (-sin(alpha),cos(alpha),0).
    The boundary lies at phi = alpha (and its antipode).
    """
    phi = (np.arange(nphi)+.5)*2*np.pi/nphi
    alpha = np.linspace(-np.pi/2, np.pi/2, count)
    signed = np.arcsin(np.sin(phi[:, None]-alpha[None]))
    return np.clip(.5 + signed*(nphi/(2*np.pi)), 0, 1)


def fluxes(hist, count):
    az = hist.sum(-2, dtype=float)
    m = azimuth_weights(az.shape[-1], count)
    r = az @ m
    t = az @ (1-m)
    total_r, total_t = r[..., 0:1, :] + r[..., 1:, :], t[..., 0:1, :] + t[..., 1:, :]
    fraction = r[..., 0, :]/np.maximum(total_r[..., 0, :], 1e-10)
    return total_r, total_t, fraction


def projected_integral(n=80, m=160):
    w, domega = asg.quadrature(n, m)
    az = np.linspace(-np.pi/2, np.pi/2, 2*NORM_AZ-1)
    normal = np.stack((-np.sin(az), np.cos(az), np.zeros_like(az)))
    projected = (w @ normal) * (domega[:, None]/np.pi)
    return w, domega, np.maximum(projected, 0), np.maximum(-projected, 0)


def condition(coeff, mass, w, domega):
    """Convert class-conditional fit to density conditional on *any* hit.

    A single ASG cannot span both hemispheres. Redistribute its measured
    missing integral as an isotropic tail (same for compressed mixtures).
    Retain a 0.5% tail when the fit is almost exact, for finite support at
    the horizon. This is an offline allocation, not a radiance clamp.
    """
    result = np.zeros((*coeff.shape[:-1], 8))
    result[..., :7] = coeff
    c = coeff.reshape(-1, *coeff.shape[-2:])
    integral = np.empty(len(c))
    for i in range(0, len(c), 16):
        f = asg.lobes(c[i:i+16], w).sum(1)
        integral[i:i+len(f)] = f @ domega
    integral = integral.reshape(mass.shape)
    asg_mass = np.minimum(.995, integral)
    result[..., 6] *= (mass*asg_mass/np.maximum(1e-10, integral))[..., None]
    result[..., 0, 7] = mass*(1-asg_mass)/(4*np.pi)
    return result


def project_to_knots(dense, axis):
    """Least-squares projection onto a linear spline through every other
    sample. Accounts for quadrature between knots as well as at the knots.
    """
    samples = np.moveaxis(dense, axis, 0)
    n = samples.shape[0]//2+1
    basis = np.zeros((2*n-1, n))
    basis[::2] = np.eye(n)
    basis[1::2] = .5*(basis[:-1:2]+basis[2::2])
    projector = np.linalg.solve(basis.T@basis, basis.T)
    return np.moveaxis(np.tensordot(projector, samples, axes=1), 0, axis)


def integrals(corners, w, pos, neg):
    # Fit the denominator of the actual bilinear angular evaluation. A
    # direct sample at each knot systematically misses the curvature of
    # narrow lobes *between* knots, especially with only two lobes.
    corners = asg.expand(corners)
    ny, nx = corners.shape[:2]
    c = asg.expand(corners).reshape(-1, *corners.shape[-2:])
    out = np.empty((len(c), 2*NORM_AZ-1, 2))
    for i in range(0, len(c), 16):
        p = c[i:i+16]
        f = asg.lobes(p, w).sum(axis=1) + p[:, 0, 7:8]
        out[i:i+len(f), :, 0] = f @ pos
        out[i:i+len(f), :, 1] = f @ neg
    out = out.reshape(ny*2-1, nx*2-1, 2*NORM_AZ-1, 2)
    for axis in (0, 1, 2):
        out = project_to_knots(out, axis)
    # Projection couples the first row to its positive-h neighbour. Enforce
    # even reflection at h=0 again or the alpha sign flip leaves a tiny seam.
    out[0] = .5*(out[0]+out[0, :, ::-1])
    assert np.min(out) > 0, 'Angular denominator lost positive support'
    return out


def pack(out, profile):
    w, domega, pos, neg = projected_integral()
    with np.load(out / (profile+'-single-train.npz')) as data:
        parameters = json.loads(str(data['metadata']))
        nx, ny = parameters['shape']
        sigma = data['sigma']
    cx, cy = nx//2+1, ny//2+1
    assert nx*2*NORM_AZ <= WIDTH and cx*60 <= WIDTH
    assert len(sigma) == 8 and (nx % 2 == 1) and (ny % 2 == 1)
    height = 6*ny + cy
    atlas = np.zeros((height, WIDTH, 4), dtype=np.float64)

    for index, name in enumerate(('single', 'multi')):
        stem = profile+'-'+name
        with np.load(out / (stem+'-train.npz')) as data:
            assert np.array_equal(sigma, data['sigma'])
            hist = data['hist'].astype(float)
            hist = hist.reshape(ny, nx, *hist.shape[1:])
            values = data['groups'].mean(1).reshape(ny, nx, len(sigma), -1)
        with np.load(out / (stem+'-fit.npz')) as fitted:
            src = {n: fitted[f'coeff{n}'] for n in asg.LOBE_SETS}
            assert json.loads(str(fitted['metadata']))['kind'] == name+'-train'
        # Equal and opposite h share a control point at zero. The Monte Carlo
        # histogram has residual noise, so impose the same symmetry on flux.
        nphi = hist.shape[-1]
        mirror = (nphi//2-1-np.arange(nphi)) % nphi
        hist[0] = .5*(hist[0] + hist[0][..., mirror])
        surface = hist[::2, ::2, 0].sum(axis=(-1, -2))
        total = surface + hist[::2, ::2, 1].sum(axis=(-1, -2))
        share = surface / np.maximum(total, 1.e-10)
        angular = {}
        for n in asg.LOBE_SETS:
            mass = share if n == 1 else 1-share
            c = condition(src[n], mass, w, domega)
            angular[n] = integrals(c, w, pos, neg)
            for j in range(n):
                x = cx*2*(index*15+LOBE_BASE[n]+j)
                # P.xyz, amplitude / sqrt(muX muY) and Q.xyz, residual.
                atlas[ny*6:, x:x+cx] = c[..., j, [0, 1, 2, 6]]
                atlas[ny*6:, x+cx:x+2*cx] = c[..., j, [3, 4, 5, 7]]
        fraction = fluxes(hist, NORM_AZ)[2]
        for slot, n in enumerate(SHAPES):
            y = slot*ny
            for i in range(NORM_AZ):
                x = (index*NORM_AZ+i)*nx
                a, b = angular[1][:, :, i], angular[n][:, :, i]
                atlas[y:y+ny, x:x+nx] = np.stack((a[..., 0], b[..., 0],
                                                    a[..., 1]+b[..., 1], fraction[..., i]), -1)
        r, t, _ = fluxes(hist, FLUX_AZ)
        for j, block in enumerate((r[:, :, :4], r[:, :, 4:], t[:, :, :4], t[:, :, 4:])):
            slot = 4*index + j
            xbase = (slot % 3)*FLUX_AZ*nx
            y = ny*(3+slot//3)
            for i in range(FLUX_AZ):
                x = xbase+nx*i
                atlas[y:y+ny, x:x+nx] = block[..., i]
        # Last row has a spare slot, used for all alpha-independent terms.
        x = (2*FLUX_AZ+index)*nx
        atlas[5*ny:6*ny, x:x+nx] = values[:, :, 0, [4, 9, 7, 8]]
    spec = dict(schema=1, width=WIDTH, height=height, nx=nx, ny=ny, normAz=NORM_AZ,
                fluxAz=FLUX_AZ, maxTheta=parameters['maxTheta'], sigma=sigma.tolist(),
                seed=parameters['seed'], profile=profile, sigmaOffset=SIGMA_OFFSET)
    return atlas, spec


def write_table(atlas, spec, dst):
    assert np.isfinite(atlas).all() and abs(atlas).max() < 65504
    payload = atlas.astype('<f2').tobytes()
    table = dict(spec, sha256=sha256(payload).hexdigest(), half=b64encode(payload).decode('ascii'))
    dst.write_text(json.dumps(table, separators=(',', ':'))+'\n', encoding='utf-8')
    print(f'{dst}: {spec["width"]}x{spec["height"]}, {len(payload)} B, '
          f'SHA-256 {table["sha256"]}', flush=True)


def main():
    p = ArgumentParser(description=__doc__)
    p.add_argument('--profile', default='smoke', choices=('smoke', 'full'))
    p.add_argument('--out', type=Path, default=asg.OUT)
    p.add_argument('--table', type=Path, help='Override JSON destination, e.g. for a reproducibility run')
    args = p.parse_args()
    atlas, spec = pack(args.out, args.profile)
    dst = args.table or (ROOT/'materials/cashmere/optics/ply-table.json' if args.profile == 'full'
                         else args.out/'smoke-ply-table.json')
    write_table(atlas, spec, dst)
    np.savez(args.out/(args.profile+'-atlas.npz'), atlas=atlas, metadata=json.dumps(spec))


if __name__ == '__main__':
    main()
