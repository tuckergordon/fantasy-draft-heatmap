#!/usr/bin/env python3
"""Build expected-points.json: expected full-season half-PPR points by overall pick.

Run:  python3 scripts/build_expected_points.py [--refresh]

Steps
  1. Fantasy Football Calculator half-PPR ADP (12 teams), 2018-2025.
  2. Drop DEF and PK rows.
  3. Join to Sleeper player ids by normalised name + position.
  4. Look up each player's full-season pts_half_ppr (missing stats count as 0, so busts stay in).
  5. Isotonic fit of points against ADP, light Gaussian smoothing, flat tail. Done once for all
     positions pooled (expected-points.json) and once per position QB/RB/WR/TE
     (expected-points-by-position.json).
  6. Print tables and charts for checking by eye.

Raw downloads are cached in data/cache/ (git-ignored). Use --refresh to download again.
"""
import json
import os
import sys
import urllib.request
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from curve_lib import build_curve, build_position_curves, normalize_name  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "cache")
OUT = os.path.join(ROOT, "expected-points.json")
OUT_BY_POSITION = os.path.join(ROOT, "expected-points-by-position.json")
YEARS = range(2018, 2026)
POSITIONS = {"QB", "RB", "WR", "TE"}
LAST_PICK = 160      # last well-sampled ADP: fit uses ADP <= this, curve is held flat after it
                     # (each 10-pick bin holds 60+ players up to 160; past 170 there are single digits)
TOTAL_PICKS = 400    # array covers pick 1..400; larger picks use the last value
SIGMA = 10.0         # smoothing width in picks for the pooled curve
# Per-position curves have fewer samples (TE has about 140 players), so QB and TE are smoothed more.
POSITION_SIGMA = {"QB": 15.0, "RB": 10.0, "WR": 10.0, "TE": 15.0}


def fetch(url, name, refresh):
    path = os.path.join(CACHE, name)
    if refresh or not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        print(f"  downloading {url}")
        req = urllib.request.Request(url, headers={"User-Agent": "draft-heatmap-curve-builder"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = resp.read()
        with open(path, "wb") as f:
            f.write(data)
    with open(path, "rb") as f:
        return json.load(f)


def main():
    refresh = "--refresh" in sys.argv
    print("Loading Sleeper player list...")
    players = fetch("https://api.sleeper.app/v1/players/nfl", "players.json", refresh)
    index = defaultdict(list)  # (normalised name, position) -> [player_id]
    for pid, p in players.items():
        pos = p.get("position")
        if pos not in POSITIONS:
            continue
        names = {p.get("full_name"), f"{p.get('first_name', '')} {p.get('last_name', '')}"}
        for n in names:
            key = (normalize_name(n), pos)
            if n and pid not in index[key]:
                index[key].append(pid)

    points, by_pos_rows, rows, matched = [], [], 0, 0
    unmatched = []
    for year in YEARS:
        print(f"{year}: ADP + stats")
        adp = fetch(f"https://fantasyfootballcalculator.com/api/v1/adp/half-ppr?teams=12&year={year}",
                    f"adp-{year}.json", refresh)
        stats = fetch(f"https://api.sleeper.app/v1/stats/nfl/regular/{year}", f"stats-{year}.json", refresh)
        for row in adp["players"]:
            if row["position"] not in POSITIONS:  # drops DEF and PK
                continue
            rows += 1
            ids = index.get((normalize_name(row["name"]), row["position"]), [])
            if not ids:
                unmatched.append((year, row["name"], row["position"]))
                continue
            matched += 1
            # Several players can share a name; take the one with the most points that year.
            pts = max((stats.get(i, {}).get("pts_half_ppr") or 0.0) for i in ids)
            points.append((float(row["adp"]), pts))
            by_pos_rows.append((float(row["adp"]), row["position"], pts))

    print(f"\nMatched {matched} of {rows} QB/RB/WR/TE rows")
    if unmatched:
        print("Unmatched:", ", ".join(f"{n} ({p}, {y})" for y, n, p in unmatched[:25]),
              "..." if len(unmatched) > 25 else "")
    zeros = sum(1 for _, p in points if p == 0)
    print(f"{zeros} of the matched players scored zero (kept)\n")

    fit_points = [p for p in points if p[0] <= LAST_PICK]
    print(f"Fitting {len(fit_points)} points with ADP <= {LAST_PICK}")
    curve = build_curve(fit_points, LAST_PICK, TOTAL_PICKS, SIGMA)
    with open(OUT, "w") as f:
        f.write(fmt_curve(curve) + "\n")
    print(f"Wrote {os.path.relpath(OUT, ROOT)} ({len(curve)} entries; index = overall pick number, index 0 unused)\n")
    report(points, curve)

    by_pos = build_position_curves(by_pos_rows, LAST_PICK, TOTAL_PICKS, POSITION_SIGMA, SIGMA)
    with open(OUT_BY_POSITION, "w") as f:
        f.write("{" + ",".join(f'"{pos}":' + fmt_curve(c) for pos, c in by_pos.items()) + "}\n")
    print(f"\nWrote {os.path.relpath(OUT_BY_POSITION, ROOT)} (same layout, one array per position)\n")
    report_positions(by_pos_rows, by_pos, curve)


def fmt_curve(curve):
    return "[" + ",".join("null" if v is None else f"{v:.1f}" for v in curve) + "]"


def report_positions(rows, by_pos, pooled):
    print("Per-position curves vs raw position means (picks in 12-team round groups of 3)")
    print("picks      pooled " + "".join(f"  {pos}:curve/raw(n)" for pos in by_pos))
    for lo, hi in [(1, 36), (37, 72), (73, 108), (109, 144), (145, 160)]:
        line = f"{lo:>3}-{hi:<3}  {sum(pooled[lo:hi + 1]) / (hi - lo + 1):7.0f} "
        for pos, c in by_pos.items():
            raw = [p for adp, ps, p in rows if ps == pos and lo <= adp <= hi]
            cur = sum(c[lo:hi + 1]) / (hi - lo + 1)
            rawm = f"{sum(raw) / len(raw):.0f}" if raw else "-"
            line += f"  {cur:6.0f}/{rawm:>4}({len(raw):>3})"
        print(line)
    print()
    print("pick   " + "".join(f"{pos:>7}" for pos in by_pos))
    for k in (1, 12, 24, 36, 48, 60, 84, 108, 132, 160):
        print(f"{k:>4}   " + "".join(f"{c[k]:7.1f}" for c in by_pos.values()))


def report(points, curve):
    print("Round averages (12-team rounds): raw data vs curve")
    print("round  raw mean  curve mean  n")
    for r in range(1, 15):
        lo, hi = (r - 1) * 12 + 1, r * 12
        raw = [p for adp, p in points if lo - 0.5 <= adp < hi + 0.5]
        cur = sum(curve[lo:hi + 1]) / 12
        rawm = sum(raw) / len(raw) if raw else float("nan")
        print(f"{r:>5}  {rawm:8.1f}  {cur:10.1f}  {len(raw)}")
    print("\npick  expected")
    for k in list(range(1, 11)) + list(range(15, 211, 5)):
        bar = "#" * int(curve[k] / 5)
        print(f"{k:>4}  {curve[k]:7.1f}  {bar}")


if __name__ == "__main__":
    main()
