import asyncio
import unittest

import app


class ValidationTests(unittest.TestCase):
    def test_accepts_common_image_signatures(self) -> None:
        self.assertTrue(app.looks_like_image(b"\x89PNG\r\n\x1a\nrest"))
        self.assertTrue(app.looks_like_image(b"\xff\xd8\xffrest"))
        self.assertTrue(app.looks_like_image(b"RIFF....WEBP"))
        self.assertTrue(app.looks_like_image(b"GIF89a"))
        self.assertTrue(app.looks_like_image(b"II*\x00"))
        self.assertTrue(app.looks_like_image(b"BMrest"))

    def test_rejects_non_images(self) -> None:
        self.assertFalse(app.looks_like_image(b"hello world"))
        self.assertFalse(app.looks_like_image(b"<svg/>"))

    def test_exposes_the_four_models(self) -> None:
        self.assertEqual(
            set(app.MODEL_IDS),
            {"u2netp", "isnet-general-use", "birefnet-general-lite", "birefnet-general"},
        )
        self.assertIn(app.DEFAULT_MODEL, app.MODEL_IDS)
        self.assertEqual(app.MODEL_INFO["birefnet-general"]["label"], "High quality (slower)")

    def test_selects_edge_refinement_within_pixel_bounds(self) -> None:
        self.assertEqual(app.select_refinement(1_000_000, only_mask=True, alpha_matting=True), "mask")
        self.assertEqual(
            app.select_refinement(1_000_000, only_mask=False, alpha_matting=True),
            "alpha-matting",
        )
        self.assertEqual(
            app.select_refinement(6_000_000, only_mask=False, alpha_matting=True),
            "decontaminate",
        )
        self.assertEqual(
            app.select_refinement(1_000_000, only_mask=False, alpha_matting=False),
            "decontaminate",
        )
        self.assertEqual(
            app.select_refinement(20_000_000, only_mask=False, alpha_matting=False),
            "putalpha",
        )

    def test_health_payload_does_not_require_a_model(self) -> None:
        payload = asyncio.run(app.health())
        self.assertEqual(payload["status"], "ok")
        self.assertEqual(payload["service"], "openpic-bg-remover")
        self.assertIsNone(payload["loadedModel"])


if __name__ == "__main__":
    unittest.main()
