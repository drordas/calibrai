import type { ModelBenchmarkSummary, PairwiseComparison } from "../types";

function escapeLatex(value: string): string {
  return value
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function formatPValue(p: number | null | undefined): string {
  if (p == null) return "—";
  if (p < 0.001) return "$<0.001$";
  return `$${p.toFixed(4)}$`;
}

export function buildLeaderboardLatexTable(
  summaries: Record<string, ModelBenchmarkSummary>,
  pairwiseList: PairwiseComparison[],
  experimentName?: string
): string {
  const models = Object.values(summaries)
    .filter((s) => !s.is_human_baseline)
    .sort((a, b) => {
      const pairA = pairwiseList.find(
        (p) => p.is_vs_human && (p.model_a === a.model_id || p.model_b === a.model_id)
      );
      const pairB = pairwiseList.find(
        (p) => p.is_vs_human && (p.model_a === b.model_id || p.model_b === b.model_id)
      );
      if (pairA && pairB) return pairB.cohens_kappa - pairA.cohens_kappa;
      return (b.json_validity_rate ?? 0) - (a.json_validity_rate ?? 0);
    });

  const caption = escapeLatex(
    experimentName
      ? `Benchmark results for experiment "${experimentName}" exported from CalibrAI.`
      : "LLM benchmark evaluation results exported from CalibrAI."
  );

  const lines: string[] = [
    "% Requires \\usepackage{booktabs}",
    "\\begin{table}[htbp]",
    "\\centering",
    `\\caption{${caption}}`,
    "\\label{tab:calibrai_results}",
    "\\resizebox{\\textwidth}{!}{%",
    "\\begin{tabular}{lccccccc}",
    "\\toprule",
    "Model & $\\kappa$ (vs. Human) & 95\\% CI & $\\alpha$ & $P_o$ (\\%) & Sym. $p$ & JSON (\\%) & Lat. (ms) \\\\",
    "\\midrule",
  ];

  for (const m of models) {
    const humanPairs = pairwiseList.filter(
      (p) => p.is_vs_human && (p.model_a === m.model_id || p.model_b === m.model_id)
    );
    const bestPair = humanPairs.sort((x, y) => y.cohens_kappa - x.cohens_kappa)[0];
    const modelLabel = escapeLatex(m.model_id);
    const kappaStr = bestPair ? bestPair.cohens_kappa.toFixed(4) : "—";
    const ciStr =
      bestPair &&
      bestPair.cohens_kappa_ci_low != null &&
      bestPair.cohens_kappa_ci_high != null
        ? `[${bestPair.cohens_kappa_ci_low.toFixed(3)}, ${bestPair.cohens_kappa_ci_high.toFixed(3)}]`
        : "—";
    const alphaStr =
      bestPair && bestPair.krippendorff_alpha != null
        ? bestPair.krippendorff_alpha.toFixed(4)
        : "—";
    const poStr = bestPair ? bestPair.raw_agreement_rate.toFixed(1) : "—";
    const symStr = bestPair ? formatPValue(bestPair.symmetry_p_value) : "—";
    const jsonStr =
      m.json_validity_rate != null ? m.json_validity_rate.toFixed(1) : "—";
    const latStr =
      m.mean_latency_ms != null ? Math.round(m.mean_latency_ms).toString() : "—";

    lines.push(
      `\\texttt{${modelLabel}} & ${kappaStr} & ${ciStr} & ${alphaStr} & ${poStr} & ${symStr} & ${jsonStr} & ${latStr} \\\\`
    );
  }

  lines.push("\\bottomrule", "\\end{tabular}%", "}", "\\end{table}", "");
  return lines.join("\n");
}
