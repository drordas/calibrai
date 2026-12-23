"""Re-parse stored LLM raw_response values for an experiment and recompute metrics.

Usage (inside calibrai_backend container):
    python3 -m backend.app.reparse_experiment <experiment_id> [model_id]
"""

import sys
from sqlalchemy.orm.attributes import flag_modified

from backend.app.db.session import SessionLocal
from backend.app.db.models import Experiment
from backend.app.llm.base import assemble_backend_json
from backend.app.metrics.engine import metrics_engine
from backend.app.schemas.prompt import EvaluationSpec


def _build_eval_spec(raw_spec: object):
    if not isinstance(raw_spec, dict) or not raw_spec:
        return None
    clean = {k: v for k, v in raw_spec.items() if not str(k).startswith("_")}
    try:
        return EvaluationSpec(**clean)
    except Exception:
        return None


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python3 -m backend.app.reparse_experiment <experiment_id> [model_id]")
        sys.exit(1)

    exp_id = sys.argv[1]
    target_model = sys.argv[2] if len(sys.argv) >= 3 else None

    db = SessionLocal()
    try:
        exp = db.query(Experiment).filter(Experiment.id == exp_id).first()
        if not exp:
            print(f"ERROR: Experiment '{exp_id}' not found")
            sys.exit(1)

        raw_results = dict(exp.raw_results or {})
        summaries = dict(exp.summaries or {})
        output_schema = exp.output_schema or {}
        raw_eval_spec = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        parsing_spec = (
            raw_eval_spec.get("parsing_spec")
            if isinstance(raw_eval_spec.get("parsing_spec"), dict)
            else None
        )
        eval_spec = _build_eval_spec(raw_eval_spec)

        models = [target_model] if target_model else list(raw_results.keys())
        for model_id in models:
            if model_id not in raw_results:
                print(f"SKIP: model '{model_id}' not in {exp_id}")
                continue
            rows = list(raw_results.get(model_id) or [])
            updated = 0
            for r in rows:
                raw_txt = r.get("raw_response") or ""
                if not raw_txt.strip():
                    continue
                parsed, valid = assemble_backend_json(
                    raw_txt, output_schema, parsing_spec=parsing_spec
                )
                r["parsed_json"] = parsed
                r["is_valid_json"] = valid
                updated += 1

            raw_results[model_id] = rows
            summaries[model_id] = metrics_engine.compute_model_metrics(
                model_id=model_id,
                results=rows,
                eval_spec=eval_spec,
            ).model_dump()
            print(f"OK: {model_id} -> {updated}/{len(rows)} rows re-parsed")

        exp.raw_results = raw_results
        exp.summaries = summaries
        flag_modified(exp, "raw_results")
        flag_modified(exp, "summaries")
        db.commit()
        print(f"DONE: saved updated results and summaries for {exp_id}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
