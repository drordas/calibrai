#!/usr/bin/env python3
"""Reproduce paper tables (LaTeX booktabs & Markdown) from CalibrAI JSON exports.

Usage:
    python3 scripts/reproduce_paper.py --input docs/investigacion/results --output docs/investigacion/tables
    python3 scripts/reproduce_paper.py --input path/to/export.json --format latex
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List


def _fmt_num(val: Any, digits: int = 3) -> str:
    if isinstance(val, (int, float)):
        return f"{val:.{digits}f}"
    return "--"


def _fmt_pct(val: Any, digits: int = 1) -> str:
    if isinstance(val, (int, float)):
        return f"{val:.{digits}f}\\%"
    return "--"


def _latex_escape(text: str) -> str:
    return (
        text.replace("\\", "\\textbackslash{}")
        .replace("_", "\\_")
        .replace("%", "\\%")
        .replace("&", "\\&")
        .replace("#", "\\#")
    )


def _extract_rows(data: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Supports single-experiment export JSON, summary dicts, or /compare responses."""
    rows: List[Dict[str, Any]] = []
    summaries = data.get("summaries")
    if isinstance(summaries, dict):
        pairwise = data.get("pairwise_matrix") or []
        gt_ids = {
            mid
            for mid, s in summaries.items()
            if isinstance(s, dict) and s.get("is_human_baseline")
        }
        for mid, s in summaries.items():
            if not isinstance(s, dict) or s.get("is_human_baseline"):
                continue
            kappa = s.get("cohens_kappa")
            alpha = s.get("krippendorff_alpha")
            ci_lo, ci_hi, pval = None, None, None
            for pair in pairwise:
                if not isinstance(pair, dict):
                    continue
                a, b = pair.get("model_a"), pair.get("model_b")
                if (a == mid and b in gt_ids) or (b == mid and a in gt_ids):
                    if kappa is None:
                        kappa = pair.get("cohens_kappa")
                    if alpha is None:
                        alpha = pair.get("krippendorff_alpha")
                    ci_lo = pair.get("cohens_kappa_ci_low")
                    ci_hi = pair.get("cohens_kappa_ci_high")
                    pval = pair.get("symmetry_p_value") or pair.get("symmetry_test_p_value")
                    break
            rows.append(
                {
                    "model": s.get("model_name") or mid,
                    "model_id": mid,
                    "samples": s.get("total_samples", "--"),
                    "kappa": kappa,
                    "ci_low": ci_lo,
                    "ci_high": ci_hi,
                    "alpha": alpha,
                    "p_value": pval,
                    "verbatim": s.get("verbatim_faithfulness_rate"),
                    "json_validity": s.get("json_validity_rate"),
                    "latency_ms": s.get("mean_latency_ms"),
                    "cost_usd": s.get("total_cost_usd"),
                }
            )
    rows.sort(
        key=lambda r: (r["kappa"] if isinstance(r["kappa"], (int, float)) else -999.0),
        reverse=True,
    )
    return rows


def render_latex_table(title: str, label: str, rows: List[Dict[str, Any]]) -> str:
    lines = [
        "\\begin{table}[htbp]",
        "\\centering",
        f"\\caption{{{_latex_escape(title)}}}",
        f"\\label{{tab:{label}}}",
        "\\begin{tabular}{lccccccc}",
        "\\toprule",
        "Model & $n$ & $\\kappa$ & 95\\% CI & $\\alpha$ & Verbatim & JSON & Lat. (ms) \\\\",
        "\\midrule",
    ]
    for r in rows:
        ci = (
            f"[{_fmt_num(r['ci_low'], 3)}, {_fmt_num(r['ci_high'], 3)}]"
            if isinstance(r["ci_low"], (int, float)) and isinstance(r["ci_high"], (int, float))
            else "--"
        )
        lat = f"{r['latency_ms']:.0f}" if isinstance(r["latency_ms"], (int, float)) else "--"
        lines.append(
            f"{_latex_escape(str(r['model']))} & {r['samples']} & "
            f"{_fmt_num(r['kappa'], 3)} & {ci} & {_fmt_num(r['alpha'], 3)} & "
            f"{_fmt_pct(r['verbatim'])} & {_fmt_pct(r['json_validity'])} & {lat} \\\\"
        )
    lines.extend(["\\bottomrule", "\\end{tabular}", "\\end{table}", ""])
    return "\n".join(lines)


def render_markdown_table(title: str, rows: List[Dict[str, Any]]) -> str:
    lines = [
        f"### {title}",
        "",
        "| Model | n | κ | 95% CI | α | Verbatim (%) | JSON (%) | Lat. (ms) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in rows:
        ci = (
            f"[{_fmt_num(r['ci_low'], 3)}, {_fmt_num(r['ci_high'], 3)}]"
            if isinstance(r["ci_low"], (int, float)) and isinstance(r["ci_high"], (int, float))
            else "—"
        )
        lat = f"{r['latency_ms']:.0f}" if isinstance(r["latency_ms"], (int, float)) else "—"
        v_str = f"{r['verbatim']:.1f}%" if isinstance(r["verbatim"], (int, float)) else "—"
        j_str = f"{r['json_validity']:.1f}%" if isinstance(r["json_validity"], (int, float)) else "—"
        lines.append(
            f"| `{r['model']}` | {r['samples']} | {_fmt_num(r['kappa'], 3)} | "
            f"{ci} | {_fmt_num(r['alpha'], 3)} | {v_str} | {j_str} | {lat} |"
        )
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Regenera tablas LaTeX/Markdown del paper desde exports JSON de CalibrAI."
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Archivo JSON exportado o directorio con múltiples exports JSON.",
    )
    parser.add_argument(
        "--output",
        help="Directorio de salida opcional para guardar los .tex y .md generados.",
    )
    parser.add_argument(
        "--format",
        choices=("latex", "markdown", "both"),
        default="both",
        help="Formato de tabla a generar (default: both).",
    )
    args = parser.parse_args()

    in_path = Path(args.input)
    files = sorted(in_path.glob("*.json")) if in_path.is_dir() else [in_path]
    if not files:
        print(f"No se encontraron archivos JSON en: {in_path}")
        return 1

    out_dir = Path(args.output) if args.output else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)

    processed = 0
    for f in files:
        if "manifest" in f.name.lower():
            continue
        data = json.loads(f.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or "summaries" not in data:
            continue
        rows = _extract_rows(data)
        if not rows:
            continue
        exp_name = data.get("name") or f.stem
        slug = f.stem.lower().replace(" ", "_")

        if args.format in ("latex", "both"):
            tex = render_latex_table(f"CalibrAI Results — {exp_name}", slug, rows)
            if out_dir:
                (out_dir / f"{slug}.tex").write_text(tex, encoding="utf-8")
            else:
                print(tex)

        if args.format in ("markdown", "both"):
            md = render_markdown_table(exp_name, rows)
            if out_dir:
                (out_dir / f"{slug}.md").write_text(md, encoding="utf-8")
            else:
                print(md)
        processed += 1

    print(f"Procesados {processed} experimentos.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
