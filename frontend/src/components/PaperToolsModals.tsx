import React, { useState, useMemo, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  compareExperimentsApi,
  computeSelfConsistencyApi,
  runExperimentAssertions,
  type AssertionRulePayload,
  type AssertionsResponse,
  type CompareExperimentsResponse,
  type SelfConsistencyResponse,
} from "../services/api";
import type { ExperimentSummary } from "../types";
import { GitCompare, ShieldCheck, Plus, Trash2, Loader2, Activity } from "lucide-react";

interface CompareExperimentsModalProps {
  open: boolean;
  onClose: () => void;
  experiments: ExperimentSummary[];
  initialDatasetId?: string | null;
  initialFamilyId?: string | null;
}

function fmtNum(v: number | null | undefined, digits = 3): string {
  return v == null ? "—" : v.toFixed(digits);
}

function fmtDelta(v: number | null | undefined, digits = 3, suffix = ""): string {
  if (v == null) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(digits)}${suffix}`;
}

function formatExpOption(e: ExperimentSummary, displayPos?: number): string {
  const v = displayPos != null ? `v${displayPos}` : `v${e.version_number || 1}`;
  const modelCount = (e.model_ids || []).filter((m) => !m.startsWith("human_expert")).length;
  const dateStr = e.completed_at || e.created_at
    ? new Date(e.completed_at || e.created_at!).toLocaleDateString("es-ES", {
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
      })
    : "";
  const shortId = e.id.slice(0, 12);
  return `${e.name || e.id} · ${v} · ${modelCount} mod. · ${dateStr} · ${shortId}`;
}

export const CompareExperimentsModal: React.FC<CompareExperimentsModalProps> = ({
  open,
  onClose,
  experiments,
  initialDatasetId,
  initialFamilyId,
}) => {
  const completedExps = useMemo(
    () => experiments.filter((e) => e.status === "completed"),
    [experiments]
  );

  // Group completed experiments by dataset_id so comparisons stay statistically valid
  const datasetOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const e of completedExps) {
      const existing = map.get(e.dataset_id);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(e.dataset_id, {
          id: e.dataset_id,
          name: e.dataset_name || e.dataset_id,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [completedExps]);

  const [selectedDatasetId, setSelectedDatasetId] = useState<string>("");
  const activeDatasetId = selectedDatasetId || datasetOptions[0]?.id || "";

  const datasetExps = useMemo(
    () =>
      completedExps
        .filter((e) => e.dataset_id === activeDatasetId)
        .sort((a, b) => {
          const famA = a.parent_experiment_id || a.id;
          const famB = b.parent_experiment_id || b.id;
          if (famA !== famB) return (a.name || "").localeCompare(b.name || "");
          return (a.version_number || 1) - (b.version_number || 1);
        }),
    [completedExps, activeDatasetId]
  );

  // Families with >= 2 completed versions in the active dataset
  const multiVersionFamilies = useMemo(() => {
    const famMap = new Map<string, ExperimentSummary[]>();
    for (const e of datasetExps) {
      const fid = e.parent_experiment_id || e.id;
      const list = famMap.get(fid) || [];
      list.push(e);
      famMap.set(fid, list);
    }
    return Array.from(famMap.entries())
      .filter(([, list]) => list.length >= 2)
      .map(([fid, list]) => ({
        familyId: fid,
        label: list[0]?.name || fid,
        versions: list.sort((a, b) => (a.version_number || 1) - (b.version_number || 1)),
      }));
  }, [datasetExps]);

  const [tab, setTab] = useState<"ab" | "stability">("ab");
  const [compareScope, setCompareScope] = useState<"dataset" | "versions">("dataset");
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>("");
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [matrixMetric, setMatrixMetric] = useState<string>("kappa");
  const [resultView, setResultView] = useState<"metrics" | "pillars" | "global_matrix">("metrics");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareResult, setCompareResult] = useState<CompareExperimentsResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCompareResult(null);
    setStabilityResult(null);
    if (initialDatasetId) {
      setSelectedDatasetId(initialDatasetId);
    }
    if (initialFamilyId) {
      setCompareScope("versions");
      setSelectedFamilyId(initialFamilyId);
      const famRuns = completedExps
        .filter((e) => (e.parent_experiment_id || e.id) === initialFamilyId)
        .sort((a, b) => (a.version_number || 1) - (b.version_number || 1));
      setSelectedCompareIds(famRuns.map((e) => e.id));
      setSelectedRunIds(famRuns.map((e) => e.id));
    } else {
      setCompareScope("dataset");
      setSelectedFamilyId("");
      setSelectedCompareIds([]);
    }
    // Intentionally exclude completedExps so background polling never clears compare/stability results
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialDatasetId, initialFamilyId]);

  const activeFamilyId = selectedFamilyId || multiVersionFamilies[0]?.familyId || "";
  const candidateExps = useMemo(() => {
    if (compareScope === "versions") {
      const fam = multiVersionFamilies.find((f) => f.familyId === activeFamilyId);
      return fam ? fam.versions : [];
    }
    return datasetExps;
  }, [compareScope, multiVersionFamilies, activeFamilyId, datasetExps]);

  // Self-consistency state
  const [selectedRunIds, setSelectedRunIds] = useState<string[]>([]);
  const [targetModel, setTargetModel] = useState<string>("");
  const [labelField, setLabelField] = useState<string>("");
  const [stabilityResult, setStabilityResult] = useState<SelfConsistencyResponse | null>(null);

  const availableModelsInSelectedRuns = useMemo(() => {
    const sets = selectedRunIds
      .map((id) => datasetExps.find((e) => e.id === id))
      .filter(Boolean)
      .map((e) => new Set(e!.model_ids || []));
    if (sets.length === 0) return [];
    const first = Array.from(sets[0]);
    return first.filter((m) => !m.startsWith("human_expert") && sets.every((s) => s.has(m)));
  }, [selectedRunIds, datasetExps]);

  const handleDatasetChange = (dsId: string) => {
    setSelectedDatasetId(dsId);
    setSelectedFamilyId("");
    setSelectedCompareIds([]);
    setSelectedRunIds([]);
    setCompareResult(null);
    setStabilityResult(null);
    setError(null);
  };

  const handleToggleCompare = (id: string) => {
    setSelectedCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCompare = async () => {
    if (selectedCompareIds.length < 2) {
      setError("Selecciona al menos 2 experimentos o subexperimentos completados del mismo dataset.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await compareExperimentsApi(selectedCompareIds);
      setCompareResult(res);
    } catch (err: any) {
      setError(err?.message || "No se pudo comparar.");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleRun = (id: string) => {
    setSelectedRunIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleStability = async () => {
    const chosenModel = targetModel || availableModelsInSelectedRuns[0] || "";
    if (selectedRunIds.length < 2 || !chosenModel) {
      setError("Selecciona al menos 2 ejecuciones del mismo dataset y un modelo común.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await computeSelfConsistencyApi(selectedRunIds, chosenModel, labelField);
      setStabilityResult(res);
    } catch (err: any) {
      setError(err?.message || "No se pudo calcular la estabilidad.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto bg-background border border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-serif">
            <GitCompare className="w-4 h-4 text-primary" />
            <span>Comparar Experimentos & Estabilidad Intra-Modelo</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Compara dos experimentos o versiones completadas del <strong>mismo dataset</strong>, o mide la consistencia de un mismo modelo en varias ejecuciones.
          </DialogDescription>
        </DialogHeader>

        {/* Dataset selector (always first so comparisons share the same benchmark) */}
        <div className="space-y-1">
          <Label className="text-xs font-semibold">1. Dataset (solo se comparan ejecuciones completadas del mismo dataset)</Label>
          <select
            value={activeDatasetId}
            onChange={(e) => handleDatasetChange(e.target.value)}
            className="w-full h-9 text-xs rounded-sm border border-border bg-card px-2 font-mono"
          >
            {datasetOptions.length === 0 ? (
              <option value="">No hay experimentos completados aún</option>
            ) : (
              datasetOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.count} {d.count === 1 ? "ejecución completada" : "ejecuciones completadas"})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="inline-flex rounded-sm border border-border overflow-hidden w-fit">
          <button
            type="button"
            onClick={() => { setTab("ab"); setError(null); }}
            className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
              tab === "ab" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted/60"
            }`}
          >
            Comparación A/B
          </button>
          <button
            type="button"
            onClick={() => { setTab("stability"); setError(null); }}
            className={`px-3 py-1.5 text-xs font-medium border-l border-border cursor-pointer ${
              tab === "stability" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted/60"
            }`}
          >
            Estabilidad (k ejecuciones)
          </button>
        </div>

        {error && (
          <div className="rounded-sm border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {tab === "ab" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-muted-foreground">Alcance:</span>
              <div className="inline-flex rounded-sm border border-border overflow-hidden">
                <button
                  type="button"
                  onClick={() => { setCompareScope("dataset"); setSelectedCompareIds([]); }}
                  className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                    compareScope === "dataset" ? "bg-muted text-foreground font-semibold" : "bg-card text-muted-foreground hover:bg-muted/40"
                  }`}
                >
                  Experimentos del mismo dataset ({datasetExps.length})
                </button>
                <button
                  type="button"
                  disabled={multiVersionFamilies.length === 0}
                  onClick={() => { setCompareScope("versions"); setSelectedCompareIds([]); }}
                  className={`px-2.5 py-1 text-[11px] font-medium border-l border-border cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    compareScope === "versions" ? "bg-muted text-foreground font-semibold" : "bg-card text-muted-foreground hover:bg-muted/40"
                  }`}
                  title={multiVersionFamilies.length === 0 ? "Crea una nueva versión de un experimento en el dashboard para comparar versiones." : undefined}
                >
                  Versiones de un experimento ({multiVersionFamilies.length})
                </button>
              </div>
            </div>

            {compareScope === "versions" && multiVersionFamilies.length > 0 && (
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Experimento con versiones</Label>
                <select
                  value={activeFamilyId}
                  onChange={(e) => { setSelectedFamilyId(e.target.value); setSelectedCompareIds([]); }}
                  className="w-full h-9 text-xs rounded-sm border border-border bg-card px-2 font-mono"
                >
                  {multiVersionFamilies.map((f) => (
                    <option key={f.familyId} value={f.familyId}>
                      {f.label} ({f.versions.length} versiones completadas)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">
                  Selecciona ≥ 2 ejecuciones a comparar ({selectedCompareIds.length} seleccionadas)
                </Label>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedCompareIds(
                      selectedCompareIds.length === candidateExps.length
                        ? []
                        : candidateExps.map((e) => e.id)
                    )
                  }
                  className="text-[11px] font-mono text-primary hover:underline cursor-pointer"
                >
                  {selectedCompareIds.length === candidateExps.length
                    ? "Limpiar selección"
                    : "Seleccionar todos"}
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto border border-border rounded-sm p-2 space-y-1 bg-card/40">
                {candidateExps.map((e, idx) => (
                  <label key={e.id} className="flex items-center gap-2 text-xs font-mono cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      checked={selectedCompareIds.includes(e.id)}
                      onChange={() => handleToggleCompare(e.id)}
                    />
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-[9px] font-bold shrink-0">
                      {idx + 1}
                    </span>
                    <span className="truncate">{formatExpOption(e, idx + 1)}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <Button size="sm" onClick={handleCompare} disabled={loading} className="gap-1.5 rounded-sm">
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Comparar ({selectedCompareIds.length})</span>
              </Button>
            </div>

            {compareResult && (
              <div className="border-t-2 border-primary/60 pt-3 space-y-3">
                <div className="inline-flex rounded-sm border border-border overflow-hidden text-xs">
                  {(
                    [
                      ["metrics", "Métricas"],
                      ["pillars", "Pilares (I–IV)"],
                      ["global_matrix", "Matriz global"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setResultView(k)}
                      className={`px-3 py-1 font-medium cursor-pointer border-r last:border-r-0 border-border ${
                        resultView === k
                          ? "bg-primary text-primary-foreground"
                          : "bg-card text-muted-foreground hover:bg-muted/60"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {compareResult && resultView === "pillars" && compareResult.pillars_comparison && compareResult.pillars_comparison.length > 0 && (() => {
              const entries = compareResult.pillars_comparison!;
              const pillarRows: { label: string; key: keyof typeof entries[number]; digits: number; unit: string }[] = [
                { label: "Pilar I · Fidelidad Verbatim", key: "pillar_1_verbatim", digits: 1, unit: "%" },
                { label: "Pilar I · Consistencia Reglas", key: "pillar_1_consistency", digits: 1, unit: "%" },
                { label: "Pilar I · Disyunción (Pos∩Neg=∅)", key: "pillar_1_disjointness", digits: 1, unit: "%" },
                { label: "Pilar II · κ (Cohen vs. Humano)", key: "pillar_2_kappa", digits: 4, unit: "" },
                { label: "Pilar II · α (Krippendorff)", key: "pillar_2_alpha", digits: 4, unit: "" },
                { label: "Pilar II · Po observado", key: "pillar_2_po", digits: 1, unit: "%" },
                { label: "Pilar II · HBR (Ratio Humano)", key: "pillar_2_hbr", digits: 3, unit: "" },
                { label: "Pilar III · ICC(2,1) recuento", key: "pillar_3_icc", digits: 3, unit: "" },
                { label: "Pilar IV · Spearman ρ (estrellas)", key: "pillar_4_spearman", digits: 3, unit: "" },
              ];
              return (
                <div className="overflow-x-auto border border-border rounded-sm">
                  <table className="w-full text-xs font-mono">
                    <thead className="bg-muted/40 border-b border-border text-[10px] uppercase">
                      <tr>
                        <th className="text-left p-2">Pilar / Métrica</th>
                        {entries.map((en) => (
                          <th key={en.key} className="text-right p-2 whitespace-nowrap">
                            {en.display_label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {pillarRows.map((pr) => {
                        const vals = entries.map((en) => {
                          const v = en[pr.key];
                          return typeof v === "number" ? v : null;
                        });
                        const maxVal = vals.reduce<number | null>(
                          (acc, v) => (v !== null && (acc === null || v > acc) ? v : acc),
                          null
                        );
                        return (
                          <tr key={pr.key} className="border-b border-border/50 last:border-0">
                            <td className="p-2 font-sans text-foreground">{pr.label}</td>
                            {entries.map((en, i) => {
                              const v = vals[i];
                              const isBest = v !== null && maxVal !== null && Math.abs(v - maxVal) < 1e-9;
                              return (
                                <td
                                  key={en.key}
                                  className={`p-2 text-right ${isBest ? "text-primary font-bold bg-primary/5" : ""}`}
                                >
                                  {v === null ? "—" : `${v.toFixed(pr.digits)}${pr.unit}`}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()}

            {compareResult && resultView === "global_matrix" && compareResult.global_matrix && (() => {
              const { participants, cells } = compareResult.global_matrix!;
              const lookup = (a: string, b: string) =>
                cells.find((c) => (c.a_key === a && c.b_key === b) || (c.a_key === b && c.b_key === a));
              return (
                <div className="space-y-2">
                  <div className="overflow-x-auto border border-border rounded-sm">
                    <table className="w-full text-xs font-mono">
                      <thead className="bg-muted/40 border-b border-border text-[10px]">
                        <tr>
                          <th className="text-left p-2">Anotador / Modelo</th>
                          {participants.map((p) => (
                            <th key={p.key} className="text-center p-2 whitespace-nowrap">
                              {p.is_human ? `★ ${p.label}` : p.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {participants.map((pa, i) => (
                          <tr key={pa.key} className="border-b border-border/50 last:border-0">
                            <td className="p-2 font-semibold whitespace-nowrap">
                              {pa.is_human ? `★ ${pa.label}` : pa.label}
                            </td>
                            {participants.map((pb, j) => {
                              if (i === j) {
                                return (
                                  <td key={pb.key} className="p-2 text-center bg-muted/30 text-muted-foreground">
                                    1.000
                                  </td>
                                );
                              }
                              const c = lookup(pa.key, pb.key);
                              if (!c) {
                                return (
                                  <td key={pb.key} className="p-2 text-center text-muted-foreground">
                                    —
                                  </td>
                                );
                              }
                              const tint =
                                c.kappa >= 0.8
                                  ? "bg-primary/15 text-primary font-bold"
                                  : c.kappa >= 0.6
                                  ? "bg-primary/5 text-foreground font-semibold"
                                  : "";
                              const title = `κ=${c.kappa.toFixed(4)} | IC95%=[${c.ci_low ?? "—"}, ${c.ci_high ?? "—"}] | Po=${c.po.toFixed(1)}% | n=${c.n_common}${c.symmetry_test ? ` | ${c.symmetry_test} p=${c.symmetry_p}` : ""}`;
                              return (
                                <td key={pb.key} title={title} className={`p-2 text-center cursor-help ${tint}`}>
                                  <div>{c.kappa.toFixed(3)}</div>
                                  {c.ci_low != null && c.ci_high != null && (
                                    <div className="text-[9px] text-muted-foreground font-normal">
                                      [{c.ci_low.toFixed(2)}, {c.ci_high.toFixed(2)}]
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Acuerdo κ de Cohen alineando muestras por <code className="font-mono">id</code> (★ = experto humano). Pasa el cursor sobre cualquier celda para ver Po y el p-valor de McNemar/Bowker.
                  </p>
                </div>
              );
            })()}

            {compareResult && resultView === "metrics" && compareResult.experiments && compareResult.matrix && compareResult.available_metrics && compareResult.available_metrics.length > 0 && (() => {
              const metrics = compareResult.available_metrics!;
              const activeMeta = metrics.find((m) => m.id === matrixMetric) || metrics[0];
              const metricId = activeMeta.id;
              // Compute global best value across ALL rows & columns (respecting higher_is_better)
              let globalBest: number | null = null;
              for (const row of compareResult.matrix!) {
                for (const ex of compareResult.experiments!) {
                  const v = row.runs[ex.id]?.[metricId];
                  if (v == null) continue;
                  if (
                    globalBest === null ||
                    (activeMeta.higher_is_better ? v > globalBest : v < globalBest)
                  ) {
                    globalBest = v;
                  }
                }
              }
              return (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-1">
                    {metrics.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        title={m.description || m.label}
                        onClick={() => setMatrixMetric(m.id)}
                        className={`px-2.5 py-1 text-[11px] font-mono rounded-sm border cursor-pointer transition-colors ${
                          metricId === m.id
                            ? "bg-primary text-primary-foreground border-primary font-semibold"
                            : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/50"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="overflow-x-auto border border-border rounded-sm">
                    <table className="w-full text-xs font-mono">
                      <thead className="bg-muted/40 border-b border-border text-[10px] uppercase">
                        <tr>
                          <th className="text-left p-2">Modelo</th>
                          {compareResult.experiments!.map((ex, i) => (
                            <th key={ex.id} className="text-right p-2 whitespace-nowrap">
                              #{i + 1} · {ex.name || ex.id}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {compareResult.matrix!.map((row) => (
                          <tr key={row.model_id} className="border-b border-border/50 last:border-0">
                            <td className="p-2">{row.model_id}</td>
                            {compareResult.experiments!.map((ex) => {
                              const raw = row.runs[ex.id]?.[metricId] ?? null;
                              const fmt =
                                row.formatted?.[ex.id]?.[metricId] ??
                                (raw == null ? "—" : `${raw.toFixed(activeMeta.digits ?? 2)}${activeMeta.unit}`);
                              const isBest =
                                raw != null && globalBest !== null && Math.abs(raw - globalBest) < 1e-9;
                              return (
                                <td
                                  key={ex.id}
                                  className={`p-2 text-right ${
                                    isBest ? "text-primary font-bold bg-primary/5" : ""
                                  }`}
                                >
                                  {fmt}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {activeMeta.description && (
                    <p className="text-[11px] text-muted-foreground">
                      <strong className="text-foreground">{activeMeta.label}:</strong> {activeMeta.description}{" "}
                      ({activeMeta.higher_is_better ? "mayor es mejor" : "menor es mejor"}).
                    </p>
                  )}
                </div>
              );
            })()}

            {compareResult && resultView === "metrics" && compareResult.experiments && compareResult.experiments.length === 2 && (
              <div className="overflow-x-auto border border-border rounded-sm">
                <table className="w-full text-xs font-mono">
                  <thead className="bg-muted/40 border-b border-border text-[10px] uppercase">
                    <tr>
                      <th className="text-left p-2">Modelo</th>
                      <th className="text-right p-2">κ A</th>
                      <th className="text-right p-2">κ B</th>
                      <th className="text-right p-2">Δκ</th>
                      <th className="text-right p-2">ΔPo (%)</th>
                      <th className="text-right p-2">ΔJSON (%)</th>
                      <th className="text-right p-2">ΔLat (ms)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareResult.models.map((row) => {
                      const dClass =
                        row.delta_kappa == null
                          ? "text-muted-foreground"
                          : row.delta_kappa > 0
                          ? "text-emerald-700 dark:text-emerald-400 font-bold"
                          : row.delta_kappa < 0
                          ? "text-destructive font-bold"
                          : "text-muted-foreground";
                      return (
                        <tr key={row.model_id} className="border-b border-border/50 last:border-0">
                          <td className="p-2">{row.model_id}</td>
                          <td className="p-2 text-right">{fmtNum(row.kappa_a, 4)}</td>
                          <td className="p-2 text-right">{fmtNum(row.kappa_b, 4)}</td>
                          <td className={`p-2 text-right ${dClass}`}>{fmtDelta(row.delta_kappa, 4)}</td>
                          <td className="p-2 text-right">{fmtDelta(row.delta_po, 1, "%")}</td>
                          <td className="p-2 text-right">{fmtDelta(row.delta_json_validity, 1, "%")}</td>
                          <td className="p-2 text-right">{fmtDelta(row.delta_latency_ms, 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === "stability" && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Selecciona ≥ 2 ejecuciones repetidas del dataset actual</Label>
              <div className="max-h-40 overflow-y-auto border border-border rounded-sm p-2 space-y-1 bg-card/40">
                {datasetExps.map((e) => (
                  <label key={e.id} className="flex items-center gap-2 text-xs font-mono cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      checked={selectedRunIds.includes(e.id)}
                      onChange={() => handleToggleRun(e.id)}
                    />
                    <span>{formatExpOption(e)}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Modelo común</Label>
                <select
                  value={targetModel || availableModelsInSelectedRuns[0] || ""}
                  onChange={(e) => setTargetModel(e.target.value)}
                  className="w-full h-9 text-xs rounded-sm border border-border bg-card px-2 font-mono"
                >
                  {availableModelsInSelectedRuns.length === 0 ? (
                    <option value="">Selecciona ejecuciones con un modelo común...</option>
                  ) : (
                    availableModelsInSelectedRuns.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))
                  )}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Campo a comparar (opcional)</Label>
                <Input
                  value={labelField}
                  onChange={(e) => setLabelField(e.target.value)}
                  placeholder="ej. label o brand_awareness.sentiment (vacío = JSON completo)"
                  className="h-9 text-xs font-mono rounded-sm"
                />
              </div>
            </div>

            <Button size="sm" onClick={handleStability} disabled={loading} className="gap-1.5 rounded-sm">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
              <span>Calcular estabilidad</span>
            </Button>

            {stabilityResult && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-3 rounded-sm border border-border bg-card">
                  <div className="text-[10px] uppercase text-muted-foreground font-semibold">Acuerdo exacto</div>
                  <div className="text-lg font-bold font-mono text-primary">{stabilityResult.exact_agreement_rate.toFixed(1)}%</div>
                </div>
                <div className="p-3 rounded-sm border border-border bg-card">
                  <div className="text-[10px] uppercase text-muted-foreground font-semibold">κ medio entre runs</div>
                  <div className="text-lg font-bold font-mono text-foreground">{stabilityResult.mean_pairwise_kappa.toFixed(4)}</div>
                </div>
                <div className="p-3 rounded-sm border border-border bg-card">
                  <div className="text-[10px] uppercase text-muted-foreground font-semibold">Muestras comparadas</div>
                  <div className="text-lg font-bold font-mono text-foreground">{stabilityResult.samples_compared}</div>
                </div>
                <div className="p-3 rounded-sm border border-border bg-card">
                  <div className="text-[10px] uppercase text-muted-foreground font-semibold">Inestables</div>
                  <div className="text-lg font-bold font-mono text-destructive">{stabilityResult.unstable_count}</div>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

interface ExperimentAssertionsModalProps {
  open: boolean;
  onClose: () => void;
  experimentId: string | null;
}

export const ExperimentAssertionsModal: React.FC<ExperimentAssertionsModalProps> = ({
  open,
  onClose,
  experimentId,
}) => {
  const [rules, setRules] = useState<AssertionRulePayload[]>([
    { type: "not_empty", field: "label", label: "label no vacío" },
  ]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssertionsResponse | null>(null);

  const addRule = () => {
    setRules((prev) => [...prev, { type: "enum_check", field: "", allowed: [] }]);
  };

  const updateRule = (idx: number, patch: Partial<AssertionRulePayload>) => {
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const removeRule = (idx: number) => {
    setRules((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleRun = async () => {
    if (!experimentId) return;
    const validRules = rules.filter((r) => r.field.trim().length > 0);
    if (validRules.length === 0) {
      setError("Añade al menos una regla con nombre de campo.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await runExperimentAssertions(experimentId, validRules);
      setResult(res);
    } catch (err: any) {
      setError(err?.message || "Error al evaluar aserciones.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto bg-background border border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-serif">
            <ShieldCheck className="w-4 h-4 text-primary" />
            <span>Reglas y Aserciones por fila</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Sirve para comprobar automáticamente reglas de calidad sobre las respuestas JSON ya guardadas, <strong>sin volver a ejecutar los modelos</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-sm border border-border bg-muted/30 p-3 text-[11px] space-y-1 text-muted-foreground">
          <div className="font-semibold text-foreground">¿Qué puedes comprobar?</div>
          <ul className="list-disc pl-4 space-y-0.5">
            <li><code className="font-mono text-foreground">not_empty</code>: el campo no puede quedar vacío.</li>
            <li><code className="font-mono text-foreground">enum_check</code>: el valor debe estar dentro de una lista permitida (ej. <code className="font-mono">Positive, Negative, Neutral, blank</code>).</li>
            <li><code className="font-mono text-foreground">empty_when_equals</code>: un campo debe ir vacío si otro toma un valor (ej. <code className="font-mono">markers_positive</code> vacío si <code className="font-mono">sentiment = blank</code>).</li>
            <li><code className="font-mono text-foreground">verbatim_in_input</code>: las citas extraídas deben aparecer literalmente en el texto original.</li>
            <li><code className="font-mono text-foreground">max_length / min_length</code>: controla la longitud o nº máximo/mínimo de elementos.</li>
          </ul>
        </div>

        <div className="space-y-2.5">
          {rules.map((rule, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center border border-border rounded-sm p-2 bg-card/50">
              <select
                value={rule.type}
                onChange={(e) => updateRule(idx, { type: e.target.value as AssertionRulePayload["type"] })}
                className="col-span-4 h-8 text-xs rounded-sm border border-border bg-background px-1.5 font-mono"
              >
                <option value="not_empty">not_empty</option>
                <option value="enum_check">enum_check</option>
                <option value="empty_when_equals">empty_when_equals</option>
                <option value="verbatim_in_input">verbatim_in_input</option>
                <option value="max_length">max_length</option>
                <option value="min_length">min_length</option>
              </select>
              <Input
                value={rule.field}
                onChange={(e) => updateRule(idx, { field: e.target.value })}
                placeholder="campo (ej. label)"
                className="col-span-3 h-8 text-xs font-mono rounded-sm"
              />
              {rule.type === "enum_check" && (
                <Input
                  value={(rule.allowed || []).join(", ")}
                  onChange={(e) =>
                    updateRule(idx, {
                      allowed: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                    })
                  }
                  placeholder="valores: a, b, c"
                  className="col-span-4 h-8 text-xs font-mono rounded-sm"
                />
              )}
              {rule.type === "empty_when_equals" && (
                <div className="col-span-4 flex gap-1">
                  <Input
                    value={rule.when_field || ""}
                    onChange={(e) => updateRule(idx, { when_field: e.target.value })}
                    placeholder="si campo"
                    className="h-8 text-[11px] font-mono rounded-sm"
                  />
                  <Input
                    value={rule.when_value || ""}
                    onChange={(e) => updateRule(idx, { when_value: e.target.value })}
                    placeholder="= valor"
                    className="h-8 text-[11px] font-mono rounded-sm"
                  />
                </div>
              )}
              {(rule.type === "max_length" || rule.type === "min_length") && (
                <Input
                  type="number"
                  value={rule.value ?? ""}
                  onChange={(e) => updateRule(idx, { value: Number(e.target.value) })}
                  placeholder="límite"
                  className="col-span-4 h-8 text-xs font-mono rounded-sm"
                />
              )}
              {rule.type === "verbatim_in_input" && (
                <Input
                  value={rule.input_field || ""}
                  onChange={(e) => updateRule(idx, { input_field: e.target.value })}
                  placeholder="campo texto (opcional)"
                  className="col-span-4 h-8 text-xs font-mono rounded-sm"
                />
              )}
              {rule.type === "not_empty" && <div className="col-span-4" />}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Eliminar regla"
                onClick={() => removeRule(idx)}
                className="col-span-1 h-8 w-8"
              >
                <Trash2 className="w-3.5 h-3.5 text-muted-foreground" />
              </Button>
            </div>
          ))}

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={addRule} className="gap-1.5 rounded-sm text-xs">
              <Plus className="w-3.5 h-3.5" /> Añadir regla
            </Button>
            <Button type="button" size="sm" onClick={handleRun} disabled={loading} className="gap-1.5 rounded-sm text-xs">
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Evaluar aserciones
            </Button>
          </div>
        </div>

        {error && (
          <div className="rounded-sm border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {result && (
          <div className="overflow-x-auto border border-border rounded-sm">
            <table className="w-full text-xs font-mono">
              <thead className="bg-muted/40 border-b border-border text-[10px] uppercase">
                <tr>
                  <th className="text-left p-2">Modelo</th>
                  <th className="text-right p-2">Filas OK</th>
                  <th className="text-right p-2">Global (%)</th>
                  <th className="text-left p-2">Detalle por regla</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(result.models).map(([mid, data]) => (
                  <tr key={mid} className="border-b border-border/50 last:border-0">
                    <td className="p-2">{mid}</td>
                    <td className="p-2 text-right">{data.all_passed_rows}/{data.total_rows}</td>
                    <td className="p-2 text-right">
                      <Badge variant={data.overall_pass_rate >= 95 ? "default" : "secondary"} className="font-mono text-[10px]">
                        {data.overall_pass_rate.toFixed(1)}%
                      </Badge>
                    </td>
                    <td className="p-2 text-[11px] space-y-0.5">
                      {data.rules.map((r) => (
                        <div key={r.index}>
                          {r.label}: <strong>{r.pass_rate.toFixed(1)}%</strong> ({r.passed}/{r.passed + r.failed})
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
