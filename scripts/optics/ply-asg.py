"""Joint ASG fitting on overlapping 3x3 neighbourhoods of ray histograms.

Only grid corners are free variables. Tying *all* shared corners and fitting
directly through the GPU's bilinear encoding prevents independent block seams.
"""
from argparse import ArgumentParser
from pathlib import Path
from time import perf_counter
from math import exp
import os
import json
import tempfile

os.environ.setdefault('NUMBA_NUM_THREADS', '6')
for name in ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[name] = '1'
import numpy as np
from numba import njit, prange, set_num_threads
from scipy.ndimage import gaussian_filter
from scipy.optimize import minimize

OUT = Path(tempfile.gettempdir()) / 'pashmina-raywave' / 'traces' / 'ply'
LOBE_SETS = (1, 2, 4, 8)


def quadrature(nt, nphi):
    """Midpoints in outgoing elevation/azimuth, exact bin solid angles."""
    edges = np.linspace(-np.pi/2, np.pi/2, nt+1)
    theta = ((edges[1:]+edges[:-1])*.5)[:, None]
    phi = (np.arange(nphi)+.5) * (2*np.pi/nphi)
    x, y = np.cos(theta)*np.cos(phi), np.cos(theta)*np.sin(phi)
    w = np.stack((x, y, np.broadcast_to(np.sin(theta), x.shape)), axis=-1)
    domega = np.repeat(np.diff(np.sin(edges))*2*np.pi/nphi, nphi)
    return np.ascontiguousarray(w.reshape(-1, 3)), domega


def expand(corners):
    """Insert edge and cell midpoints (S.5). Remaining axes are arbitrary."""
    ny, nx = corners.shape[:2]
    dense = np.empty((2*ny-1, 2*nx-1, *corners.shape[2:]))
    dense[::2, ::2] = corners
    dense[::2, 1::2] = .5*(corners[:, :-1] + corners[:, 1:])
    dense[1::2] = .5*(dense[:-1:2] + dense[2::2])
    return dense


def pull(dense):
    """Adjoint of expand. Each interior slice informs four control points."""
    t = dense[::2].copy()
    t[:-1] += dense[1::2]*.5
    t[1:] += dense[1::2]*.5
    out = t[:, ::2].copy()
    out[:, :-1] += t[:, 1::2]*.5
    out[:, 1:] += t[:, 1::2]*.5
    return out


def encode(params):
    """Factor the rank-two quadratic form with stretched tangent vectors.

    P = sqrt(muX)*X, Q = sqrt(muY)*Y, u = amplitude/sqrt(muX*muY).
    max(0, dot(cross(P,Q),w)) * u has the exact ASG cosine prefactor.
    Bilinear P,Q need not be perpendicular, but P P^T + Q Q^T is PSD and
    its principal axes are orthogonal to cross(P,Q), including circular lobes.
    """
    theta, phi, beta, lx, ly, amp = np.moveaxis(params, -1, 0)
    st, ct = np.sin(theta), np.cos(theta)
    sp, cp = np.sin(phi), np.cos(phi)
    sb, cb = np.sin(beta)[..., None], np.cos(beta)[..., None]
    sx, sy = np.exp(.5*lx)[..., None], np.exp(.5*ly)[..., None]
    z = np.stack((ct*cp, ct*sp, st), axis=-1)
    x0 = np.stack((-sp, cp, np.zeros_like(cp)), axis=-1)
    y0 = np.stack((-st*cp, -st*sp, ct), axis=-1)
    p, q = sx*(cb*x0 - sb*y0), sy*(sb*x0 + cb*y0)
    coeff = np.concatenate((p, q, amp[..., None]), axis=-1)

    def adjoint(g):
        a, b = g[..., :3], g[..., 3:6]
        t = (a*sx*sb - b*sy*cb)*z
        u = a[..., 1]*p[..., 0] - a[..., 0]*p[..., 1]
        v = b[..., 1]*q[..., 0] - b[..., 0]*q[..., 1]
        r = b*p*(sy/sx) - a*q*(sx/sy)
        return np.stack((t.sum(-1), u+v, r.sum(-1), .5*(a*p).sum(-1),
                         .5*(b*q).sum(-1), g[..., 6]), axis=-1)
    return coeff, adjoint


def lobes(coeff, directions):
    """Reference evaluation. Result shape (...,nLobes,nDirections)."""
    p, q, amp = coeff[..., :3], coeff[..., 3:6], coeff[..., 6:7]
    z = np.cross(p, q)
    x, y = p @ directions.T, q @ directions.T
    return amp * np.maximum(z @ directions.T, 0.) * np.exp(-x*x-y*y)


@njit(parallel=True)
def residual(coeff, w, target, weight):
    """Weighted solid-angle least squares, including analytic gradients."""
    rows, n, _ = coeff.shape
    grad = np.zeros_like(coeff)
    losses = np.zeros(rows)
    for i in prange(rows):
        g = np.empty((n, 7))
        axes = np.empty((n, 3))
        for j in range(n):
            px, py, pz, qx, qy, qz, _amp = coeff[i, j]
            axes[j, 0] = py*qz - pz*qy
            axes[j, 1] = pz*qx - px*qz
            axes[j, 2] = px*qy - py*qx
        for k in range(len(w)):
            u, v, t = w[k]
            val = 0.
            for j in range(n):
                z = u*axes[j, 0] + v*axes[j, 1] + t*axes[j, 2]
                if z <= 0:
                    g[j, 6] = 0.
                    continue
                px, py, pz, qx, qy, qz, amp = coeff[i, j]
                x, y = px*u+py*v+pz*t, qx*u+qy*v+qz*t
                e = exp(-x*x-y*y)
                f = amp*e
                val += z*f
                a, b = 2*x*z, 2*y*z
                g[j, 0] = f*(qy*t-qz*v - a*u)
                g[j, 1] = f*(qz*u-qx*t - a*v)
                g[j, 2] = f*(qx*v-qy*u - a*t)
                g[j, 3] = f*(v*pz-t*py - b*u)
                g[j, 4] = f*(t*px-u*pz - b*v)
                g[j, 5] = f*(u*py-v*px - b*t)
                g[j, 6] = z*e
            delta = val-target[i, k]
            mul = weight[i, k]*delta
            losses[i] += .5*mul*delta
            for j in range(n):
                if g[j, 6] > 0:
                    for b in range(7):
                        grad[i, j, b] += mul*g[j, b]
    return losses.sum(), grad


def canonical(params, centres):
    """Exact mirror pairing at h=0 and theta=0, without a direction jump."""
    p = params.copy()
    n = len(centres)
    pair = (-np.arange(n)) % n
    a = params[0][:, pair].copy()
    a[..., 1] = centres + (centres[pair] - a[..., 1])
    a[..., 2] *= -1
    p[0] = .5*(p[0] + a)
    p[:, 0, :, 0] = 0.
    p[:, 0, :, 2] = 0.

    def adjoint(g):
        g[:, 0, :, 0] = 0.
        g[:, 0, :, 2] = 0.
        v = g[0][:, pair].copy()
        v[..., 1:3] *= -1
        g[0] = .5*(g[0]+v)
        return g
    return p, adjoint


def setup(angles, n):
    theta, h = angles[::2, ::2, 0:1], angles[::2, ::2, 1:2]
    centres = np.pi/2 + np.arange(n)*2*np.pi/n
    init = np.empty((*theta.shape[:2], n, 6))
    init[..., 0] = theta*(-.96 if n == 1 else -.70)
    init[..., 1] = centres - (.93*np.arcsin(h) if n == 1 else 0)
    init[..., 2] = 0
    init[..., 3] = np.log({1: .54, 2: .25, 4: 1.5, 8: 5.}[n])
    init[..., 4] = np.log(14. if n == 1 else 4.)
    init[..., 5] = 1/(np.pi*n)
    scale = np.array([.21, .42, .45, 1.6, 1.4, 1/(np.pi*n)])
    lo, hi = np.empty_like(init), np.empty_like(init)
    # Angles are unwrapped. Distinct azimuth neighbourhoods preserve lobe
    # identity. log-width bounds keep the encoded basis nonsingular.
    lo[...] = [-np.pi/2, 0., -1.15, np.log(.05), np.log(.15), 0.]
    hi[...] = [.18, 0., 1.15, np.log(60.), np.log(160.), 1.]
    limit = np.pi/n*(.95 if n == 1 else 1.24)
    lo[..., 1], hi[..., 1] = centres-limit, centres+limit
    bounds = np.column_stack((((lo-init)/scale).ravel(), ((hi-init)/scale).ravel()))
    return init, scale, bounds, centres


def observations(hist, n):
    raw = hist[..., 0 if n == 1 else 1, :, :]
    nt, nphi = raw.shape[-2:]
    w, domega = quadrature(nt, nphi)
    mass = raw.sum(axis=(-1, -2))
    density = raw.reshape(-1, len(w))/domega / np.maximum(mass.ravel()[:, None], 1.e-8)
    kernel = (.69, .75) if n == 1 else (.50, .56)
    target = gaussian_filter(density.reshape(-1, nt, nphi), (0, *kernel),
                             mode=('nearest', 'nearest', 'wrap')).reshape(-1, len(w))
    target /= np.maximum(target@domega, 1.e-8)[:, None]
    # Robust compromise between absolute power error and relative error in
    # low-intensity wings. Every sample carries its exact solid angle.
    weight = domega/(.022+target)
    return w, np.ascontiguousarray(target), np.ascontiguousarray(weight)


def objective(hist, angles, n):
    init, scale, bounds, centres = setup(angles, n)
    w, target, weight = observations(hist, n)
    ny, nx = angles.shape[:2]
    penalty = .0025 if n > 1 else .005

    def decode(x):
        p, _ = canonical(init + x.reshape(init.shape)*scale, centres)
        coeff, _ = encode(p)
        return coeff, p

    def loss(x):
        d = x.reshape(init.shape)
        p, mirror = canonical(init + d*scale, centres)
        coeff, adjoint = encode(p)
        flat = expand(coeff).reshape(-1, n, 7)
        value, grad = residual(flat, w, target, weight)
        g = mirror(adjoint(pull(grad.reshape(ny, nx, n, 7))))*scale
        # Penalize differences of the fitted offsets, not the axial
        # reflection law already represented by the starting field.
        for axis in (0, 1):
            a, b = d.swapaxes(axis, 0), g.swapaxes(axis, 0)
            diff = a[1:] - a[:-1]
            value += .5*penalty*np.sum(diff*diff)
            b[1:] += penalty*diff
            b[:-1] -= penalty*diff
        return value, g.ravel()
    return loss, np.zeros(init.size), bounds, decode


def absorption_fit(coeff, hist):
    """Joint nonnegative amplitude fit at fixed axes and bandwidths.

    The unknowns are per-corner, per-lobe scale factors. A differentiable
    least-squares solve on all blocks ties the scales at shared corners.
    Scale factors are constrained to be in [0,1] and nonincreasing with
    absorption. Fit the *change* in the angular field to avoid a systematic
    jump between zero absorption and the first weakly absorbing sample.
    """
    ny, nx, k, nt, nphi = hist.shape
    n, m = coeff.shape[-2], ny*nx
    w, domega = quadrature(nt, nphi)
    base = expand(coeff)
    p = base.reshape(-1, n, 7).copy()
    p[..., 6] = 1.
    d = hist[..., 1:, :, :].reshape(m, k-1, -1).astype(float)
    # Sufficient statistics for the angular least squares (one small Gram
    # matrix per slice). Use densities but integrate over solid angle.
    gram = np.empty((m, n, n))
    rhs = np.empty((m, k-1, n))
    for a in range(0, m, 32):
        use = slice(a, a+32)
        f = lobes(p[use], w)
        est = np.einsum('abc,ab->ac', f, base.reshape(m, n, 7)[use, :, 6])
        hist0 = d[use, :1]
        mass = hist0.sum(-1, keepdims=True)
        # Conditional expected transmission per direction. A small prior
        # shrinks empty angular bins to their slice mean.
        prior = domega*(.014*mass)
        ratio = (d[use]+prior*d[use].sum(-1, keepdims=True)/np.maximum(mass, 1.e-9))
        ratio /= np.maximum(hist0+prior, 1.e-12)
        weight = domega/(.018+est)
        gram[use] = (f*weight[:, None]) @ f.transpose(0, 2, 1)
        rhs[use] = (ratio*(est*weight)[:, None]) @ f.transpose(0, 2, 1)
    shape = coeff.shape[:-1]
    factors = np.ones((*shape, k-1))
    for j in range(1, k-1):
        def loss(x):
            a = x.reshape(shape)*coeff[..., 6]
            v = expand(a).reshape(m, n)
            gv = np.einsum('abc,ac->ab', gram, v)
            cost = np.sum(v*(.5*gv-rhs[:, j]))
            g = pull((gv-rhs[:, j]).reshape(ny, nx, n))*coeff[..., 6]
            return cost, g.ravel()
        maxval = factors[..., j-1].ravel()
        result = minimize(loss, maxval*.95, jac=True, method='L-BFGS-B',
                          bounds=np.column_stack((np.zeros_like(maxval), maxval)),
                          options={'maxiter': 80, 'ftol': 1.e-11})
        factors[..., j] = result.x.reshape(shape)
    return factors


def fit(source, dest, iters, sets=LOBE_SETS):
    with np.load(source) as data:
        meta = json.loads(str(data['metadata']))
        nx, ny = meta['shape']
        hist = data['hist'].reshape(ny, nx, *data['hist'].shape[1:])
        angles = data['angles'].reshape(ny, nx, 2)
    results = dict(metadata=json.dumps(dict(meta, iterations=iters)))
    for n in sets:
        start = perf_counter()
        loss, x, bounds, decode = objective(hist, angles, n)
        before = loss(x)[0]
        result = minimize(loss, x, jac=True, bounds=bounds, method='L-BFGS-B',
                          options={'maxiter': iters, 'maxcor': 8, 'ftol': 2.e-9})
        coeff, params = decode(result.x)
        assert np.isfinite(result.fun) and result.fun < before
        results[f'coeff{n}'] = coeff
        results[f'params{n}'] = params
        results[f'loss{n}'] = np.array([before, result.fun, result.nit])
        if n > 1:
            results[f'scales{n}'] = absorption_fit(coeff, hist)
        print(f"{meta['kind']} n={n}, loss {before:.6g}→{result.fun:.6g}, "
              f"{result.nit} steps, {perf_counter()-start:.2f}s", flush=True)
        np.savez(dest, **results)


def main():
    p = ArgumentParser(description=__doc__)
    p.add_argument('--profile', choices=('smoke', 'full'), default='smoke')
    p.add_argument('--out', type=Path, default=OUT)
    p.add_argument('--threads', type=int, default=5)
    p.add_argument('--iters', type=int)
    args = p.parse_args()
    set_num_threads(args.threads)
    for name in ('single', 'multi'):
        stem = args.profile + '-' + name
        fit(args.out / (stem+'-train.npz'), args.out / (stem+'-fit.npz'),
            args.iters or (160 if args.profile == 'full' else 35))


if __name__ == '__main__':
    main()
