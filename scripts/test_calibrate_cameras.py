import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import calibrate_cameras as calibration
import numpy as np


class CaptureTests(unittest.TestCase):
    def test_rejects_duplicate_and_invalid_camera_specs(self):
        for specs in (["A=0", "A=1"], ["A=0", "B=0"], ["../A=0"], ["A=-1"]):
            with self.assertRaises(ValueError):
                calibration.camera_specs(specs)
        self.assertEqual(calibration.camera_specs(["CAM1=0", "CAM2=3"]),
                         [("CAM1", 0), ("CAM2", 3)])

    def test_never_infers_floor_from_tilted_views(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            with self.assertRaisesRegex(ValueError, "floor reference"):
                calibration.floor_origin(path, None)
            (path / "floor-origin.json").write_text(json.dumps({"origin_set": "0020"}))
            self.assertEqual(calibration.floor_origin(path, None), "0020")
            self.assertEqual(calibration.floor_origin(path, "0019"), "0019")

    def test_capture_uses_max_index_across_all_cameras_and_rolls_back_failed_write(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            names = ["CAM1", "CAM2"]
            for name in names:
                (path / name).mkdir()
            (path / "CAM2" / "0012.png").touch()
            self.assertEqual(calibration.next_set(path, names), 13)
            frames = [np.zeros((10, 10, 3), dtype=np.uint8)] * 2

            def write(name, frame):
                Path(name).touch()
                return "CAM1" in name

            with patch.object(calibration.cv2, "imwrite", side_effect=write):
                with self.assertRaisesRegex(ValueError, "Could not save"):
                    calibration.save_capture(path, names, frames, 13, floor=True)
            self.assertFalse((path / "CAM1" / "0013.png").exists())
            self.assertFalse((path / "CAM2" / "0013.png").exists())
            self.assertFalse((path / "floor-origin.json").exists())
            self.assertEqual(calibration.save_capture(path, names, frames, 13, floor=True), "0013")
            self.assertEqual(calibration.floor_origin(path, None), "0013")

    def test_rejects_corrupt_and_mixed_resolution_images(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            camera = path / "CAM1"
            camera.mkdir()
            (camera / "0000.png").write_text("invalid")
            with self.assertRaisesRegex(ValueError, "Unreadable"):
                calibration.solve(path, 7, 5, 0.2, 0.75, origin_set="0000")
            calibration.cv2.imwrite(str(camera / "0000.png"), np.zeros((100, 100), dtype=np.uint8))
            calibration.cv2.imwrite(str(camera / "0001.png"), np.zeros((200, 100), dtype=np.uint8))
            with self.assertRaisesRegex(ValueError, "mixed image resolutions"):
                calibration.solve(path, 7, 5, 0.2, 0.75, origin_set="0000")


if __name__ == "__main__":
    unittest.main()
