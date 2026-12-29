"""
Cross-validation and unit tests for CalibrAI statistical metrics, assertions, and inference cache.
Runnable with either `python -m unittest discover -s backend/tests -v` or `pytest`.
"""

import unittest
from collections import Counter

from scipy.stats import binomtest
from sklearn.metrics import cohen_kappa_score

from backend.app.core.inference_cache import build_cache_key
from backend.app.metrics.assertions import evaluate_single_assertion
from backend.app.metrics.engine import (
    calculate_cohens_kappa,
    calculate_cohens_kappa_bootstrap_ci,
    calculate_krippendorff_alpha_nominal,
    calculate_symmetry_test,
)


class TestMetricsCrossValidation(unittest.TestCase):
    def test_cohens_kappa_binary_matches_sklearn(self):
        y_a = ["pos", "pos", "neg", "neg", "pos", "neg", "pos", "neg", "pos", "neg"]
        y_b = ["pos", "neg", "neg", "neg", "pos", "pos", "pos", "neg", "pos", "neg"]
        cats = ["neg", "pos"]
        ours = calculate_cohens_kappa(y_a, y_b, cats)
        ref = float(cohen_kappa_score(y_a, y_b, labels=cats))
        self.assertAlmostEqual(ours, ref, places=4)

    def test_cohens_kappa_multiclass_matches_sklearn(self):
        y_a = ["Positive", "Negative", "Neutral", "Mixed", "Positive", "Neutral", "Negative", "blank", "Positive", "blank"]
        y_b = ["Positive", "Negative", "Neutral", "Positive", "Positive", "blank", "Negative", "blank", "Neutral", "blank"]
        cats = sorted(set(y_a) | set(y_b))
        ours = calculate_cohens_kappa(y_a, y_b, cats)
        ref = float(cohen_kappa_score(y_a, y_b, labels=cats))
        self.assertAlmostEqual(ours, ref, places=4)

    def test_cohens_kappa_perfect_agreement(self):
        y = ["a", "b", "c", "a", "b", "c"]
        self.assertAlmostEqual(calculate_cohens_kappa(y, y, ["a", "b", "c"]), 1.0, places=6)

    def test_krippendorff_alpha_nominal_matches_analytical(self):
        y_a = ["a", "a", "b", "c", "b", "c", "a", "b"]
        y_b = ["a", "b", "b", "c", "b", "a", "a", "b"]
        cats = ["a", "b", "c"]
        n = len(y_a)
        disagree = sum(1 for a, b in zip(y_a, y_b) if a != b)
        do = disagree / n
        counts = Counter(y_a + y_b)
        total = 2 * n
        de = 1.0 - sum((c * (c - 1)) / (total * (total - 1)) for c in counts.values())
        expected_alpha = 1.0 - (do / de)
        ours = calculate_krippendorff_alpha_nominal(y_a, y_b)
        self.assertAlmostEqual(ours, expected_alpha, places=4)

    def test_bootstrap_ci_deterministic_and_valid_bounds(self):
        y_a = ["pos", "neg", "pos", "pos", "neg", "neg", "pos", "neg", "pos", "pos"] * 3
        y_b = ["pos", "neg", "neg", "pos", "neg", "pos", "pos", "neg", "pos", "pos"] * 3
        cats = ["neg", "pos"]
        k = calculate_cohens_kappa(y_a, y_b, cats)
        ci1 = calculate_cohens_kappa_bootstrap_ci(y_a, y_b, cats, n_bootstrap=200, seed=42)
        ci2 = calculate_cohens_kappa_bootstrap_ci(y_a, y_b, cats, n_bootstrap=200, seed=42)
        self.assertEqual(ci1, ci2)
        self.assertLessEqual(ci1[0], k)
        self.assertGreaterEqual(ci1[1], k)
        self.assertGreaterEqual(ci1[0], -1.0)
        self.assertLessEqual(ci1[1], 1.0)

    def test_mcnemar_exact_matches_scipy_binomtest(self):
        y_a = ["0", "0", "0", "0", "0", "1", "1", "1", "1", "1", "0", "0"]
        y_b = ["0", "0", "0", "1", "1", "1", "1", "1", "1", "0", "1", "1"]
        name, p_val = calculate_symmetry_test(y_a, y_b)
        # b = (0 -> 1) = 4, c = (1 -> 0) = 1
        expected_p = float(binomtest(4, 5, 0.5).pvalue)
        self.assertEqual(name, "McNemar exact")
        self.assertAlmostEqual(p_val, expected_p, places=4)

    def test_bowker_symmetry_multiclass_runs(self):
        y_a = ["a", "a", "b", "c", "b", "c", "a", "b", "c", "a"] * 2
        y_b = ["a", "b", "b", "c", "c", "a", "a", "b", "b", "a"] * 2
        name, p_val = calculate_symmetry_test(y_a, y_b)
        self.assertEqual(name, "Bowker symmetry")
        self.assertIsNotNone(p_val)
        self.assertGreaterEqual(p_val, 0.0)
        self.assertLessEqual(p_val, 1.0)


class TestAssertionsAndCache(unittest.TestCase):
    def test_assertions_all_rules(self):
        row = {"sentiment": "Positive", "quotes": ["fresh bread"], "empty_field": ""}
        ctx = {"review": "Really fresh bread every morning"}
        self.assertTrue(evaluate_single_assertion({"type": "enum_check", "field": "sentiment", "allowed": ["Positive", "Negative"]}, row, ctx)[0])
        self.assertFalse(evaluate_single_assertion({"type": "enum_check", "field": "sentiment", "allowed": ["Negative"]}, row, ctx)[0])
        self.assertTrue(evaluate_single_assertion({"type": "not_empty", "field": "quotes"}, row, ctx)[0])
        self.assertFalse(evaluate_single_assertion({"type": "not_empty", "field": "empty_field"}, row, ctx)[0])
        self.assertTrue(evaluate_single_assertion({"type": "empty_when_equals", "field": "empty_field", "when_field": "sentiment", "when_value": "Positive"}, row, ctx)[0])
        self.assertFalse(evaluate_single_assertion({"type": "empty_when_equals", "field": "quotes", "when_field": "sentiment", "when_value": "Positive"}, row, ctx)[0])
        self.assertTrue(evaluate_single_assertion({"type": "verbatim_in_input", "field": "quotes", "input_field": "review"}, row, ctx)[0])
        self.assertTrue(evaluate_single_assertion({"type": "max_length", "field": "quotes", "value": 2}, row, ctx)[0])
        self.assertFalse(evaluate_single_assertion({"type": "min_length", "field": "quotes", "value": 3}, row, ctx)[0])

    def test_cache_key_determinism_and_sensitivity(self):
        k1 = build_cache_key(model_id="ollama/phi4:14b", prompt="Hello", system_prompt="Sys", temperature=0.0, repeat_penalty=1.1, extra_options={"top_k": 1, "top_p": 1})
        k2 = build_cache_key(model_id="ollama/phi4:14b", prompt="Hello", system_prompt="Sys", temperature=0.0, repeat_penalty=1.1, extra_options={"top_p": 1, "top_k": 1})
        k3 = build_cache_key(model_id="ollama/phi4:14b", prompt="Hello", system_prompt="Sys", temperature=0.2, repeat_penalty=1.1, extra_options={"top_k": 1, "top_p": 1})
        k4 = build_cache_key(model_id="ollama/qwen3:8b", prompt="Hello", system_prompt="Sys", temperature=0.0, repeat_penalty=1.1, extra_options={"top_k": 1, "top_p": 1})
        self.assertEqual(k1, k2)  # dict key order invariant
        self.assertNotEqual(k1, k3)  # temperature change invalidates cache
        self.assertNotEqual(k1, k4)  # model change invalidates cache


if __name__ == "__main__":
    unittest.main()
