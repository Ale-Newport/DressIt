"""Workers AI client without the network: `python3 -m unittest test_cloud` (from services/imagegen/mlx)."""
import re
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

import cloud

REF = [Image.new("RGB", (8, 8))]
FLAGGED = cloud.CloudError(400, '{"errors":[{"message":"AiError: Your output has been flagged","code":3030}]}')


class EditTest(unittest.TestCase):
    def test_another_seed_after_a_flagged_output(self):
        with mock.patch.object(cloud, "_edit_once", side_effect=[FLAGGED, b"jpeg"]) as once:
            self.assertEqual(cloud.edit("p", REF, 64, 64, 4, 10), b"jpeg")
        self.assertEqual([c.args[5] for c in once.call_args_list], [10, 10 + 7919])

    def test_refusal_is_final_after_the_last_seed(self):
        with mock.patch.object(cloud, "_edit_once", side_effect=[FLAGGED] * cloud.FLAGGED_SEEDS) as once:
            with self.assertRaises(cloud.CloudError) as e:
                cloud.edit("p", REF, 64, 64, 4, 10)
        self.assertEqual(e.exception.status, cloud.OUTPUT_REFUSED)
        self.assertEqual(once.call_count, cloud.FLAGGED_SEEDS)

    def test_other_errors_are_not_retried_here(self):
        busy = cloud.CloudError(503, "busy")
        with mock.patch.object(cloud, "_edit_once", side_effect=[busy]) as once:
            with self.assertRaises(cloud.CloudError) as e:
                cloud.edit("p", REF, 64, 64, 4, 10)
        self.assertIs(e.exception, busy)
        self.assertEqual(once.call_count, 1)


class PostTest(unittest.TestCase):
    def test_budget_refusal_is_not_retried(self):
        import io
        import urllib.error

        refused = urllib.error.HTTPError("http://workers-ai.internal/m", 402, "budget", {}, io.BytesIO(b'{"errors":[{"message":"monthly AI budget reached"}]}'))
        with mock.patch.dict("os.environ", {"AI_RUN_URL": "http://workers-ai.internal", "AI_RUN_TOKEN": "binding"}), mock.patch.object(cloud.urllib.request, "urlopen", side_effect=refused) as urlopen, mock.patch.object(cloud.time, "sleep") as sleep:
            with self.assertRaises(cloud.CloudError) as e:
                cloud._post("m", b"{}", "application/json", 5)
        self.assertEqual(e.exception.status, cloud.BUDGET_REACHED)
        self.assertEqual(urlopen.call_count, 1)
        sleep.assert_not_called()


class ImageTest(unittest.TestCase):
    def test_the_cloud_image_has_every_module_the_server_needs(self):
        here = Path(__file__).parent
        copied = set(re.findall(r"mlx/(\w+)\.py", re.search(r"^COPY .*$", (here.parent / "Dockerfile.cloud").read_text(), re.M)[0]))
        local = {p.stem for p in here.glob("*.py")}
        for name in sorted(copied):
            needs = set(re.findall(r"^\s*(?:from|import) (\w+)", (here / f"{name}.py").read_text(), re.M)) & local
            self.assertLessEqual(needs, copied, f"{name}.py")


if __name__ == "__main__":
    unittest.main()
