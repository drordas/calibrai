"""
Deterministic row-level assertions evaluator for CalibrAI experiments.
Runs directly over persisted `parsed_json` + `row_context` without re-running inference.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple


SUPPORTED_ASSERTION_TYPES = {
    "enum_check",
    "not_empty",
    "empty_when_equals",
    "max_length",
    "min_length",
    "verbatim_in_input",
}


def _get_nested(obj: Any, path: str) -> Any:
    if not path:
        return obj
    cur = obj
    for part in str(path).split("."):
        part = part.strip()
        if not part:
            continue
        if isinstance(cur, dict):
            if part in cur:
                cur = cur[part]
            else:
                # case-insensitive fallback
                found = False
                p_low = part.lower()
                for k, v in cur.items():
                    if str(k).strip().lower() == p_low:
                        cur = v
                        found = True
                        break
                if not found:
                    return None
        else:
            return None
    return cur


def _is_empty_value(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, list):
        return all(_is_empty_value(x) for x in val)
    if isinstance(val, str):
        return val.strip().lower() in ("", "blank", "none", "null", "n/a")
    return False


def _value_length(val: Any) -> int:
    if val is None:
        return 0
    if isinstance(val, list):
        return len([x for x in val if not _is_empty_value(x)])
    return len(str(val).strip())


def evaluate_single_assertion(
    rule: Dict[str, Any],
    parsed: Dict[str, Any],
    row_context: Dict[str, Any],
) -> Tuple[bool, Optional[str]]:
    rtype = str(rule.get("type") or "").strip().lower()
    field = str(rule.get("field") or "").strip()
    val = _get_nested(parsed, field)

    if rtype == "enum_check":
        allowed = [str(x).strip().lower() for x in (rule.get("allowed") or []) if str(x).strip()]
        if not allowed:
            return True, None
        got = "" if val is None else str(val).strip().lower()
        if got in allowed:
            return True, None
        return False, f"{field}='{val}' not in {allowed}"

    if rtype == "not_empty":
        if not _is_empty_value(val):
            return True, None
        return False, f"{field} is empty"

    if rtype == "empty_when_equals":
        when_field = str(rule.get("when_field") or "").strip()
        when_val = str(rule.get("when_value") or "").strip().lower()
        cond_actual = _get_nested(parsed, when_field)
        cond_str = "" if cond_actual is None else str(cond_actual).strip().lower()
        if cond_str == when_val:
            if _is_empty_value(val):
                return True, None
            return False, f"{field} must be empty when {when_field}='{when_val}'"
        return True, None

    if rtype == "max_length":
        try:
            limit = int(rule.get("value", 0))
        except (TypeError, ValueError):
            return True, None
        actual_len = _value_length(val)
        if actual_len <= limit:
            return True, None
        return False, f"{field} length {actual_len} > {limit}"

    if rtype == "min_length":
        try:
            limit = int(rule.get("value", 0))
        except (TypeError, ValueError):
            return True, None
        actual_len = _value_length(val)
        if actual_len >= limit:
            return True, None
        return False, f"{field} length {actual_len} < {limit}"

    if rtype == "verbatim_in_input":
        input_field = str(rule.get("input_field") or "").strip()
        if input_field:
            src_text = str(_get_nested(row_context, input_field) or "")
        else:
            src_text = " ".join(str(v) for v in (row_context or {}).values() if v is not None)
        src_low = src_text.lower()
        items = val if isinstance(val, list) else ([val] if not _is_empty_value(val) else [])
        for item in items:
            s = str(item).strip()
            if not s or _is_empty_value(s):
                continue
            if s.lower().strip(" \"'.,;") not in src_low:
                return False, f"{field} quote not found verbatim: '{s[:60]}'"
        return True, None

    return False, f"Unsupported assertion type '{rtype}'"


def evaluate_assertions_for_model(
    rows: List[Dict[str, Any]],
    rules: List[Dict[str, Any]],
) -> Dict[str, Any]:
    total_rows = len(rows)
    if total_rows == 0 or not rules:
        return {
            "total_rows": total_rows,
            "all_passed_rows": total_rows,
            "overall_pass_rate": 100.0 if total_rows else 0.0,
            "rules": [],
        }

    rule_stats: List[Dict[str, Any]] = [
        {
            "index": i,
            "type": r.get("type"),
            "field": r.get("field"),
            "label": r.get("label") or f"{r.get('type')}({r.get('field')})",
            "passed": 0,
            "failed": 0,
            "pass_rate": 0.0,
            "sample_failures": [],
        }
        for i, r in enumerate(rules)
    ]

    all_passed_rows = 0
    for idx, row in enumerate(rows):
        parsed = row.get("parsed_json") if isinstance(row.get("parsed_json"), dict) else {}
        ctx = row.get("row_context") if isinstance(row.get("row_context"), dict) else (
            row.get("input") if isinstance(row.get("input"), dict) else {}
        )
        sid = str(row.get("sample_id") or idx)
        row_ok = True
        for r_idx, rule in enumerate(rules):
            ok, reason = evaluate_single_assertion(rule, parsed, ctx)
            st = rule_stats[r_idx]
            if ok:
                st["passed"] += 1
            else:
                st["failed"] += 1
                row_ok = False
                if len(st["sample_failures"]) < 8:
                    st["sample_failures"].append({"sample_id": sid, "reason": reason})
        if row_ok:
            all_passed_rows += 1

    for st in rule_stats:
        denom = st["passed"] + st["failed"]
        st["pass_rate"] = round((st["passed"] / denom * 100.0) if denom else 0.0, 1)

    return {
        "total_rows": total_rows,
        "all_passed_rows": all_passed_rows,
        "overall_pass_rate": round((all_passed_rows / total_rows * 100.0) if total_rows else 0.0, 1),
        "rules": rule_stats,
    }
