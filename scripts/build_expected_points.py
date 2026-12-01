#!/usr/bin/env python3
"""Build expected-points.json: expected full-season half-PPR points by overall pick.

Run:  python3 scripts/build_expected_points.py [--refresh]

Steps
  1. Fantasy Football Calculator half-PPR ADP (12 teams), 2018-2025.
  2. Drop DEF and PK rows.
  3. Join to Sleeper player ids by normalised name + position.
  4. Look up each player's full-season pts_half_ppr (missing stats count as 0, so busts stay in).
  5. Isotonic fit of points against ADP, light Gaussian smoothing, flat tail.
  6. Write expected-points.json and print a table and chart for checking by eye.

Raw downloads are cached in data/cache/ (git-ignored). Use --refresh to download again.
"""
import json
import os
import sys
import urllib.request
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from curve_lib import build_curve, normalize_name  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "cache")
OUT = os.path.join(ROOT, "expected-points.json")
YEARS = range(2018, 2026)
POSITIONS = {"QB", "RB", "WR", "TE"}
LAST_PICK = 160      # last well-sampled ADP: fit uses ADP <= this, curve is held flat after it
                     # (each 10-pick bin holds 60+ players up to 160; past 170 there are single digits)
TOTAL_PICKS = 400    # array covers pick 1..400; larger picks use the last value
SIGMA = 10.0         # smoothing width in picks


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

    points, rows, matched = [], 0, 0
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
        f.write("[" + ",".join("null" if v is None else f"{v:.1f}" for v in curve) + "]\n")
    print(f"Wrote {os.path.relpath(OUT, ROOT)} ({len(curve)} entries; index = overall pick number, index 0 unused)\n")
    report(points, curve)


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
