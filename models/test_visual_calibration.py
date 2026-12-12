import tempfile
import unittest
from pathlib import Path

from models.visual_calibration import ClipScores, calibrate, evaluate, load_scores, measure


CSV_HEADER = "split,source_id,clip_id,timestamp_ms,fake_score,fake_start_ms,fake_end_ms,person_id\n"


class VisualCalibrationTests(unittest.TestCase):
    def load_rows(self, split, rows):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "scores.csv"
            path.write_text(CSV_HEADER + rows, encoding="utf-8")
            return load_scores(path, split)

    def test_threshold_is_selected_on_dev_and_reused_on_test(self):
        dev = {"real": ClipScores("a", None, ((500, 0.3),)),
               "fake": ClipScores("a", (1000, 2000), ((500, 0.4), (1200, 0.8)))}
        lock = calibrate(dev, 0.10)
        self.assertEqual(lock["high_threshold"], 0.8)
        test = {"real-b": ClipScores("b", None, ((500, 0.2),)),
                "fake-b": ClipScores("b", (1000, 2000), ((1200, 0.75),))}
        self.assertEqual(evaluate(test, lock)["test_metrics"]["fake_hit_in_period"], 0)
        with self.assertRaisesRegex(ValueError, "overlap"):
            evaluate({"new-file": ClipScores("a", None, ((500, 0.2),))}, lock)

    def test_existing_alert_does_not_count_as_timely(self):
        clips = {"real": ClipScores("a", None, ((500, 0.1),)),
                 "fake": ClipScores("a", (1000, 2000), ((500, 0.9), (1200, 0.95), (2000, 1.0)))}
        self.assertEqual(measure(clips, 0.7)["fake_hit_in_period"], 0)
        self.assertEqual(measure(clips, 0.7)["fake_with_early_alert"], 1)

    def test_missing_fake_frame_cannot_create_hit_from_older_real_frames(self):
        clips = self.load_rows(
            "test",
            "test,a,real,0,0.1,,,person-a\n"
            "test,a,real,1000,0.1,,,person-a\n"
            "test,a,fake,0,0.1,3000,6000,person-a\n"
            "test,a,fake,1000,0.9,3000,6000,person-a\n"
            "test,a,fake,2000,0.9,3000,6000,person-a\n"
            "test,a,fake,3000,,3000,6000,person-a\n",
        )
        metrics = measure(clips, 0.85)
        self.assertEqual(metrics["fake_clips"], 1)
        self.assertEqual(metrics["fake_hit_in_period"], 0)

    def test_unavailable_real_clips_cannot_dilute_false_alert_budget(self):
        dev = {"real": ClipScores("a", None, ((500, 0.9),)),
               "fake": ClipScores("a", (1000, 2000), ((1200, 0.85),))}
        dev.update({f"missing-{index}": ClipScores("a", None, ((500, None),)) for index in range(9)})
        with self.assertRaisesRegex(ValueError, "No dev threshold"):
            calibrate(dev, 0.10)

    def test_frame_calibration_accepts_single_scored_frame_per_class(self):
        clips = self.load_rows(
            "dev", "dev,a,real,0,0.1,,,p1\ndev,a,fake,1000,0.9,1000,2000,p1\n"
        )
        self.assertEqual(calibrate(clips, 0.1, unit="frame")["high_threshold"], 0.9)

    def test_unscored_fake_test_counts_as_miss_for_both_units(self):
        dev = self.load_rows(
            "dev",
            "dev,a,real,0,0.1,,,p1\ndev,a,real,500,0.1,,,p1\n"
            "dev,a,fake,1000,0.9,1000,2000,p1\ndev,a,fake,1500,0.9,1000,2000,p1\n",
        )
        test = self.load_rows(
            "test", "test,b,real-b,0,0.1,,,p2\ntest,b,fake-b,1000,,1000,2000,p2\n"
        )
        for unit in ("clip", "frame"):
            with self.subTest(unit=unit):
                metrics = evaluate(test, calibrate(dev, 0.1, unit=unit))
                self.assertEqual(metrics["test_metrics"]["fake_clips"], 1)
                self.assertEqual(metrics["test_metrics"]["timely_recall"], 0)
                self.assertEqual(metrics["test_metrics"]["fake_evaluable_clips"], 0)
                self.assertIsNone(metrics["test_metrics"]["false_alert_rate"])
                if unit == "frame":
                    self.assertEqual(metrics["test_frame_metrics"]["fake_scored_frames"], 0)
                    self.assertIsNone(metrics["test_frame_metrics"]["recall"])

    def test_person_overlap_is_rejected_even_with_different_source_and_clip(self):
        dev = self.load_rows(
            "dev",
            "dev,a,real,0,0.1,,,p1\ndev,a,real,500,0.1,,,p1\n"
            "dev,a,fake,1000,0.9,1000,2000,p1\ndev,a,fake,1500,0.9,1000,2000,p1\n",
        )
        test = self.load_rows(
            "test",
            "test,b,real-b,0,0.1,,,p1\ntest,b,real-b,500,0.1,,,p1\n"
            "test,b,fake-b,1000,0.9,1000,2000,p1\ntest,b,fake-b,1500,0.9,1000,2000,p1\n",
        )
        with self.assertRaisesRegex(ValueError, "overlap.*person"):
            evaluate(test, calibrate(dev, 0.10))

    def test_frame_budget_uses_originals_and_annotated_fake_frames(self):
        dev = {"real": ClipScores("a", None, ((500, 0.7),), ((0, 0.1), (500, 0.7), (1000, None))),
               "fake": ClipScores("a", (1000, 2000), ((500, 0.2),), ((500, 0.99), (1000, 0.8), (2000, 0.95)))}
        lock = calibrate(dev, 0.10, unit="frame")
        self.assertEqual(lock["high_threshold"], 0.8)
        self.assertEqual(lock["dev_frame_metrics"]["real_scored_frames"], 2)
        self.assertEqual(lock["dev_frame_metrics"]["fake_scored_frames"], 1)
        self.assertEqual(lock["dev_frame_metrics"]["false_alert_rate"], 0)

    def test_no_threshold_under_false_alert_budget(self):
        clips = {"real": ClipScores("a", None, ((500, 0.9),)),
                 "fake": ClipScores("a", (1000, 2000), ((1200, 0.8),))}
        with self.assertRaisesRegex(ValueError, "No dev threshold"):
            calibrate(clips, 0.10)

    def test_csv_rejects_wrong_split(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "scores.csv"
            path.write_text(CSV_HEADER + "test,a,clip,0,0.2,,,p1\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Expected dev"):
                load_scores(path, "dev")
            path.write_text(CSV_HEADER + "dev,a,clip\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Missing CSV values"):
                load_scores(path, "dev")
