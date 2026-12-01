import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
from curve_lib import normalize_name, isotonic_decreasing, gaussian_smooth, build_curve, build_position_curves


class NormalizeName(unittest.TestCase):
    def test_strips_punctuation_and_suffix(self):
        self.assertEqual(normalize_name("Odell Beckham Jr."), "odell beckham")
        self.assertEqual(normalize_name("D.K. Metcalf"), "dk metcalf")
        self.assertEqual(normalize_name("Marvin Jones III"), "marvin jones")
        self.assertEqual(normalize_name("Ja'Marr Chase"), "jamarr chase")
        self.assertEqual(normalize_name("Amon-Ra St. Brown"), "amon ra st brown")

    def test_keeps_single_word_names(self):
        self.assertEqual(normalize_name("V"), "v")


class Isotonic(unittest.TestCase):
    def test_pools_violations(self):
        fit = isotonic_decreasing([1, 2, 3, 4], [10, 20, 5, 5])
        self.assertEqual(fit, [15, 15, 5, 5])

    def test_output_never_increases(self):
        ys = [3, 9, 2, 8, 1, 7, 0, 6]
        fit = isotonic_decreasing(list(range(len(ys))), ys)
        self.assertTrue(all(a >= b for a, b in zip(fit, fit[1:])))


class Smooth(unittest.TestCase):
    def test_constant_stays_constant(self):
        out = gaussian_smooth([4.0] * 20, 3)
        self.assertTrue(all(abs(v - 4.0) < 1e-9 for v in out))


class BuildCurve(unittest.TestCase):
    def test_shape_and_monotone(self):
        pts = [(i * 0.5, 250 - i + ((-1) ** i) * 20) for i in range(1, 300)]
        curve = build_curve(pts, last_pick=100, total_picks=400)
        self.assertIsNone(curve[0])
        self.assertEqual(len(curve), 401)
        vals = curve[1:]
        self.assertTrue(all(a >= b for a, b in zip(vals, vals[1:])))
        self.assertEqual(curve[100], curve[400])


class PositionCurves(unittest.TestCase):
    def rows(self):
        qb = [(a, "QB", 320 - a) for a in range(20, 120, 2)]
        rb = [(a, "RB", 200 - a) for a in range(1, 120, 1)]
        return qb + rb

    def test_one_curve_per_position_in_pick_indexed_form(self):
        curves = build_position_curves(self.rows(), 100, 200, {"QB": 5, "RB": 5})
        self.assertEqual(sorted(curves), ["QB", "RB"])
        for c in curves.values():
            self.assertEqual(len(c), 201)
            self.assertIsNone(c[0])
            vals = c[1:]
            self.assertTrue(all(a >= b for a, b in zip(vals, vals[1:])))
            self.assertEqual(c[100], c[200])

    def test_positions_are_fit_separately(self):
        curves = build_position_curves(self.rows(), 100, 200, {"QB": 5, "RB": 5})
        self.assertGreater(curves["QB"][60], curves["RB"][60] + 100)

    def test_rows_beyond_last_pick_are_ignored(self):
        rows = self.rows() + [(150, "QB", 0.0)] * 30
        curves = build_position_curves(rows, 100, 200, {"QB": 5, "RB": 5})
        self.assertGreater(curves["QB"][100], 150)


if __name__ == "__main__":
    unittest.main()
