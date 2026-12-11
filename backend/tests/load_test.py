"""Reproducible async load & stress test suite for CalibrAI backend."""

import argparse
import asyncio
import json
import math
import time
import uuid
from collections import Counter
from typing import Any, Callable, Coroutine, Dict, List, Optional

import httpx


def _percentile(sorted_vals: List[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    idx = (len(sorted_vals) - 1) * (pct / 100.0)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] * (hi - idx) + sorted_vals[hi] * (idx - lo)


async def _run_scenario(
    name: str,
    total_requests: int,
    concurrency: int,
    make_request: Callable[[int], Coroutine[Any, Any, httpx.Response]],
) -> Dict[str, Any]:
    sem = asyncio.Semaphore(concurrency)
    latencies_ms: List[float] = []
    statuses: Counter = Counter()
    errors: List[str] = []

    async def _worker(idx: int):
        async with sem:
            t0 = time.perf_counter()
            try:
                resp = await make_request(idx)
                elapsed = (time.perf_counter() - t0) * 1000.0
                latencies_ms.append(elapsed)
                statuses[str(resp.status_code)] += 1
            except Exception as exc:
                elapsed = (time.perf_counter() - t0) * 1000.0
                latencies_ms.append(elapsed)
                statuses["ERR"] += 1
                if len(errors) < 5:
                    errors.append(f"{type(exc).__name__}: {exc}")

    wall_start = time.perf_counter()
    await asyncio.gather(*(_worker(i) for i in range(total_requests)))
    wall_elapsed = max(time.perf_counter() - wall_start, 1e-6)

    latencies_ms.sort()
    ok_count = sum(v for k, v in statuses.items() if k.startswith("2"))
    rps = total_requests / wall_elapsed

    return {
        "scenario": name,
        "requests": total_requests,
        "concurrency": concurrency,
        "duration_s": round(wall_elapsed, 3),
        "rps": round(rps, 1),
        "ok_rate_pct": round((ok_count / total_requests) * 100.0, 2),
        "statuses": dict(statuses),
        "min_ms": round(latencies_ms[0], 1) if latencies_ms else 0.0,
        "p50_ms": round(_percentile(latencies_ms, 50), 1),
        "p95_ms": round(_percentile(latencies_ms, 95), 1),
        "p99_ms": round(_percentile(latencies_ms, 99), 1),
        "max_ms": round(latencies_ms[-1], 1) if latencies_ms else 0.0,
        "sample_errors": errors,
    }


async def main_async(base_url: str, concurrency: int, total_requests: int) -> int:
    limits = httpx.Limits(
        max_connections=max(concurrency * 2, 100),
        max_keepalive_connections=max(concurrency, 50),
    )
    timeout = httpx.Timeout(30.0, connect=10.0)

    username = f"loadtest_{uuid.uuid4().hex[:8]}"
    password = "LoadTestPassword123!"
    token: Optional[str] = None

    async with httpx.AsyncClient(base_url=base_url, limits=limits, timeout=timeout) as client:
        # 1. Create temporary user
        reg_resp = await client.post(
            "/api/auth/register",
            json={
                "username": username,
                "password": password,
                "full_name": "Load Test Runner",
                "language": "es",
            },
        )
        if reg_resp.status_code != 200:
            print(f"[FATAL] Could not register load-test user: {reg_resp.status_code} {reg_resp.text}")
            return 1
        token = reg_resp.json()["access_token"]
        auth_headers = {"Authorization": f"Bearer {token}"}

        try:
            # Find a dataset to test DuckDB row pagination
            ds_resp = await client.get("/api/datasets", headers=auth_headers)
            dataset_id: Optional[str] = None
            if ds_resp.status_code == 200 and ds_resp.json():
                dataset_id = ds_resp.json()[0]["id"]

            scenarios: List[Dict[str, Any]] = []

            scenarios.append(
                await _run_scenario(
                    "GET /api/health",
                    total_requests,
                    concurrency,
                    lambda _: client.get("/api/health"),
                )
            )
            scenarios.append(
                await _run_scenario(
                    "GET /api/auth/me",
                    total_requests,
                    concurrency,
                    lambda _: client.get("/api/auth/me", headers=auth_headers),
                )
            )
            scenarios.append(
                await _run_scenario(
                    "GET /api/datasets",
                    total_requests,
                    concurrency,
                    lambda _: client.get("/api/datasets", headers=auth_headers),
                )
            )
            if dataset_id:
                scenarios.append(
                    await _run_scenario(
                        f"GET /api/datasets/{dataset_id}/rows",
                        total_requests,
                        concurrency,
                        lambda _: client.get(
                            f"/api/datasets/{dataset_id}/rows?offset=0&limit=50",
                            headers=auth_headers,
                        ),
                    )
                )
            scenarios.append(
                await _run_scenario(
                    "GET /api/experiments",
                    total_requests,
                    concurrency,
                    lambda _: client.get("/api/experiments", headers=auth_headers),
                )
            )
            scenarios.append(
                await _run_scenario(
                    "POST /api/prompts/validate",
                    total_requests,
                    concurrency,
                    lambda _: client.post(
                        "/api/prompts/validate",
                        headers=auth_headers,
                        json={
                            "dataset_id": dataset_id or "sample_demo",
                            "template": "Analyze {{text}} and return JSON.",
                            "system_prompt": "You are a helpful assistant.",
                            "allowed_columns": ["text"],
                        },
                    ),
                )
            )
            scenarios.append(
                await _run_scenario(
                    "GET /api/models",
                    max(50, total_requests // 4),
                    min(concurrency, 25),
                    lambda _: client.get("/api/models", headers=auth_headers),
                )
            )

            # High-concurrency burst test on mixed endpoints
            burst_c = max(concurrency * 2, 100)
            burst_n = max(total_requests * 2, 400)

            async def _mixed(idx: int) -> httpx.Response:
                mod = idx % 4
                if mod == 0:
                    return await client.get("/api/auth/me", headers=auth_headers)
                if mod == 1:
                    return await client.get("/api/datasets", headers=auth_headers)
                if mod == 2:
                    return await client.get("/api/experiments", headers=auth_headers)
                return await client.post(
                    "/api/prompts/validate",
                    headers=auth_headers,
                    json={
                        "dataset_id": dataset_id or "sample_demo",
                        "template": "Classify {{text}}",
                        "system_prompt": "",
                        "allowed_columns": ["text"],
                    },
                )

            scenarios.append(
                await _run_scenario(
                    f"MIXED BURST (c={burst_c})",
                    burst_n,
                    burst_c,
                    _mixed,
                )
            )

            print(json.dumps({"base_url": base_url, "results": scenarios}, indent=2))

            has_failures = any(
                s["ok_rate_pct"] < 100.0 for s in scenarios
            )
            return 1 if has_failures else 0
        finally:
            if token:
                await client.post(
                    "/api/auth/profile/delete",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"password": password},
                )


def main() -> int:
    parser = argparse.ArgumentParser(description="CalibrAI backend load test")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--concurrency", type=int, default=50)
    parser.add_argument("--requests", type=int, default=200)
    args = parser.parse_args()
    return asyncio.run(main_async(args.base_url, args.concurrency, args.requests))


if __name__ == "__main__":
    raise SystemExit(main())
