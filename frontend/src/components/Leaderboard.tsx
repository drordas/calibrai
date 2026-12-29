import React from "react";
import { ModelBenchmarkSummary, MetricCard, ExperimentDetail } from "../types";
import { ExperimentModelConfigBar, type StagedModelEntry } from "./ExperimentModelConfigBar";
import { useTranslation } from "../i18n";
import {
  Trophy,
  Calculator,
  FunctionSquare,
  FileCode,
  Bot,
  Layers,
  ChevronDown,
  Info,
  ChartBarIncreasing,
  Plus,
  Eye,
  EyeOff,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

interface LeaderboardProps {
  summaries: Record<string, ModelBenchmarkSummary>;
  allSummaries?: Record<string, ModelBenchmarkSummary>;
  hiddenModelIds?: string[];
  onToggleHideModel?: (modelId: string) => void;
  bestPerformers: Record<string, string>; // metric_id -> model_id
  experimentName?: string;
  datasetName?: string;
  template?: string;
  systemPrompt?: string;
  inputColumns?: string[];
  contextColumns?: string[];
  experimentDetail?: ExperimentDetail | null;
  onOpenAddModel?: () => void;
  onOpenAddGroundTruth?: () => void;
  onRerunStarted?: () => void;
  stagedEntries?: StagedModelEntry[];
  onRemoveStagedEntry?: (rowKey: string) => void;
  onUpdateStagedEntry?: (rowKey: string, next: Partial<StagedModelEntry>) => void;
}

export const Leaderboard: React.FC<LeaderboardProps> = ({
  summaries,
  allSummaries,
  hiddenModelIds = [],
  onToggleHideModel,
  bestPerformers,
  experimentName,
  datasetName,
  template,
  systemPrompt,
  inputColumns = [],
  contextColumns = [],
  experimentDetail,
  onOpenAddModel,
  onOpenAddGroundTruth,
  onRerunStarted,
  stagedEntries,
  onRemoveStagedEntry,
  onUpdateStagedEntry,
}) => {
  const { t, language } = useTranslation();
  const [mirrorSpecKey, setMirrorSpecKey] = React.useState<string | null>(null);
  const [mirrorLeftModelId, setMirrorLeftModelId] = React.useState<string>("");
  const [mirrorRightModelId, setMirrorRightModelId] = React.useState<string>("");
  const rawModelList = Object.values(summaries);
  const isHumanSummary = (m: ModelBenchmarkSummary) =>
    Boolean(m.is_human_baseline || m.model_id === "human_expert" || m.model_id.startsWith("human_expert"));

  // Order LLM models first, followed by Ground Truth human baselines
  const llmModels = rawModelList.filter((m) => !isHumanSummary(m));
  const humanBaselines = rawModelList.filter((m) => isHumanSummary(m));
  const modelList = [...llmModels, ...humanBaselines];

  const headerRawModels = Object.values(allSummaries || summaries);
  const headerModelList = [
    ...headerRawModels.filter((m) => !isHumanSummary(m)),
    ...headerRawModels.filter((m) => isHumanSummary(m)),
  ];
  const hiddenSet = new Set(hiddenModelIds);

  if (modelList.length === 0) {
  return (
      <Card className="bg-card border border-border rounded-sm shadow-none p-12 text-center space-y-3">
        <Trophy className="w-10 h-10 text-muted-foreground mx-auto opacity-40" />
        <CardTitle className="font-serif font-bold text-foreground text-base">{t("results.noResultsTitle")}</CardTitle>
        <CardDescription className="text-xs text-muted-foreground max-w-sm mx-auto">
          {t("results.noResultsDesc")}
        </CardDescription>
      </Card>
    );
  }

  // Determine active task type
  const activeTaskType = modelList[0]?.task_type || "generic";

  // Collect dynamic columns from the metric cards of the first model (excluding Validez JSON)
  const dynamicCards: MetricCard[] = (modelList[0]?.metric_cards || []).filter(
    (c) => c.id !== "json_validity"
  );

  // Compute optimal value per metric column (operational metrics compare LLMs; quality metrics compare all)
  const isOperationalMetric = (cardId: string) =>
    cardId === "latency" || cardId === "throughput" || cardId === "cost";

  const bestValueByCardId: Record<string, { bestVal: number; higherIsBetter: boolean }> = {};
  for (const card of dynamicCards) {
    const candidates = modelList
      .filter((m) => !(isOperationalMetric(card.id) && isHumanSummary(m)))
      .map((m) => m.metric_cards.find((c) => c.id === card.id))
      .filter((c): c is MetricCard => c !== undefined && typeof c.value === "number" && !Number.isNaN(c.value));

    if (candidates.length > 0) {
      const higher = card.higher_is_better !== false;
      const vals = candidates.map((c) => c.value);
      const bestVal = higher ? Math.max(...vals) : Math.min(...vals);
      bestValueByCardId[card.id] = { bestVal, higherIsBetter: higher };
    }
  }

  const formatCurrency = (val: number): string => {
    const num = (val ?? 0).toFixed(4);
    if (language === "es") return `${num} €`;
    if (language === "uk") return `£${num}`;
    return `$${num}`;
  };

  const formatMetricDelta = (cardId: string, diff: number, higherIsBetter: boolean): string => {
    const arrow = higherIsBetter ? "▲" : "▼";
    if (cardId === "rating_congruence") {
      return `${arrow} +${diff.toFixed(2)}`;
    }
    if (cardId === "latency") {
      return `${arrow} +${Math.round(diff)} ms`;
    }
    if (cardId === "throughput") {
      return `${arrow} +${diff.toFixed(1)} tok/s`;
    }
    if (cardId === "cost") {
      return `${arrow} +${formatCurrency(diff)}`;
    }
    if (cardId === "mae" || cardId === "rmse") {
      return `${arrow} +${diff.toFixed(3)}`;
    }
    return `${arrow} +${diff.toFixed(1)}%`;
  };

  // Determine top model: prioritize 100% reliability (success_rate & json_validity_rate) before task metrics
  const reliabilityScore = (m: ModelBenchmarkSummary) =>
    Math.min(m.success_rate ?? 100, m.json_validity_rate ?? 100);

  const winnerPool = llmModels.length > 0 ? llmModels : modelList;
  let winner = winnerPool[0];
  if (activeTaskType === "numeric_math") {
    winner = winnerPool.toSorted((a, b) => {
      const relDiff = reliabilityScore(b) - reliabilityScore(a);
      if (Math.abs(relDiff) > 0.01) return relDiff;
      const maeA = a.metric_cards.find((c) => c.id === "mae")?.value ?? 999;
      const maeB = b.metric_cards.find((c) => c.id === "mae")?.value ?? 999;
      if (maeA !== maeB) return maeA - maeB;
      return (a.mean_latency_ms ?? 999999) - (b.mean_latency_ms ?? 999999);
    })[0];
  } else {
    winner = winnerPool.toSorted((a, b) => {
      const relDiff = reliabilityScore(b) - reliabilityScore(a);
      if (Math.abs(relDiff) > 0.01) return relDiff;
      const consDiff = b.internal_consistency_score - a.internal_consistency_score;
      if (Math.abs(consDiff) > 0.01) return consDiff;
      const rcA = a.metric_cards.find((c) => c.id === "rating_congruence")?.value ?? -1;
      const rcB = b.metric_cards.find((c) => c.id === "rating_congruence")?.value ?? -1;
      if (Math.abs(rcB - rcA) > 0.001) return rcB - rcA;
      return (a.mean_latency_ms ?? 999999) - (b.mean_latency_ms ?? 999999);
    })[0];
  }

  const getWinnerDescription = () => {
    if (activeTaskType === "numeric_math") {
      const maeVal = winner?.metric_cards.find((c) => c.id === "mae")?.formatted || "0";
      const tolVal = winner?.metric_cards.find((c) => c.id === "tolerance")?.formatted || "100%";
      return t("results.winnerNumericDesc", { mae: maeVal, tolerance: tolVal });
    } else if (activeTaskType === "aspect_polarity") {
      return t("results.winnerAspectDesc", { score: winner?.internal_consistency_score.toFixed(1) });
    } else {
      return t("results.winnerGenericDesc", { score: winner?.json_validity_rate.toFixed(0) });
    }
  };

  const getCardLabel = (card: MetricCard) => {
    const key = `metricCards.${card.id}.label`;
    const translated = t(key);
    return translated !== key ? translated : card.label;
  };

  const getCardDescription = (card: MetricCard) => {
    const key = `metricCards.${card.id}.desc`;
    const translated = t(key);
    return translated !== key ? translated : card.description;
  };

  const getCardFormula = (cardId: string): string => {
    switch (cardId) {
      case "verbatim":
        return "Verbatim = (Citas verificadas en texto fuente / Total citas extraídas) × 100%";
      case "rule_consistency":
        return "Reglas = (Evaluaciones con polaridad canónica válida / Total evaluaciones) × 100%";
      case "disjointness":
        return "Disyunción = (Filas con Pos ∩ Neg = ∅ / Total filas N) × 100%";
      case "consistency":
        return "Consistencia Global = 0.40 × Verbatim + 0.30 × Reglas + 0.30 × Disyunción";
      case "rating_congruence":
        return "Spearman rs entre NSS = (Pos - Neg)/(Pos + Neg) y Calificación Externa";
      case "json_validity":
        return "Validez JSON = (Salidas JSON válidas con claves requeridas / N) × 100%";
      case "latency":
        return "Latencia Media = (∑ Tiempo de inferencia en ms) / N";
      case "throughput":
        return "Throughput = Total tokens generados / Tiempo total (s)";
      case "cost":
        return "Coste = ∑ (Tokens Entrada × Tarifa In + Tokens Salida × Tarifa Out)";
      case "mae":
        return "MAE = (1/N) × ∑ |y_i - ŷ_i|";
      case "rmse":
        return "RMSE = √((1/N) × ∑ (y_i - ŷ_i)²)";
      case "tolerance":
        return "Tolerancia = (∑ I(|y_i - ŷ_i| ≤ τ·|y_i|) / N) × 100%";
      default:
        return "Métrica agregada sobre las N muestras evaluadas del experimento";
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Monograph Synthesis Banner: Winner & Evaluated Models */}
      <Card className="bg-card border-t-2 border-t-foreground border-b-2 border-b-foreground border-x border-x-border p-6 rounded-none">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-sm bg-primary text-primary-foreground flex items-center justify-center shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-xl font-bold text-foreground">
                  {winner && (winner.is_human_baseline || winner.model_id.startsWith("human_expert"))
                    ? (winner.model_name || t("results.humanExpert"))
                    : (winner?.model_id.split("/").pop() || winner?.model_id)}
                </h2>
                <Badge variant="outline" className="border-primary/40 text-primary text-[10px] font-mono font-bold py-0 px-1.5 bg-primary/10 rounded-sm">
                  RANK #1 &middot; {activeTaskType === "numeric_math"
                    ? t("results.leaderMath")
                    : activeTaskType === "aspect_polarity"
                    ? t("results.leaderQuality")
                    : t("results.leaderGlobal")}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1 max-w-2xl leading-relaxed">
                {getWinnerDescription()}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4 text-xs border-t md:border-t-0 pt-3 md:pt-0 border-border w-full md:w-auto shrink-0">
            <div className="border-t-2 border-foreground pt-1.5 pr-4">
              <span className="text-muted-foreground block text-[11px] font-serif">{t("common.models")}</span>
              <span className="font-bold text-foreground text-base leading-6 font-serif tabular-nums block">{llmModels.length}</span>
            </div>
            {humanBaselines.length > 0 && (
              <div className="border-t-2 border-emerald-600 pt-1.5 pr-4">
                <span className="text-emerald-700 dark:text-emerald-300 block text-[11px] font-serif">Ground Truth</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-300 text-base leading-6 font-serif tabular-nums block">{humanBaselines.length}</span>
              </div>
            )}
            <div className="border-t-2 border-foreground pt-1.5 pr-4">
              <span className="text-muted-foreground block text-[11px] font-serif">{t("common.samples")}</span>
              <span className="font-bold text-foreground text-base leading-6 font-serif tabular-nums block">N = {winner?.total_samples}</span>
            </div>
            <div className="border-t-2 border-primary pt-1.5">
              <span className="text-primary block text-[11px] font-serif">{t("common.task")}</span>
              <span className="font-bold text-primary text-xs leading-6 font-mono uppercase block">{activeTaskType}</span>
            </div>
          </div>
        </div>

        {/* Evaluated Models & Metadata Summary */}
        <div className="mt-4 pt-3.5 border-t border-border flex flex-col gap-2 text-xs">
          {(() => {
            const isHumanEntry = (m: ModelBenchmarkSummary) =>
              Boolean(m.is_human_baseline || m.model_id === "human_expert" || m.model_id.startsWith("human_expert"));
            const visibleCount = headerModelList.filter((item) => !hiddenSet.has(item.model_id)).length;
            const headerLlms = headerModelList.filter((m) => !isHumanEntry(m));
            const headerJudges = headerModelList.filter((m) => isHumanEntry(m));

            const renderChip = (m: ModelBenchmarkSummary) => {
              const isHuman = isHumanEntry(m);
              const label = isHuman ? (m.model_name || t("results.humanExpert")) : (m.model_id.split("/").pop() || m.model_id);
              const isHidden = hiddenSet.has(m.model_id);
              const disableHide = !isHidden && visibleCount <= 1;
              return (
                <Badge
                  key={m.model_id}
                  variant="outline"
                  className={`text-[11px] font-mono py-0.5 px-2 rounded-sm gap-1.5 transition-opacity ${
                    isHidden
                      ? "opacity-45 line-through bg-muted/20 text-muted-foreground border-border/60"
                      : isHuman
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-600/30 font-semibold"
                      : "bg-muted/50 text-foreground border-border"
                  }`}
                >
                  <span>{label}</span>
                  {onToggleHideModel && (
                    <button
                      type="button"
                      disabled={disableHide}
                      onClick={() => onToggleHideModel(m.model_id)}
                      title={
                        isHidden
                          ? `Mostrar ${label} en el experimento`
                          : disableHide
                          ? "Debe permanecer al menos 1 modelo visible"
                          : `Ocultar ${label} en todo el experimento`
                      }
                      aria-label={isHidden ? `Mostrar ${label}` : `Ocultar ${label}`}
                      className={`inline-flex items-center justify-center rounded-xs transition-colors ${
                        disableHide
                          ? "opacity-30 cursor-not-allowed"
                          : "hover:text-primary cursor-pointer"
                      }`}
                    >
                      {isHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                  )}
                </Badge>
              );
            };

            return (
              <div className="space-y-1.5">
                {headerLlms.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-serif font-semibold text-muted-foreground mr-1 flex items-center gap-1 shrink-0">
                      <Bot className="w-3.5 h-3.5 text-primary" />
                      <span>Modelos:</span>
                    </span>
                    {headerLlms.map(renderChip)}
                  </div>
                )}
                {headerJudges.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-serif font-semibold text-muted-foreground mr-1 flex items-center gap-1 shrink-0">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Jueces:</span>
                    </span>
                    {headerJudges.map(renderChip)}
                  </div>
                )}
              </div>
            );
          })()}

          {(experimentName || datasetName) && (
            <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground">
              {experimentName && <span className="text-foreground font-semibold">{experimentName}</span>}
              {experimentName && datasetName && <span>&bull;</span>}
              {datasetName && (
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3 text-primary" />
                  <span>{datasetName}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Collapsible Prompt & Input Variables Disclosure */}
      {template && (
        <details className="group bg-card border border-border rounded-sm overflow-hidden">
          <summary className="list-none cursor-pointer p-3.5 px-4 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors select-none">
            <div className="flex items-center gap-2 text-xs font-serif font-bold text-foreground">
              <ChevronDown className="w-4 h-4 text-primary transition-transform duration-200 -rotate-90 group-open:rotate-0 shrink-0" />
              <FileCode className="w-4 h-4 text-primary shrink-0" />
              <span>Anexo Metodológico: Prompt del Experimento y Configuración de Variables</span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {inputColumns.length > 0 && (
                <Badge variant="outline" className="text-[10px] font-mono bg-muted text-foreground border-border">
                  Input: {inputColumns.join(", ")}
                </Badge>
              )}
              {contextColumns.length > 0 && (
                <Badge variant="outline" className="text-[10px] font-mono bg-muted text-foreground border-border">
                  Context: {contextColumns.join(", ")}
                </Badge>
              )}
              <span className="text-[11px] font-mono text-primary font-semibold group-open:hidden">
                Mostrar prompt
              </span>
              <span className="text-[11px] font-mono text-primary font-semibold hidden group-open:inline">
                Ocultar prompt
              </span>
            </div>
          </summary>

          <div className="p-4 pt-3 border-t border-border bg-muted/20 space-y-3">
            {systemPrompt && (
              <div className="space-y-1">
                <span className="text-xs font-serif font-semibold text-foreground block">
                  System Prompt:
                </span>
                <pre className="p-2.5 rounded-sm bg-background border border-border text-xs font-mono whitespace-pre-wrap text-muted-foreground">
                  {systemPrompt}
                </pre>
              </div>
            )}
            <div className="space-y-1">
              <span className="text-xs font-serif font-semibold text-foreground block">
                Plantilla de Prompt ({template.length.toLocaleString()} caracteres):
              </span>
              <pre className="p-3 rounded-sm bg-background border border-border text-xs font-mono whitespace-pre-wrap max-h-72 overflow-y-auto leading-relaxed text-foreground">
                {template}
              </pre>
            </div>
          </div>
        </details>
      )}

      {/* Ollama Models Configuration Bar (below Anexo Metodológico) */}
      <ExperimentModelConfigBar
        experimentDetail={experimentDetail}
        hiddenModelIds={hiddenModelIds}
        stagedEntries={stagedEntries}
        onRemoveStagedEntry={onRemoveStagedEntry}
        onUpdateStagedEntry={onUpdateStagedEntry}
        onOpenAddModel={onOpenAddModel}
        onRerunStarted={onRerunStarted}
      />

      {/* Main Leaderboard Booktabs Table */}
      <div className="space-y-2.5">
        <div className="px-1">
          <h3 className="font-serif text-base font-bold text-foreground">
            <span className="text-primary mr-1.5">Tabla 1.</span>
            <span>{t("results.comparativeTableTitle")}</span>
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t("results.comparativeTableDesc")}
          </p>
        </div>

        <div className="bg-card border-x border-border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="py-3 px-4 text-xs font-serif font-bold text-foreground w-14">{t("results.colPos")}</TableHead>
                <TableHead className="py-3 px-4 text-xs font-serif font-bold text-foreground">{t("results.colModel")}</TableHead>
                {dynamicCards.map((card) => (
                  <TableHead
                    key={card.id}
                    className="py-3 px-4 text-xs font-serif font-bold text-foreground whitespace-nowrap"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>{getCardLabel(card)}</span>
                      <TooltipProvider delayDuration={120}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center text-muted-foreground hover:text-primary transition-colors cursor-help focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded-sm"
                              aria-label={`Cómo se calcula: ${getCardLabel(card)}`}
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent
                            side="bottom"
                            align="center"
                            collisionPadding={12}
                            className="w-72 sm:w-80 max-w-[calc(100vw-24px)] p-3 bg-card text-foreground border border-border shadow-none rounded-sm space-y-1.5 text-left font-sans normal-case whitespace-normal z-50"
                          >
                            <div className="text-xs font-serif font-bold text-foreground border-b border-border pb-1">
                              {getCardLabel(card)}
                            </div>
                            <div className="p-1.5 rounded-sm bg-muted/60 border border-border font-mono text-[10px] text-primary font-semibold break-words">
                              {getCardFormula(card.id)}
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-relaxed">
                              {getCardDescription(card)}
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {modelList.map((m, idx) => {
                const isHuman = isHumanSummary(m);
                const isFirstHumanAfterModels =
                  isHuman && idx > 0 && !isHumanSummary(modelList[idx - 1]);
                const llmRank = modelList.slice(0, idx + 1).filter((item) => !isHumanSummary(item)).length;

  return (
                  <TableRow
                    key={m.model_id}
                    className={`transition-colors border-b border-border/70 ${
                      isFirstHumanAfterModels
                        ? "border-t-[4px] border-t-double border-emerald-600/80 dark:border-emerald-400/80"
                        : ""
                    } ${
                      isHuman ? "bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08] font-medium" : "hover:bg-muted/30"
                    }`}
                  >
                    {/* Rank Badge */}
                    <TableCell className="py-3 px-4 font-mono font-semibold text-xs text-muted-foreground">
                      {isHuman ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-bold text-[11px]">Ref.</span>
                      ) : llmRank === 1 ? (
                        <span className="text-primary font-bold">#1</span>
                      ) : (
                        `#${llmRank}`
                      )}
                    </TableCell>

                    {/* Model Name */}
                    <TableCell className="py-3 px-4 text-xs whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {isHuman ? (m.model_name || t("results.humanExpert")) : (m.model_id.split("/").pop() || m.model_id)}
                        </span>
                        {isHuman ? (
                          <Badge
                            variant="outline"
                            className="text-[9px] uppercase font-bold px-1.5 py-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-600/30 font-mono rounded-sm"
                          >
                            Ground Truth
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[9px] uppercase font-medium px-1.5 py-0 bg-muted text-muted-foreground font-mono border-border rounded-sm"
                          >
                            {m.model_id.split("/")[0]}
                          </Badge>
                        )}
                        {!isHuman && (() => {
                          const expectedTotal = experimentDetail?.total_samples || experimentDetail?.sample_size || 0;
                          const processed = m.total_samples ?? 0;
                          if (expectedTotal > 0 && processed > 0 && processed < expectedTotal) {
                            return (
                              <Badge
                                variant="outline"
                                title={`Resultados parciales calculados sobre ${processed} de ${expectedTotal} muestras procesadas.`}
                                className="text-[9px] font-mono px-1.5 py-0 bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/40 rounded-sm cursor-help"
                              >
                                Parcial ({processed}/{expectedTotal})
                              </Badge>
                            );
                          }
                          return null;
                        })()}
                        {!isHuman && (m.failed_samples ?? 0) > 0 && (
                          <TooltipProvider delayDuration={120}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge
                                  variant="outline"
                                  className="text-[9px] font-mono px-1.5 py-0 bg-destructive/10 text-destructive border-destructive/30 rounded-sm cursor-help"
                                >
                                  {m.failed_samples} err. excl.
                                </Badge>
                              </TooltipTrigger>
                              <TooltipContent side="bottom" collisionPadding={12} className="max-w-xs text-xs space-y-1">
                                <p className="font-semibold text-destructive">
                                  {m.failed_samples} muestra(s) con error excluidas de la comparativa
                                </p>
                                {m.sample_errors && m.sample_errors.length > 0 && (
                                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] font-mono">
                                    {m.sample_errors.map((err, eIdx) => (
                                      <li key={eIdx} className="break-words">{err}</li>
                                    ))}
                                  </ul>
                                )}
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        )}
                      </div>
                    </TableCell>

                    {/* Dynamic Metric Columns */}
                    {dynamicCards.map((card) => {
                      const modelCard = m.metric_cards.find((c) => c.id === card.id) || card;
                      const bestInfo = bestValueByCardId[card.id];
                      const skipHumanOpComparison =
                        isHuman && (card.id === "latency" || card.id === "throughput" || card.id === "cost");

                      if (skipHumanOpComparison) {
  return (
                          <TableCell key={card.id} className="py-3 px-4 text-xs whitespace-nowrap text-center">
                            <span className="font-mono text-xs text-muted-foreground">&mdash;</span>
                          </TableCell>
                        );
                      }

                      const hasValidNumeric =
                        bestInfo && typeof modelCard.value === "number" && !Number.isNaN(modelCard.value);
                      const rawDiff = hasValidNumeric ? Math.abs(bestInfo.bestVal - modelCard.value) : 0;
                      const isBestOrTie = hasValidNumeric && rawDiff < 1e-5;
                      const displayValue =
                        card.id === "cost" && typeof modelCard.value === "number"
                          ? formatCurrency(modelCard.value)
                          : modelCard.formatted;

  return (
                        <TableCell key={card.id} className="py-3 px-4 text-xs whitespace-nowrap">
                          <span
                            className={`flex w-full items-center justify-center gap-1.5 px-2.5 py-0.5 rounded-sm font-mono text-xs tabular-nums border ${
                              isBestOrTie
                                ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-bold border-emerald-600/40"
                                : hasValidNumeric
                                ? "bg-destructive/10 text-destructive font-medium border-destructive/30"
                                : "text-foreground/85 border-transparent"
                            }`}
                            title={getCardDescription(modelCard)}
                          >
                            <span>{displayValue}</span>
                            {hasValidNumeric && !isBestOrTie && (
                              <span className="text-[10px] font-semibold opacity-90">
                                {formatMetricDelta(card.id, rawDiff, bestInfo.higherIsBetter)}
                              </span>
                            )}
                          </span>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {onOpenAddGroundTruth && (
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenAddGroundTruth}
              className="h-8 text-xs font-medium gap-1.5 border-border text-foreground hover:bg-muted rounded-md cursor-pointer"
              title="Añadir un nuevo corpus Ground Truth compatible y recalcular métricas"
            >
              <Plus className="w-3.5 h-3.5 text-primary" />
              <span>Añadir Ground Truth</span>
            </Button>
          </div>
        )}
      </div>

      {/* Row-Level Computed Evaluation Specs Breakdown Table */}
      {(() => {
        const modelsWithSpecs = modelList.filter(
          (m) => m.computed_specs_summary && Object.keys(m.computed_specs_summary).length > 0
        );
        if (modelsWithSpecs.length === 0) return null;

        const allSpecKeys = Array.from(
          new Set(
            modelsWithSpecs.flatMap((m) =>
              Object.keys(m.computed_specs_summary || {})
            )
          )
        );
        const hasConditionalSpec = allSpecKeys.some((sKey) => {
          const meta = modelsWithSpecs.map((m) => m.computed_specs_summary?.[sKey]).find(Boolean);
          return (meta?.function || "").toLowerCase() === "conditional_rule";
        });

  return (
          <Card className="bg-card border border-border rounded-sm overflow-hidden shadow-none">
            <CardHeader className="p-4 border-b border-border bg-muted/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <CardTitle className="text-sm font-semibold flex items-center gap-2 text-foreground">
                  <Calculator className="w-4 h-4 text-primary" />
                  <span>{t("results.computedSpecsTitle")}</span>
                  <Badge variant="outline" className="text-[10px] font-mono bg-primary/10 text-primary border-primary/20">
                    Row-Level Specs
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  {t("results.computedSpecsDesc")}
                </CardDescription>
              </div>
            </CardHeader>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead
                      style={{ backgroundColor: "color-mix(in srgb, hsl(var(--muted)) 35%, hsl(var(--card)))" }}
                      className="md:sticky md:left-0 z-10 w-[185px] min-w-[185px] max-w-[185px] py-3 px-4 text-xs font-serif font-bold text-foreground whitespace-nowrap"
                    >
                      {t("results.specNameCol")}
                    </TableHead>
                    <TableHead
                      style={{ backgroundColor: "color-mix(in srgb, hsl(var(--muted)) 35%, hsl(var(--card)))" }}
                      className="md:sticky md:left-[185px] z-10 min-w-[140px] py-3 px-4 text-xs font-serif font-bold text-foreground whitespace-nowrap"
                    >
                      {t("results.specFormulaCol")}
                    </TableHead>
                    {modelsWithSpecs.map((m) => {
                      const modelLabel = m.is_human_baseline
                        ? (m.model_name || t("results.humanExpert"))
                        : (m.model_id.split("/").pop() || m.model_id);
  return (
                        <TableHead key={m.model_id} className="py-2.5 px-4 text-xs font-semibold text-foreground whitespace-nowrap">
                          {modelLabel}
                        </TableHead>
                      );
                    })}
                    {hasConditionalSpec && (
                      <TableHead
                        style={{ backgroundColor: "color-mix(in srgb, hsl(var(--muted)) 35%, hsl(var(--card)))" }}
                        className="md:sticky md:right-0 z-10 w-14 min-w-[56px] py-3 px-3 text-xs font-serif font-bold text-center text-foreground whitespace-nowrap"
                      >
                        <span className="sr-only">Histograma</span>
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allSpecKeys.map((sKey) => {
                    const firstMeta = modelsWithSpecs
                      .map((m) => m.computed_specs_summary?.[sKey])
                      .find(Boolean);

                    const formulaLabel = firstMeta?.expression || firstMeta?.function || sKey;

  return (
                      <TableRow key={sKey} className="border-b border-border/50 hover:bg-muted/20">
                        <TableCell className="md:sticky md:left-0 z-10 w-[185px] min-w-[185px] max-w-[185px] bg-card py-2.5 px-4 text-xs font-mono font-semibold text-foreground">
                          <div className="flex items-center gap-1.5">
                            <FunctionSquare className="w-3.5 h-3.5 text-primary shrink-0" />
                            <span>{sKey}</span>
                          </div>
                          {firstMeta?.description && (
                            <p className="text-[10px] text-muted-foreground font-sans font-normal mt-0.5 opacity-80">
                              {firstMeta.description}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="md:sticky md:left-[185px] z-10 min-w-[140px] bg-card py-2.5 px-4 text-xs font-mono text-muted-foreground">
                          <span className="px-1.5 py-0.5 rounded bg-muted text-primary text-[11px] font-semibold">
                            {formulaLabel}
                          </span>
                        </TableCell>
                        {modelsWithSpecs.map((m) => {
                          const stat = m.computed_specs_summary?.[sKey];
                          if (!stat) {
  return (
                              <TableCell key={m.model_id} className="py-2.5 px-4 text-xs font-mono text-muted-foreground italic">
                                —
                              </TableCell>
                            );
                          }
                          const isCategorical =
                            Boolean(stat.categories && Object.keys(stat.categories).length > 0) ||
                            ["conditional_rule", "switch_rule"].includes((stat.function || "").toLowerCase());
                          if (isCategorical) {
                            const entries = Object.entries(stat.categories || {}).sort((a, b) => b[1] - a[1]);
                            const modeLabel = stat.mode || (entries[0]?.[0] ?? "—");
                            const maxCount = Math.max(1, ...entries.map(([, v]) => v));
                            const meanCount = entries.length > 0 ? stat.count / entries.length : 0;
                            const chartW = Math.max(120, entries.length * 26);
                            const chartH = 52;
                            const padTop = 6;
                            const padBot = 12;
                            const usableH = chartH - padTop - padBot;
                            const gap = 4;
                            const barW = entries.length > 0
                              ? Math.max(10, Math.floor((chartW - gap * (entries.length - 1)) / entries.length))
                              : 14;
                            const meanY = padTop + usableH - (meanCount / maxCount) * usableH;
                            const modeY = padTop;
                            return (
                              <TableCell key={m.model_id} className="py-2.5 px-4 text-xs font-mono">
                                <div className="space-y-1 min-w-[124px]">
                                  <div className="flex items-center justify-end">
                                    <span className="text-[10px] text-muted-foreground font-sans">
                                      n={stat.count}
                                    </span>
                                  </div>
                                  {entries.length > 0 && (
                                    <svg
                                      width={chartW}
                                      height={chartH}
                                      viewBox={`0 0 ${chartW} ${chartH}`}
                                      className="block overflow-visible"
                                      role="img"
                                      aria-label={`Histograma ${sKey}: ${entries.map(([k, v]) => `${k || "blank"} ${v}`).join(", ")}`}
                                    >
                                      <title>
                                        {`${entries.map(([k, v]) => `${k || "blank"}: ${v}`).join(" · ")} | Media: ${meanCount.toFixed(1)} | Moda: ${modeLabel || "blank"} (${maxCount})`}
                                      </title>
                                      {entries.map(([catKey, count], idx) => {
                                        const rawLabel = catKey || "blank";
                                        const shortLabel = rawLabel.length > 4 ? `${rawLabel.slice(0, 3)}.` : rawLabel;
                                        const h = Math.max(2, (count / maxCount) * usableH);
                                        const x = idx * (barW + gap);
                                        const y = padTop + usableH - h;
                                        const isMode = rawLabel === (modeLabel || "blank") || count === maxCount;
                                        return (
                                          <g key={catKey || `cat_${idx}`}>
                                            <title>{`${rawLabel}: ${count} (${stat.count > 0 ? Math.round((count / stat.count) * 100) : 0}%)`}</title>
                                            <rect
                                              x={x}
                                              y={y}
                                              width={barW}
                                              height={h}
                                              rx={1.5}
                                              className={isMode ? "fill-emerald-500/80" : "fill-primary/55"}
                                            />
                                            <text
                                              x={x + barW / 2}
                                              y={chartH - 2}
                                              textAnchor="middle"
                                              fontSize="7.5"
                                              className="fill-muted-foreground font-sans"
                                            >
                                              {shortLabel}
                                            </text>
                                          </g>
                                        );
                                      })}
                                      {/* Línea de Media (ámbar discontinua) */}
                                      <line
                                        x1={0}
                                        y1={meanY}
                                        x2={chartW}
                                        y2={meanY}
                                        className="stroke-amber-500"
                                        strokeWidth={1.25}
                                        strokeDasharray="3 2"
                                      />
                                      {/* Línea de Moda (verde esmeralda) */}
                                      <line
                                        x1={0}
                                        y1={modeY}
                                        x2={chartW}
                                        y2={modeY}
                                        className="stroke-emerald-500"
                                        strokeWidth={1.25}
                                        strokeDasharray="2 2"
                                      />
                                    </svg>
                                  )}
                                  <div className="flex items-center gap-2 text-[9px] font-sans text-muted-foreground">
                                    <span className="inline-flex items-center gap-1">
                                      <span className="inline-block w-2.5 border-t border-dashed border-amber-500" />
                                      <span>Media {meanCount.toFixed(1)}</span>
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <span className="inline-block w-2.5 border-t border-dashed border-emerald-500" />
                                      <span>Moda {maxCount}</span>
                                    </span>
                                  </div>
                                </div>
                              </TableCell>
                            );
                          }
  return (
                            <TableCell key={m.model_id} className="py-2.5 px-4 text-xs font-mono whitespace-nowrap">
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-foreground">
                                    {stat.mean.toFixed(3)}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground font-sans">
                                    (μ)
                                  </span>
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  [{stat.min.toFixed(2)}, {stat.max.toFixed(2)}] · σ={stat.std.toFixed(2)}
                                </div>
                              </div>
                            </TableCell>
                          );
                        })}
                        {hasConditionalSpec && (
                          <TableCell className="md:sticky md:right-0 z-10 w-14 min-w-[56px] bg-card py-2.5 px-3 text-center">
                            {(firstMeta?.function || "").toLowerCase() === "conditional_rule" && (
                              <button
                                type="button"
                                onClick={() => {
                                  const firstId = modelsWithSpecs[0]?.model_id || "";
                                  const secondId = (modelsWithSpecs[1] || modelsWithSpecs[0])?.model_id || "";
                                  setMirrorLeftModelId(firstId);
                                  setMirrorRightModelId(secondId);
                                  setMirrorSpecKey(sKey);
                                }}
                                title="Ver histograma comparativo en espejo"
                                aria-label={`Ver histograma comparativo de ${sKey}`}
                                className="inline-flex items-center justify-center h-9 w-9 sm:h-7 sm:w-7 rounded-sm border border-border bg-background hover:bg-primary/10 hover:border-primary/40 text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                              >
                                <ChartBarIncreasing className="w-4 h-4" />
                              </button>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </Card>
        );
      })()}

      <Dialog
        open={mirrorSpecKey !== null}
        onOpenChange={(open) => {
          if (!open) setMirrorSpecKey(null);
        }}
      >
        <DialogContent className="max-w-2xl bg-card border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ChartBarIncreasing className="w-4 h-4 text-primary shrink-0" />
              <span>Histograma comparativo en espejo: {mirrorSpecKey}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Distribución de frecuencias por categoría compartiendo el eje Y central.
            </DialogDescription>
          </DialogHeader>
          {(() => {
            if (!mirrorSpecKey) return null;
            const specModels = modelList.filter((m) => m.computed_specs_summary?.[mirrorSpecKey]);
            const leftModel = specModels.find((m) => m.model_id === mirrorLeftModelId) || specModels[0];
            const rightModel = specModels.find((m) => m.model_id === mirrorRightModelId) || specModels[1] || specModels[0];
            if (!leftModel || !rightModel) return null;

            const formatModelName = (m: ModelBenchmarkSummary) =>
              m.is_human_baseline ? (m.model_name || t("results.humanExpert")) : (m.model_id.split("/").pop() || m.model_id);

            const leftCats = leftModel.computed_specs_summary?.[mirrorSpecKey]?.categories || {};
            const rightCats = rightModel.computed_specs_summary?.[mirrorSpecKey]?.categories || {};
            const leftTotal = leftModel.computed_specs_summary?.[mirrorSpecKey]?.count || 0;
            const rightTotal = rightModel.computed_specs_summary?.[mirrorSpecKey]?.count || 0;

            const allCats = Array.from(new Set([...Object.keys(leftCats), ...Object.keys(rightCats)])).sort(
              (a, b) => ((leftCats[b] || 0) + (rightCats[b] || 0)) - ((leftCats[a] || 0) + (rightCats[a] || 0))
            );
            const maxVal = Math.max(
              1,
              ...allCats.map((c) => Math.max(leftCats[c] || 0, rightCats[c] || 0))
            );

            return (
              <div className="space-y-4 pt-1">
                <div className="grid grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)] items-center gap-3">
                  <div className="flex justify-end">
                    {specModels.length > 2 ? (
                      <Select value={leftModel.model_id} onValueChange={setMirrorLeftModelId}>
                        <SelectTrigger className="h-8 w-52 text-xs font-mono">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {specModels.map((m) => (
                            <SelectItem key={m.model_id} value={m.model_id} className="text-xs font-mono">
                              {formatModelName(m)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge variant="outline" className="font-mono text-xs bg-primary/10 text-primary border-primary/30">
                        {formatModelName(leftModel)} (n={leftTotal})
                      </Badge>
                    )}
                  </div>
                  <div className="text-center text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                    Eje Y
                  </div>
                  <div className="flex justify-start">
                    {specModels.length > 2 ? (
                      <Select value={rightModel.model_id} onValueChange={setMirrorRightModelId}>
                        <SelectTrigger className="h-8 w-52 text-xs font-mono">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {specModels.map((m) => (
                            <SelectItem key={m.model_id} value={m.model_id} className="text-xs font-mono">
                              {formatModelName(m)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge variant="outline" className="font-mono text-xs bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                        {formatModelName(rightModel)} (n={rightTotal})
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5 p-3 rounded-md border border-border bg-muted/15">
                  {allCats.map((cat) => {
                    const lv = leftCats[cat] || 0;
                    const rv = rightCats[cat] || 0;
                    const lp = leftTotal > 0 ? Math.round((lv / leftTotal) * 100) : 0;
                    const rp = rightTotal > 0 ? Math.round((rv / rightTotal) * 100) : 0;
                    const lw = Math.round((lv / maxVal) * 100);
                    const rw = Math.round((rv / maxVal) * 100);
                    return (
                      <div key={cat} className="grid grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)] items-center gap-2">
                        {/* Left mirrored bar (grows right-to-left from central Y axis) */}
                        <div className="flex items-center justify-end gap-2 min-w-0">
                          <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                            {lv} ({lp}%)
                          </span>
                          <div className="flex-1 h-5 bg-background/60 rounded-l-sm overflow-hidden flex justify-end border border-border/50">
                            <div
                              className="h-full bg-primary/75 transition-all"
                              style={{ width: `${lw}%` }}
                            />
                          </div>
                        </div>

                        {/* Shared central Y-axis category label */}
                        <div className="text-center px-1.5 py-0.5 rounded-sm bg-background border border-border text-[11px] font-mono font-semibold text-foreground truncate" title={cat || "blank"}>
                          {cat || "blank"}
                        </div>

                        {/* Right bar (grows left-to-right from central Y axis) */}
                        <div className="flex items-center justify-start gap-2 min-w-0">
                          <div className="flex-1 h-5 bg-background/60 rounded-r-sm overflow-hidden flex justify-start border border-border/50">
                            <div
                              className="h-full bg-emerald-500/75 transition-all"
                              style={{ width: `${rw}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                            {rv} ({rp}%)
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
};

