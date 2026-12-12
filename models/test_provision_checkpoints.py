import unittest
import json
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
        manifest = json.loads((provision.MODELS_DIR / "voice-checkpoints.json").read_text())
        bundled = {name for name, spec in manifest.items() if isinstance(spec["sha256"], str)}
        self.assertTrue(bundled)
        self.assertFalse(any(str(target).endswith(name) for target in repos for name in bundled))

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
