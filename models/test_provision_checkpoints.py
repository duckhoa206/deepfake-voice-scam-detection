import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import provision_checkpoints as provision


class ProvisionCheckpointsTest(unittest.TestCase):
    def test_bundled_probe_is_verified_without_a_repository_revision(self):
        with patch.object(provision, "install_file") as install_file:
            provision.provision()

        repos = [call.args[0] for call in install_file.call_args_list]
        self.assertTrue(repos)
        self.assertFalse(any(provision.VI_PROBE in target.parts for target in repos))

    def test_missing_probe_fails_before_downloading(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("face-checkpoint.json", "voice-checkpoints.json"):
                (root / name).write_bytes((provision.MODELS_DIR / name).read_bytes())
            with patch.object(provision, "MODELS_DIR", root):
                with self.assertRaisesRegex(RuntimeError, "Missing or invalid bundled checkpoint"):
                    provision.provision()


if __name__ == "__main__":
    unittest.main()
