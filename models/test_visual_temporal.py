import unittest

from models.visual_temporal import VisualDecision, VisualWindow


class VisualWindowTests(unittest.TestCase):
    def test_window_expires_by_time_at_both_sampling_rates(self):
        for interval_ms in (500, 200):
            with self.subTest(interval_ms=interval_ms):
                window = VisualWindow(high_threshold=0.5)
                window.update(0, 1.0)
                for timestamp in range(interval_ms, 3000, interval_ms):
                    self.assertTrue(window.update(timestamp, 0.0).high)
                decision = window.update(3000, 0.0)
                self.assertEqual(decision, VisualDecision(0.0, 3000 // interval_ms, False, False))

    def test_missing_sample_advances_time_without_adding_fake_evidence(self):
        window = VisualWindow(high_threshold=0.7)
        self.assertEqual(window.update(0, 0.9), VisualDecision(None, 1, None, False))
        self.assertEqual(window.update(500, None), VisualDecision(None, 1, None, False))
        self.assertAlmostEqual(window.update(1000, 0.7).score, 0.85)
        self.assertEqual(window.update(4000, None), VisualDecision(None, 0, None, False))

    def test_alert_fires_once_until_an_evaluable_non_high_window(self):
        window = VisualWindow(high_threshold=0.7)
        window.update(0, 0.9)
        self.assertTrue(window.update(200, 0.9).high_transition)
        self.assertFalse(window.update(400, 0.9).high_transition)
        window.update(3400, None)
        window.update(3600, 0.9)
        self.assertFalse(window.update(3800, 0.9).high_transition)
        window.update(6800, 0.1)
        self.assertFalse(window.update(7000, 0.1).high)
        self.assertTrue(window.update(7200, 1.0).high_transition)

    def test_duplicate_and_out_of_order_samples_do_not_change_state(self):
        window = VisualWindow(high_threshold=0.7)
        window.update(100, 0.2)
        for timestamp in (100, 99):
            with self.assertRaises(ValueError):
                window.update(timestamp, 1.0)
        self.assertAlmostEqual(window.update(200, 0.2).score, 0.2)

    def test_invalid_scores_and_timestamps_do_not_advance_the_window(self):
        window = VisualWindow(high_threshold=0.7)
        for value in (True, False, "0.5", float("nan"), float("inf"), -0.1, 1.1):
            with self.assertRaises(ValueError):
                window.update(100, value)
        with self.assertRaises(ValueError):
            window.update(100.5, 0.5)
        self.assertEqual(window.update(100, 0.5).valid_samples, 1)

    def test_boolean_threshold_is_rejected(self):
        with self.assertRaises(ValueError):
            VisualWindow(high_threshold=True)

    def test_fresh_session_does_not_inherit_alert_state(self):
        for _ in range(2):
            window = VisualWindow(high_threshold=0.7)
            window.update(0, 0.9)
            self.assertTrue(window.update(200, 0.9).high_transition)
