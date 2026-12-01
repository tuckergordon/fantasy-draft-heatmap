import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
from curve_lib import normalize_name, isotonic_decreasing, gaussian_smooth, build_curve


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


if __name__ == "__main__":
    unittest.main()
