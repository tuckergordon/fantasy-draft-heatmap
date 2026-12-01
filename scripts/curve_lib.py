"""Pure helpers for building the expected-points curve (no network, stdlib only)."""
import math
import re

SUFFIXES = {"jr", "sr", "ii", "iii", "iv", "v"}


def normalize_name(name):
    """Lowercase, drop punctuation and Jr/Sr/II/III/IV/V suffixes."""
    s = re.sub(r"[^a-z0-9 ]", "", (name or "").lower().replace("-", " ").replace(".", ""))
    parts = [p for p in s.split() if p]
    while len(parts) > 1 and parts[-1] in SUFFIXES:
        parts.pop()
    return " ".join(parts)


def isotonic_decreasing(xs, ys):
    """Pool-adjacent-violators fit of a non-increasing step function.

    xs must be sorted ascending. Returns the fitted y for each x.
    """
    # Each block: [sum, count]. Merge while a later block's mean exceeds the earlier one.
    blocks = []
    for y in ys:
        blocks.append([y, 1])
        while len(blocks) > 1 and blocks[-2][0] / blocks[-2][1] < blocks[-1][0] / blocks[-1][1]:
            s, c = blocks.pop()
            blocks[-1][0] += s
            blocks[-1][1] += c
    fit = []
    for s, c in blocks:
        fit.extend([s / c] * c)
    return fit


def step_value(xs, fit, x):
    """Value of the fitted step function at x (nearest sample at or below, else first)."""
    lo, hi = 0, len(xs) - 1
    if x <= xs[0]:
        return fit[0]
    if x >= xs[-1]:
        return fit[-1]
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if xs[mid] <= x:
            lo = mid
        else:
            hi = mid - 1
    return fit[lo]


def gaussian_smooth(values, sigma):
    """Gaussian smoothing with edge renormalisation (no reflection)."""
    n = len(values)
    radius = int(math.ceil(sigma * 3))
    out = []
    for i in range(n):
        tot = wsum = 0.0
        for j in range(max(0, i - radius), min(n, i + radius + 1)):
            w = math.exp(-0.5 * ((j - i) / sigma) ** 2)
            tot += w * values[j]
            wsum += w
        out.append(tot / wsum)
    return out


def running_min(values):
    out, cur = [], float("inf")
    for v in values:
        cur = min(cur, v)
        out.append(cur)
    return out


def build_curve(points, last_pick, total_picks, sigma=5.0):
    """points: list of (adp, season_points). Returns list indexed by pick_no (index 0 is None).

    1. Isotonic (non-increasing) fit of points against ADP.
    2. Evaluate on every integer pick 1..last_pick.
    3. Gaussian smoothing, then a running minimum so the curve never rises.
    4. Hold flat from last_pick through total_picks.
    """
    pts = sorted(points)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    fit = isotonic_decreasing(xs, ys)
    grid = [step_value(xs, fit, k) for k in range(1, last_pick + 1)]
    smooth = running_min(gaussian_smooth(grid, sigma))
    flat = smooth[-1]
    curve = smooth + [flat] * (total_picks - last_pick)
    return [None] + curve


def build_position_curves(rows, last_pick, total_picks, sigmas, default_sigma=10.0):
    """rows: list of (adp, position, season_points). Returns {position: curve}.

    Each position gets its own curve from build_curve, using only rows with ADP <= last_pick.
    Left of a position's earliest drafted player the curve is flat at that player's level.
    """
    curves = {}
    for pos in sorted({r[1] for r in rows}):
        pts = [(adp, pts) for adp, p, pts in rows if p == pos and adp <= last_pick]
        curves[pos] = build_curve(pts, last_pick, total_picks, sigmas.get(pos, default_sigma))
    return curves
