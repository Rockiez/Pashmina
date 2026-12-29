"""Trace geometric beam transport through one/two twisted bundles of fibres.

Lengths are millimetres.  Incoming and outgoing *arguments* point outwards.
Propagation inside this tracer follows the photons, i.e. initially -wi.
The output histograms contain probability masses, not radiance or a BSDF.
"""
from argparse import ArgumentParser
from math import cos, exp, expm1, floor, pi, sin, sqrt, atan2, asin
from pathlib import Path
from time import perf_counter
from importlib.metadata import version
import json
import os
import tempfile

os.environ.setdefault('NUMBA_NUM_THREADS', '6')
import numpy as np
from numba import njit, prange, set_num_threads

OUT = Path(tempfile.gettempdir()) / 'pashmina-raywave' / 'traces' / 'ply'
SEED = 20261227
N_FIBRES, RF, RP = 24, .0075, .062
N_ETA, ROUGH = 1.55, .095
PITCH, SEGMENTS = 3.6, 24
WAIST, LAMBDA = .010, .00055
MAX_THETA = 78 * pi / 180
SIGMA = np.array([0., .25, 1., 2.5, 5., 9., 15., 24.])
CHECK_SIGMA = np.array([.04, .125, .4, .7, 1.6, 3.75, 7., 12., 18., 20.])
NT, NP, GROUPS = 40, 64, 8
FIELDS = ('surfaceR', 'higherR', 'surfaceT', 'higherT', 'clear', 'absorbed',
          'direct', 'secondary', 'residual', 'caughtMiss', 'secondaryFirst', 'terminated')
PROFILES = {
    # theta, h, rays, number of geometries, number of independent query points.
    'smoke': (9, 9, 2048, 64, 8),
    'full': (33, 17, 131072, 4096, 64),
}


def bundles(count, multi, seed):
    """Disk packing in air, then piecewise-linear helices, periodic in z.

    The gap imposed at cross-section knots also prevents overlaps in the
    *interior* of each segment (linear interpolation contracts distances).
    """
    rng = np.random.default_rng(seed)
    plies = 2 if multi else 1
    disks = np.empty((count * plies, N_FIBRES, 2))
    d_min = 2 * RF / cos(pi / SEGMENTS) + .00005
    for i in range(N_FIBRES):
        todo = np.arange(len(disks))
        while len(todo):
            r = np.sqrt(rng.random(len(todo))) * (RP - RF)
            a = rng.random(len(todo)) * 2*pi
            points = np.stack((r * np.cos(a), r * np.sin(a)), axis=-1)
            diff = disks[todo, :i] - points[:, None]
            ok = np.all(np.sum(diff*diff, axis=2) >= d_min*d_min, axis=1)
            disks[todo[ok], i] = points[ok]
            todo = todo[~ok]
    disks = disks.reshape(count, plies, N_FIBRES, 2)
    phase = rng.uniform(-pi/2, pi/2, count)
    # Uniform visible twist phases. The primary is the closer centre at z=0.
    centre = np.stack((np.sin(phase), np.cos(phase)), axis=-1) * (RP if multi else 0)
    disks[:, 0] += centre[:, None]
    if multi:
        disks[:, 1] -= centre[:, None]
    # Marginalize the two winding senses. The practical GPU table therefore
    # permits the independent symmetry reductions (theta,z) and (h,x).
    sign = rng.choice([-1, 1], count)
    shift = rng.uniform(0, 1, count)
    angles = (np.arange(SEGMENTS)[None] - shift[:, None]) * sign[:, None] * (2*pi/SEGMENTS)
    xy = disks.reshape(count, plies*N_FIBRES, 2)
    c, s = np.cos(angles)[:, :, None], np.sin(angles)[:, :, None]
    x = c*xy[:, None, :, 0] - s*xy[:, None, :, 1]
    y = s*xy[:, None, :, 0] + c*xy[:, None, :, 1]
    step = PITCH / SEGMENTS
    tubes = np.stack((x, y, (np.roll(x, -1, 1)-x)/step, (np.roll(y, -1, 1)-y)/step), axis=-1)
    origin = np.column_stack((centre, shift*step))
    return tubes, origin


@njit
def intersect(tubes, x, y, z, dx, dy, dz, inside, n, bound):
    """Nearest exact hit on a continuous tube. A hit at a z seam belongs
    to one segment only. -1 denotes escape, -2 a recorded traversal failure.
    """
    sz = PITCH / SEGMENTS
    seg = int(floor(z / sz))
    local = z - seg*sz
    t = 0.
    for _ in range(1024):
        # Use the bounding cylinder only to avoid following a through ray
        # forever. Never terminate an internal ray at a segment boundary.
        if inside < 0 and x*x+y*y > bound*bound and x*dx+y*dy >= 0:
            return -1, t, 0., 0., 0.
        end = (sz-local)/dz if dz > 0 else (-local/dz if dz < 0 else 1e10)
        nearest, found = end, -1
        sect = tubes[seg % SEGMENTS]
        left, right = (0, n) if inside < 0 else (inside, inside+1)
        for j in range(left, right):
            vx, vy = sect[j, 2], sect[j, 3]
            ox = x - (sect[j, 0]+vx*local)
            oy = y - (sect[j, 1]+vy*local)
            ux, uy = dx-vx*dz, dy-vy*dz
            b = ox*ux+oy*uy
            if b >= 0 and inside < 0:
                continue
            a = ux*ux + uy*uy
            disc = b*b - a*(ox*ox + oy*oy - RF*RF)
            if disc <= 0 or a <= 1.e-22:
                continue
            d = (-b + (sqrt(disc) if inside >= 0 else -sqrt(disc))) / a
            if d > 1.e-12 and d < nearest:
                nearest, found = d, j
        if found >= 0:
            vx, vy = sect[found, 2], sect[found, 3]
            nx = (x + nearest*dx) - (sect[found, 0]+vx*(local + nearest*dz))
            ny = (y + nearest*dy) - (sect[found, 1]+vy*(local + nearest*dz))
            nz = -nx*vx-ny*vy
            inv = (1. if inside < 0 else -1.) / sqrt(nx*nx+ny*ny+nz*nz)
            return found, t+nearest, nx*inv, ny*inv, nz*inv
        if end > 1.e8:
            return (-1 if inside < 0 else -2), t, 0., 0., 0.
        t += end
        x, y = x+end*dx, y+end*dy
        if dz > 0:
            seg += 1
            local = 0.
        else:
            seg -= 1
            local = sz
    return -2, t, 0., 0., 0.


@njit
def fresnel(ci, ratio):
    ct2 = 1 - ratio*ratio * (1-ci*ci)
    if ct2 <= 0:
        return 1., 0.
    ct = sqrt(ct2)
    s = (ratio*ci - ct) / (ratio*ci + ct)
    p = (ci - ratio*ct) / (ci + ratio*ct)
    return .5 * (s*s + p*p), ct


@njit
def dielectric(dx, dy, dz, nx, ny, nz, ratio, roughness):
    # Gaussian slopes in an orthonormal tangent plane. Resample facets
    # hidden from the incident or scattered ray. This is a rough interface
    # approximation, not polarization transport or an exact Smith BSDF.
    inv = 1 / sqrt(nx*nx+ny*ny)
    for attempt in range(10):
        if attempt < 9 and roughness > 0:
            a = np.random.randn() * roughness
            b = np.random.randn() * roughness
            norm = 1 / sqrt(1+a*a+b*b)
            mx = (nx - inv*(a*ny + b*nz*nx))*norm
            my = (ny + inv*(a*nx - b*nz*ny))*norm
            mz = (nz + b/inv)*norm
        else:
            mx, my, mz = nx, ny, nz
        ci = -(mx*dx + my*dy + mz*dz)
        if ci <= 0:
            continue
        fr, ct = fresnel(ci, ratio)
        refl = np.random.random() < fr
        s = 1. if refl else ratio
        t = 2*ci if refl else ratio*ci - ct
        ux, uy, uz = s*dx+t*mx, s*dy+t*my, s*dz+t*mz
        side = ux*nx + uy*ny + uz*nz
        if (side > 0) == refl:
            # Renormalize to avoid accumulated drift on long internal paths.
            w = 1 / sqrt(ux*ux+uy*uy+uz*uz)
            return ux*w, uy*w, uz*w, refl, True
    return dx, dy, dz, False, False


@njit
def trace(tubes, x, y, z, dx, dy, dz, roughness):
    inside, last, changes, first, caught = -1, -1, 0, -1, False
    length = 0.
    n = tubes.shape[1]
    bound = RP * (2 if n > N_FIBRES else 1)
    for hits in range(2048):
        j, t, nx, ny, nz = intersect(tubes, x, y, z, dx, dy, dz, inside, n, bound)
        if j < 0:
            return dx, dy, dz, length, changes, first, caught, hits, j == -2 or inside >= 0
        if inside >= 0:
            length += t
        ply = j // N_FIBRES
        if last >= 0:
            changes += int(last != ply)
        else:
            first = ply
            if first != 0:
                # Counterfactual visibility test. Count a recovered miss only
                # if the *same launch ray* would miss every primary fibre.
                primary = intersect(tubes, x, y, z, dx, dy, dz, -1, N_FIBRES, bound)[0]
                caught = primary == -1
        last = ply
        x, y, z = x+t*dx, y+t*dy, z+t*dz
        ratio = N_ETA if inside >= 0 else 1/N_ETA
        dx, dy, dz, reflected, ok = dielectric(dx, dy, dz, nx, ny, nz, ratio, roughness)
        if not ok:
            return dx, dy, dz, length, changes, first, caught, hits, True
        if not reflected:
            inside = j if inside < 0 else -1
    return dx, dy, dz, length, changes, first, caught, 2048, True


@njit
def shoot(tubes, origins, theta, h, count, seed, hist, groups, counters, sigma):
    np.random.seed(seed)
    kmax = len(sigma)
    instances = len(tubes) // GROUPS
    sum_hits, max_hits = 0, 0
    for p in range(count):
        g = p % GROUPS
        i = g*instances + np.random.randint(0, instances)
        # Waist intensity exp(-2 r^2 / w^2) in the plane normal to the ray.
        # Propagate from a plane above both bundles to the waist on the
        # primary's nominal circular envelope. Include paraxial divergence.
        divergence = LAMBDA/(2*pi*WAIST)
        tilt = theta + np.random.randn()*divergence
        dx = np.random.randn()*divergence
        inv = 1/sqrt(1+dx*dx)
        dx, dy, dz = dx*inv, -cos(tilt)*inv, -sin(tilt)*inv
        x0 = origins[i, 0] + h*RP + np.random.randn()*WAIST*.5
        v = np.random.randn()*WAIST*.5
        y0 = origins[i, 1] + RP*sqrt(max(0., 1-h*h)) - v*sin(theta)
        z0 = origins[i, 2] + v*cos(theta)
        launch = 2.1*RP
        dt = (launch-y0)/dy
        vx, vy, vz, length, changes, first, caught, hits, failed = trace(
            tubes[i], x0+dt*dx, launch, z0+dt*dz, dx, dy, dz, ROUGH)
        sum_hits += hits
        max_hits = max(max_hits, hits)
        if failed:
            for k in range(kmax):
                groups[g, k, 11] += 1
            continue
        if hits == 0:
            for k in range(kmax):
                groups[g, k, 4] += 1
            continue
        a = min(NT-1, int((asin(min(1., max(-1., vz))) / pi + .5)*NT))
        b = int((atan2(vy, vx)/(2*pi)+1)*NP) % NP
        higher = length > 0
        if not higher:
            hist[0, a, b] += 1
        for k in range(kmax):
            weight = exp(-sigma[k]*length)
            if higher:
                hist[k+1, a, b] += weight
            groups[g, k, int(higher)+2*int(vy < 0)] += weight
            # Absorption integrated along the in-fibre path, independently
            # of outgoing bin, hemisphere, or fitted reflectance/transmission.
            groups[g, k, 5] += -expm1(-sigma[k]*length)
            groups[g, k, 6+min(2, changes)] += weight
            groups[g, k, 9] += int(caught)
            groups[g, k, 10] += int(first == 1)
    counters[0], counters[1] = sum_hits/count, max_hits


@njit(parallel=True)
def shoot_batch(tubes, origins, angles, count, seed, sigma):
    n = len(angles)
    hist = np.zeros((n, len(sigma)+1, NT, NP))
    groups = np.zeros((n, GROUPS, len(sigma), 12))
    events = np.zeros((n, 2))
    for i in prange(n):
        shoot(tubes, origins, angles[i, 0], angles[i, 1], count, seed+i,
              hist[i], groups[i], events[i], sigma)
    return (hist/count).astype(np.float32), groups*(GROUPS/count), events


@njit
def cylinder(n, seed, theta=0., h=0.):
    """Independent smooth cylinder test at a known impact parameter."""
    np.random.seed(seed)
    tubes = np.zeros((SEGMENTS, 1, 4))
    out = np.empty((n, 5))
    for i in range(n):
        _, y, z, length, _, _, _, hits, failed = trace(
            tubes, h*RF, 2*RF, 0., 0., -cos(theta), -sin(theta), 0.)
        out[i] = y, z, length, float(hits), 1. if failed else 0.
    return out


def configuration():
    return dict(schema=1, nFibres=N_FIBRES, fibreRadiusMM=RF, plyRadiusMM=RP,
                eta=N_ETA, slopeRMS=ROUGH, pitchMM=PITCH, segments=SEGMENTS,
                waistMM=WAIST, lambdaMM=LAMBDA, sigmaPerMM=SIGMA.tolist(),
                bins=[NT, NP], fields=FIELDS, groups=GROUPS, maxTheta=MAX_THETA,
                versions={p: version(p) for p in ('numpy', 'numba', 'scipy')})


def sample_grid(profile, seed, held):
    nt, nh, count, geometries, nheld = PROFILES[profile]
    if held:
        # Independent, jittered Latin hypercube. Reserve some positions for
        # the difficult near-grazing and near-miss cases.
        rng = np.random.default_rng(seed ^ 731)
        x = (rng.permutation(nheld)+rng.random(nheld))/nheld
        y = (rng.permutation(nheld)+rng.random(nheld))/nheld
        return np.column_stack((x*MAX_THETA, np.sin(y*pi/2))), 2*count, geometries
    u, v = np.meshgrid(np.linspace(0, MAX_THETA, nt), np.linspace(0, pi/2, nh))
    return np.column_stack((u.ravel(), np.sin(v.ravel()))), count, geometries


def main():
    p = ArgumentParser(description=__doc__)
    p.add_argument('--profile', default='smoke', choices=PROFILES)
    p.add_argument('--out', type=Path, default=OUT)
    p.add_argument('--seed', type=int, default=SEED)
    p.add_argument('--threads', type=int, default=5)
    p.add_argument('--spectral-only', action='store_true', help='Only retrace independent off-knot checks')
    args = p.parse_args()
    set_num_threads(args.threads)
    args.out.mkdir(parents=True, exist_ok=True)
    start = perf_counter()
    for multi in (False, True):
        for split in (('spectral',) if args.spectral_only else ('train', 'held', 'spectral')):
            held = split != 'train'
            check = split == 'spectral'
            angles, count, instances = sample_grid(args.profile, args.seed, held)
            sigma = CHECK_SIGMA if check else SIGMA
            s = args.seed + int(multi)*100000 + int(held)*10000 + int(check)*10000
            kind = ('multi' if multi else 'single') + '-' + split
            path = args.out / f'{args.profile}-{kind}.npz'
            tubes, origins = bundles(instances, multi, s)
            hist, groups, events = shoot_batch(tubes, origins, angles, count, s+1, sigma)
            meta = dict(configuration(), seed=s, profile=args.profile, kind=kind,
                        instances=instances, shape=PROFILES[args.profile][:2],
                        samplesPerSlice=count, multi=multi, held=held, sigmaPerMM=sigma.tolist())
            np.savez(path, metadata=json.dumps(meta), angles=angles, hist=hist,
                     groups=groups, events=events, sigma=sigma)
            print(f'{kind} @ {perf_counter()-start:.2f}s, {len(angles)*count:,} photons, '
                  f'mean/max interfaces {events[:,0].mean():.2f}/{events[:,1].max():.0f}, '
                  f'lost {groups[...,0,11].mean():.2e}, mean captured '
                  f'{groups[...,0,9].mean():.4f}, {path}', flush=True)
            if np.max(groups[...,0,11].mean(axis=1)) > .001:
                raise RuntimeError('Trace exceeded the termination budget')


if __name__ == '__main__':
    main()
