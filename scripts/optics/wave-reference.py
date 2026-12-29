"""Independent 2D scalar wave calibration on a single dielectric fibre.

The method of fundamental solutions enforces field and normal derivative
continuity (E parallel to the fibre). Only angular statistics feed the GPU.
This script is independent of the geometric transport and ASG fits.
"""
import argparse
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

import numpy as np
from scipy import special as sp

SEED = 310798
INDEX = 1.55
WAIST = 30.0  # micrometres, wide beam for the *single fibre* experiment
WAVELENGTHS = np.array([400, 460, 550, 610, 700])
AZIMUTH = np.arange(1024)*2*np.pi/1024


def sample_shape(instance):
    """Fourier radius perturbations. Instance zero is the analytic control."""
    if instance == 0:
        return 7.5, np.zeros(11, complex)
    rng = np.random.default_rng([SEED, instance])
    scales = [.054, .031, .020, .014, .012, .009, .009, .007, .005, .004, .003]
    coeff = rng.normal(0, scales)*np.exp(1j*rng.uniform(-np.pi, np.pi, len(scales)))
    return rng.uniform(6.75, 8.25), coeff


def boundary(theta, geometry):
    radius, coeff = geometry
    order = np.arange(2, len(coeff)+2)
    terms = coeff*np.exp(1j*theta[:, None]*order)
    r = radius*(1 + terms.real.sum(axis=1))
    dr = -radius*(terms.imag*order).sum(axis=1)
    tangent = np.exp(1j*theta)*(1j*r + dr)
    return np.exp(1j*theta)*r, -1j*tangent/np.abs(tangent)


def beam(k):
    # Angular spectrum of a Gaussian incident along -Y. Standard deviation
    # of its plane-wave amplitude in sin(theta) is sqrt(2)/(k*w0).
    roots, weights = np.polynomial.hermite.hermgauss(9)
    phi = np.arcsin(2*roots/(k*WAIST)) - np.pi/2
    return phi, weights/np.sqrt(np.pi)


def circle_series(k, index, radius):
    """Separate partial-wave solution using regular interior Bessel modes."""
    m = np.arange(-190, 191)
    z = radius*k
    a, da = sp.jv(m, z), sp.jvp(m, z)
    b, db = sp.jv(m, z*index), index*sp.jvp(m, z*index)
    c = (db*a - da*b)/(sp.h1vp(m, z)*b - db*sp.hankel1(m, z))
    phi, weights = beam(k)
    incident = np.exp(-1j*m[:, None]*phi) @ weights
    return np.exp(1j*AZIMUTH[:, None]*m) @ (c*incident)


def green(x, normal, sources, index, k):
    # Complex numbers stand in for points in the XY plane. Normal derivative
    # is divided by k in both rows of the boundary system for conditioning.
    d = x[:, None]-sources
    distance = np.abs(d)
    q = k*index*distance
    if np.isrealobj(index):
        h0 = sp.j0(q) + 1j*sp.y0(q)
        h1 = sp.j1(q) + 1j*sp.y1(q)
    else:
        h0, h1 = sp.hankel1(0, q), sp.hankel1(1, q)
    derivative = -index*h1*(normal[:, None].conj()*d).real/distance
    return np.vstack((h0, derivative))


def solve(geometry, k, steps):
    # Equi-arclength boundary nodes. The two rings of auxiliary line sources
    # stay outside the respective domains of field evaluation.
    t = np.linspace(0, 2*np.pi, 8193)
    arc = np.r_[0, np.cumsum(np.abs(np.diff(boundary(t, geometry)[0])))]
    ds = arc[-1]/steps
    s = np.arange(steps)*ds
    x, n = boundary(np.interp(s, arc, t), geometry)
    test, normals = boundary(np.interp(s[::4]+ds/2, arc, t), geometry)
    inside = x - 4*ds*n
    outside = x + 4*ds*n
    phi, weights = beam(k)
    dirs = np.exp(1j*phi)

    def incident(pos, normal):
        field = np.exp(1j*k*(pos[:, None].conj()*dirs).real)*weights
        derivative = 1j*(normal[:, None].conj()*dirs).real*field
        return -np.r_[field.sum(axis=1), derivative.sum(axis=1)]

    rhs, check = incident(x, n), incident(test, normals)
    ext, ext_check = green(x, n, inside, 1, k), green(test, normals, inside, 1, k)
    look = np.exp(1j*np.r_[AZIMUTH, phi])
    far = np.exp(-1j*k*(look[:, None].conj()*inside).real)
    fields, residuals, extinction, series_error = [], [], [], []
    for index in (INDEX, INDEX+.05j):
        interior = green(x, n, outside, index, k)
        solution = np.linalg.solve(np.hstack((ext, -interior)), rhs)
        interior_check = green(test, normals, outside, index, k)
        error = (ext_check @ solution[:steps] - interior_check @ solution[steps:] - check)
        residuals.append(np.linalg.norm(error)/np.linalg.norm(check))
        total = far @ solution[:steps]
        f = total[:len(AZIMUTH)]
        fields.append(f)
        # With this outgoing-Hankel normalization the lossless optical theorem
        # gives mean(|f|^2) == -sum incident_weight * Re(f(incident_direction)).
        scattered = np.mean(np.abs(f)**2)
        extinguished = -np.dot(weights, total[len(AZIMUTH):].real)
        extinction.append([scattered, extinguished])
        if not np.any(geometry[1]):
            exact = circle_series(k, index, geometry[0])
            series_error.append(np.linalg.norm(f-exact)/np.linalg.norm(exact))
    return np.array(fields), np.array(residuals), np.array(extinction), np.array(series_error)


def calculate(job):
    instance, nm, converge = job
    geometry = sample_shape(instance)
    k = 2*np.pi/(nm*.001)
    initial = int(np.ceil(5.4*k*geometry[0]/32))*32
    for steps in range(initial, initial+321, 64):
        fields, errors, power, series = solve(geometry, k, steps)
        lossless = abs(1-power[0, 0]/power[0, 1])
        if max(errors) < 5e-5 and lossless < 5e-5 and power[1, 0] < power[1, 1]:
            break
    else:
        raise ArithmeticError((instance, nm, steps, errors, power))
    finer_error = np.zeros(0)
    if converge:
        finer = solve(geometry, k, steps+128)[0]
        finer_error = (np.linalg.norm(fields-finer, axis=1) /
                       np.linalg.norm(finer, axis=1))
    return fields, errors, power, steps, series, finer_error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--instances", type=int, default=240)
    parser.add_argument("--refine", type=int, default=12)
    parser.add_argument("--workers", type=int, choices=(1, 2, 3), default=2)
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    jobs = [(i, nm, i <= args.refine) for i in range(args.instances+1)
            for nm in WAVELENGTHS]
    count = (args.instances+1, len(WAVELENGTHS))
    records = []
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for i, record in enumerate(pool.map(calculate, jobs), 1):
            records.append(record)
            if i % 50 == 0 or i == len(jobs):
                print(f"{i}/{len(jobs)} instances x wavelengths", flush=True)
    fields, errors, power, steps, series, convergence = zip(*records)
    radii, harmonics = zip(*(sample_shape(i) for i in range(args.instances+1)))
    np.savez_compressed(
        args.out, version=1, seed=SEED, wavelength_nm=WAVELENGTHS, phi=AZIMUTH,
        n=INDEX, kappa=.05, waist_um=WAIST, radii_um=radii, harmonics=harmonics,
        far=np.reshape(fields, count+(2, len(AZIMUTH))),
        residual=np.reshape(errors, count+(2,)), power=np.reshape(power, count+(2, 2)),
        nodes=np.reshape(steps, count), circle_error=np.array(series[:len(WAVELENGTHS)]),
        refined_error=np.array([x for x in convergence if x.size]).reshape(-1, len(WAVELENGTHS), 2)
    )
    print("Max boundary residual", np.max(errors), "max analytic error", np.max(series[:len(WAVELENGTHS)]))


if __name__ == "__main__":
    main()
