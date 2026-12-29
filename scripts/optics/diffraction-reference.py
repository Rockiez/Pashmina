"""Kirchhoff aperture and edge references, Yu et al. equations 11–18.

All lengths in this offline script are in micrometres. X and Z span the
aperture. Y is the normal; directions point away. The Fourier integrals
include phase, even for an off-centre truncated beam.
"""
import argparse
import base64
import json
import os
from hashlib import sha256
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from scipy.optimize import least_squares
from scipy.special import erf, erfcx

WAIST, CUT, GREEN = 10., 20., .55
N_GAP, N_EDGE = 64, 128


def fourier(a, b, freq, beam=True):
    """Integral K along one axis. erfcx avoids 0*infinity for large f."""
    if not beam:
        return (b-a)*np.sinc((b-a)*freq)*np.exp(-1j*np.pi*(b+a)*freq)
    t = np.pi*WAIST*freq

    def endpoint(x):
        s = x/WAIST
        return np.exp(-s*s-2j*s*t)*erfcx(s+1j*t)

    return WAIST*np.sqrt(np.pi)/2*(endpoint(a)-endpoint(b))


def integrated(a, b, exponent=2):
    """Integral of exp(-exponent*x^2/w0^2) at the aperture."""
    if exponent == 0:
        return b-a
    scale = np.sqrt(exponent)/WAIST
    return np.sqrt(np.pi)/(2*scale)*(erf(b*scale)-erf(a*scale))


def aperture(width, offset, edge=None, beam=True):
    if edge is not None:
        return ((edge, CUT), (-CUT, CUT))
    return tuple((max(-CUT, -size/2-shift), min(CUT, size/2-shift))
                 if beam else (-size/2-shift, size/2-shift)
                 for size, shift in zip(width, offset))


class AxisFit:
    """Fit projected-direction densities via their convolution with sources."""
    def __init__(self, samples=4096):
        # Integrate over +/-sin(theta). A projected area element cancels the
        # direction-cosine singularity of dOmega at the endpoints.
        alpha = (np.arange(samples)+.5)*(np.pi/2/samples)
        self.q = np.sin(alpha)
        self.directional = (1+np.cos(alpha))**2
        radii = np.geomspace(.001, .6, 24)
        self.s2 = np.repeat(radii**2, 5)
        self.distance = np.repeat(radii, 5)*np.tile([0, .5, 1, 2, 4], len(radii))
        q = self.q[:, None]
        self.probes = sum(np.exp(-.5*(sign*q-self.distance)**2/self.s2)
                          for sign in [-1, 1])/2

    def response(self, sigma):
        denom = sigma**2+self.s2
        phase = self.distance**2/denom
        value = np.sqrt(self.s2/denom)*np.exp(-.5*phase)
        gradient = value*(phase-1)*sigma**2/denom
        return value, gradient

    def fit(self, axis_field, edge=False):
        intensity = abs(axis_field)**2*self.directional
        target = (intensity/intensity.sum()) @ self.probes
        initial = np.clip((intensity.sum()/len(intensity))*np.sqrt(np.pi/2)/
                          intensity[0], .001, .45)
        if edge:
            fit = least_squares(lambda x: self.response(np.exp(x[0]))[0]-target,
                                np.log([initial]), bounds=(np.log(.0001), np.log(1.)))
            return float(np.exp(fit.x[0]))

        def objective(x, jac=False):
            core, dcore = self.response(np.exp(x[0]))
            tail, dtail = self.response(np.exp(x[0]+x[1]))
            difference = tail-core
            if jac:
                return np.column_stack(((1-x[2])*dcore+x[2]*dtail, x[2]*dtail, difference))
            return core+x[2]*difference-target

        result = least_squares(objective, [np.log(initial), np.log(5.), .1],
                               jac=lambda x: objective(x, True),
                               bounds=([np.log(.0001), 0, 0], [np.log(.8), np.log(32), .5]))
        log_core, log_ratio, weight = result.x
        core, tail = np.exp(log_core), np.exp(log_core+log_ratio)
        # The five-tap image filter has one radius per axis. Match the
        # central response at a footprint twice the width of the core.
        scale = 2*core
        central = ((1-weight)/np.hypot(scale, core) + weight/np.hypot(scale, tail))
        spatial = np.sqrt(1/central**2-scale**2)
        return core, tail, weight, spatial


def production_table(out, samples):
    fitter = AxisFit(samples)
    f = fitter.q/GREEN
    bounds = np.linspace(0, CUT, N_GAP)
    integrals = np.array([fourier(0., x, f) for x in bounds])
    table = np.zeros((N_GAP, N_GAP, 4))
    for i in range(N_GAP):
        for j in range(i, N_GAP):
            wave = integrals[i].conj()+integrals[j]
            if i == j == 0:
                wave = integrals[1]
            table[i, j] = table[j, i] = fitter.fit(wave)
    edge, uniform = [], []
    axial = fitter.fit(fourier(-CUT, CUT, f), True)
    transverse = np.linspace(0, CUT, N_EDGE)
    for d in transverse:
        # Last entry has zero flux. Repeat the limiting neighbour's width.
        d0 = min(d, transverse[-2])
        sigma = fitter.fit(fourier(d0, CUT, f), True)
        leak = integrated(d, CUT)/integrated(-CUT, CUT)
        # ASG exponent mu=1/(2*sigma^2). Integrate the projected unit disk,
        # retaining the small missing tail even at the last, dark samples.
        radius = np.sqrt(1-fitter.q**2)
        norm = np.exp(-.5*(fitter.q/sigma)**2)*radius*erf(radius/(np.sqrt(2)*axial))
        norm = norm.mean()*np.pi*np.sqrt(2*np.pi)*axial
        edge.append([sigma, axial, leak, 1/norm])
    for width in np.geomspace(2, 200, N_EDGE):
        uniform.append(fitter.fit(fourier(-width/2, width/2, f, False)))
    raw = np.concatenate([table.reshape(-1, 4), np.array(edge), np.array(uniform)])
    half = raw.astype("<f2")
    if not np.isfinite(half).all():
        raise ArithmeticError("Out of half-float range")
    binary = half.tobytes()
    out.parent.mkdir(parents=True, exist_ok=True)
    encoded = dict(version=1, gap=N_GAP, edge=N_EDGE, micrometres=GREEN,
                   rgba=base64.b64encode(binary).decode("ascii"))
    out.write_text(json.dumps(encoded, separators=(",", ":"))+"\n", encoding="utf8")
    print("Table", out, len(binary), "bytes, SHA256", sha256(binary).hexdigest(), flush=True)
    return raw, dict(tableSHA256=sha256(binary).hexdigest(),
                     fp16MaxAbsoluteByChannel=abs(raw-half).max(axis=0).tolist(),
                     fp16RMSByChannel=np.sqrt(((raw-half)**2).mean(axis=0)).tolist())


def check_fourier():
    # Independent real-space Gauss–Legendre quadrature, not a second
    # evaluation of the same complex error-function expression.
    u, weights = np.polynomial.legendre.leggauss(384)
    errors = []
    for a, b in [(-20, 20), (2.5, 20), (-9, .3), (-5, 5), (-2, 15)]:
        x = u*(b-a)/2+(a+b)/2
        f = np.array([0, .02, .055, .11, .25, .8, 1.9])
        truth = np.exp(-2j*np.pi*np.outer(f, x)) @ (weights*np.exp(-(x/WAIST)**2))*(b-a)/2
        errors.extend(abs(truth-fourier(a, b, f)))
    return float(max(errors))


def vector(theta, phi):
    theta, phi = np.deg2rad([theta, phi])
    return np.array([np.sin(theta)*np.cos(phi), np.cos(theta), np.sin(theta)*np.sin(phi)])


def sources(wo, spreads=(.004, .02, .16)):
    tangent = np.array([wo[1], -wo[0], 0])
    tangent /= np.linalg.norm(tangent)
    for deviation in [0., .015, .04]:
        wi = -wo*np.cos(deviation)+tangent*np.sin(deviation)
        for sigma in spreads:
            yield dict(wi=wi.tolist(), sourceRad=sigma, deltaRad=deviation)


def hemisphere(config, samples, store_profile=False):
    """All forward directions. Integrate exact dOmega, not a paraxial plane."""
    wo = np.array(config["wo"])
    wl = config["nm"]*.001
    bounds = aperture(config["widthUM"], config["offsetUM"], config.get("edgeUM"),
                      config["beam"])
    # Oversampled 1D modulus tables, interpolated before taking the product.
    stride = 32768
    frequency = np.arange(2*stride+2)/(stride*wl)
    x, z = [abs(fourier(a, b, frequency, config["beam"]))**2 for a, b in bounds]

    def axis_power(table, q):
        pos = np.abs(q)*stride
        i = pos.astype(np.int32)
        return table[i]+(pos-i)*(table[i+1]-table[i])

    # sx = sin(alpha), sz = cos(alpha)*sin(beta), |sy| = cos(alpha)*cos(beta)
    # gives dOmega = cos(alpha) dAlpha dBeta, including oblique incidence.
    delta = np.pi/samples
    angle = (np.arange(samples)+.5)*delta-np.pi/2
    probes = list(sources(wo))
    responses = np.zeros(len(probes))
    total = 0.
    profile = np.zeros(samples)
    sin, cos = np.sin(angle), np.cos(angle)
    for first in range(0, samples, 64):
        rows = slice(first, first+64)
        sx = sin[rows, None]
        sz = cos[rows, None]*sin
        y = cos[rows, None]*cos
        intensity = axis_power(x, sx+wo[0])*axis_power(z, sz+wo[2])
        intensity *= ((y+wo[1])/(2*wl))**2
        power = intensity*(cos[rows, None]*delta**2)
        total += power.sum()
        if store_profile:
            profile[rows] = power.sum(axis=1)
        for i, probe in enumerate(probes):
            wx, wy, wz = probe["wi"]
            dot = wx*sx-wy*y+wz*sz
            responses[i] += (np.exp((dot-1)/probe["sourceRad"]**2)*power).sum()
    for probe, value in zip(probes, responses):
        probe["response"] = float(value/total)
    # Eq.16 as printed uses exponent one. Section 4.2 and |E|^2 give two.
    # Report both. Only the numerical hemispheric normalization is used to
    # distribute the *already allocated* clear transmission.
    def incoming(exponent):
        return wo[1]*np.prod([integrated(a, b, exponent if config["beam"] else 0)
                              for a, b in bounds])
    return {**config, "power": float(total), "ratioEquation16": float(total/incoming(1)),
            "ratioIntensity": float(total/incoming(2)), "probes": probes}, profile/total


def experiments():
    def case(width=(20., 20.), shift=(0., 0.), nm=550, beam=True, theta=0, phi=0, edge=None):
        return dict(widthUM=width, offsetUM=shift, nm=nm, beam=beam,
                    wo=vector(theta, phi).tolist(), edgeUM=edge)
    for beam in [False, True]:
        for size in [10., 20., 50., 100.]:
            yield case(width=(size, size), beam=beam)
        for theta in [0, 30, 60, 76]:
            yield case(width=(17., 31.), shift=(6.2, -8.7), beam=beam, theta=theta, phi=35)
    for nm in [460, 550, 610]:
        for shift in [(0., 0.), (5., 5.)]:
            yield case(width=(10., 10.), shift=shift, nm=nm)
    for d in [0., 2., 5., 9., 14., 18.]:
        for theta in [0, 50]:
            yield case(edge=d, theta=theta, phi=24)


def reference(out, folder, samples):
    cases, curves, convergence = [], [], []
    for i, config in enumerate(experiments()):
        record, curve = hemisphere(config, samples, True)
        cases.append(record)
        curves.append(curve)
        if i in (0, 3, 7, 9, 15, 21, 25, 33):
            fine, _ = hemisphere(config, 2*samples)
            convergence.append([i, abs(fine["power"]/record["power"]-1),
                                max(abs(x["response"]-y["response"])
                                    for x, y in zip(record["probes"], fine["probes"]))])
        print(f"Reference {i+1}: power {record['power']:.6g}", flush=True)
    np.savez_compressed(folder/"diffraction-profiles.npz", angularMarginal=np.array(curves),
                        alpha=(np.arange(samples)+.5)*np.pi/samples-np.pi/2)
    report = dict(samples=samples, fourierMaxErrorUM=check_fourier(),
                  doubling=convergence, cases=cases)
    binary = (json.dumps(report, separators=(",", ":"), allow_nan=False)+"\n").encode()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(binary)
    print("Reference scenarios", out, "SHA256", sha256(binary).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--table", type=Path)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--fit-samples", type=int, default=4096)
    parser.add_argument("--sphere-samples", type=int, default=1536)
    args = parser.parse_args()
    args.archive.mkdir(parents=True, exist_ok=True)
    if args.table:
        raw, stats = production_table(args.table, args.fit_samples)
        np.save(args.archive/"diffraction-table.npy", raw)
        (args.archive/"diffraction-table.json").write_text(json.dumps(stats, indent=2), encoding="utf8")
    if args.reference:
        reference(args.reference, args.archive, args.sphere_samples)


if __name__ == "__main__":
    main()
