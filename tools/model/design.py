"""Wheel-mode balance gains (spec 7.2) for this robot, from robot.json. numpy only.

  python tools/model/design.py                 gains and margins
  python tools/model/design.py --kt spin.csv   motor constant from a spin test that hits the voltage limit

Gains are per wheel, in the firmware's convention (all positive):
  i = k_tilt*(theta - ref) + k_tilt_rate*theta' + k_pos*(phi - ref) + k_speed*phi'
"""
import argparse
import json
import pathlib

import numpy as np

TS = 1.0 / 960.0
G = 9.80665


def plant(p, m=1.0, kt=1.0, l=1.0):
    """x = [phi, theta, phi', theta'], u = current per wheel; friction left out."""
    mb, L, r, Kt = p["m_body"] * m, p["l"] * l, p["r_w"], p["kt"] * kt
    iw = p["kt"] / p["kt_over_iw"]
    M = np.array([[(mb + 2 * p["m_wheel"]) * r * r + 2 * iw, mb * L * r],
                  [mb * L * r, mb * (L * L + p["k_body"] ** 2)]])
    Mi = np.linalg.inv(M)
    A, B = np.zeros((4, 4)), np.zeros((4, 1))
    A[0, 2] = A[1, 3] = 1
    A[2:, 1] = Mi @ [0, mb * G * L]
    B[2:, 0] = Mi @ [2 * Kt, -2 * Kt]
    return A, B


def lqr(A, B, Q, R):
    n = len(A)
    E = np.eye(n + 1)
    S = np.zeros((n + 1, n + 1))
    S[:n, :n], S[:n, n:] = A * TS, B * TS
    term = np.eye(n + 1)
    for k in range(1, 12):
        term = term @ S / k
        E = E + term
    Ad, Bd = E[:n, :n], E[:n, n:]
    P = Q.copy()
    for _ in range(60000):
        K = np.linalg.solve(R + Bd.T @ P @ Bd, Bd.T @ P @ Ad)
        Pn = Q + Ad.T @ P @ (Ad - Bd @ K)
        if np.abs(Pn - P).max() < 1e-11 * np.abs(P).max():
            break
        P = Pn
    return K[0]


def margins(A, B, K, p):
    """Loop broken at the plant input, with the current lag, 1.5 samples of delay and the
    wheel speed filter. Returns (gain down, gain up in dB, phase in deg), or None if unstable."""
    tc, tf = p["current_lag_s"], p["speed_filter_s"]
    # Stability: closed loop with first-order lags (delay as one more lag).
    n = 4
    Z = np.zeros((7, 7))             # x, i, i_delayed_cmd, shaft speed filtered
    Z[:4, :4], Z[:4, 4:5] = A, B
    Z[4, 4], Z[4, 5] = -1 / tc, 1 / tc
    td = 1.5 * TS
    k = -K
    Z[5, 5] = -1 / td
    Z[5, :4] = np.array([k[0], k[1], 0, k[3] + k[2]]) / td   # phi' = shaft (filtered) + theta'
    Z[5, 6] = k[2] / td
    Z[6, 2], Z[6, 3], Z[6, 6] = 1 / tf, -1 / tf, -1 / tf
    if np.linalg.eigvals(Z).real.max() > 1e-6:
        return None
    w = np.logspace(-1, 3, 6000)
    L = np.empty(len(w), complex)
    for i, wi in enumerate(w):
        s = 1j * wi
        x = np.linalg.solve(s * np.eye(4) - A, B)[:, 0]
        speed = (x[2] - x[3]) / (1 + s * tf) + x[3]
        L[i] = (K[0] * x[0] + K[1] * x[1] + K[2] * speed + K[3] * x[3]) * np.exp(-s * td) / (1 + s * tc)
    up, down, pm = np.inf, np.inf, 180.0
    cross = np.where(np.diff(np.sign(L.imag)) != 0)[0]
    for c in cross:
        if L[c].real < 0:
            g = -20 * np.log10(abs(L[c]))
            up, down = (min(up, g), down) if g > 0 else (up, min(down, -g))
    for c in np.where(np.diff(np.sign(np.abs(L) - 1)) != 0)[0]:
        pm = min(pm, abs(np.degrees(np.angle(-L[c]))))
    return down, up, pm


def fit_kt(path, p, supply=11.39, duty=0.92, r_phase=2.8):
    d = np.genfromtxt(path, delimiter=",", names=True, skip_header=1)
    for s in "lr":
        v, iq = np.abs(d["vel_" + s]), np.abs(d[f"iq_{s}_mA"]) / 1e3
        top = v > 0.985 * v.max()
        ke = (supply * duty / np.sqrt(3) - r_phase * iq[top].mean()) / v[top].mean()
        print(f"{s}: top speed {v[top].mean():.1f} rad/s at {iq[top].mean():.3f} A -> Kt {1.5 * ke:.4f} N m/A")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--kt", metavar="CSV")
    ap.add_argument("--mass", type=float, help="body mass, kg")
    a = ap.parse_args()
    p = json.loads((pathlib.Path(__file__).parent / "robot.json").read_text())
    if a.mass:
        p["m_body"] = a.mass
    if a.kt:
        return fit_kt(a.kt, p)
    A, B = plant(p)
    # Bryson weights: 8 rad of wheel (23 cm), 6 deg, 15 rad/s, 100 deg/s, 0.5 A.
    Q = np.diag([1 / 8**2, 1 / np.radians(6) ** 2, 1 / 15**2, 1 / np.radians(100) ** 2])
    K = lqr(A, B, Q, np.array([[1 / 0.5**2]]))
    print("falls with tau = %.0f ms" % (1000 / np.linalg.eigvals(A).real.max()))
    print("k_pos %.4f A/rad, k_tilt %.2f A/rad, k_speed %.4f A/(rad/s), k_tilt_rate %.3f A/(rad/s)" % tuple(-K))
    for name, kw in (("nominal", {}), ("mass x0.7", {"m": .7}), ("mass x1.5", {"m": 1.5}), ("Kt x0.8", {"kt": .8}),
                     ("Kt x1.2", {"kt": 1.2}), ("CoM x0.85", {"l": .85}), ("CoM x1.15", {"l": 1.15})):
        r = margins(*plant(p, **kw), K, p)
        print(f"  {name:10s}", "UNSTABLE" if r is None else "gain -%.1f / +%.1f dB, phase %.0f deg" % r)


if __name__ == "__main__":
    main()
