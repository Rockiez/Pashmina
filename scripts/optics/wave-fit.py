"""Fit angular correlations to the independent scalar-wave archive.

Fit central wavelength intensity statistics only. The other four wavelengths
are measured on the very same shapes to quantify the loss of colour variation.
"""
import argparse
import base64
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import scipy
from scipy.optimize import nnls

WIDTH, HEIGHT = 512, 256
SEED = 918331


def covariance(values):
    """Azimuth-independent autocorrelation with unbiased overlap counts."""
    n = values.shape[-1]
    spec = np.fft.rfft(values, n=2*n)
    sums = np.fft.irfft((np.abs(spec)**2).mean(axis=0))[:n//2]
    cov = sums/(n-np.arange(len(sums)))
    return cov/cov[0]


def tile_covariance(values):
    values = values-values.mean()
    power = (np.abs(np.fft.rfft(values))**2).mean(axis=0)
    curve = np.fft.irfft(power)
    return curve/curve[0]


def synthesize(correlation, azimuths, rng):
    # Gaussian speckle has normalized intensity covariance |C_field|^2.
    # Fit a nonnegative radial spectrum on the *actual* angular grid.
    # Clipping negative Fourier coefficients of the raw square-root curve
    # would inject uncorrelated power into the narrow central peak.
    x, y = np.fft.fftfreq(WIDTH)*WIDTH, np.fft.fftfreq(HEIGHT)*WIDTH
    ring = np.rint(np.hypot(x, y[:, None])).astype(int)
    bins = WIDTH//2
    use = (ring > 0) & (ring <= bins)
    shell = ring[use]
    counts = np.bincount(shell)[1:]
    u, v = np.broadcast_to(x, ring.shape)[use], np.broadcast_to(y[:, None], ring.shape)[use]
    lags = np.arange(65)
    angles = 2*np.pi*lags/WIDTH
    basis = np.array([np.bincount(shell, weights=(np.cos(u*a)+np.cos(v*a))/2)[1:]/counts
                      for a in angles])
    cov = np.interp(lags*azimuths/WIDTH, np.arange(len(correlation)), correlation)
    weights = 1/(1+(lags/20)**2)
    weights[0] = 20  # unit variance
    design = np.vstack([basis*weights[:, None], np.diff(np.eye(bins), axis=0), .25*np.eye(bins)])
    target = np.r_[weights*np.sqrt(np.maximum(0, cov)), np.zeros(2*bins-1)]
    energy, _ = nnls(design, target)
    psd = np.zeros(ring.shape)
    psd[use] = (energy/counts)[shell-1]
    psd /= psd.mean()
    white = rng.standard_normal(psd.shape) + 1j*rng.standard_normal(psd.shape)
    field = np.fft.ifft2(np.fft.fft2(white)*np.sqrt(psd))
    intensity = (field.real**2 + field.imag**2)/2
    intensity /= intensity.mean()
    return intensity, psd


def condition(intensity):
    # A finite period of Gaussian speckle can have a strong low-frequency
    # bias inside an individual projected BSDF. Leave that broad directional
    # dependence to the ASGs. Constrain the intensity's two *marginal*
    # spectra while suppressing the joint low frequencies. The along-yarn
    # lobe is narrower, so its corresponding cutoff is twice as high.
    fx = np.fft.fftfreq(WIDTH)*WIDTH
    fy = np.fft.fftfreq(HEIGHT)*WIDTH
    keep = -np.expm1(-((fx/7)**2+(fy[:, None]/14)**2)**3)
    target = abs(np.fft.fft2(intensity-1))**2
    value = intensity
    for _ in range(18):
        spectrum = np.fft.fft2(value-1)*keep
        # Full correction across azimuth, a damped correction in elevation.
        for axis, exponent in ((0, .5), (1, .325)):
            observed = (abs(spectrum)**2).sum(axis=axis, keepdims=True)
            desired = target.sum(axis=axis, keepdims=True)
            spectrum *= (desired/np.maximum(1e-10, observed))**exponent
        value = 1+np.fft.ifft2(spectrum).real
        value = .05*np.logaddexp(0, value/.05)
        value /= value.mean()
    return value


def stat(x):
    return np.round(np.asarray(x), 7).tolist()


def first_half(curve):
    idx = np.nonzero(curve < .5)[0]
    if len(idx) == 0:
        return None
    i = idx[0]
    return round(float(i - 1 + (curve[i-1]-.5)/(curve[i-1]-curve[i])), 5)


def make_tile(fields, n_train, rng, resolution):
    # Centre both samples on the training mean. Avoid normalizing each
    # azimuth on the hold-out set or taking the mean of dark ratios.
    intensity = abs(fields)**2
    mean = intensity[:n_train].mean(axis=0)
    relative = intensity/mean-1
    training, held_out = relative[:n_train, 2], relative[n_train:, 2]
    ref, validation = covariance(training), covariance(held_out)
    original, psd = synthesize(ref, resolution, rng)
    tile = condition(original)
    # Square-root-compand with a tile-specific range and no clipping.
    # The decoder normalizes squared codes again before building linear mips.
    codes = np.rint(np.sqrt(tile/tile.max())*255).astype(np.uint8)
    decoded = codes.astype(float)**2
    decoded /= decoded.mean()
    measured = tile_covariance(decoded)
    deg = np.array([0, .703125, 1.40625, 2.8125, 5.625, 11.25, 22.5, 45])
    grid = np.arange(65)*(360/WIDTH)
    curves = [np.interp(grid, np.arange(len(c))*360/r, c)
              for c, r in [(ref, resolution), (validation, resolution), (measured, WIDTH)]]
    curves = np.array(curves)
    hold = relative[n_train:]
    stats = {
        "normalizedStdTrainHoldoutDecoded": stat([training.std(), held_out.std(), decoded.std()]),
        "peakDecoded": stat(decoded.max()),
        "quantizationRMSE": stat(np.sqrt(((tile-decoded)**2).mean())),
        "angularLagDegrees": stat(deg),
        "correlationTrainHoldoutDecoded": stat([np.interp(deg, grid, c) for c in curves]),
        "halfCorrelationDegrees": stat([first_half(c)*360/WIDTH for c in curves]),
        "fitVsHoldoutRMSE0to45deg": stat(np.sqrt(np.mean((curves[2]-curves[1])**2))),
        "fitVsHoldoutRMSE0to10deg": stat(np.sqrt(np.mean((curves[2,:15]-curves[1,:15])**2))),
        "trainVsHoldoutRMSE0to45deg": stat(np.sqrt(np.mean((curves[0]-curves[1])**2))),
        "crossWavelengthHoldout": stat(np.corrcoef(hold.transpose(1, 0, 2).reshape(5, -1))),
    }
    return stats, codes, dict(raw=original, conditioned=tile, decoded=decoded, psd=psd, measured1d=ref,
                              holdout1d=validation, decoded1d=measured)


def save(path, channels):
    binary = np.stack(channels, axis=-1).tobytes()
    encoded = dict(version=1, width=WIDTH, height=HEIGHT, seed=SEED,
                   rg=base64.b64encode(binary).decode("ascii"))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(encoded, separators=(",", ":"))+"\n", encoding="utf8")
    return sha256(binary).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--control", type=Path, help="Also save the unconditioned control")
    parser.add_argument("--train", type=int, default=200)
    args = parser.parse_args()
    data = np.load(args.reference)
    if data["version"] != 1 or not np.array_equal(data["wavelength_nm"], [400, 460, 550, 610, 700]):
        raise ValueError("Expected five-wavelength wave-reference.py v1 output")
    far = data["far"][1:]  # ignore analytic circle
    n = len(far)
    if not 1 < args.train < n-1:
        raise ValueError("Need distinct training and hold-out ensembles of >=2 shapes")
    solver = {
        "version": 1, "referenceSHA256": sha256(args.reference.read_bytes()).hexdigest(),
        "numpy": np.__version__, "scipy": scipy.__version__,
        "index": float(data["n"]), "darkKappa": float(data["kappa"]),
        "waistUM": float(data["waist_um"]), "azimuths": int(len(data["phi"])),
        "training": args.train, "holdout": n-args.train, "seed": int(data["seed"]),
        "tileSeed": SEED, "nm": data["wavelength_nm"].tolist(),
        "maxBoundaryResidual": float(data["residual"].max()),
        "maxCircleRelativeL2": float(data["circle_error"].max()),
        "maxRefinedRelativeL2": float(data["refined_error"].max()),
        "refinedShapesWithCircle": int(len(data["refined_error"])),
        "maxOpticalTheoremRelativeError": float(abs(
            data["power"][:, :, 0, 0]/data["power"][:, :, 0, 1]-1).max()),
        "minDarkAbsorptance": float((1-data["power"][:, :, 1, 0]/
                                       data["power"][:, :, 1, 1]).min()),
        "nodeRange": [int(data["nodes"].min()), int(data["nodes"].max())],
    }
    # Dark cylinder on the reflection side excludes its forward shadow.
    # Differencing *complex fields* before squaring isolates internal paths
    # without treating a signed difference of intensities as a new intensity.
    components = {
        "surface": far[:, :, 1, :far.shape[-1]//2],
        "higher": far[:, :, 0]-far[:, :, 1],
    }
    rng = np.random.default_rng(SEED)
    channels, raw = [], {}
    for name, values in components.items():
        statistics, codes, trace = make_tile(values, args.train, rng, far.shape[-1])
        solver[name] = statistics
        raw.update({f"{name}_{key}": value for key, value in trace.items()})
        channels.append(codes)
    if args.control:
        controls = []
        for name in components:
            image = raw[name+"_raw"]
            controls.append(np.rint(np.sqrt(image/image.max())*255).astype(np.uint8))
        solver["controlSHA256"] = save(args.control, controls)
    solver["tileSHA256"] = save(args.output, channels)
    np.savez_compressed(args.reference.with_name("angular-fit.npz"), **raw)
    report = json.dumps(solver, indent=2, allow_nan=False)
    args.reference.with_name("angular-fit.json").write_text(report+"\n", encoding="utf8")
    print(report)


if __name__ == "__main__":
    main()
