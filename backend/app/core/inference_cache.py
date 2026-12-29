"""
Content-addressed persistent LLM inference cache backed by PostgreSQL.
Keyed by SHA-256 of (model_id, system_prompt, prompt, sampling parameters, output_schema).
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Dict, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.app.db.models import InferenceCache
from backend.app.llm.base import LLMResponse


def build_cache_key(
    *,
    model_id: str,
    prompt: str,
    system_prompt: Optional[str] = "",
    temperature: Optional[float] = None,
    repeat_penalty: Optional[float] = None,
    think: Any = None,
    extra_options: Optional[Dict[str, Any]] = None,
    output_schema: Any = None,
) -> str:
    payload = {
        "model_id": str(model_id or "").strip(),
        "system_prompt": str(system_prompt or ""),
        "prompt": str(prompt or ""),
        "temperature": round(float(temperature), 6) if isinstance(temperature, (int, float)) else None,
        "repeat_penalty": round(float(repeat_penalty), 6) if isinstance(repeat_penalty, (int, float)) else None,
        "think": think,
        "extra_options": extra_options if isinstance(extra_options, dict) else {},
        "output_schema": output_schema if output_schema is not None else {},
    }
    canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def get_cached_llm_response(db: Session, cache_key: str) -> Optional[LLMResponse]:
    try:
        row = db.query(InferenceCache).filter(InferenceCache.cache_key == cache_key).first()
        if not row:
            return None
        row.hit_count = int(row.hit_count or 0) + 1
        db.commit()
        return LLMResponse(
            model_id=row.model_id,
            provider=row.provider,
            raw_response=row.raw_response or "",
            parsed_json=dict(row.parsed_json or {}) if isinstance(row.parsed_json, dict) else {},
            is_valid_json=bool(row.is_valid_json),
            latency_ms=float(row.latency_ms or 0.0),
            prompt_tokens=int(row.prompt_tokens or 0),
            completion_tokens=int(row.completion_tokens or 0),
            estimated_cost_usd=float(row.estimated_cost_usd or 0.0),
            success=True,
            error_message=None,
        )
    except Exception:
        db.rollback()
        return None


def store_cached_llm_response(db: Session, cache_key: str, response: LLMResponse) -> None:
    if not response.success:
        return
    try:
        existing = db.query(InferenceCache).filter(InferenceCache.cache_key == cache_key).first()
        if existing:
            return
        entry = InferenceCache(
            cache_key=cache_key,
            model_id=response.model_id,
            provider=response.provider or "unknown",
            raw_response=response.raw_response or "",
            parsed_json=response.parsed_json if isinstance(response.parsed_json, dict) else {},
            is_valid_json=bool(response.is_valid_json),
            prompt_tokens=int(response.prompt_tokens or 0),
            completion_tokens=int(response.completion_tokens or 0),
            estimated_cost_usd=float(response.estimated_cost_usd or 0.0),
            latency_ms=float(response.latency_ms or 0.0),
            hit_count=0,
        )
        db.add(entry)
        db.commit()
    except Exception:
        db.rollback()


def get_cache_stats(db: Session) -> Dict[str, Any]:
    total_entries = int(db.query(func.count(InferenceCache.cache_key)).scalar() or 0)
    total_hits = int(db.query(func.coalesce(func.sum(InferenceCache.hit_count), 0)).scalar() or 0)
    models_cached = int(db.query(func.count(func.distinct(InferenceCache.model_id))).scalar() or 0)
    return {
        "entries": total_entries,
        "total_hits": total_hits,
        "models_cached": models_cached,
    }


def clear_cache(db: Session, model_id: Optional[str] = None) -> int:
    q = db.query(InferenceCache)
    if model_id:
        q = q.filter(InferenceCache.model_id == model_id)
    deleted = q.delete(synchronize_session=False)
    db.commit()
    return int(deleted or 0)
