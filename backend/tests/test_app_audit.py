import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.app.core.config import settings
from backend.app.core.dataset_engine import DatasetEngine
from backend.app.core.prompt_engine import PromptEngine
from backend.app.metrics.engine import (
    apply_computed_specs_to_parsed,
    evaluate_computed_specs,
    evaluate_safe_expression,
    extract_aspect_items,
)
from backend.app.schemas.prompt import ComputedSpec, PromptValidationRequest


class TestDatasetAndGroundTruth(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.upload_dir = Path(self.tmp.name) / "uploads"
        self.sample_dir = Path(self.tmp.name) / "samples"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.sample_dir.mkdir(parents=True, exist_ok=True)
        with patch.object(settings, "upload_dir", self.upload_dir), patch.object(
            settings, "sample_dir", self.sample_dir
        ):
            self.engine = DatasetEngine()

    def tearDown(self):
        self.tmp.cleanup()

    def test_multiple_ground_truths_same_benchmark_id_not_overwritten(self):
        corpus_path = self.upload_dir / "corpus.json"
        corpus_path.write_text(
            json.dumps(
                {
                    "id": "bench_uk_usa",
                    "reviews": [
                        {"review_id": "r1", "review_comment": "Great product", "review_rating": 5},
                        {"review_id": "r2", "review_comment": "Bad quality", "review_rating": 1},
                    ],
                }
            ),
            encoding="utf-8",
        )
        gt1_path = self.upload_dir / "gt_sandra.json"
        gt1_path.write_text(
            json.dumps(
                {
                    "id": "bench_uk_usa",
                    "reviews": [
                        {
                            "review_id": "r1",
                            "brand_awareness": {"sentiment": "Positive", "markers_positive": ["Great"]},
                        },
                        {
                            "review_id": "r2",
                            "brand_awareness": {"sentiment": "Negative", "markers_negative": ["Bad"]},
                        },
                    ],
                }
            ),
            encoding="utf-8",
        )
        gt2_path = self.upload_dir / "gt_adrian.json"
        gt2_path.write_text(
            json.dumps(
                {
                    "id": "bench_uk_usa",
                    "reviews": [
                        {
                            "review_id": "r1",
                            "brand_awareness": {"sentiment": "Positive", "markers_positive": ["Great"]},
                        },
                        {
                            "review_id": "r2",
                            "brand_awareness": {"sentiment": "Negative", "markers_negative": ["Bad"]},
                        },
                    ],
                }
            ),
            encoding="utf-8",
        )

        corpus = self.engine.register_dataset(corpus_path, name="Corpus")
        gt1 = self.engine.register_dataset(gt1_path, name="GT Sandra", force_new=True)
        gt2 = self.engine.register_dataset(gt2_path, name="GT Adrian", force_new=True)

        self.assertNotEqual(gt1.id, gt2.id)
        self.assertNotEqual(gt1.id, corpus.id)
        compatibles = self.engine.get_compatible_ground_truths(corpus.id)
        compat_ids = {c["dataset_id"] for c in compatibles}
        self.assertIn(gt1.id, compat_ids)
        self.assertIn(gt2.id, compat_ids)

    def test_csv_ground_truth_compatibility(self):
        corpus_path = self.upload_dir / "corpus.csv"
        corpus_path.write_text("review_id,text,rating\nr1,hello,5\nr2,world,1\n", encoding="utf-8")
        gt_csv = self.upload_dir / "gt.csv"
        gt_csv.write_text(
            "review_id,ground_truth.brand_awareness.sentiment\nr1,Positive\nr2,Negative\n",
            encoding="utf-8",
        )
        corpus = self.engine.register_dataset(corpus_path, name="Corpus CSV")
        gt = self.engine.register_dataset(gt_csv, name="GT CSV", force_new=True)
        compat = self.engine.check_ground_truth_compatibility(corpus.id, gt.id)
        self.assertTrue(compat["compatible"], f"Expected compatible CSV GT, got: {compat}")

    def test_dataset_file_hash_detection(self):
        p = self.upload_dir / "sample_hash.csv"
        p.write_text("id,text\n1,abc\n", encoding="utf-8")
        ds = self.engine.register_dataset(p, name="Hash Test")
        self.assertIsNotNone(ds.file_hash)
        matches = self.engine.find_datasets_by_hash(ds.file_hash)
        self.assertEqual(len(matches), 1)
        self.assertEqual(matches[0]["id"], ds.id)


class TestPromptEngineAndEvalSpec(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.upload_dir = Path(self.tmp.name) / "uploads"
        self.sample_dir = Path(self.tmp.name) / "samples"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.sample_dir.mkdir(parents=True, exist_ok=True)
        with patch.object(settings, "upload_dir", self.upload_dir), patch.object(
            settings, "sample_dir", self.sample_dir
        ):
            self.ds_engine = DatasetEngine()
        corpus_path = self.upload_dir / "corpus.csv"
        corpus_path.write_text(
            "review_id,review_comment,review_rating\nr1,Great,5\nr2,Terrible,1\n",
            encoding="utf-8",
        )
        self.corpus = self.ds_engine.register_dataset(corpus_path, name="Corpus")
        self.prompt_engine = PromptEngine()

    def tearDown(self):
        self.tmp.cleanup()

    def test_top_level_ground_truth_col_and_computed_specs_roundtrip(self):
        tpl = """Analyze {review_comment}.
```json
{
  "brand_awareness": {
    "sentiment": "",
    "markers_positive": [],
    "markers_negative": []
  }
}
```
```evaluation-spec
task_type: aspect_polarity
ground_truth_col: review_rating
computed_specs:
  - name: sentiment
    function: conditional_rule
    arguments: []
    apply_to_nested: true
    target_blocks: ["brand_awareness"]
    inject_into_output: true
    default_value: "blank"
    rules:
      - condition: "len(markers_positive) > 0"
        value: "Positive"
metrics:
  - inter_rater_agreement
```
"""
        with patch("backend.app.core.prompt_engine.dataset_engine", self.ds_engine):
            val = self.prompt_engine.validate_prompt(
                PromptValidationRequest(
                    dataset_id=self.corpus.id,
                    template=tpl,
                    system_prompt="",
                    allowed_columns=["review_id", "review_comment", "review_rating"],
                )
            )
        self.assertTrue(val.has_ground_truth)
        self.assertEqual(val.ground_truth_col, "review_rating")
        self.assertEqual(len(val.computed_specs), 1)
        cs = val.computed_specs[0]
        self.assertTrue(cs.apply_to_nested)
        self.assertEqual(cs.target_blocks, ["brand_awareness"])
        self.assertTrue(cs.inject_into_output)
        self.assertEqual(cs.default_value, "blank")
        self.assertEqual(len(cs.rules or []), 1)

    def test_validate_prompt_nested_json_coherence(self):
        tpl = """Analyze {review_comment}.
========================================================
OUTPUT FORMAT
========================================================
Produce markers_positive and markers_negative for brand_awareness.
```json
{
  "brand_awareness": {
    "sentiment": "",
    "markers_positive": [],
    "markers_negative": []
  }
}
```
```evaluation-spec
task_type: aspect_polarity
```
"""
        with patch("backend.app.core.prompt_engine.dataset_engine", self.ds_engine):
            val = self.prompt_engine.validate_prompt(
                PromptValidationRequest(
                    dataset_id=self.corpus.id,
                    template=tpl,
                    system_prompt="",
                    allowed_columns=["review_id", "review_comment"],
                )
            )
        self.assertIsNotNone(val)


class TestComputedSpecsEvaluator(unittest.TestCase):
    def test_arithmetic_and_nested_len(self):
        specs = [
            ComputedSpec(
                name="pos_count",
                function="suma",
                arguments=["brand_awareness.markers_positive", "brand_loyalty.markers_positive"],
                expression="(len(brand_awareness.markers_positive) + len(brand_loyalty.markers_positive))",
            ),
            ComputedSpec(
                name="nss_custom",
                function="nss",
                arguments=["pos_count", "brand_awareness.markers_negative"],
                expression="((pos_count - len(brand_awareness.markers_negative)) / (pos_count + len(brand_awareness.markers_negative)))",
            ),
        ]
        parsed = {
            "brand_awareness": {"markers_positive": ["good", "fast"], "markers_negative": ["pricey"]},
            "brand_loyalty": {"markers_positive": ["recommend"], "markers_negative": []},
        }
        res = evaluate_computed_specs({}, parsed, specs)
        self.assertEqual(res["pos_count"], 3)
        self.assertAlmostEqual(res["nss_custom"], (3 - 1) / (3 + 1))

    def test_division_by_zero_in_expression(self):
        val = evaluate_safe_expression("(a - b) / (a + b)", {"a": 0, "b": 0})
        self.assertEqual(val, 0.0)

    def test_string_and_array_functions(self):
        specs = [
            ComputedSpec(name="parts", function="split", arguments=["tags"], expression='split(tags, ",")'),
            ComputedSpec(name="joined", function="join", arguments=["parts"], expression='join(parts, " | ")'),
            ComputedSpec(name="has_fast", function="contains", arguments=["parts"], expression='contains(parts, "fast")'),
            ComputedSpec(name="empty_check", function="is_empty", arguments=["empty_arr"], expression="is_empty(empty_arr)"),
            ComputedSpec(name="upper_s", function="upper", arguments=["sentiment"], expression="upper(sentiment)"),
            ComputedSpec(name="common", function="intersect", arguments=["a1", "a2"], expression="intersect(a1, a2)"),
            ComputedSpec(name="all_items", function="union", arguments=["a1", "a2"], expression="union(a1, a2)"),
        ]
        parsed = {
            "tags": "fast, reliable, clean",
            "empty_arr": [],
            "sentiment": "Positive",
            "a1": ["x", "y"],
            "a2": ["y", "z"],
        }
        res = evaluate_computed_specs({}, parsed, specs)
        self.assertEqual(res["parts"], ["fast", "reliable", "clean"])
        self.assertEqual(res["joined"], "fast | reliable | clean")
        self.assertTrue(res["has_fast"])
        self.assertTrue(res["empty_check"])
        self.assertEqual(res["upper_s"], "POSITIVE")
        self.assertEqual(res["common"], ["y"])
        self.assertEqual(res["all_items"], ["x", "y", "z"])

    def test_conditional_rule_target_blocks_subset(self):
        specs = [
            ComputedSpec(
                name="sentiment",
                function="conditional_rule",
                apply_to_nested=True,
                target_blocks=["brand_awareness"],
                inject_into_output=True,
                default_value="blank",
                rules=[{"condition": "len(markers_positive) > 0", "value": "Positive"}],
            )
        ]
        parsed = {
            "brand_awareness": {"markers_positive": ["great"], "sentiment": ""},
            "brand_loyalty": {"markers_positive": ["loyal"], "sentiment": "Original"},
        }
        out = apply_computed_specs_to_parsed({}, parsed, specs)
        self.assertEqual(out["brand_awareness"]["sentiment"], "Positive")
        self.assertEqual(out["brand_loyalty"]["sentiment"], "Original")

    def test_extract_aspect_items_custom_quote_fields(self):
        parsed = {
            "bloque_custom": {
                "razones_favor": ["muy rápido", "buen precio"],
                "etiqueta": "Positivo",
            }
        }
        items = extract_aspect_items(parsed, quote_fields=["bloque_custom.razones_favor"])
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["citas"], ["muy rápido", "buen precio"])


class TestRetryHelpersAndAccessControl(unittest.TestCase):
    def test_is_permanent_row_error_detection(self):
        from backend.app.core.experiment_queue import ExperimentQueueManager

        self.assertTrue(ExperimentQueueManager._is_permanent_row_error({"is_permanent_error": True}))
        self.assertTrue(ExperimentQueueManager._is_permanent_row_error({"http_status": 400}))
        self.assertTrue(ExperimentQueueManager._is_permanent_row_error({"http_status": 401}))
        self.assertTrue(ExperimentQueueManager._is_permanent_row_error({"http_status": 403}))
        self.assertTrue(ExperimentQueueManager._is_permanent_row_error({"http_status": 404}))
        self.assertTrue(
            ExperimentQueueManager._is_permanent_row_error(
                {"error_message": "HTTP 400: Developer instruction is not enabled for this model"}
            )
        )
        self.assertFalse(
            ExperimentQueueManager._is_permanent_row_error(
                {"http_status": 503, "error_message": "HTTP 503: high demand"}
            )
        )
        self.assertFalse(
            ExperimentQueueManager._is_permanent_row_error(
                {"error_message": "ReadTimeout: timed out"}
            )
        )

    def test_compute_auto_delay_seconds(self):
        from backend.app.core.experiment_queue import ExperimentQueueManager

        # Custom interval respected and clamped >= 5s
        self.assertEqual(
            ExperimentQueueManager._compute_auto_delay_seconds(
                {"interval_mode": "custom", "interval_seconds": 45}, attempt_num=1, failed_rows=[]
            ),
            45,
        )
        self.assertEqual(
            ExperimentQueueManager._compute_auto_delay_seconds(
                {"interval_mode": "custom", "interval_seconds": 1}, attempt_num=1, failed_rows=[]
            ),
            5,
        )
        # Auto mode honors Retry-After hint from failed_rows
        self.assertEqual(
            ExperimentQueueManager._compute_auto_delay_seconds(
                {"interval_mode": "auto"}, attempt_num=1, failed_rows=[{"retry_after_seconds": 120}]
            ),
            120,
        )
        # Auto mode schedule [30, 60, 120, 300, 600] capped at 600s
        self.assertEqual(
            ExperimentQueueManager._compute_auto_delay_seconds(
                {"interval_mode": "auto"}, attempt_num=10, failed_rows=[]
            ),
            600,
        )

    def test_dataset_access_control_helper(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock
        from fastapi import HTTPException
        from backend.app.api.datasets import _assert_dataset_access

        owner_user = SimpleNamespace(id=1)
        other_user = SimpleNamespace(id=2)
        ds_record = SimpleNamespace(dataset_id="ds_1", owner_user_id=1)

        db_owner = MagicMock()
        db_owner.query.return_value.filter.return_value.first.side_effect = [ds_record]
        rec, share = _assert_dataset_access("ds_1", owner_user, db_owner)
        self.assertIs(rec, ds_record)
        self.assertIsNone(share)

        db_forbidden = MagicMock()
        db_forbidden.query.return_value.filter.return_value.first.side_effect = [ds_record, None]
        with self.assertRaises(HTTPException) as ctx:
            _assert_dataset_access("ds_1", other_user, db_forbidden)
        self.assertEqual(ctx.exception.status_code, 403)

    def test_validate_prompt_nested_spec_argument_no_false_warning(self):
        pe = PromptEngine()
        tpl = """Analyze {review_comment}.
=================
OUTPUT FORMAT
=================
brand_awareness
sentiment:
markers_positive:
```json
{
  "brand_awareness": {
    "sentiment": "string",
    "markers_positive": ["string"]
  }
}
```
```evaluation-spec
task_type: aspect_polarity
computed_specs:
  - name: sentiment
    function: conditional_rule
    arguments:
      - brand_awareness.sentiment
      - markers_positive
    apply_to_nested: true
    rules:
      - condition: len(markers_positive) > 0
        value: Positive
```
"""
        req = PromptValidationRequest(
            dataset_id="ds_dummy",
            template=tpl,
            system_prompt="",
            allowed_columns=["review_id", "review_comment"],
        )
        res = pe.validate_prompt(req)
        msgs = [i.message for i in res.issues]
        self.assertFalse(any("no está en el esquema de output" in m for m in msgs))

    def test_security_ssrf_url_validation(self):
        from fastapi import HTTPException
        from backend.app.api.models import _validate_ollama_url

        # Legitimate Ollama URLs continue working
        self.assertEqual(_validate_ollama_url("http://localhost:11434"), "http://localhost:11434")
        self.assertEqual(
            _validate_ollama_url("http://host.docker.internal:11434"),
            "http://host.docker.internal:11434",
        )
        # Dangerous schemes / metadata IPs blocked
        for bad in ("file:///etc/passwd", "http://169.254.169.254/latest/meta-data", "http://db:5432"):
            with self.assertRaises(HTTPException) as ctx:
                _validate_ollama_url(bad)
            self.assertEqual(ctx.exception.status_code, 400)

    def test_auth_rate_limit(self):
        from fastapi import HTTPException
        from backend.app.api.auth import _AUTH_RATE_MAX, _check_auth_rate_limit

        key = "test_rate_limit_unit"
        for _ in range(_AUTH_RATE_MAX):
            _check_auth_rate_limit(key)
        with self.assertRaises(HTTPException) as ctx:
            _check_auth_rate_limit(key)
        self.assertEqual(ctx.exception.status_code, 429)

    def test_benchmark_result_ownership_check(self):
        from types import SimpleNamespace
        from fastapi import HTTPException
        from backend.app.api.benchmark import get_benchmark_result
        from backend.app.core.benchmark_runner import benchmark_runner

        bm_id = "bm_test_privacy_owner"
        benchmark_runner.runs[bm_id] = {"id": bm_id, "user_id": 101, "status": "completed"}
        try:
            owner = SimpleNamespace(id=101)
            other = SimpleNamespace(id=202)
            self.assertEqual(get_benchmark_result(bm_id, current_user=owner)["id"], bm_id)
            with self.assertRaises(HTTPException) as ctx:
                get_benchmark_result(bm_id, current_user=other)
            self.assertEqual(ctx.exception.status_code, 404)
        finally:
            benchmark_runner.runs.pop(bm_id, None)

    def test_auto_retry_transient_errors_and_recovery(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock, patch
        from backend.app.core.experiment_queue import ExperimentQueueManager
        from backend.app.llm.base import LLMResponse
        from backend.app.schemas.prompt import EvaluationSpec

        async def _run():
            qm = ExperimentQueueManager()
            exp = SimpleNamespace(
                id="exp_retry_transient",
                user_id=1,
                system_prompt="",
                current_model_index=0,
                current_sample_index=0,
                eval_spec={
                    "retry_config": {
                        "mode": "auto",
                        "duration_days": 1,
                        "duration_hours": 0,
                        "interval_mode": "custom",
                        "interval_seconds": 5,
                    }
                },
                raw_results={},
                summaries={},
            )
            db = MagicMock()
            eval_spec = EvaluationSpec(task_type="generic", output_schema={"label": "str"})
            rows = [{"text": "hola"}]
            model_ids = ["openai/gpt-4o-mini", "anthropic/claude-3-5-sonnet"]
            raw_results = {
                "openai/gpt-4o-mini": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "openai/gpt-4o-mini",
                        "provider": "openai",
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 100.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "HTTP 429: Rate limit exceeded",
                        "http_status": 429,
                        "retry_after_seconds": 5.0,
                        "is_permanent_error": False,
                    }
                ],
                "anthropic/claude-3-5-sonnet": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "anthropic/claude-3-5-sonnet",
                        "provider": "anthropic",
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 100.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "HTTP 503: Service Unavailable",
                        "http_status": 503,
                        "is_permanent_error": False,
                    }
                ],
            }
            summaries = {}
            call_counts = {m: 0 for m in model_ids}

            async def fake_invoke(model_id, **kwargs):
                call_counts[model_id] += 1
                attempt = call_counts[model_id]
                if model_id == "openai/gpt-4o-mini" and attempt == 1:
                    raise asyncio.TimeoutError()
                if model_id == "anthropic/claude-3-5-sonnet" and attempt == 1:
                    raise RuntimeError("Socket reset by peer")
                if attempt == 2:
                    return LLMResponse(
                        model_id=model_id,
                        provider=model_id.split("/")[0],
                        raw_response="",
                        parsed_json={},
                        is_valid_json=False,
                        latency_ms=50.0,
                        prompt_tokens=0,
                        completion_tokens=0,
                        estimated_cost_usd=0.0,
                        success=False,
                        error_message="HTTP 502: Bad Gateway",
                        http_status=502,
                        is_permanent_error=False,
                    )
                return LLMResponse(
                    model_id=model_id,
                    provider=model_id.split("/")[0],
                    raw_response='{"label": "ok"}',
                    parsed_json={"label": "ok"},
                    is_valid_json=True,
                    latency_ms=42.0,
                    prompt_tokens=10,
                    completion_tokens=5,
                    estimated_cost_usd=0.001,
                    success=True,
                )

            with (
                patch("backend.app.core.experiment_queue.flag_modified"),
                patch("backend.app.core.experiment_queue.get_effective_output_format_config", return_value={}),
                patch("backend.app.core.experiment_queue.asyncio.sleep", new=AsyncMock()),
                patch("backend.app.core.experiment_queue.llm_manager.invoke_model", side_effect=fake_invoke),
            ):
                finished = await qm._run_auto_retry_round_robin(
                    db=db,
                    exp=exp,
                    api_keys={},
                    clean_template="{{text}}",
                    eval_spec=eval_spec,
                    rows=rows,
                    total_rows=1,
                    model_ids=model_ids,
                    raw_results=raw_results,
                    summaries=summaries,
                )

            self.assertTrue(finished)
            self.assertEqual(call_counts["openai/gpt-4o-mini"], 3)
            self.assertEqual(call_counts["anthropic/claude-3-5-sonnet"], 3)
            self.assertTrue(raw_results["openai/gpt-4o-mini"][0]["success"])
            self.assertTrue(raw_results["anthropic/claude-3-5-sonnet"][0]["success"])
            self.assertEqual(exp.eval_spec["_retry_runtime"]["attempts"], 3)

        asyncio.run(_run())

    def test_auto_retry_permanent_error_omits_model_and_continues_others(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock, patch
        from backend.app.core.experiment_queue import ExperimentQueueManager
        from backend.app.llm.base import LLMResponse
        from backend.app.schemas.prompt import EvaluationSpec

        async def _run():
            qm = ExperimentQueueManager()
            exp = SimpleNamespace(
                id="exp_retry_perm",
                user_id=1,
                system_prompt="",
                current_model_index=0,
                current_sample_index=0,
                eval_spec={
                    "retry_config": {
                        "mode": "auto",
                        "duration_days": 1,
                        "interval_mode": "custom",
                        "interval_seconds": 5,
                    }
                },
                raw_results={},
                summaries={},
            )
            db = MagicMock()
            eval_spec = EvaluationSpec(task_type="generic", output_schema={"label": "str"})
            rows = [{"text": "hola"}]
            model_ids = ["openai/bad-auth", "ollama/transient-ok"]
            raw_results = {
                m: [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": m,
                        "provider": m.split("/")[0],
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 20.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "HTTP 500: Temp error",
                        "http_status": 500,
                        "is_permanent_error": False,
                    }
                ]
                for m in model_ids
            }
            summaries = {}
            call_counts = {m: 0 for m in model_ids}

            async def fake_invoke(model_id, **kwargs):
                call_counts[model_id] += 1
                if model_id == "openai/bad-auth":
                    return LLMResponse(
                        model_id=model_id,
                        provider="openai",
                        raw_response="",
                        parsed_json={},
                        is_valid_json=False,
                        latency_ms=10.0,
                        prompt_tokens=0,
                        completion_tokens=0,
                        estimated_cost_usd=0.0,
                        success=False,
                        error_message="HTTP 401: Invalid API key",
                        http_status=401,
                        is_permanent_error=True,
                    )
                if call_counts[model_id] == 1:
                    return LLMResponse(
                        model_id=model_id,
                        provider="ollama",
                        raw_response="",
                        parsed_json={},
                        is_valid_json=False,
                        latency_ms=10.0,
                        prompt_tokens=0,
                        completion_tokens=0,
                        estimated_cost_usd=0.0,
                        success=False,
                        error_message="HTTP 503: Loading model",
                        http_status=503,
                        is_permanent_error=False,
                    )
                return LLMResponse(
                    model_id=model_id,
                    provider="ollama",
                    raw_response='{"label": "ok"}',
                    parsed_json={"label": "ok"},
                    is_valid_json=True,
                    latency_ms=30.0,
                    prompt_tokens=10,
                    completion_tokens=5,
                    estimated_cost_usd=0.0,
                    success=True,
                )

            with (
                patch("backend.app.core.experiment_queue.flag_modified"),
                patch("backend.app.core.experiment_queue.get_effective_output_format_config", return_value={}),
                patch("backend.app.core.experiment_queue.asyncio.sleep", new=AsyncMock()),
                patch("backend.app.core.experiment_queue.llm_manager.invoke_model", side_effect=fake_invoke),
            ):
                finished = await qm._run_auto_retry_round_robin(
                    db=db,
                    exp=exp,
                    api_keys={},
                    clean_template="{{text}}",
                    eval_spec=eval_spec,
                    rows=rows,
                    total_rows=1,
                    model_ids=model_ids,
                    raw_results=raw_results,
                    summaries=summaries,
                )

            self.assertTrue(finished)
            self.assertEqual(call_counts["openai/bad-auth"], 1)
            self.assertEqual(call_counts["ollama/transient-ok"], 2)
            self.assertIn("openai/bad-auth", exp.eval_spec.get("permanent_failed_models", []))
            self.assertIn("openai/bad-auth", exp.eval_spec.get("omitted_models", []))
            self.assertTrue(raw_results["ollama/transient-ok"][0]["success"])

        asyncio.run(_run())

    def test_auto_retry_pause_returns_false(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import MagicMock, patch
        from backend.app.core.experiment_queue import ExperimentQueueManager
        from backend.app.schemas.prompt import EvaluationSpec

        async def _run():
            qm = ExperimentQueueManager()
            qm._pause_flags["exp_retry_pause"] = True
            exp = SimpleNamespace(
                id="exp_retry_pause",
                user_id=1,
                system_prompt="",
                eval_spec={"retry_config": {"mode": "auto", "duration_days": 1}},
            )
            with patch("backend.app.core.experiment_queue.flag_modified"):
                finished = await qm._run_auto_retry_round_robin(
                    db=MagicMock(),
                    exp=exp,
                    api_keys={},
                    clean_template="{{text}}",
                    eval_spec=EvaluationSpec(task_type="generic", output_schema={}),
                    rows=[{"text": "hola"}],
                    total_rows=1,
                    model_ids=["openai/gpt-4o-mini"],
                    raw_results={},
                    summaries={},
                )
            self.assertFalse(finished)

        asyncio.run(_run())

    def test_manual_retry_failed_loop_recovers_and_finalizes(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock, patch
        from backend.app.core.experiment_queue import ExperimentQueueManager
        from backend.app.llm.base import LLMResponse
        from backend.app.schemas.prompt import EvaluationSpec

        async def _run():
            qm = ExperimentQueueManager()
            rows = [{"text": "fila 0"}, {"text": "fila 1"}]
            model_ids = ["openai/gpt-4o-mini", "ollama/llama3"]
            raw_results = {
                "openai/gpt-4o-mini": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "openai/gpt-4o-mini",
                        "provider": "openai",
                        "raw_response": '{"label": "ok"}',
                        "parsed_json": {"label": "ok"},
                        "is_valid_json": True,
                        "latency_ms": 20.0,
                        "prompt_tokens": 10,
                        "completion_tokens": 5,
                        "estimated_cost_usd": 0.001,
                        "success": True,
                    },
                    {
                        "sample_index": 1,
                        "row_context": rows[1],
                        "model_id": "openai/gpt-4o-mini",
                        "provider": "openai",
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 10.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "HTTP 503: Unavailable",
                        "http_status": 503,
                        "is_permanent_error": False,
                    },
                ],
                "ollama/llama3": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "ollama/llama3",
                        "provider": "ollama",
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 10.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "TimeoutError: timeout",
                    },
                    {
                        "sample_index": 1,
                        "row_context": rows[1],
                        "model_id": "ollama/llama3",
                        "provider": "ollama",
                        "raw_response": '{"label": "ok"}',
                        "parsed_json": {"label": "ok"},
                        "is_valid_json": True,
                        "latency_ms": 20.0,
                        "prompt_tokens": 10,
                        "completion_tokens": 5,
                        "estimated_cost_usd": 0.0,
                        "success": True,
                    },
                ],
            }
            exp = SimpleNamespace(
                id="exp_manual_retry",
                user_id=1,
                system_prompt="",
                status="completed",
                progress_pct=100.0,
                current_model_index=0,
                current_sample_index=0,
                eval_spec={"retry_config": {"mode": "manual"}},
                raw_results=raw_results,
                summaries={},
                pairwise_matrix=[],
                best_performers={},
                completed_at=None,
                error_message=None,
            )
            fake_db = MagicMock()
            fake_db.query.return_value.filter.return_value.first.return_value = exp

            ctx = {
                "api_keys": {},
                "clean_template": "{{text}}",
                "eval_spec": EvaluationSpec(task_type="generic", output_schema={"label": "str"}),
                "rows": rows,
                "total_rows": 2,
                "model_ids": model_ids,
                "raw_results": raw_results,
                "summaries": {},
                "human_rater_ids": [],
            }

            invoked = []

            async def fake_invoke(model_id, **kwargs):
                invoked.append((model_id, kwargs.get("row_context")))
                return LLMResponse(
                    model_id=model_id,
                    provider=model_id.split("/")[0],
                    raw_response='{"label": "ok"}',
                    parsed_json={"label": "ok"},
                    is_valid_json=True,
                    latency_ms=25.0,
                    prompt_tokens=10,
                    completion_tokens=5,
                    estimated_cost_usd=0.0,
                    success=True,
                )

            with (
                patch("backend.app.core.experiment_queue.SessionLocal", return_value=fake_db),
                patch.object(qm, "_load_experiment_context", return_value=ctx),
                patch.object(qm, "broadcast", new=AsyncMock()),
                patch.object(qm, "_check_next_in_queue", new=AsyncMock()),
                patch("backend.app.core.experiment_queue.flag_modified"),
                patch("backend.app.core.experiment_queue.get_effective_output_format_config", return_value={}),
                patch("backend.app.core.experiment_queue.llm_manager.load_model", new=AsyncMock(return_value=True)),
                patch("backend.app.core.experiment_queue.llm_manager.invoke_model", side_effect=fake_invoke),
            ):
                # Manual retry scoped to openai/gpt-4o-mini only
                await qm._retry_failed_loop("exp_manual_retry", target_model_ids=["openai/gpt-4o-mini"])

            self.assertEqual(len(invoked), 1)
            self.assertEqual(invoked[0][0], "openai/gpt-4o-mini")
            self.assertEqual(invoked[0][1], rows[1])
            self.assertTrue(raw_results["openai/gpt-4o-mini"][1]["success"])
            # ollama/llama3 was not targeted, so its failed row 0 remains untouched
            self.assertFalse(raw_results["ollama/llama3"][0]["success"])
            self.assertEqual(exp.status, "completed")

        asyncio.run(_run())

    def test_omit_mode_finalize_excludes_failed_models_without_retrying(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock, patch
        from backend.app.core.experiment_queue import ExperimentQueueManager
        from backend.app.metrics.engine import metrics_engine
        from backend.app.schemas.prompt import EvaluationSpec

        async def _run():
            qm = ExperimentQueueManager()
            rows = [{"text": "a"}, {"text": "b"}]
            eval_spec = EvaluationSpec(task_type="generic", output_schema={"label": "str"})
            model_ids = ["openai/good", "openai/broken"]
            raw_results = {
                "openai/good": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "openai/good",
                        "provider": "openai",
                        "raw_response": '{"label": "pos"}',
                        "parsed_json": {"label": "pos"},
                        "is_valid_json": True,
                        "latency_ms": 20.0,
                        "prompt_tokens": 10,
                        "completion_tokens": 5,
                        "estimated_cost_usd": 0.001,
                        "success": True,
                    },
                    {
                        "sample_index": 1,
                        "row_context": rows[1],
                        "model_id": "openai/good",
                        "provider": "openai",
                        "raw_response": '{"label": "neg"}',
                        "parsed_json": {"label": "neg"},
                        "is_valid_json": True,
                        "latency_ms": 22.0,
                        "prompt_tokens": 10,
                        "completion_tokens": 5,
                        "estimated_cost_usd": 0.001,
                        "success": True,
                    },
                ],
                "openai/broken": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "openai/broken",
                        "provider": "openai",
                        "raw_response": '{"label": "pos"}',
                        "parsed_json": {"label": "pos"},
                        "is_valid_json": True,
                        "latency_ms": 5.0,
                        "prompt_tokens": 5,
                        "completion_tokens": 2,
                        "estimated_cost_usd": 0.0,
                        "success": True,
                    },
                    {
                        "sample_index": 1,
                        "row_context": rows[1],
                        "model_id": "openai/broken",
                        "provider": "openai",
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 10.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "HTTP 503: Unavailable",
                    },
                ],
            }
            summaries = {
                m: metrics_engine.compute_model_metrics(m, raw_results[m], eval_spec).model_dump()
                for m in model_ids
            }
            exp = SimpleNamespace(
                id="exp_omit_mode",
                user_id=1,
                status="running",
                progress_pct=90.0,
                completed_at=None,
                eval_spec={"retry_config": {"mode": "omit"}},
                raw_results={},
                summaries={},
                pairwise_matrix=[],
                best_performers={},
            )
            db = MagicMock()
            invoke_mock = AsyncMock()

            with (
                patch("backend.app.core.experiment_queue.flag_modified"),
                patch.object(qm, "broadcast", new=AsyncMock()),
                patch("backend.app.core.experiment_queue.llm_manager.invoke_model", new=invoke_mock),
            ):
                finished = await qm._run_auto_retry_round_robin(
                    db=db,
                    exp=exp,
                    api_keys={},
                    clean_template="{{text}}",
                    eval_spec=eval_spec,
                    rows=rows,
                    total_rows=2,
                    model_ids=model_ids,
                    raw_results=raw_results,
                    summaries=summaries,
                )
                self.assertTrue(finished)
                invoke_mock.assert_not_awaited()

                await qm._finalize_experiment(
                    db, exp, raw_results, summaries, model_ids, [], eval_spec
                )

            self.assertEqual(exp.status, "completed")
            self.assertEqual(exp.eval_spec.get("omitted_models"), ["openai/broken"])
            self.assertIn("openai/broken", exp.raw_results)
            self.assertEqual(exp.pairwise_matrix, [])
            for winner in exp.best_performers.values():
                self.assertEqual(winner, "openai/good")

        asyncio.run(_run())

    def test_omit_mode_via_update_retry_config_on_completed_experiment(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import MagicMock, patch
        from backend.app.api.experiments import RetryConfigUpdateRequest, update_retry_config

        async def _run():
            exp = SimpleNamespace(
                id="exp_omit_completed",
                user_id=1,
                status="completed",
                model_ids=["openai/good", "openai/broken"],
                dataset_id="ds_1",
                template="{{text}}",
                task_type="generic",
                eval_spec={"retry_config": {"mode": "manual"}},
                raw_results={
                    "openai/good": [{"sample_index": 0, "success": True, "parsed_json": {"label": "ok"}, "is_valid_json": True, "latency_ms": 20.0, "estimated_cost_usd": 0.001}],
                    "openai/broken": [{"sample_index": 0, "success": False, "parsed_json": {}, "is_valid_json": False, "latency_ms": 10.0, "estimated_cost_usd": 0.0, "error_message": "HTTP 500"}],
                },
                summaries={
                    "openai/good": {"success_rate": 100.0, "json_validity_rate": 100.0, "mean_latency_ms": 20.0, "throughput_tokens_sec": 10.0, "total_cost_usd": 0.001, "internal_consistency_score": 1.0, "metric_cards": []},
                    "openai/broken": {"success_rate": 0.0, "json_validity_rate": 0.0, "mean_latency_ms": 10.0, "throughput_tokens_sec": 0.0, "total_cost_usd": 0.0, "internal_consistency_score": 0.0, "metric_cards": []},
                },
                pairwise_matrix=[],
                best_performers={},
            )
            db = MagicMock()
            req = RetryConfigUpdateRequest(mode="omit")
            with (
                patch("backend.app.api.experiments._get_accessible_experiment", return_value=(exp, None)),
                patch("sqlalchemy.orm.attributes.flag_modified"),
                patch("backend.app.api.experiments._recompute_exp_aggregates", return_value=exp) as recompute_mock,
            ):
                res = await update_retry_config("exp_omit_completed", req, current_user=SimpleNamespace(id=1), db=db)

            self.assertIs(res, exp)
            self.assertEqual(exp.eval_spec["retry_config"]["mode"], "omit")
            self.assertEqual(exp.eval_spec.get("omitted_models"), ["openai/broken"])
            recompute_mock.assert_called_once_with(exp, db)

        asyncio.run(_run())

    def test_assemble_backend_json_no_schema_placeholder_leak(self):
        from backend.app.llm.base import extract_and_parse_response

        schema = {
            "brand_awareness": {
                "sentiment": "string (Positive | Negative | Neutral | Mixed)",
                "markers_positive": ["string"],
                "markers_negative": ["string"],
            },
            "brand_associations": {
                "sentiment": "string (Positive | Negative | Neutral | Mixed)",
                "markers_positive": ["string"],
                "markers_negative": ["string"],
            },
        }
        # Only BRAND_AWARENESS is present; BRAND_ASSOCIATIONS is missing from LLM text
        llm_text = (
            "BRAND_AWARENESS\n"
            "MARKERS_POSITIVE: great hotel\n"
            "MARKERS_NEGATIVE: blank\n"
        )
        parsed, valid = extract_and_parse_response(llm_text, output_schema=schema)
        self.assertTrue(valid)
        self.assertFalse(parsed.get("_validation_errors"))
        self.assertEqual(parsed["brand_associations"]["sentiment"], "blank")
        self.assertEqual(parsed["brand_associations"]["markers_positive"], [])

    def test_assemble_backend_json_generic_scientific_text_fields(self):
        from backend.app.llm.base import extract_and_parse_response

        schema = {
            "study_design": "string (RCT | Cohort | Case-Control)",
            "conclusion": "string",
            "p_value": 0.0,
            "key_claims": ["string"],
            "metadata": {
                "evidence_level": "string (High | Moderate | Low)",
                "sample_size": 0,
            },
        }
        # Flat scientific annotation: study_design, conclusion, p_value, and metadata.evidence_level omitted;
        # prose has unrelated numbers (2024, 95%) that must NOT leak into p_value;
        # key_claims uses || with internal commas that must NOT be split on comma.
        llm_text = (
            "In 2024, 95% of patients showed improvement.\n"
            "key_claims: Significant reduction in mortality, p < 0.01 || Fewer adverse events, overall\n"
            "METADATA\n"
            "sample_size: 120\n"
        )
        parsed, valid = extract_and_parse_response(llm_text, output_schema=schema)
        self.assertTrue(valid)
        self.assertFalse(parsed.get("_validation_errors"))
        self.assertEqual(parsed["study_design"], "blank")
        self.assertEqual(parsed["conclusion"], "blank")
        self.assertEqual(parsed["p_value"], 0.0)
        self.assertEqual(
            parsed["key_claims"],
            ["Significant reduction in mortality, p < 0.01", "Fewer adverse events, overall"],
        )
        self.assertEqual(parsed["metadata"]["evidence_level"], "blank")

    def test_timeout_escalation_on_repeated_timeouts(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock, patch
        from backend.app.core.experiment_queue import ExperimentQueueManager
        from backend.app.llm.base import LLMResponse
        from backend.app.schemas.prompt import EvaluationSpec

        # Pure helper escalation: 160 -> 240 -> 360 -> 600 (capped)
        self.assertEqual(ExperimentQueueManager._compute_row_timeout_seconds({"error_message": "HTTP 503"}), (160.0, 0))
        self.assertEqual(ExperimentQueueManager._compute_row_timeout_seconds({"error_message": "TimeoutError: 160s"}), (240.0, 1))
        self.assertEqual(ExperimentQueueManager._compute_row_timeout_seconds({"error_message": "TimeoutError: 240s", "_timeout_retries": 1}), (360.0, 2))
        self.assertEqual(ExperimentQueueManager._compute_row_timeout_seconds({"error_message": "ReadTimeout", "_timeout_retries": 2}), (600.0, 3))
        self.assertEqual(ExperimentQueueManager._compute_row_timeout_seconds({"error_message": "TimeoutError: 600s", "_timeout_retries": 3}), (600.0, 4))

        async def _run():
            qm = ExperimentQueueManager()
            rows = [{"text": "slow row"}]
            model_ids = ["ollama/qwen3.5:latest"]
            raw_results = {
                "ollama/qwen3.5:latest": [
                    {
                        "sample_index": 0,
                        "row_context": rows[0],
                        "model_id": "ollama/qwen3.5:latest",
                        "provider": "ollama",
                        "raw_response": "",
                        "parsed_json": {},
                        "is_valid_json": False,
                        "latency_ms": 160000.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": False,
                        "error_message": "TimeoutError: El modelo superó el límite de 160s por fila.",
                    }
                ]
            }
            exp = SimpleNamespace(
                id="exp_timeout_scale",
                user_id=1,
                system_prompt="",
                current_model_index=0,
                current_sample_index=0,
                eval_spec={
                    "retry_config": {
                        "mode": "auto",
                        "duration_days": 1,
                        "interval_mode": "custom",
                        "interval_seconds": 5,
                    }
                },
                raw_results={},
                summaries={},
            )
            seen_timeouts = []

            async def fake_invoke(model_id, **kwargs):
                seen_timeouts.append(kwargs.get("timeout_seconds"))
                if len(seen_timeouts) <= 3:
                    raise asyncio.TimeoutError()
                return LLMResponse(
                    model_id=model_id,
                    provider="ollama",
                    raw_response='{"label": "ok"}',
                    parsed_json={"label": "ok"},
                    is_valid_json=True,
                    latency_ms=400000.0,
                    prompt_tokens=10,
                    completion_tokens=5,
                    estimated_cost_usd=0.0,
                    success=True,
                )

            with (
                patch("backend.app.core.experiment_queue.flag_modified"),
                patch("backend.app.core.experiment_queue.get_effective_output_format_config", return_value={}),
                patch("backend.app.core.experiment_queue.asyncio.sleep", new=AsyncMock()),
                patch("backend.app.core.experiment_queue.llm_manager.invoke_model", side_effect=fake_invoke),
            ):
                finished = await qm._run_auto_retry_round_robin(
                    db=MagicMock(),
                    exp=exp,
                    api_keys={},
                    clean_template="{{text}}",
                    eval_spec=EvaluationSpec(task_type="generic", output_schema={"label": "str"}),
                    rows=rows,
                    total_rows=1,
                    model_ids=model_ids,
                    raw_results=raw_results,
                    summaries={},
                )

            self.assertTrue(finished)
            self.assertEqual(seen_timeouts, [240.0, 360.0, 600.0, 600.0])
            self.assertEqual(exp.eval_spec["_retry_runtime"].get("next_timeout_seconds"), 600)
            self.assertTrue(raw_results["ollama/qwen3.5:latest"][0]["success"])

        asyncio.run(_run())

    def test_add_models_and_ground_truths_to_completed_experiment(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock, patch
        from backend.app.api.experiments import (
            AddGroundTruthsRequest,
            AddModelsRequest,
            add_experiment_ground_truths,
            add_experiment_models,
        )

        async def _run():
            exp = SimpleNamespace(
                id="exp_add_ext",
                user_id=1,
                status="completed",
                dataset_id="ds_main",
                id_column="id",
                sample_size=1,
                model_ids=["openai/gpt-4o-mini"],
                ground_truth_dataset_id=None,
                ground_truth_dataset_ids=[],
                ground_truth_name=None,
                eval_spec={},
                raw_results={
                    "openai/gpt-4o-mini": [
                        {
                            "sample_index": 0,
                            "row_context": {"id": "r1", "text": "great"},
                            "parsed_json": {"label": "Positive"},
                            "is_valid_json": True,
                            "success": True,
                        }
                    ]
                },
                summaries={"openai/gpt-4o-mini": {"success_rate": 100.0}},
            )
            db = MagicMock()
            user = SimpleNamespace(id=1)

            # 1) Add new LLM (ignores duplicate already in exp.model_ids)
            with (
                patch("backend.app.api.experiments._get_accessible_experiment", return_value=(exp, None)),
                patch("sqlalchemy.orm.attributes.flag_modified"),
                patch("backend.app.api.experiments.experiment_queue.retry_failed_samples", new=AsyncMock()) as retry_mock,
            ):
                await add_experiment_models(
                    "exp_add_ext",
                    AddModelsRequest(model_ids=["openai/gpt-4o-mini", "ollama/llama3"]),
                    current_user=user,
                    db=db,
                )
            self.assertEqual(exp.model_ids, ["openai/gpt-4o-mini", "ollama/llama3"])
            retry_mock.assert_awaited_once_with("exp_add_ext", target_model_ids=["ollama/llama3"])

            # 2) Add compatible Ground Truth corpus
            gt_meta = SimpleNamespace(id="gt_1", name="GT Annotator 1")
            gt_paginated = SimpleNamespace(rows=[{"id": "r1", "target.sentiment.label": "Positive"}])
            with (
                patch("backend.app.api.experiments._get_accessible_experiment", return_value=(exp, None)),
                patch("backend.app.api.datasets._assert_dataset_access"),
                patch("sqlalchemy.orm.attributes.flag_modified"),
                patch("backend.app.api.experiments.dataset_engine.get_dataset", return_value=gt_meta),
                patch("backend.app.api.experiments.dataset_engine.get_paginated_rows", return_value=gt_paginated),
                patch("backend.app.api.experiments._recompute_exp_aggregates", return_value=exp) as recompute_mock,
            ):
                await add_experiment_ground_truths(
                    "exp_add_ext",
                    AddGroundTruthsRequest(ground_truth_ids=["gt_1"]),
                    current_user=user,
                    db=db,
                )
            self.assertEqual(exp.ground_truth_dataset_ids, ["gt_1"])
            self.assertIn("human_expert", exp.raw_results)
            self.assertEqual(exp.raw_results["human_expert"][0]["sample_id"], "r1")
            recompute_mock.assert_called_once_with(exp, db)

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
