"""CalibrAI Command-Line Interface (CLI) for CI/CD and reproducible evaluations.

Usage examples:
    calibrai eval --config eval_config.json --api-url http://localhost:8001 --token "$CALIBRAI_TOKEN"
    calibrai manifest exp_0a6db3aa --output manifest.json
    calibrai cache-stats
    calibrai compare exp_1 exp_2 exp_3 --output compare.json
    calibrai validate --config eval_config.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional


def _load_config(path: Path) -> Dict[str, Any]:
    if not path.exists():
        raise FileNotFoundError(f"Archivo de configuración no encontrado: {path}")
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() in (".yaml", ".yml"):
        try:
            import yaml  # type: ignore
        except ImportError as exc:
            raise RuntimeError(
                "PyYAML no está instalado. Usa formato .json o instala pyyaml."
            ) from exc
        data = yaml.safe_load(text)
    else:
        data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("La configuración debe ser un objeto JSON/YAML.")
    return data


def _api_request(
    method: str,
    api_url: str,
    path: str,
    token: Optional[str],
    payload: Optional[Dict[str, Any]] = None,
) -> Any:
    url = f"{api_url.rstrip('/')}{path}"
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body_bytes = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body_bytes = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=body_bytes, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} en {path}: {detail}") from exc


def cmd_validate(args: argparse.Namespace) -> int:
    cfg = _load_config(Path(args.config))
    required = ["name", "dataset_id", "model_ids", "template"]
    missing = [k for k in required if not cfg.get(k)]
    if missing:
        print(f"ERROR: faltan campos obligatorios: {', '.join(missing)}", file=sys.stderr)
        return 1
    if not isinstance(cfg["model_ids"], list) or len(cfg["model_ids"]) == 0:
        print("ERROR: 'model_ids' debe ser una lista no vacía.", file=sys.stderr)
        return 1
    print(f"OK: configuración válida ('{cfg['name']}', {len(cfg['model_ids'])} modelos).")
    return 0


def cmd_eval(args: argparse.Namespace) -> int:
    cfg = _load_config(Path(args.config))
    result = _api_request("POST", args.api_url, "/api/experiments", args.token, cfg)
    if args.output:
        Path(args.output).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Experimento creado ({result.get('id')}) y guardado en {args.output}")
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def cmd_manifest(args: argparse.Namespace) -> int:
    result = _api_request("GET", args.api_url, f"/api/experiments/{args.experiment_id}/manifest", args.token)
    if args.output:
        Path(args.output).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Manifiesto guardado en {args.output}")
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def cmd_compare(args: argparse.Namespace) -> int:
    if len(args.experiment_ids) < 2:
        print("ERROR: indica al menos 2 IDs de experimento.", file=sys.stderr)
        return 1
    result = _api_request(
        "POST",
        args.api_url,
        "/api/experiments/compare",
        args.token,
        {"experiment_ids": args.experiment_ids},
    )
    if args.output:
        Path(args.output).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Comparación guardada en {args.output}")
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def cmd_cache_stats(args: argparse.Namespace) -> int:
    result = _api_request("GET", args.api_url, "/api/experiments/cache/stats", args.token)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="calibrai",
        description="CLI reproducible de CalibrAI para evaluación y auditoría psicométrica de LLMs.",
    )
    parser.add_argument(
        "--api-url",
        default=os.environ.get("CALIBRAI_API_URL", "http://localhost:8001"),
        help="URL base de la API de CalibrAI (default: $CALIBRAI_API_URL o http://localhost:8001).",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("CALIBRAI_TOKEN"),
        help="Token Bearer JWT (default: $CALIBRAI_TOKEN).",
    )

    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Valida un archivo de configuración JSON/YAML.")
    p_val.add_argument("--config", required=True, help="Ruta al archivo de configuración.")
    p_val.set_defaults(func=cmd_validate)

    p_eval = sub.add_parser("eval", help="Crea y lanza un experimento desde un archivo de configuración.")
    p_eval.add_argument("--config", required=True, help="Ruta al archivo JSON/YAML del experimento.")
    p_eval.add_argument("--output", help="Ruta opcional para guardar la respuesta JSON.")
    p_eval.set_defaults(func=cmd_eval)

    p_man = sub.add_parser("manifest", help="Descarga el manifiesto reproducible JSON de un experimento.")
    p_man.add_argument("experiment_id", help="ID del experimento.")
    p_man.add_argument("--output", help="Ruta opcional para guardar el manifiesto.")
    p_man.set_defaults(func=cmd_manifest)

    p_cmp = sub.add_parser("compare", help="Compara 2 o más experimentos del mismo dataset.")
    p_cmp.add_argument("experiment_ids", nargs="+", help="IDs de los experimentos a comparar.")
    p_cmp.add_argument("--output", help="Ruta opcional para guardar la comparación JSON.")
    p_cmp.set_defaults(func=cmd_compare)

    p_cache = sub.add_parser("cache-stats", help="Consulta estadísticas de la caché persistente de inferencias.")
    p_cache.set_defaults(func=cmd_cache_stats)

    return parser


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
