import asyncio
import datetime
import json


def _utcnow_naive() -> datetime.datetime:
    """Returns current UTC time as a naive datetime compatible with existing DB columns."""
    return datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
from backend.app.db.session import SessionLocal
from backend.app.db.models import Experiment, UserConfiguration
from backend.app.core.dataset_engine import dataset_engine
from backend.app.core.prompt_engine import prompt_engine
from backend.app.core.output_format_config import get_effective_output_format_config
from backend.app.schemas.prompt import EvaluationSpec
from backend.app.llm.manager import llm_manager, LLMResponse
from backend.app.metrics.engine import metrics_engine, PairwiseComparison

class ExperimentQueueManager:
    """
    Native asynchronous Experiment Queue & Lifecycle Manager.
    Supports:
    - Sequential and parallel experiment queues
    - Row-by-row checkpointing directly into PostgreSQL
    - Pause, Resume, and Cancel without data loss or duplicate API calls
    - Progressive metrics re-computation
    """

    def __init__(self):
        self._pause_flags: Dict[str, bool] = {}
        self._cancel_flags: Dict[str, bool] = {}
        self._active_tasks: Dict[str, asyncio.Task] = {}
        self._subscribers: Dict[str, List[asyncio.Queue]] = {}
        self._queue_lock = asyncio.Lock()

    def is_running(self, exp_id: str) -> bool:
        task = self._active_tasks.get(exp_id)
        return task is not None and not task.done()

    def subscribe(self, exp_id: str) -> asyncio.Queue:
        """Subscribes an SSE or event listener to progress updates."""
        if exp_id not in self._subscribers:
            self._subscribers[exp_id] = []
        q = asyncio.Queue()
        self._subscribers[exp_id].append(q)
        return q

    def unsubscribe(self, exp_id: str, q: asyncio.Queue):
        if exp_id in self._subscribers and q in self._subscribers[exp_id]:
            self._subscribers[exp_id].remove(q)

    async def broadcast(self, exp_id: str, event_type: str, data: Dict[str, Any]):
        subscribers = self._subscribers.get(exp_id, [])
        msg = {"event": event_type, "data": data}
        for q in list(subscribers):
            try:
                q.put_nowait(msg)
            except Exception:
                pass

    @staticmethod
    def _get_experiment_connectors(exp: Experiment) -> set:
        """Returns connector identifiers used by an experiment so distinct connectors can run in parallel."""
        connectors = set()
        eval_spec = exp.eval_spec if isinstance(exp.eval_spec, dict) else {}
        ollama_url = str(eval_spec.get("ollama_url") or "default").rstrip("/").lower()
        for mid in (exp.model_ids or []):
            low = str(mid or "").lower()
            if ":cloud" in low:
                connectors.add(f"ollama_cloud:{low.split(':')[0]}")
            elif low.startswith("ollama/") or "ollama" in low:
                connectors.add(f"ollama:{ollama_url}")
            elif "/" in low:
                provider = low.split("/", 1)[0]
                connectors.add(f"cloud:{provider}")
            elif "gemini" in low:
                connectors.add("cloud:gemini")
            elif "gpt-" in low:
                connectors.add("cloud:openai")
            elif "claude" in low:
                connectors.add("cloud:anthropic")
            else:
                connectors.add(f"ollama:{ollama_url}")
        return connectors

    async def enqueue_or_start(self, exp_id: str):
        """Starts immediately when connectors are free (or parallel mode); queues only on shared connector conflict."""
        async with self._queue_lock:
            db: Session = SessionLocal()
            try:
                exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
                if not exp:
                    return

                eval_spec = exp.eval_spec if isinstance(exp.eval_spec, dict) else {}
                force_parallel = bool(eval_spec.get("force_parallel"))
                target_connectors = self._get_experiment_connectors(exp)

                # If sequential and not forced parallel, check only running experiments that share a connector
                if exp.execution_mode == "sequential" and not force_parallel:
                    running_exps = db.query(Experiment).filter(
                        Experiment.status == "running",
                        Experiment.execution_mode == "sequential",
                        Experiment.id != exp_id
                    ).all()

                    conflict = None
                    for r_exp in running_exps:
                        if not self.is_running(r_exp.id):
                            continue
                        r_connectors = self._get_experiment_connectors(r_exp)
                        if target_connectors & r_connectors:
                            conflict = r_exp
                            break

                    if conflict is not None:
                        exp.status = "queued"
                        db.commit()
                        await self.broadcast(exp_id, "status_change", {"status": "queued"})
                        return

                # Otherwise start execution directly (including in parallel with other connectors)
                self._pause_flags[exp_id] = False
                self._cancel_flags[exp_id] = False
                exp.status = "running"
                if not exp.started_at:
                    exp.started_at = _utcnow_naive()
                db.commit()
                
                await self.broadcast(exp_id, "status_change", {"status": "running"})
                task = asyncio.create_task(self._run_experiment_loop(exp_id))
                self._active_tasks[exp_id] = task
            finally:
                db.close()

    async def recover_orphaned_experiments(self):
        """Marks any experiments left in 'running' state after a server restart as 'paused' and checks queued items."""
        db: Session = SessionLocal()
        try:
            orphans = db.query(Experiment).filter(Experiment.status == "running").all()
            changed = False
            for exp in orphans:
                if not self.is_running(exp.id):
                    exp.status = "paused"
                    exp.paused_at = _utcnow_naive()
                    eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
                    eval_spec_dict["_runtime_phase"] = "paused_on_restart"
                    exp.eval_spec = eval_spec_dict
                    flag_modified(exp, "eval_spec")
                    changed = True
            if changed:
                db.commit()
        except Exception as e:
            db.rollback()
            print(f"[ExperimentQueue] Error recovering orphaned experiments: {e}")
        finally:
            db.close()
        await self._check_next_in_queue()

    async def pause_experiment(self, exp_id: str):
        """Signals runner to pause, and force-pauses orphaned or hung tasks within 2s."""
        self._pause_flags[exp_id] = True
        task = self._active_tasks.get(exp_id)

        if task and not task.done():
            # Give the in-flight row up to 2s to finish cleanly before cancelling
            for _ in range(20):
                await asyncio.sleep(0.1)
                if task.done():
                    break
            if not task.done():
                task.cancel()
                try:
                    await asyncio.wait_for(task, timeout=1.0)
                except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
                    pass

        was_running = False
        db: Session = SessionLocal()
        try:
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if exp and exp.status in ("queued", "running"):
                was_running = exp.status == "running"
                exp.status = "paused"
                exp.paused_at = _utcnow_naive()
                db.commit()
                await self.broadcast(exp_id, "status_change", {"status": "paused"})
        finally:
            db.close()

        if was_running:
            await self._check_next_in_queue()

    async def resume_experiment(self, exp_id: str):
        """Resumes a paused experiment from its row checkpoint."""
        await self.enqueue_or_start(exp_id)

    @staticmethod
    def _get_fresh_eval_spec(db: Session, exp_id: str, fallback: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Read the latest eval_spec directly from DB so concurrent updates (e.g. retry_config) are never overwritten."""
        try:
            fresh = db.query(Experiment.eval_spec).filter(Experiment.id == exp_id).scalar()
            if isinstance(fresh, dict):
                return dict(fresh)
        except Exception:
            pass
        return dict(fallback or {}) if isinstance(fallback, dict) else {}

    async def retry_failed_samples(self, exp_id: str, target_model_ids: Optional[List[str]] = None):
        """Re-runs only failed or missing samples for a completed/failed/stalled experiment."""
        old_task = self._active_tasks.get(exp_id)
        if old_task and not old_task.done():
            old_task.cancel()
            try:
                await asyncio.wait_for(old_task, timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
                pass
        db: Session = SessionLocal()
        try:
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if not exp:
                return
            self._pause_flags[exp_id] = False
            self._cancel_flags[exp_id] = False
            exp.status = "running"
            exp.error_message = None
            exp.progress_pct = 0.0
            exp.current_sample_index = 0
            if target_model_ids and exp.model_ids:
                first_idx = next(
                    (i for i, m in enumerate(exp.model_ids) if m in target_model_ids),
                    0,
                )
                exp.current_model_index = first_idx
            else:
                exp.current_model_index = 0
            eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
            eval_spec_dict["_runtime_phase"] = "processing_rows"
            eval_spec_dict["_current_row"] = 0
            exp.eval_spec = eval_spec_dict
            flag_modified(exp, "eval_spec")
            db.commit()
            await self.broadcast(exp_id, "status_change", {"status": "running"})
            task = asyncio.create_task(self._retry_failed_loop(exp_id, target_model_ids=target_model_ids))
            self._active_tasks[exp_id] = task
        finally:
            db.close()

    async def cancel_experiment(self, exp_id: str):
        """Cancels a running or queued experiment."""
        self._cancel_flags[exp_id] = True
        db: Session = SessionLocal()
        try:
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if exp:
                exp.status = "cancelled"
                db.commit()
                await self.broadcast(exp_id, "status_change", {"status": "cancelled"})
        finally:
            db.close()

        # Check if another sequential experiment is queued
        await self._check_next_in_queue()

    async def _check_next_in_queue(self):
        """Starts every queued sequential experiment whose connectors are currently free (FIFO)."""
        async with self._queue_lock:
            db: Session = SessionLocal()
            try:
                running_exps = db.query(Experiment).filter(
                    Experiment.status == "running",
                    Experiment.execution_mode == "sequential",
                ).all()
                busy_connectors = set()
                for r_exp in running_exps:
                    if self.is_running(r_exp.id):
                        busy_connectors.update(self._get_experiment_connectors(r_exp))

                queued_exps = db.query(Experiment).filter(
                    Experiment.status == "queued",
                    Experiment.execution_mode == "sequential"
                ).order_by(Experiment.created_at.asc()).all()

                for next_exp in queued_exps:
                    eval_spec = next_exp.eval_spec if isinstance(next_exp.eval_spec, dict) else {}
                    force_parallel = bool(eval_spec.get("force_parallel"))
                    target_connectors = self._get_experiment_connectors(next_exp)
                    if not force_parallel and (target_connectors & busy_connectors):
                        continue

                    next_id = next_exp.id
                    next_exp.status = "running"
                    if not next_exp.started_at:
                        next_exp.started_at = _utcnow_naive()
                    db.commit()

                    if not force_parallel:
                        busy_connectors.update(target_connectors)
                    self._pause_flags[next_id] = False
                    self._cancel_flags[next_id] = False
                    await self.broadcast(next_id, "status_change", {"status": "running"})
                    task = asyncio.create_task(self._run_experiment_loop(next_id))
                    self._active_tasks[next_id] = task
            finally:
                db.close()

    def _resolve_user_api_keys(self, db: Session, user_id: int) -> Dict[str, str]:
        from backend.app.core.security import decrypt_api_keys_dict, decrypt_secret
        from backend.app.db.models import ConnectionProfile, ConnectionProfileShare

        user_config = db.query(UserConfiguration).filter(UserConfiguration.user_id == user_id).first()
        api_keys = decrypt_api_keys_dict(user_config.api_keys if user_config else None)
        for key_name, prov_target in [
            ("ollama_profile_id", "ollama_url"),
            ("openai_profile_id", "openai"),
            ("gemini_profile_id", "gemini"),
            ("anthropic_profile_id", "anthropic"),
            ("openai_compatible_profile_id", "openai_compatible"),
        ]:
            pid_raw = api_keys.get(key_name)
            if pid_raw and not api_keys.get(prov_target):
                try:
                    pid = int(pid_raw)
                    prof = db.query(ConnectionProfile).filter(ConnectionProfile.id == pid).first()
                    if prof:
                        has_access = prof.user_id == user_id or (
                            db.query(ConnectionProfileShare)
                            .filter(
                                ConnectionProfileShare.profile_id == pid,
                                ConnectionProfileShare.target_user_id == user_id,
                            )
                            .first()
                            is not None
                        )
                        if has_access:
                            if prof.provider == "ollama":
                                api_keys[prov_target] = prof.ollama_url
                                if prof.api_key:
                                    api_keys["ollama_api_key"] = decrypt_secret(prof.api_key)
                            elif prof.provider == "openai_compatible":
                                api_keys["openai_compatible"] = decrypt_secret(prof.api_key) if prof.api_key else ""
                                api_keys["openai_compatible_url"] = (prof.ollama_url or "").rstrip("/")
                                api_keys["openai_compatible_config"] = json.dumps(prof.config_json or {})
                            else:
                                api_keys[prov_target] = decrypt_secret(prof.api_key)
                except (TypeError, ValueError):
                    pass

        # Fallback: if user has an openai_compatible profile saved without explicit profile_id mapping, use the latest one
        if not api_keys.get("openai_compatible_url"):
            latest_compat = (
                db.query(ConnectionProfile)
                .filter(
                    ConnectionProfile.user_id == user_id,
                    ConnectionProfile.provider == "openai_compatible",
                )
                .order_by(ConnectionProfile.updated_at.desc(), ConnectionProfile.id.desc())
                .first()
            )
            if latest_compat and latest_compat.ollama_url:
                api_keys["openai_compatible"] = decrypt_secret(latest_compat.api_key) if latest_compat.api_key else ""
                api_keys["openai_compatible_url"] = latest_compat.ollama_url.rstrip("/")
                api_keys["openai_compatible_config"] = json.dumps(latest_compat.config_json or {})

        return api_keys

    def _load_experiment_context(self, db: Session, exp: Experiment) -> Dict[str, Any]:
        """Loads API keys, cleaned prompt/eval_spec, aligned dataset rows, and GT baselines."""
        api_keys = self._resolve_user_api_keys(db, exp.user_id)

        clean_template, eval_spec = prompt_engine.extract_evaluation_spec(exp.template, exp.task_type)
        if exp.eval_spec and isinstance(exp.eval_spec, dict):
            for k, v in exp.eval_spec.items():
                if v is not None and hasattr(eval_spec, k):
                    setattr(eval_spec, k, v)

        def extract_row_id(r_dict: dict) -> str:
            for k in ["id", "review_id", "sample_id", "key"]:
                if k in r_dict and r_dict[k] is not None:
                    return str(r_dict[k]).strip()
            if exp.id_column and exp.id_column in r_dict and r_dict[exp.id_column] is not None:
                return str(r_dict[exp.id_column]).strip()
            return ""

        paginated = dataset_engine.get_paginated_rows(
            dataset_id=exp.dataset_id,
            offset=0,
            limit=100000
        )
        raw_input_rows = paginated.rows

        gt_id_list = list(exp.ground_truth_dataset_ids or [])
        if exp.ground_truth_dataset_id and exp.ground_truth_dataset_id not in gt_id_list:
            gt_id_list.append(exp.ground_truth_dataset_id)

        gt_datasets_info = []
        for gt_id in gt_id_list:
            try:
                gt_ds_meta = dataset_engine.get_dataset(gt_id)
                ds_name = gt_ds_meta.name if gt_ds_meta else gt_id
                gt_paginated = dataset_engine.get_paginated_rows(
                    dataset_id=gt_id,
                    offset=0,
                    limit=100000
                )
                row_map = {}
                for g_row in gt_paginated.rows:
                    gid = extract_row_id(g_row)
                    if gid:
                        row_map[gid] = g_row
                if row_map:
                    gt_datasets_info.append((gt_id, ds_name, row_map))
            except Exception as gt_err:
                print(f"[ExperimentQueue] Error loading ground truth dataset {gt_id}: {gt_err}")

        if gt_datasets_info:
            aligned_input_rows = [
                r for r in raw_input_rows
                if all(extract_row_id(r) in item[2] for item in gt_datasets_info)
            ]
            rows = aligned_input_rows[:exp.sample_size]
        else:
            rows = raw_input_rows[:exp.sample_size]

        total_rows = len(rows)
        exp.total_samples = total_rows
        db.commit()

        model_ids = list(exp.model_ids)
        raw_results: Dict[str, List[Dict[str, Any]]] = dict(exp.raw_results or {})
        for m in model_ids:
            if m not in raw_results:
                raw_results[m] = []
        summaries: Dict[str, Any] = dict(exp.summaries or {})

        human_rater_ids = []
        for gt_id, gt_display_name, gt_map in gt_datasets_info:
            human_model_id = f"human_expert_{gt_id}" if len(gt_datasets_info) > 1 else "human_expert"
            human_rater_ids.append(human_model_id)
            try:
                human_results = []
                for idx, row in enumerate(rows):
                    rid = extract_row_id(row)
                    g_row = gt_map.get(rid, {})
                    parsed_gt = {}
                    if "_raw_json" in g_row and g_row["_raw_json"]:
                        try:
                            full_obj = json.loads(g_row["_raw_json"])
                            parsed_gt = full_obj.get("ground_truth") or full_obj.get("target") or full_obj
                        except Exception:
                            parsed_gt = dict(g_row)
                    else:
                        reconstructed = {}
                        for gk, gv in g_row.items():
                            if gk.startswith("ground_truth.") or gk.startswith("target."):
                                parts = gk.split(".")
                                if len(parts) >= 3:
                                    d_name, f_name = parts[1], parts[2]
                                    if d_name not in reconstructed:
                                        reconstructed[d_name] = {}
                                    try:
                                        reconstructed[d_name][f_name] = json.loads(gv) if (isinstance(gv, str) and gv.startswith("[")) else gv
                                    except Exception:
                                        reconstructed[d_name][f_name] = gv
                        parsed_gt = reconstructed if reconstructed else dict(g_row)

                    human_results.append({
                        "sample_index": idx,
                        "sample_id": rid,
                        "row_context": row,
                        "is_valid_json": True,
                        "parsed_json": parsed_gt,
                        "raw_response": json.dumps(parsed_gt, ensure_ascii=False),
                        "latency_ms": 0.0,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "estimated_cost_usd": 0.0,
                        "success": True,
                        "model_id": human_model_id
                    })

                raw_results[human_model_id] = human_results
                human_summary = metrics_engine.compute_model_metrics(
                    model_id=human_model_id,
                    results=human_results,
                    eval_spec=eval_spec
                )
                h_dict = human_summary.model_dump()
                h_dict["is_human_baseline"] = True
                h_dict["model_name"] = gt_display_name if len(gt_datasets_info) > 1 else (exp.ground_truth_name or gt_display_name or "Experto Humano")
                summaries[human_model_id] = h_dict
            except Exception as gt_err:
                print(f"[ExperimentQueue] Note: error computing ground truth baseline for {gt_id}: {gt_err}")

        return {
            "api_keys": api_keys,
            "clean_template": clean_template,
            "eval_spec": eval_spec,
            "rows": rows,
            "total_rows": total_rows,
            "model_ids": model_ids,
            "raw_results": raw_results,
            "summaries": summaries,
            "human_rater_ids": human_rater_ids,
        }

    _BASE_ROW_TIMEOUT_SEC = 160.0
    _TIMEOUT_ESCALATION_STEPS = (240.0, 360.0, 600.0)
    _MAX_ROW_TIMEOUT_SEC = 600.0

    @staticmethod
    def _is_timeout_row_error(r: Optional[Dict[str, Any]]) -> bool:
        if not r:
            return False
        msg = str(r.get("error_message") or "").lower()
        return any(tok in msg for tok in ("timeouterror", "readtimeout", "connecttimeout", "timeoutexception", "tiempo de espera"))

    @classmethod
    def _compute_row_timeout_seconds(cls, prev_row: Optional[Dict[str, Any]]) -> tuple[float, int]:
        if not cls._is_timeout_row_error(prev_row):
            return cls._BASE_ROW_TIMEOUT_SEC, 0
        prev_count = int((prev_row or {}).get("_timeout_retries") or 0)
        next_count = prev_count + 1
        idx = min(max(0, next_count - 1), len(cls._TIMEOUT_ESCALATION_STEPS) - 1)
        return min(cls._MAX_ROW_TIMEOUT_SEC, cls._TIMEOUT_ESCALATION_STEPS[idx]), next_count

    @staticmethod
    def _is_permanent_row_error(r: Dict[str, Any]) -> bool:
        if r.get("is_permanent_error"):
            return True
        status = r.get("http_status")
        if status in (400, 401, 403, 404):
            return True
        msg = str(r.get("error_message") or "")
        return any(code in msg for code in ("HTTP 400", "HTTP 401", "HTTP 403", "HTTP 404"))

    @staticmethod
    def _compute_auto_delay_seconds(
        retry_cfg: Dict[str, Any],
        attempt_num: int,
        failed_rows: List[Dict[str, Any]],
    ) -> int:
        if retry_cfg.get("interval_mode") == "custom":
            return max(5, int(retry_cfg.get("interval_seconds") or 60))
        retry_after_vals = [
            float(r["retry_after_seconds"])
            for r in failed_rows
            if r.get("retry_after_seconds") is not None and float(r["retry_after_seconds"]) > 0
        ]
        if retry_after_vals:
            return max(10, min(1800, int(round(max(retry_after_vals)))))
        schedule = [30, 60, 120, 300, 600]
        return schedule[min(max(0, attempt_num - 1), len(schedule) - 1)]

    async def _finalize_experiment(
        self,
        db: Session,
        exp: Experiment,
        raw_results: Dict[str, List[Dict[str, Any]]],
        summaries: Dict[str, Any],
        model_ids: List[str],
        human_rater_ids: List[str],
        eval_spec: Any,
    ):
        """Computes pairwise comparisons, best performers, and marks experiment completed."""
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        retry_cfg = eval_spec_dict.get("retry_config") or {}
        omitted_set = set(eval_spec_dict.get("omitted_models") or [])
        permanent_set = set(eval_spec_dict.get("permanent_failed_models") or [])

        # If mode == 'omit', any model with failed samples is automatically omitted (without deleting DB rows)
        if retry_cfg.get("mode") == "omit":
            for m_id in model_ids:
                s = summaries.get(m_id)
                if s and ((s.get("success_rate", 100) < 100) or (s.get("json_validity_rate", 100) < 100)):
                    omitted_set.add(m_id)
            eval_spec_dict["omitted_models"] = list(omitted_set)

        excluded_set = omitted_set | permanent_set

        all_eval_raters = [m for m in model_ids if m not in excluded_set] + [
            h for h in human_rater_ids if h in raw_results
        ]
        if "human_expert" in raw_results and "human_expert" not in all_eval_raters:
            all_eval_raters.append("human_expert")

        pairwise_list: List[PairwiseComparison] = []
        for i in range(len(all_eval_raters)):
            for j in range(i + 1, len(all_eval_raters)):
                ma = all_eval_raters[i]
                mb = all_eval_raters[j]
                pair_comp = metrics_engine.compute_pairwise_comparison(
                    model_a=ma,
                    results_a=raw_results.get(ma, []),
                    model_b=mb,
                    results_b=raw_results.get(mb, []),
                    eval_spec=eval_spec
                )
                if (ma in human_rater_ids or ma == "human_expert") or (mb in human_rater_ids or mb == "human_expert"):
                    pair_comp.is_vs_human = True
                pairwise_list.append(pair_comp)

        human_human_pairs = [
            p for p in pairwise_list
            if (p.model_a in human_rater_ids or p.model_a == "human_expert") and
               (p.model_b in human_rater_ids or p.model_b == "human_expert")
        ]
        if human_human_pairs and human_human_pairs[0].cohens_kappa > 0:
            h_kappa = human_human_pairs[0].cohens_kappa
            for p in pairwise_list:
                if p.is_vs_human:
                    p.human_baseline_ratio = round(p.cohens_kappa / h_kappa, 4)

        active_summaries = {k: v for k, v in summaries.items() if k not in excluded_set}
        best_performers = self._calculate_best_performers(active_summaries)

        exp.status = "completed"
        exp.progress_pct = 100.0
        exp.completed_at = _utcnow_naive()
        exp.raw_results = raw_results
        exp.summaries = summaries
        exp.pairwise_matrix = [p.model_dump() for p in pairwise_list]
        exp.best_performers = best_performers
        eval_spec_dict["_runtime_phase"] = "completed"
        if "_retry_runtime" in eval_spec_dict and isinstance(eval_spec_dict["_retry_runtime"], dict):
            rr = dict(eval_spec_dict["_retry_runtime"])
            rr["waiting"] = False
            eval_spec_dict["_retry_runtime"] = rr
        exp.eval_spec = eval_spec_dict
        flag_modified(exp, "raw_results")
        flag_modified(exp, "summaries")
        flag_modified(exp, "eval_spec")
        db.commit()

        completion_payload = {
            "experiment_id": exp.id,
            "status": "completed",
            "summaries": summaries,
            "pairwise_matrix": [p.model_dump() for p in pairwise_list],
            "best_performers": best_performers
        }
        await self.broadcast(exp.id, "experiment_completed", completion_payload)

    async def _retry_failed_loop(self, exp_id: str, target_model_ids: Optional[List[str]] = None):
        """Re-runs only failed or missing samples (optionally filtered to target_model_ids) and re-finalizes metrics."""
        db: Session = SessionLocal()
        try:
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if not exp:
                return

            ctx = self._load_experiment_context(db, exp)
            api_keys = ctx["api_keys"]
            clean_template = ctx["clean_template"]
            eval_spec = ctx["eval_spec"]
            rows = ctx["rows"]
            total_rows = ctx["total_rows"]
            model_ids = ctx["model_ids"]
            raw_results = ctx["raw_results"]
            summaries = ctx["summaries"]
            human_rater_ids = ctx["human_rater_ids"]

            # Deduplicate any historical duplicate sample_index entries before planning retries
            for r_id in list(raw_results.keys()):
                dedup: Dict[int, Dict[str, Any]] = {}
                for idx, r in enumerate(raw_results.get(r_id, [])):
                    s_i = int(r.get("sample_index", idx))
                    if 0 <= s_i < total_rows:
                        prev = dedup.get(s_i)
                        if prev is None or (not prev.get("success", False) and r.get("success", False)):
                            dedup[s_i] = r
                raw_results[r_id] = [dedup[k] for k in sorted(dedup.keys())]

            target_set = set(target_model_ids) if target_model_ids else None

            # Collect failed or missing sample indices per selected model
            retry_plan: List[tuple[int, str, List[int]]] = []
            for m_idx, model_id in enumerate(model_ids):
                if target_set is not None and model_id not in target_set:
                    continue
                existing = {
                    int(r.get("sample_index", i)): r
                    for i, r in enumerate(raw_results.get(model_id, []))
                }
                failed_indices = [
                    s_idx for s_idx in range(total_rows)
                    if s_idx not in existing
                    or not existing[s_idx].get("success", False)
                    or bool(existing[s_idx].get("error_message"))
                ]
                if failed_indices:
                    retry_plan.append((m_idx, model_id, failed_indices))

            total_retry = sum(len(idxs) for _, _, idxs in retry_plan)
            if total_retry == 0:
                await self._finalize_experiment(
                    db, exp, raw_results, summaries, model_ids, human_rater_ids, eval_spec
                )
                return

            done_retry = 0
            for m_idx, model_id, failed_indices in retry_plan:
                exp.current_model_index = m_idx
                exp.current_sample_index = failed_indices[0] if failed_indices else 0
                eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
                eval_spec_dict["_runtime_phase"] = "processing_rows"
                eval_spec_dict["_current_row"] = (failed_indices[0] + 1) if failed_indices else 0
                exp.eval_spec = eval_spec_dict
                flag_modified(exp, "eval_spec")
                db.commit()
                model_temps = getattr(exp, "model_temperatures", {}) or (exp.eval_spec.get("model_temperatures") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_temp = model_temps.get(model_id)
                if assigned_temp is None and "/" in model_id:
                    assigned_temp = model_temps.get(model_id.split("/")[-1])

                model_penalties = getattr(exp, "model_repeat_penalties", {}) or (exp.eval_spec.get("model_repeat_penalties") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_repeat_penalty = model_penalties.get(model_id)
                if assigned_repeat_penalty is None and "/" in model_id:
                    assigned_repeat_penalty = model_penalties.get(model_id.split("/")[-1])

                model_thinks = getattr(exp, "model_thinking", {}) or (exp.eval_spec.get("model_thinking") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_think = model_thinks.get(model_id)
                if assigned_think is None and "/" in model_id:
                    assigned_think = model_thinks.get(model_id.split("/")[-1])

                ollama_extra_options = dict((exp.eval_spec.get("ollama_options") if isinstance(exp.eval_spec, dict) else None) or {})
                ollama_per_model_all = (exp.eval_spec.get("ollama_model_options") if isinstance(exp.eval_spec, dict) else None) or {}
                ollama_per_model = ollama_per_model_all.get(model_id)
                if ollama_per_model is None and "/" in model_id:
                    ollama_per_model = ollama_per_model_all.get(model_id.split("/")[-1])
                if isinstance(ollama_per_model, dict):
                    ollama_extra_options.update(ollama_per_model)
                if not ollama_extra_options:
                    ollama_extra_options = None

                custom_ollama = api_keys.get("ollama_url") or api_keys.get("ollama")
                ollama_api_key = api_keys.get("ollama_api_key") or None
                try:
                    await asyncio.wait_for(
                        llm_manager.load_model(
                            model_id,
                            temperature=assigned_temp,
                            repeat_penalty=assigned_repeat_penalty,
                            custom_url=custom_ollama,
                            extra_options=ollama_extra_options,
                            api_key=ollama_api_key,
                        ),
                        timeout=60.0,
                    )
                except asyncio.TimeoutError:
                    pass

                existing_map = {
                    int(r.get("sample_index", i)): r
                    for i, r in enumerate(raw_results.get(model_id, []))
                }

                for s_idx in failed_indices:
                    if self._pause_flags.get(exp_id):
                        exp.status = "paused"
                        exp.paused_at = _utcnow_naive()
                        db.commit()
                        await self.broadcast(exp_id, "status_change", {"status": "paused"})
                        return
                    if self._cancel_flags.get(exp_id):
                        exp.status = "cancelled"
                        db.commit()
                        await self.broadcast(exp_id, "status_change", {"status": "cancelled"})
                        return

                    row = rows[s_idx]
                    prompt = prompt_engine.render_prompt_variables(clean_template, row)
                    prev_row = existing_map.get(s_idx)
                    row_timeout, next_timeout_retries = self._compute_row_timeout_seconds(prev_row)
                    from backend.app.core.inference_cache import (
                        build_cache_key,
                        get_cached_llm_response,
                        store_cached_llm_response,
                    )
                    cache_disabled = bool(
                        isinstance(exp.eval_spec, dict) and exp.eval_spec.get("disable_cache")
                    )
                    cache_key = None if cache_disabled else build_cache_key(
                        model_id=model_id,
                        prompt=prompt,
                        system_prompt=exp.system_prompt,
                        temperature=assigned_temp,
                        repeat_penalty=assigned_repeat_penalty,
                        think=assigned_think,
                        extra_options=ollama_extra_options,
                        output_schema=eval_spec.output_schema if eval_spec else None,
                    )
                    cache_hit = False
                    response = get_cached_llm_response(db, cache_key) if cache_key else None
                    if response is not None:
                        cache_hit = True
                    else:
                        try:
                            response = await asyncio.wait_for(
                                llm_manager.invoke_model(
                                    model_id=model_id,
                                    prompt=prompt,
                                    system_prompt=exp.system_prompt,
                                    api_keys=api_keys,
                                    row_context=row,
                                    eval_spec=eval_spec,
                                    output_schema=eval_spec.output_schema if eval_spec else None,
                                    parsing_spec={
                                        **(eval_spec.parsing_spec if eval_spec and eval_spec.parsing_spec else {}),
                                        "output_format_config": get_effective_output_format_config(db, exp.user_id),
                                    },
                                    timeout_seconds=row_timeout,
                                    temperature=assigned_temp,
                                    repeat_penalty=assigned_repeat_penalty,
                                    think=assigned_think,
                                    extra_options=ollama_extra_options,
                                ),
                                timeout=row_timeout,
                            )
                            if cache_key and response.success:
                                store_cached_llm_response(db, cache_key, response)
                        except asyncio.TimeoutError:
                            provider = model_id.split("/")[0] if "/" in model_id else "unknown"
                            response = LLMResponse(
                                model_id=model_id,
                                provider=provider,
                                raw_response="",
                                parsed_json={},
                                is_valid_json=False,
                                latency_ms=row_timeout * 1000.0,
                                prompt_tokens=0,
                                completion_tokens=0,
                                estimated_cost_usd=0.0,
                                success=False,
                                error_message=f"TimeoutError: El modelo superó el límite de {int(row_timeout)}s por fila.",
                            )
                        except Exception as exc:
                            provider = model_id.split("/")[0] if "/" in model_id else "unknown"
                            response = LLMResponse(
                                model_id=model_id,
                                provider=provider,
                                raw_response="",
                                parsed_json={},
                                is_valid_json=False,
                                latency_ms=0.0,
                                prompt_tokens=0,
                                completion_tokens=0,
                                estimated_cost_usd=0.0,
                                success=False,
                                error_message=f"{type(exc).__name__}: {exc}",
                            )
                    row_result = {
                        "sample_index": s_idx,
                        "row_context": row,
                        "cache_hit": cache_hit,
                        **response.model_dump(),
                    }
                    if not response.success and self._is_timeout_row_error(row_result):
                        row_result["_timeout_retries"] = next_timeout_retries
                    existing_map[s_idx] = row_result
                    raw_results[model_id] = [existing_map[k] for k in sorted(existing_map.keys())]

                    current_summary = metrics_engine.compute_model_metrics(
                        model_id=model_id,
                        results=raw_results[model_id],
                        eval_spec=eval_spec,
                    )
                    summaries[model_id] = current_summary.model_dump()
                    done_retry += 1
                    progress_pct = round(min(99.9, (done_retry / total_retry) * 100.0), 1)

                    exp.current_sample_index = s_idx + 1
                    exp.progress_pct = progress_pct
                    exp.raw_results = raw_results
                    exp.summaries = summaries
                    if total_rows <= 30 or (s_idx + 1) % 5 == 0 or (s_idx + 1) == total_rows:
                        try:
                            active_raters = [
                                r for r in (list(model_ids) + [h for h in human_rater_ids if h in raw_results] + (["human_expert"] if "human_expert" in raw_results and "human_expert" not in human_rater_ids else []))
                                if len(raw_results.get(r) or []) > 0
                            ]
                            partial_pairs = []
                            for i_r in range(len(active_raters)):
                                for j_r in range(i_r + 1, len(active_raters)):
                                    ma, mb = active_raters[i_r], active_raters[j_r]
                                    pc = metrics_engine.compute_pairwise_comparison(
                                        model_a=ma,
                                        results_a=raw_results.get(ma, []),
                                        model_b=mb,
                                        results_b=raw_results.get(mb, []),
                                        eval_spec=eval_spec,
                                    )
                                    if (ma in human_rater_ids or ma == "human_expert") or (mb in human_rater_ids or mb == "human_expert"):
                                        pc.is_vs_human = True
                                    partial_pairs.append(pc)
                            exp.pairwise_matrix = [p.model_dump() for p in partial_pairs]
                            exp.best_performers = self._calculate_best_performers(summaries)
                            flag_modified(exp, "pairwise_matrix")
                            flag_modified(exp, "best_performers")
                        except Exception:
                            pass
                    eval_spec_dict = self._get_fresh_eval_spec(db, exp_id, exp.eval_spec)
                    eval_spec_dict["_runtime_phase"] = "processing_rows"
                    eval_spec_dict["_current_row"] = s_idx + 1
                    exp.eval_spec = eval_spec_dict
                    if self._is_permanent_row_error(row_result):
                        p_set = set(eval_spec_dict.get("permanent_failed_models") or [])
                        o_set = set(eval_spec_dict.get("omitted_models") or [])
                        p_set.add(model_id)
                        o_set.add(model_id)
                        eval_spec_dict["permanent_failed_models"] = list(p_set)
                        eval_spec_dict["omitted_models"] = list(o_set)
                        exp.eval_spec = eval_spec_dict
                    exp.progress_pct = self._compute_true_progress_pct(
                        list(getattr(exp, "model_ids", None) or raw_results.keys()),
                        raw_results,
                        int(getattr(exp, "total_samples", None) or getattr(exp, "sample_size", None) or len(raw_results.get(model_id, [])) or 1),
                        eval_spec_dict,
                    )
                    flag_modified(exp, "raw_results")
                    flag_modified(exp, "summaries")
                    flag_modified(exp, "eval_spec")
                    db.commit()

                    await self.broadcast(exp_id, "sample_update", {
                        "experiment_id": exp_id,
                        "model_id": model_id,
                        "model_index": m_idx + 1,
                        "total_models": len(model_ids),
                        "sample_index": s_idx + 1,
                        "total_samples": total_rows,
                        "progress_pct": progress_pct,
                        "current_summary": current_summary.model_dump(),
                    })
                    await asyncio.sleep(0.01)

                await self.broadcast(exp_id, "model_finished", {
                    "model_id": model_id,
                    "summary": summaries[model_id],
                })

            auto_finished = await self._run_auto_retry_round_robin(
                db=db,
                exp=exp,
                api_keys=api_keys,
                clean_template=clean_template,
                eval_spec=eval_spec,
                rows=rows,
                total_rows=total_rows,
                model_ids=model_ids,
                raw_results=raw_results,
                summaries=summaries,
                target_model_ids=target_model_ids,
            )
            if not auto_finished:
                if self._pause_flags.get(exp_id):
                    exp.status = "paused"
                    exp.paused_at = _utcnow_naive()
                    db.commit()
                    await self.broadcast(exp_id, "status_change", {"status": "paused"})
                return

            await self._finalize_experiment(
                db, exp, raw_results, summaries, model_ids, human_rater_ids, eval_spec
            )
        except asyncio.CancelledError:
            raise
        except Exception as e:
            print(f"[ExperimentQueue] Error retrying failed samples for {exp_id}: {e}")
            db.rollback()
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if exp:
                exp.status = "failed"
                exp.error_message = str(e)
                db.commit()
            await self.broadcast(exp_id, "status_change", {"status": "failed", "error": str(e)})
        finally:
            db.close()
            await self._check_next_in_queue()

    @staticmethod
    def _compute_true_progress_pct(
        model_ids: List[str],
        raw_results: Dict[str, Any],
        total_samples: int,
        eval_spec_dict: Optional[Dict[str, Any]] = None,
    ) -> float:
        """Compute overall completion % from actual valid rows across all models (capped at 99.9% while incomplete)."""
        n_models = len(model_ids or [])
        n_rows = max(1, int(total_samples or 0))
        total_work = n_models * n_rows
        if total_work <= 0:
            return 0.0
        es = eval_spec_dict if isinstance(eval_spec_dict, dict) else {}
        omitted = set(es.get("omitted_models") or [])
        perm_failed = set(es.get("permanent_failed_models") or [])
        done_work = 0
        for mid in model_ids:
            rows = raw_results.get(mid) or []
            seen_ok = set()
            for r in rows:
                if isinstance(r, dict) and r.get("success") and r.get("is_valid_json", True):
                    seen_ok.add(int(r.get("sample_index", len(seen_ok))))
            done_work += min(n_rows, len(seen_ok))
        if done_work >= total_work:
            return 99.9
        return round(max(0.0, min(99.9, (done_work / total_work) * 100.0)), 1)

    async def _run_auto_retry_round_robin(
        self,
        db: Session,
        exp: Experiment,
        api_keys: Dict[str, str],
        clean_template: str,
        eval_spec: Any,
        rows: List[Dict[str, Any]],
        total_rows: int,
        model_ids: List[str],
        raw_results: Dict[str, List[Dict[str, Any]]],
        summaries: Dict[str, Any],
        target_model_ids: Optional[List[str]] = None,
    ) -> bool:
        """Round-robin auto-retry loop across models with transient failures within the configured time window.
        Returns True if the retry loop finished normally (resolved, mode switched, or expired),
        or False if interrupted by pause/cancel.
        """
        exp_id = exp.id
        db.refresh(exp)
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        retry_cfg = dict(eval_spec_dict.get("retry_config") or {})
        if retry_cfg.get("mode") != "auto":
            return True

        duration_hours = float(retry_cfg.get("duration_hours") or 0)
        duration_days = float(retry_cfg.get("duration_days") or 0)
        total_seconds = max(60.0, (duration_days * 86400.0) + (duration_hours * 3600.0))
        expires_at = _utcnow_naive() + datetime.timedelta(seconds=total_seconds)

        prev_rr = eval_spec_dict.get("_retry_runtime") or {}
        attempts = int(prev_rr.get("attempts") or 0)
        target_set = set(target_model_ids) if target_model_ids else None

        while _utcnow_naive() < expires_at:
            if self._pause_flags.get(exp_id) or self._cancel_flags.get(exp_id):
                return False

            db.refresh(exp)
            eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
            retry_cfg = dict(eval_spec_dict.get("retry_config") or {})
            if retry_cfg.get("mode") != "auto":
                return True

            permanent_set = set(eval_spec_dict.get("permanent_failed_models") or [])
            omitted_set = set(eval_spec_dict.get("omitted_models") or [])

            pending_plan: List[tuple[int, str, List[int], List[Dict[str, Any]]]] = []
            for m_idx, model_id in enumerate(model_ids):
                if target_set is not None and model_id not in target_set:
                    continue
                if model_id in permanent_set or model_id in omitted_set:
                    continue
                existing = {
                    int(r.get("sample_index", i)): r
                    for i, r in enumerate(raw_results.get(model_id, []))
                }
                failed_rows_for_m = []
                failed_indices = []
                has_perm = False
                for s_idx in range(total_rows):
                    r = existing.get(s_idx)
                    if r is None:
                        failed_indices.append(s_idx)
                    elif not r.get("success", False) or bool(r.get("error_message")):
                        if self._is_permanent_row_error(r):
                            has_perm = True
                            break
                        failed_indices.append(s_idx)
                        failed_rows_for_m.append(r)

                if has_perm:
                    permanent_set.add(model_id)
                    omitted_set.add(model_id)
                    eval_spec_dict["permanent_failed_models"] = list(permanent_set)
                    eval_spec_dict["omitted_models"] = list(omitted_set)
                    exp.eval_spec = eval_spec_dict
                    flag_modified(exp, "eval_spec")
                    db.commit()
                    continue

                if failed_indices:
                    pending_plan.append((m_idx, model_id, failed_indices, failed_rows_for_m))

            if not pending_plan:
                return True

            attempts += 1
            all_failed_rows = [r for _, _, _, fr in pending_plan for r in fr]
            last_msg = next(
                (str(r.get("error_message")) for r in reversed(all_failed_rows) if r.get("error_message")),
                "Error de conexión con el LLM",
            )
            delay_s = self._compute_auto_delay_seconds(retry_cfg, attempts, all_failed_rows)
            now_utc = _utcnow_naive()
            remaining_window = max(0.0, (expires_at - now_utc).total_seconds())
            if remaining_window <= 1:
                break
            sleep_s = min(delay_s, remaining_window)
            next_retry_at = now_utc + datetime.timedelta(seconds=sleep_s)
            timeout_vals = [
                self._compute_row_timeout_seconds(r)[0]
                for r in all_failed_rows
                if self._is_timeout_row_error(r)
            ]
            next_timeout_s = int(max(timeout_vals)) if timeout_vals else None

            eval_spec_dict["_runtime_phase"] = "auto_retry_waiting"
            eval_spec_dict["_retry_runtime"] = {
                "attempts": attempts,
                "expires_at": expires_at.isoformat() + "Z",
                "next_retry_at": next_retry_at.isoformat() + "Z",
                "next_timeout_seconds": next_timeout_s,
                "max_timeout_seconds": int(self._MAX_ROW_TIMEOUT_SEC) if next_timeout_s else None,
                "last_message": last_msg,
                "waiting": True,
                "expired": False,
            }
            exp.eval_spec = eval_spec_dict
            flag_modified(exp, "eval_spec")
            db.commit()

            # Sleep in 1s slices so pause/cancel/mode switch responds immediately
            slept = 0
            while slept < sleep_s:
                if self._pause_flags.get(exp_id) or self._cancel_flags.get(exp_id):
                    return False
                await asyncio.sleep(min(1.0, sleep_s - slept))
                slept += 1
                if slept % 2 == 0:
                    db.refresh(exp)
                    live_cfg = (exp.eval_spec or {}).get("retry_config") or {}
                    if live_cfg.get("mode") != "auto":
                        return True

            # Round-robin across all pending models
            for m_idx, model_id, failed_indices, _ in pending_plan:
                if self._pause_flags.get(exp_id) or self._cancel_flags.get(exp_id):
                    return False

                exp.current_model_index = m_idx
                exp.current_sample_index = failed_indices[0] if failed_indices else 0
                eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
                eval_spec_dict["_runtime_phase"] = "auto_retry_running"
                eval_spec_dict["_current_row"] = (failed_indices[0] + 1) if failed_indices else 0
                rr = dict(eval_spec_dict.get("_retry_runtime") or {})
                rr["waiting"] = False
                eval_spec_dict["_retry_runtime"] = rr
                exp.eval_spec = eval_spec_dict
                flag_modified(exp, "eval_spec")
                db.commit()

                existing_map = {
                    int(r.get("sample_index", i)): r
                    for i, r in enumerate(raw_results.get(model_id, []))
                }
                model_temps = getattr(exp, "model_temperatures", {}) or (exp.eval_spec.get("model_temperatures") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_temp = model_temps.get(model_id)
                if assigned_temp is None and "/" in model_id:
                    assigned_temp = model_temps.get(model_id.split("/")[-1])
                model_penalties = getattr(exp, "model_repeat_penalties", {}) or (exp.eval_spec.get("model_repeat_penalties") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_repeat_penalty = model_penalties.get(model_id)
                if assigned_repeat_penalty is None and "/" in model_id:
                    assigned_repeat_penalty = model_penalties.get(model_id.split("/")[-1])
                model_thinks = getattr(exp, "model_thinking", {}) or (exp.eval_spec.get("model_thinking") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_think = model_thinks.get(model_id)
                if assigned_think is None and "/" in model_id:
                    assigned_think = model_thinks.get(model_id.split("/")[-1])
                ollama_extra_options = dict((exp.eval_spec.get("ollama_options") if isinstance(exp.eval_spec, dict) else None) or {})
                ollama_per_model_all = (exp.eval_spec.get("ollama_model_options") if isinstance(exp.eval_spec, dict) else None) or {}
                ollama_per_model = ollama_per_model_all.get(model_id)
                if ollama_per_model is None and "/" in model_id:
                    ollama_per_model = ollama_per_model_all.get(model_id.split("/")[-1])
                if isinstance(ollama_per_model, dict):
                    ollama_extra_options.update(ollama_per_model)
                if not ollama_extra_options:
                    ollama_extra_options = None
                for pos, s_idx in enumerate(failed_indices):
                    if self._pause_flags.get(exp_id) or self._cancel_flags.get(exp_id):
                        return False
                    row = rows[s_idx]
                    prompt = prompt_engine.render_prompt_variables(clean_template, row)
                    prev_row = existing_map.get(s_idx)
                    row_timeout, next_timeout_retries = self._compute_row_timeout_seconds(prev_row)
                    try:
                        response = await asyncio.wait_for(
                            llm_manager.invoke_model(
                                model_id=model_id,
                                prompt=prompt,
                                system_prompt=exp.system_prompt,
                                api_keys=api_keys,
                                row_context=row,
                                eval_spec=eval_spec,
                                output_schema=eval_spec.output_schema if eval_spec else None,
                                parsing_spec={
                                    **(eval_spec.parsing_spec if eval_spec and eval_spec.parsing_spec else {}),
                                    "output_format_config": get_effective_output_format_config(db, exp.user_id),
                                },
                                timeout_seconds=row_timeout,
                                temperature=assigned_temp,
                                repeat_penalty=assigned_repeat_penalty,
                                think=assigned_think,
                                extra_options=ollama_extra_options,
                            ),
                            timeout=row_timeout,
                        )
                    except asyncio.TimeoutError:
                        provider = model_id.split("/")[0] if "/" in model_id else "unknown"
                        response = LLMResponse(
                            model_id=model_id,
                            provider=provider,
                            raw_response="",
                            parsed_json={},
                            is_valid_json=False,
                            latency_ms=row_timeout * 1000.0,
                            prompt_tokens=0,
                            completion_tokens=0,
                            estimated_cost_usd=0.0,
                            success=False,
                            error_message=f"TimeoutError: El modelo superó el límite de {int(row_timeout)}s por fila.",
                        )
                    except Exception as exc:
                        provider = model_id.split("/")[0] if "/" in model_id else "unknown"
                        response = LLMResponse(
                            model_id=model_id,
                            provider=provider,
                            raw_response="",
                            parsed_json={},
                            is_valid_json=False,
                            latency_ms=0.0,
                            prompt_tokens=0,
                            completion_tokens=0,
                            estimated_cost_usd=0.0,
                            success=False,
                            error_message=f"{type(exc).__name__}: {exc}",
                        )

                    row_dict = {
                        "sample_index": s_idx,
                        "row_context": row,
                        **response.model_dump(),
                    }
                    if not response.success and self._is_timeout_row_error(row_dict):
                        row_dict["_timeout_retries"] = next_timeout_retries
                    existing_map[s_idx] = row_dict
                    raw_results[model_id] = [existing_map[k] for k in sorted(existing_map.keys())]

                    current_summary = metrics_engine.compute_model_metrics(
                        model_id=model_id,
                        results=raw_results[model_id],
                        eval_spec=eval_spec,
                    )
                    summaries[model_id] = current_summary.model_dump()
                    exp.raw_results = raw_results
                    exp.summaries = summaries
                    exp.current_sample_index = s_idx + 1
                    eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
                    next_s_idx = failed_indices[pos + 1] if pos + 1 < len(failed_indices) else s_idx
                    eval_spec_dict["_current_row"] = next_s_idx + 1
                    rr = dict(eval_spec_dict.get("_retry_runtime") or {})
                    if response.error_message:
                        rr["last_message"] = response.error_message
                    eval_spec_dict["_retry_runtime"] = rr
                    if self._is_permanent_row_error(row_dict):
                        p_set = set(eval_spec_dict.get("permanent_failed_models") or [])
                        o_set = set(eval_spec_dict.get("omitted_models") or [])
                        p_set.add(model_id)
                        o_set.add(model_id)
                        eval_spec_dict["permanent_failed_models"] = list(p_set)
                        eval_spec_dict["omitted_models"] = list(o_set)
                        exp.eval_spec = eval_spec_dict
                        flag_modified(exp, "raw_results")
                        flag_modified(exp, "summaries")
                        flag_modified(exp, "eval_spec")
                        db.commit()
                        break

                    exp.eval_spec = eval_spec_dict
                    exp.progress_pct = self._compute_true_progress_pct(
                        list(getattr(exp, "model_ids", None) or raw_results.keys()),
                        raw_results,
                        int(getattr(exp, "total_samples", None) or getattr(exp, "sample_size", None) or len(raw_results.get(model_id, [])) or 1),
                        eval_spec_dict,
                    )
                    flag_modified(exp, "raw_results")
                    flag_modified(exp, "summaries")
                    flag_modified(exp, "eval_spec")
                    db.commit()

        # Window expired with remaining failures
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        rr = dict(eval_spec_dict.get("_retry_runtime") or {})
        rr["waiting"] = False
        rr["expired"] = True
        eval_spec_dict["_retry_runtime"] = rr
        exp.eval_spec = eval_spec_dict
        flag_modified(exp, "eval_spec")
        db.commit()
        return True

    async def _run_experiment_loop(self, exp_id: str):
        """Main execution engine loop with row-by-row checkpointing."""
        db: Session = SessionLocal()
        try:
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if not exp:
                return

            api_keys = self._resolve_user_api_keys(db, exp.user_id)

            # 1. Clean prompt template & extract evaluation specification
            clean_template, eval_spec = prompt_engine.extract_evaluation_spec(exp.template, exp.task_type)
            if exp.eval_spec and isinstance(exp.eval_spec, dict):
                for k, v in exp.eval_spec.items():
                    if v is not None and hasattr(eval_spec, k):
                        setattr(eval_spec, k, v)

            # 2. Helper to extract ID from any row dict
            def extract_row_id(r_dict: dict) -> str:
                for k in ["id", "review_id", "sample_id", "key"]:
                    if k in r_dict and r_dict[k] is not None:
                        return str(r_dict[k]).strip()
                if exp.id_column and exp.id_column in r_dict and r_dict[exp.id_column] is not None:
                    return str(r_dict[exp.id_column]).strip()
                return ""

            # Fetch candidate input rows from DuckDB dataset
            paginated = dataset_engine.get_paginated_rows(
                dataset_id=exp.dataset_id,
                offset=0,
                limit=100000
            )
            raw_input_rows = paginated.rows

            # 3. If Ground Truth is selected, load GT datasets and perform strict INNER JOIN by ID
            gt_id_list = list(exp.ground_truth_dataset_ids or [])
            if exp.ground_truth_dataset_id and exp.ground_truth_dataset_id not in gt_id_list:
                gt_id_list.append(exp.ground_truth_dataset_id)

            gt_datasets_info = [] # List of tuples: (gt_id, display_name, gt_row_map)
            for gt_id in gt_id_list:
                try:
                    gt_ds_meta = dataset_engine.get_dataset(gt_id)
                    ds_name = gt_ds_meta.name if gt_ds_meta else gt_id
                    gt_paginated = dataset_engine.get_paginated_rows(
                        dataset_id=gt_id,
                        offset=0,
                        limit=100000
                    )
                    row_map = {}
                    for g_row in gt_paginated.rows:
                        gid = extract_row_id(g_row)
                        if gid:
                            row_map[gid] = g_row
                    if row_map:
                        gt_datasets_info.append((gt_id, ds_name, row_map))
                except Exception as gt_err:
                    print(f"[ExperimentQueue] Error loading ground truth dataset {gt_id}: {gt_err}")

            # Filter rows to only those present in ALL selected Ground Truth datasets (strict inner join)
            if gt_datasets_info:
                aligned_input_rows = [
                    r for r in raw_input_rows
                    if all(extract_row_id(r) in item[2] for item in gt_datasets_info)
                ]
                rows = aligned_input_rows[:exp.sample_size]
            else:
                rows = raw_input_rows[:exp.sample_size]

            total_rows = len(rows)
            exp.total_samples = total_rows
            db.commit()

            model_ids = list(exp.model_ids)
            total_steps = len(model_ids) * total_rows if (model_ids and total_rows) else 1

            raw_results: Dict[str, List[Dict[str, Any]]] = dict(exp.raw_results or {})
            for m in model_ids:
                if m not in raw_results:
                    raw_results[m] = []

            summaries: Dict[str, Any] = dict(exp.summaries or {})

            # 4. If Ground Truth datasets are present, construct human baseline for each rater aligned 1:1 with rows
            human_rater_ids = []
            for gt_id, gt_display_name, gt_map in gt_datasets_info:
                human_model_id = f"human_expert_{gt_id}" if len(gt_datasets_info) > 1 else "human_expert"
                human_rater_ids.append(human_model_id)
                try:
                    human_results = []
                    for idx, row in enumerate(rows):
                        rid = extract_row_id(row)
                        g_row = gt_map.get(rid, {})

                        parsed_gt = {}
                        if "_raw_json" in g_row and g_row["_raw_json"]:
                            try:
                                full_obj = json.loads(g_row["_raw_json"])
                                parsed_gt = full_obj.get("ground_truth") or full_obj.get("target") or full_obj
                            except Exception:
                                parsed_gt = dict(g_row)
                        else:
                            reconstructed = {}
                            for gk, gv in g_row.items():
                                if gk.startswith("ground_truth.") or gk.startswith("target."):
                                    parts = gk.split(".")
                                    if len(parts) >= 3:
                                        d_name, f_name = parts[1], parts[2]
                                        if d_name not in reconstructed:
                                            reconstructed[d_name] = {}
                                        try:
                                            reconstructed[d_name][f_name] = json.loads(gv) if (isinstance(gv, str) and gv.startswith("[")) else gv
                                        except Exception:
                                            reconstructed[d_name][f_name] = gv
                            parsed_gt = reconstructed if reconstructed else dict(g_row)

                        human_results.append({
                            "sample_index": idx,
                            "sample_id": rid,
                            "row_context": row,
                            "is_valid_json": True,
                            "parsed_json": parsed_gt,
                            "raw_response": json.dumps(parsed_gt, ensure_ascii=False),
                            "latency_ms": 0.0,
                            "prompt_tokens": 0,
                            "completion_tokens": 0,
                            "estimated_cost_usd": 0.0,
                            "success": True,
                            "model_id": human_model_id
                        })

                    raw_results[human_model_id] = human_results
                    human_summary = metrics_engine.compute_model_metrics(
                        model_id=human_model_id,
                        results=human_results,
                        eval_spec=eval_spec
                    )
                    h_dict = human_summary.model_dump()
                    h_dict["is_human_baseline"] = True
                    h_dict["model_name"] = gt_display_name if len(gt_datasets_info) > 1 else (exp.ground_truth_name or gt_display_name or "Experto Humano")
                    summaries[human_model_id] = h_dict
                except Exception as gt_err:
                    print(f"[ExperimentQueue] Note: error computing ground truth baseline for {gt_id}: {gt_err}")

            # Resume checkpoint tracking
            start_model_idx = exp.current_model_index or 0
            start_sample_idx = exp.current_sample_index or 0

            await self.broadcast(exp_id, "experiment_start", {
                "experiment_id": exp_id,
                "models": model_ids,
                "total_samples": total_rows,
                "total_steps": total_steps
            })

            # Iterate over models
            for m_idx in range(start_model_idx, len(model_ids)):
                model_id = model_ids[m_idx]
                row_start = start_sample_idx if m_idx == start_model_idx else 0
                exp.current_model_index = m_idx
                exp.current_sample_index = row_start
                eval_spec_dict = self._get_fresh_eval_spec(db, exp_id, exp.eval_spec)
                eval_spec_dict["_runtime_phase"] = "loading_vram"
                eval_spec_dict["_loading_model"] = model_id
                eval_spec_dict["_current_row"] = row_start
                exp.eval_spec = eval_spec_dict
                flag_modified(exp, "eval_spec")
                db.commit()

                await self.broadcast(exp_id, "model_loading_vram", {
                    "model_id": model_id,
                    "model_index": m_idx + 1,
                    "total_models": len(model_ids),
                })

                # Get model temperature and repeat_penalty if assigned
                model_temps = getattr(exp, "model_temperatures", {}) or (exp.eval_spec.get("model_temperatures") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_temp = model_temps.get(model_id)
                if assigned_temp is None and "/" in model_id:
                    assigned_temp = model_temps.get(model_id.split("/")[-1])
                model_penalties = getattr(exp, "model_repeat_penalties", {}) or (exp.eval_spec.get("model_repeat_penalties") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_repeat_penalty = model_penalties.get(model_id)
                if assigned_repeat_penalty is None and "/" in model_id:
                    assigned_repeat_penalty = model_penalties.get(model_id.split("/")[-1])
                model_thinks = getattr(exp, "model_thinking", {}) or (exp.eval_spec.get("model_thinking") if isinstance(exp.eval_spec, dict) else {}) or {}
                assigned_think = model_thinks.get(model_id)
                if assigned_think is None and "/" in model_id:
                    assigned_think = model_thinks.get(model_id.split("/")[-1])
                ollama_extra_options = dict((exp.eval_spec.get("ollama_options") if isinstance(exp.eval_spec, dict) else None) or {})
                ollama_per_model_all = (exp.eval_spec.get("ollama_model_options") if isinstance(exp.eval_spec, dict) else None) or {}
                ollama_per_model = ollama_per_model_all.get(model_id)
                if ollama_per_model is None and "/" in model_id:
                    ollama_per_model = ollama_per_model_all.get(model_id.split("/")[-1])
                if isinstance(ollama_per_model, dict):
                    ollama_extra_options.update(ollama_per_model)
                if not ollama_extra_options:
                    ollama_extra_options = None

                # Load model into memory in Ollama with assigned parameters (executed ONCE at model load time)
                custom_ollama = api_keys.get("ollama_url") or api_keys.get("ollama")
                ollama_api_key = api_keys.get("ollama_api_key") or None
                await llm_manager.load_model(
                    model_id,
                    temperature=assigned_temp,
                    repeat_penalty=assigned_repeat_penalty,
                    custom_url=custom_ollama,
                    extra_options=ollama_extra_options,
                    api_key=ollama_api_key,
                )

                eval_spec_dict = self._get_fresh_eval_spec(db, exp_id, exp.eval_spec)
                eval_spec_dict["_runtime_phase"] = "processing_rows"
                eval_spec_dict["_current_row"] = min(row_start + 1, total_rows)
                exp.eval_spec = eval_spec_dict
                flag_modified(exp, "eval_spec")
                db.commit()

                await self.broadcast(exp_id, "model_start", {
                    "model_id": model_id,
                    "model_index": m_idx + 1,
                    "total_models": len(model_ids),
                    "resumed_from_sample": row_start,
                    "temperature": assigned_temp if assigned_temp is not None else 0.8,
                    "repeat_penalty": assigned_repeat_penalty if assigned_repeat_penalty is not None else 1.1
                })

                for s_idx in range(row_start, total_rows):
                    # Check pause or cancel flags before invoking LLM
                    if self._pause_flags.get(exp_id):
                        exp.status = "paused"
                        exp.paused_at = _utcnow_naive()
                        db.commit()
                        await self.broadcast(exp_id, "status_change", {
                            "status": "paused",
                            "paused_at_model": model_id,
                            "paused_at_sample": s_idx
                        })
                        return

                    if self._cancel_flags.get(exp_id):
                        exp.status = "cancelled"
                        db.commit()
                        await self.broadcast(exp_id, "status_change", {"status": "cancelled"})
                        return

                    row = rows[s_idx]

                    # Render prompt using single-pass regex variable injection from dataset row
                    prompt = prompt_engine.render_prompt_variables(clean_template, row)

                    # Invoke Model (bounded with 160s timeout so hung sockets cannot freeze the queue)
                    try:
                        response = await asyncio.wait_for(
                            llm_manager.invoke_model(
                                model_id=model_id,
                                prompt=prompt,
                                system_prompt=exp.system_prompt,
                                api_keys=api_keys,
                                row_context=row,
                                eval_spec=eval_spec,
                                output_schema=eval_spec.output_schema if eval_spec else None,
                                parsing_spec={
                                    **(eval_spec.parsing_spec if eval_spec and eval_spec.parsing_spec else {}),
                                    "output_format_config": get_effective_output_format_config(db, exp.user_id),
                                },
                                temperature=assigned_temp,
                                repeat_penalty=assigned_repeat_penalty,
                                think=assigned_think,
                                extra_options=ollama_extra_options,
                            ),
                            timeout=160.0,
                        )
                    except asyncio.TimeoutError:
                        provider = model_id.split("/")[0] if "/" in model_id else "unknown"
                        response = LLMResponse(
                            model_id=model_id,
                            provider=provider,
                            raw_response="",
                            parsed_json={},
                            is_valid_json=False,
                            latency_ms=160000.0,
                            prompt_tokens=0,
                            completion_tokens=0,
                            estimated_cost_usd=0.0,
                            success=False,
                            error_message="TimeoutError: El modelo superó el límite de 160s por fila.",
                        )
                    except Exception as exc:
                        provider = model_id.split("/")[0] if "/" in model_id else "unknown"
                        response = LLMResponse(
                            model_id=model_id,
                            provider=provider,
                            raw_response="",
                            parsed_json={},
                            is_valid_json=False,
                            latency_ms=0.0,
                            prompt_tokens=0,
                            completion_tokens=0,
                            estimated_cost_usd=0.0,
                            success=False,
                            error_message=f"{type(exc).__name__}: {exc}",
                        )


                    row_result = {
                        "sample_index": s_idx,
                        "row_context": row,
                        **response.model_dump()
                    }
                    existing_map = {
                        int(r.get("sample_index", idx)): r
                        for idx, r in enumerate(raw_results.get(model_id, []))
                    }
                    existing_map[s_idx] = row_result
                    raw_results[model_id] = [existing_map[k] for k in sorted(existing_map.keys())]

                    # Compute progressive metrics for this model
                    current_summary = metrics_engine.compute_model_metrics(
                        model_id=model_id,
                        results=raw_results[model_id],
                        eval_spec=eval_spec
                    )
                    summaries[model_id] = current_summary.model_dump()

                    # Save row checkpoint directly to PostgreSQL
                    completed_steps = (m_idx * total_rows) + (s_idx + 1)
                    progress_pct = round(min(99.9, (completed_steps / total_steps) * 100.0), 1)

                    exp.current_model_index = m_idx
                    exp.current_sample_index = s_idx + 1
                    exp.progress_pct = progress_pct
                    exp.raw_results = raw_results
                    exp.summaries = summaries
                    if total_rows <= 30 or (s_idx + 1) % 5 == 0 or (s_idx + 1) == total_rows:
                        try:
                            active_raters = [
                                r for r in (list(model_ids) + [h for h in human_rater_ids if h in raw_results] + (["human_expert"] if "human_expert" in raw_results and "human_expert" not in human_rater_ids else []))
                                if len(raw_results.get(r) or []) > 0
                            ]
                            partial_pairs = []
                            for i_r in range(len(active_raters)):
                                for j_r in range(i_r + 1, len(active_raters)):
                                    ma, mb = active_raters[i_r], active_raters[j_r]
                                    pc = metrics_engine.compute_pairwise_comparison(
                                        model_a=ma,
                                        results_a=raw_results.get(ma, []),
                                        model_b=mb,
                                        results_b=raw_results.get(mb, []),
                                        eval_spec=eval_spec,
                                    )
                                    if (ma in human_rater_ids or ma == "human_expert") or (mb in human_rater_ids or mb == "human_expert"):
                                        pc.is_vs_human = True
                                    partial_pairs.append(pc)
                            exp.pairwise_matrix = [p.model_dump() for p in partial_pairs]
                            exp.best_performers = self._calculate_best_performers(summaries)
                            flag_modified(exp, "pairwise_matrix")
                            flag_modified(exp, "best_performers")
                        except Exception:
                            pass
                    eval_spec_dict = self._get_fresh_eval_spec(db, exp_id, exp.eval_spec)
                    eval_spec_dict["_runtime_phase"] = "processing_rows"
                    eval_spec_dict["_current_row"] = min(s_idx + 2, total_rows)
                    exp.eval_spec = eval_spec_dict
                    if self._is_permanent_row_error(row_result):
                        p_set = set(eval_spec_dict.get("permanent_failed_models") or [])
                        o_set = set(eval_spec_dict.get("omitted_models") or [])
                        p_set.add(model_id)
                        o_set.add(model_id)
                        eval_spec_dict["permanent_failed_models"] = list(p_set)
                        eval_spec_dict["omitted_models"] = list(o_set)
                        exp.eval_spec = eval_spec_dict
                    exp.progress_pct = self._compute_true_progress_pct(
                        list(getattr(exp, "model_ids", None) or raw_results.keys()),
                        raw_results,
                        int(getattr(exp, "total_samples", None) or getattr(exp, "sample_size", None) or len(raw_results.get(model_id, [])) or 1),
                        eval_spec_dict,
                    )
                    flag_modified(exp, "raw_results")
                    flag_modified(exp, "summaries")
                    flag_modified(exp, "eval_spec")
                    db.commit()

                    # Emit progressive sample update
                    sample_payload = {
                        "experiment_id": exp_id,
                        "model_id": model_id,
                        "model_index": m_idx + 1,
                        "total_models": len(model_ids),
                        "sample_index": s_idx + 1,
                        "total_samples": total_rows,
                        "progress_pct": progress_pct,
                        "latest_result": {
                            "row_id": row.get(exp.id_column or "review_id", str(s_idx + 1)),
                            "latency_ms": response.latency_ms,
                            "is_valid_json": response.is_valid_json,
                            "estimated_cost_usd": response.estimated_cost_usd,
                            "raw_response": (response.raw_response or "")[:200]
                        },
                        "current_summary": current_summary.model_dump()
                    }
                    await self.broadcast(exp_id, "sample_update", sample_payload)
                    await asyncio.sleep(0.01)

                    # Check if user requested pause right after row finished
                    if self._pause_flags.get(exp_id):
                        exp.status = "paused"
                        exp.paused_at = _utcnow_naive()
                        db.commit()
                        await self.broadcast(exp_id, "status_change", {
                            "status": "paused",
                            "paused_at_model": model_id,
                            "paused_at_sample": s_idx + 1
                        })
                        return

                # Model completed
                await self.broadcast(exp_id, "model_finished", {
                    "model_id": model_id,
                    "summary": summaries[model_id]
                })

            # Auto-retry round-robin loop if retry_config.mode == "auto"
            auto_finished = await self._run_auto_retry_round_robin(
                db=db,
                exp=exp,
                api_keys=api_keys,
                clean_template=clean_template,
                eval_spec=eval_spec,
                rows=rows,
                total_rows=total_rows,
                model_ids=model_ids,
                raw_results=raw_results,
                summaries=summaries,
            )
            if not auto_finished:
                if self._pause_flags.get(exp_id):
                    exp.status = "paused"
                    exp.paused_at = _utcnow_naive()
                    db.commit()
                    await self.broadcast(exp_id, "status_change", {"status": "paused"})
                return

            # All models completed: post-processing
            await self._finalize_experiment(
                db, exp, raw_results, summaries, model_ids, human_rater_ids, eval_spec
            )
            return
            all_eval_raters = list(model_ids) + [h for h in human_rater_ids if h in raw_results]
            if "human_expert" in raw_results and "human_expert" not in all_eval_raters:
                all_eval_raters.append("human_expert")

            pairwise_list: List[PairwiseComparison] = []
            for i in range(len(all_eval_raters)):
                for j in range(i + 1, len(all_eval_raters)):
                    ma = all_eval_raters[i]
                    mb = all_eval_raters[j]
                    pair_comp = metrics_engine.compute_pairwise_comparison(
                        model_a=ma,
                        results_a=raw_results.get(ma, []),
                        model_b=mb,
                        results_b=raw_results.get(mb, []),
                        eval_spec=eval_spec
                    )
                    if (ma in human_rater_ids or ma == "human_expert") or (mb in human_rater_ids or mb == "human_expert"):
                        pair_comp.is_vs_human = True
                    pairwise_list.append(pair_comp)

            # Compute Human Baseline Ratio (Pilar 2, Nivel C: Agreement(LLM, Human) / Agreement(Human1, Human2))
            human_human_pairs = [
                p for p in pairwise_list
                if (p.model_a in human_rater_ids or p.model_a == "human_expert") and
                   (p.model_b in human_rater_ids or p.model_b == "human_expert")
            ]
            if human_human_pairs and human_human_pairs[0].cohens_kappa > 0:
                h_kappa = human_human_pairs[0].cohens_kappa
                for p in pairwise_list:
                    if p.is_vs_human:
                        p.human_baseline_ratio = round(p.cohens_kappa / h_kappa, 4)

            # Calculate top performers across metrics
            best_performers = self._calculate_best_performers(summaries)

            exp.status = "completed"
            exp.progress_pct = 100.0
            exp.completed_at = _utcnow_naive()
            exp.pairwise_matrix = [p.model_dump() for p in pairwise_list]
            exp.best_performers = best_performers
            eval_spec_dict = self._get_fresh_eval_spec(db, exp_id, exp.eval_spec)
            eval_spec_dict["_runtime_phase"] = "completed"
            exp.eval_spec = eval_spec_dict
            flag_modified(exp, "eval_spec")
            db.commit()

            completion_payload = {
                "experiment_id": exp_id,
                "status": "completed",
                "summaries": summaries,
                "pairwise_matrix": [p.model_dump() for p in pairwise_list],
                "best_performers": best_performers
            }
            await self.broadcast(exp_id, "experiment_completed", completion_payload)
            try:
                from backend.app.core.email_service import notify_experiment_completed_by_email
                owner = db.query(User).filter(User.id == exp.user_id).first()
                if owner:
                    notify_experiment_completed_by_email(
                        owner_user=owner,
                        experiment_id=exp.id,
                        experiment_name=exp.name,
                        dataset_name=exp.dataset_name or "",
                        model_count=len(exp.model_ids or []),
                        sample_size=exp.total_samples or exp.sample_size or 0,
                    )
            except Exception:
                pass

        except asyncio.CancelledError:
            raise
        except Exception as e:
            print(f"[ExperimentQueue] Error running experiment {exp_id}: {e}")
            db.rollback()
            exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
            if exp:
                exp.status = "failed"
                exp.error_message = str(e)
                db.commit()
            await self.broadcast(exp_id, "status_change", {"status": "failed", "error": str(e)})
        finally:
            db.close()
            # If sequential, check if another experiment is waiting in queue
            await self._check_next_in_queue()

    def _calculate_best_performers(self, summaries: Dict[str, Any]) -> Dict[str, str]:
        if not summaries:
            return {}
        best: Dict[str, str] = {}
        models = list(summaries.keys())
        # Prefer models with 100% (or highest) success & schema validity over partial failures
        max_rel = max(
            min(summaries[m].get("success_rate", 100.0), summaries[m].get("json_validity_rate", 100.0))
            for m in models
        )
        reliable = [
            m for m in models
            if min(summaries[m].get("success_rate", 100.0), summaries[m].get("json_validity_rate", 100.0)) >= max_rel
        ] or models

        try:
            best["latency"] = min(reliable, key=lambda m: summaries[m].get("mean_latency_ms", 999999))
            best["throughput"] = max(reliable, key=lambda m: summaries[m].get("throughput_tokens_sec", 0))
            best["cost"] = min(reliable, key=lambda m: summaries[m].get("total_cost_usd", 999999))
            best["json_validity"] = max(models, key=lambda m: (summaries[m].get("success_rate", 100.0), summaries[m].get("json_validity_rate", 0)))
            best["consistency"] = max(reliable, key=lambda m: summaries[m].get("internal_consistency_score", 0))
        except Exception:
            pass
        return best

experiment_queue = ExperimentQueueManager()
