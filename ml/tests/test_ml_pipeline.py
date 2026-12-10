"""Unit tests verifying Python ML dataset generator, 70/15/15 split integrity, and module syntax."""

from __future__ import annotations

import json
import py_compile
import random
import tempfile
import unittest
from pathlib import Path

from ml.datasets.generate_dataset import (
    CATEGORIES,
    assign_splits,
    build_dataset,
    generate_vector_scene,
)


class MlPipelineStructureTest(unittest.TestCase):
    def test_split_ratios_are_deterministic_and_partition_all_indices(self) -> None:
        splits_a = assign_splits(100, train_ratio=0.70, val_ratio=0.15, seed=42)
        splits_b = assign_splits(100, train_ratio=0.70, val_ratio=0.15, seed=42)
        self.assertEqual(splits_a, splits_b)
        self.assertEqual(splits_a.count("train"), 70)
        self.assertEqual(splits_a.count("val"), 15)
        self.assertEqual(splits_a.count("test"), 15)

    def test_all_categories_generate_valid_ground_truth_svgs_and_manifest(self) -> None:
        rng = random.Random(42)
        for cat in CATEGORIES:
            svg, eval_px, corners = generate_vector_scene(cat, 128, rng)
            self.assertIn("<svg", svg)
            self.assertIn('viewBox="0 0 128 128"', svg)
            self.assertGreater(len(corners) if cat != "layered_botanical" else len(corners), 0)
            # Corner region should either hit foreground or return None cleanly without raising
            _ = eval_px(64.0, 64.0)

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "synthetic_test"
            manifest = build_dataset(
                output_dir=out_dir,
                num_samples=20,
                image_size=96,
                seed=7,
                render_rasters=False,
            )
            self.assertEqual(manifest["total_samples"], 20)
            self.assertEqual(manifest["split_counts"], {"train": 14, "val": 3, "test": 3})
            loaded = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(len(loaded["samples"]), 20)
            for sample in loaded["samples"]:
                svg_file = out_dir / sample["svg_relpath"]
                self.assertTrue(svg_file.exists())
                self.assertEqual(len(sample["svg_sha256"]), 64)

    def test_all_ml_python_files_compile_cleanly(self) -> None:
        ml_root = Path(__file__).resolve().parents[1]
        py_files = sorted(ml_root.rglob("*.py"))
        self.assertGreaterEqual(len(py_files), 8)
        for py_path in py_files:
            py_compile.compile(str(py_path), doraise=True)


if __name__ == "__main__":
    unittest.main()
