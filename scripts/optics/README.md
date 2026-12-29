# Offline calibration

The browser uses the tables already in [materials/cashmere/optics](../../materials/cashmere/optics). A regular build only needs Node.js. These optional experiments generate smaller controls or refit individual tables.

## Check the supplied data

From the repository root, run `npm ci` and `npm run wasm` first.

```sh
node tests/optical-integrity.mjs
node scripts/optics/fuzz-velocity.mjs --check --out=dist/velocity
node tests/fuzz-flow.mjs
```

The velocity check rebuilds the delayed airflow field against the current drape. Run `node scripts/hem-course.mjs` to create a **candidate** camera guide in `dist/hem-angles.candidate.js`. The released camera orientations in `src/hem-angles.js` are an authored track. Changing the fold changes the fit. Review all three camera paths before adopting another guide.

## Trace and fit a small ply sample

Use a disposable Python 3.12 environment with the [pinned numerical packages](ply-requirements.txt). The small profile exercises tracing, angular fitting, packing and validation on independent rays. Its numerical resolution differs from the shipping reference.

```sh
python -m pip install -r scripts/optics/ply-requirements.txt
python scripts/optics/ply-trace.py --profile smoke --threads 1 --out dist/ply
python scripts/optics/ply-asg.py --profile smoke --threads 1 --out dist/ply
python scripts/optics/ply-pack.py --profile smoke --out dist/ply
python scripts/optics/ply-validate.py --profile smoke --out dist/ply
```

The full profile has a much larger ray budget. Use a separate working copy when fitting production data. The full packer writes to `materials/cashmere/optics/ply-table.json` unless given `--table`.

## Wave and gap experiments

Use a small ensemble to exercise the field solver and angular fit. The gap experiment writes a separate table and fit diagnostics.

```sh
python scripts/optics/wave-reference.py --instances 8 --refine 1 --workers 1 --out dist/wave.npz
python scripts/optics/wave-fit.py --train 6 --reference dist/wave.npz --output dist/wave.json
python scripts/optics/diffraction-reference.py --archive dist/beam --table dist/diffraction.json
```

## Rebuild dependent tables

Run this block in a clean working copy. It replaces reference files. Compare the numerical deltas before accepting a change.

```sh
node scripts/optics/build-layers.mjs
node scripts/optics/build-balance.mjs
node scripts/optics/build-crossing.mjs materials/cashmere/optics/crossing.json
node scripts/optics/build-average.mjs
node tests/optical-integrity.mjs
npm run test:optics
```

For the 0.1.0 check, all four Node-generated tables matched the committed files byte for byte. The gap table matched after JSON parsing. The ply and wave experiments ran at the small settings shown above. The full production ply and wave fits were not repeated.
