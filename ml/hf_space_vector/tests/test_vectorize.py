"""Pengujian unit untuk layanan Vectorist AI Vectorizer (ml/hf_space_vector)."""

from __future__ import annotations

import base64
import importlib.util
import os
import sys
import unittest
from pathlib import Path

SPACE_DIR = Path(__file__).resolve().parents[1]
if str(SPACE_DIR) not in sys.path:
    sys.path.insert(0, str(SPACE_DIR))

os.environ.setdefault("STARVECTOR_AUTOLOAD", "0")

from svg_security import SvgSecurityError, validate_and_sanitize_svg  # type: ignore

HAS_SPACE_DEPS = all(
    importlib.util.find_spec(pkg) is not None
    for pkg in ("PIL", "fastapi", "pydantic", "starlette")
)

# Minimal 1x1 PNG bytes for dependency-free security tests
TINY_PNG_B64 = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
)


class SvgSecurityTests(unittest.TestCase):
    def test_valid_pure_vector_svg_preserves_shapes_and_transforms(self):
        raw = (
            'Here is the svg:\n'
            '<svg width="100" height="100" viewBox="0 0 100 100">'
            '<g transform="translate(10 5)">'
            '<path d="M 10 10 L 80 10 L 80 80 Z" fill="#0061EF" />'
            '<circle cx="40" cy="40" r="15" fill="#F47D31" />'
            '</g></svg>'
        )
        res = validate_and_sanitize_svg(raw, pure_vector=True)
        self.assertEqual(res.primitive_count, 2)
        self.assertFalse(res.has_embedded_raster)
        self.assertIn('viewBox="0 0 100 100"', res.svg)
        self.assertIn("translate(10 5)", res.svg)
        self.assertIn("#0061EF", res.svg)

    def test_blocks_script_event_handlers_external_urls_and_foreign_object(self):
        payloads = [
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" onclick="alert(1)"/></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L10 10" fill="url(https://evil.test/x.svg)"/></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.test"><rect width="10" height="10"/></a></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="20" height="20"><div>x</div></foreignObject><rect width="10" height="10"/></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"><path d="L 10 10" /></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"',
        ]
        for bad in payloads:
            with self.assertRaises(SvgSecurityError):
                validate_and_sanitize_svg(bad, pure_vector=True)

    def test_blocks_embedded_raster_in_pure_vector_mode(self):
        wrapped = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
            f'<image href="{TINY_PNG_B64}" width="64" height="64" />'
            '<rect width="64" height="64" fill="none" />'
            '</svg>'
        )
        with self.assertRaises(SvgSecurityError):
            validate_and_sanitize_svg(wrapped, pure_vector=True)

    def test_reports_unsupported_editor_elements_without_failing(self):
        raw = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
            '<defs><linearGradient id="g1"><stop offset="0" stop-color="#000"/></linearGradient></defs>'
            '<path d="M 0 0 L 50 0 L 50 50 Z" fill="#12744A" />'
            '<text x="10" y="90">Halo</text>'
            '</svg>'
        )
        res = validate_and_sanitize_svg(raw, pure_vector=True)
        self.assertIn("lineargradient", res.unsupported_elements)
        self.assertIn("text", res.unsupported_elements)
        self.assertTrue(len(res.warnings) > 0)

    def test_normalizes_svg_namespace_prefix(self):
        raw = (
            '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">'
            '<svg:path d="M0 0h40v40H0z" fill="#0061F2" />'
            '</svg:svg>'
        )
        res = validate_and_sanitize_svg(raw, pure_vector=True)
        self.assertNotIn("<svg:svg", res.svg)
        self.assertNotIn("<svg:path", res.svg)
        self.assertIn('<svg xmlns="http://www.w3.org/2000/svg"', res.svg)
        self.assertEqual(res.primitive_count, 1)

    def test_salvages_truncated_svg_with_warning(self):
        raw = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
            '<g fill="#0061F2"><path d="M 10 10 L 50 10 L 50 50 Z" />'
            '<path d="M 12 12 L 20'
        )
        res = validate_and_sanitize_svg(raw, pure_vector=True)
        self.assertEqual(res.primitive_count, 1)
        self.assertIn("</svg>", res.svg)
        self.assertTrue(any("terpotong" in w.lower() for w in res.warnings))


@unittest.skipUnless(HAS_SPACE_DEPS, "Membutuhkan PIL/fastapi/pydantic di environment HF Space")
class VectorApiEndpointTests(unittest.TestCase):
    def setUp(self):
        import io
        from PIL import Image  # type: ignore
        from fastapi import FastAPI  # type: ignore
        from fastapi.testclient import TestClient  # type: ignore
        import app as vector_app  # type: ignore

        self.Image = Image
        self.io = io
        self.FastAPI = FastAPI
        self.TestClient = TestClient
        self.vector_app = vector_app

    def _make_b64(self, fmt: str, mime: str) -> str:
        img = self.Image.new("RGB", (64, 64), (0, 97, 239))
        buf = self.io.BytesIO()
        img.save(buf, format=fmt)
        return f"data:{mime};base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    def _build_client(self, runner_fn, runtime_obj):
        api = self.FastAPI()
        api.add_middleware(
            self.vector_app.VectorApiMiddleware,
            active_runtime=runtime_obj,
            runner=runner_fn,
        )
        return self.TestClient(api)

    def test_health_and_unloaded_model_returns_503_no_fake_svg(self):
        rt = self.vector_app.StarVectorRuntime(autoload=False)
        rt.load_error = "GPU ZeroGPU tidak tersedia."
        client = self._build_client(self.vector_app.run_starvector_inference, rt)

        health = client.get("/health")
        self.assertEqual(health.status_code, 200)
        body = health.json()
        self.assertEqual(body["model"], self.vector_app.STARVECTOR_MODEL_ID)
        self.assertFalse(body["model_loaded"])

        resp = client.post(
            "/v1/vectorize",
            json={
                "image_base64": self._make_b64("PNG", "image/png"),
                "max_length": 1024,
                "output_mode": "pure_vector",
            },
        )
        self.assertEqual(resp.status_code, 503)
        self.assertNotIn("svg", resp.json())

    def test_mocked_starvector_runner_accepts_png_and_jpg(self):
        rt = self.vector_app.StarVectorRuntime(autoload=False)
        rt.model_loaded = True

        # [MOCK STARVECTOR INFERENCE] Simulates StarVector output for HTTP contract tests
        def fake_runner(img, max_length, output_mode, active_runtime=None):
            validated = validate_and_sanitize_svg(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
                '<path d="M 8 8 L 56 8 L 56 56 L 8 56 Z" fill="#0061EF" />'
                '<circle cx="32" cy="32" r="12" fill="#F47D31" />'
                '</svg>',
                pure_vector=(output_mode == "pure_vector"),
            )
            return {
                "svg": validated.svg,
                "model": rt.model_id,
                "device": "cuda",
                "editable": True,
                "vector_only": not validated.has_embedded_raster,
                "warnings": validated.warnings,
                "unsupported_elements": validated.unsupported_elements,
                "primitive_count": validated.primitive_count,
            }

        client = self._build_client(fake_runner, rt)
        for fmt, mime in (("PNG", "image/png"), ("JPEG", "image/jpeg")):
            resp = client.post(
                "/v1/vectorize",
                json={
                    "image_base64": self._make_b64(fmt, mime),
                    "max_length": 1024,
                    "output_mode": "pure_vector",
                },
            )
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertEqual(data["model"], self.vector_app.STARVECTOR_MODEL_ID)
            self.assertTrue(data["editable"])
            self.assertTrue(data["vector_only"])
            self.assertIn("<path", data["svg"])


if __name__ == "__main__":
    unittest.main()
