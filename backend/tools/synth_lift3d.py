"""The 3D truth of the deliveries tools/synth_arms.py rendered, for training a 2D-to-3D lifter on bowling.
Nothing is drawn: each delivery's random draws are replayed up to the camera, the body is posed as it was, and the
H36M-17 joints are written in camera axes (x right, y down, z away, metres) with the focal length of each frame.
Checked against the picture positions stored at render time.

    python -m tools.synth_lift3d DIR      # for every DIR/SSS_IIII.npz writes DIR/SSS_IIII.cam.npz
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

from bowlnet.body.fit import Fitter
from bowlnet.body.model import BodyModel
from tools.synth_arms import LIMBS, look_at, skeleton, style
from tools.synth_bowler import DUR, EV, SPEED

# H36M index of each of synth_arms' twelve limb joints
H36 = {"upperarm01.L": 11, "lowerarm01.L": 12, "wrist.L": 13, "upperarm01.R": 14, "lowerarm01.R": 15, "wrist.R": 16,
       "upperleg01.L": 4, "lowerleg01.L": 5, "foot.L": 6, "upperleg01.R": 1, "lowerleg01.R": 2, "foot.R": 3}


def one(seed: int, i: int, src: Path) -> dict | None:
    z = np.load(src)
    rng = np.random.default_rng([seed, i])
    s = style(rng); H = s["H"]
    fps = float(rng.choice([25, 30, 30, 50, 60, 60, 100, 120]))
    t0, t1 = EV["bfc"] - rng.uniform(0.25, 0.5), min(DUR, EV["ft"] + rng.uniform(0.02, 0.2))
    ts = np.arange(t0, t1, 1 / fps)
    J = np.stack([skeleton(t, s) for t in ts])
    m = BodyModel.get(); inst = m.instance(H, gender=float(rng.uniform(0, 1)), weight=float(rng.uniform(0.3, 0.7)))
    fit = Fitter(m, inst); o = fit.fit(J); b = fit.b; heads = o["heads"]
    tall = np.arange(0, DUR, 1 / fps); xall = np.concatenate([[0], np.cumsum(SPEED(tall[:-1]) / fps)])
    xoff = np.interp(ts, tall, xall)
    off = np.stack([xoff, np.zeros_like(xoff), 0.08 - heads[:, [b["foot.L"], b["foot.R"]], 2].min(1)], 1)
    heads = heads + off[:, None]
    az = np.radians(rng.choice([rng.normal(0, 12), rng.normal(180, 15), rng.normal(90, 15), rng.normal(-90, 15), rng.uniform(-180, 180)], p=[.35, .15, .2, .1, .2]))
    dist = float(np.exp(rng.uniform(np.log(5), np.log(60)))); hcam = float(np.clip(rng.choice([rng.uniform(1.0, 2.2), rng.uniform(2.2, 6), dist * rng.uniform(0.1, 0.3)]), 0.8, 20))
    ctr = heads[len(ts) // 2, b["spine03"]] if "spine03" in b else heads[len(ts) // 2].mean(0)
    pos = ctr + np.array([-dist * np.cos(az), dist * np.sin(az), 0]); pos[2] = hcam
    W, Hh = 640, 640
    px_tall = float(rng.uniform(140, 420)); f0 = px_tall * dist / H
    follow = rng.uniform() < 0.5
    if len(ts) != len(z["truth"]) or abs(float(z["fps"]) - fps) > 1e-6:
        return None
    cam = np.zeros((len(ts), 17, 3), np.float32); foc = np.zeros(len(ts), np.float32); err = 0.0
    for t in range(len(ts)):
        at = heads[t, b["root"]] + np.array([0, 0, 0.15]) if follow else ctr
        R, tv = look_at(pos, at); f = f0 * (np.linalg.norm(at - pos) / dist if follow else 1.0)
        P = np.zeros((17, 3))
        for n, j in H36.items():
            P[j] = heads[t, b[n]]
        P[0] = (P[1] + P[4]) / 2; P[8] = (P[11] + P[14]) / 2; P[7] = (P[0] + P[8]) / 2
        P[9] = P[8] + (J[t, 9] - J[t, 8]); P[10] = P[8] + (J[t, 10] - J[t, 8])
        c = P @ R.T + tv; cam[t] = c; foc[t] = f
        lim = np.stack([heads[t, b[n]] for n in LIMBS]) @ R.T + tv
        p2 = np.stack([W / 2 + f * lim[:, 0] / lim[:, 2], Hh / 2 + f * lim[:, 1] / lim[:, 2]], 1)
        err = max(err, float(np.abs(p2 - z["truth"][t]).max()))
    if err > 0.05:
        return None
    return {"cam": cam, "f": foc, "err": err}


if __name__ == "__main__":
    d = Path(sys.argv[1]); ok = bad = 0
    import os
    si, sn = (int(x) for x in os.environ.get("SHARD", "0/1").split("/"))
    for k, src in enumerate(sorted(x for x in d.glob("[0-9]*_[0-9]*.npz") if not x.name.endswith(".cam.npz"))):
        if k % sn != si:
            continue
        dst = src.with_name(src.stem + ".cam.npz")
        if dst.exists():
            ok += 1; continue
        seed, i = (int(x) for x in src.stem.split("_"))
        try:
            r = one(seed, i, src)
        except Exception as e:
            r = None; print("fail", src.name, repr(e)[:100], flush=True)
        if r is None:
            bad += 1; print("mismatch", src.name, flush=True); continue
        np.savez_compressed(dst, cam=r["cam"], f=r["f"]); ok += 1
        if ok % 100 == 0:
            print(ok, "done", flush=True)
    print("done", ok, "not matched", bad)
