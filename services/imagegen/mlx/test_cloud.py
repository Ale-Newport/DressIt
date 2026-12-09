"""Workers AI client without the network: `python3 -m unittest test_cloud` (from services/imagegen/mlx)."""
import unittest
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


if __name__ == "__main__":
    unittest.main()
