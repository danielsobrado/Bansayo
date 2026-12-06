import unittest

from measure_camera_sync import analyse


def pulses(delay=0, count=6, contrast=120):
    starts = [1, 3, 6, 8, 12, 14][:count]
    return [(i / 100 + delay, 20 + contrast * any(t <= i / 100 < t + 1 for t in starts))
            for i in range(1700)]


class CameraSyncTests(unittest.TestCase):
    def test_relative_arrival_delay_and_uncertainty(self):
        result = analyse({"A": pulses(), "B": pulses(0.025), "C": pulses(-0.010)}, "A")
        self.assertAlmostEqual(result["comparisons"]["B"]["relative_arrival_delay_ms"], 25)
        self.assertAlmostEqual(result["relative_latency_candidates_ms"]["A"], 10)
        self.assertAlmostEqual(result["relative_latency_candidates_ms"]["C"], 0)
        self.assertGreater(result["comparisons"]["B"]["max_sample_bracket_half_width_ms"], 0)

    def test_rejects_incomplete_or_low_contrast_capture(self):
        with self.assertRaisesRegex(ValueError, "different pulse counts"):
            analyse({"A": pulses(), "B": pulses(count=5)}, "A")
        with self.assertRaisesRegex(ValueError, "contrast"):
            analyse({"A": pulses(), "B": pulses(contrast=5)}, "A")


if __name__ == "__main__":
    unittest.main()
