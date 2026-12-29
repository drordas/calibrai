import React, { useState, useMemo, useEffect } from "react";
import {
  Sliders,
  Thermometer,
  Repeat2,
  Brain,
  Hash,
  ChevronDown,
  Pencil,
  Check,
  X,
  Plus,
  Play,
  Loader2,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { ExperimentDetail } from "../types";
import { reconfigureAndRerunModel, deleteExperimentModel } from "../services/api";
import { useTranslation } from "../i18n";

export interface StagedModelEntry {
  rowKey: string;
  modelId: string;
  temperature: number | null;
  repeat_penalty: number | null;
  seed: number | null;
  top_k: number | null;
  top_p: number | null;
  num_predict: number | null;
}

interface ExperimentModelConfigBarProps {
  experimentDetail?: ExperimentDetail | null;
  hiddenModelIds?: string[];
  stagedEntries?: StagedModelEntry[];
  onRemoveStagedEntry?: (rowKey: string) => void;
  onUpdateStagedEntry?: (rowKey: string, next: Partial<StagedModelEntry>) => void;
  onRerunStarted?: () => void;
  onOpenAddModel?: () => void;
}

interface ModelParamSnapshot {
  temperature: number | null;
  repeat_penalty: number | null;
  seed: number | null;
  top_k: number | null;
  top_p: number | null;
  num_predict: number | null;
}

function getOllamaParam<T>(
  map: Record<string, T> | undefined | null,
  modelId: string
): T | undefined {
  if (!map || typeof map !== "object") return undefined;
  if (map[modelId] !== undefined) return map[modelId];
  const bare = modelId.includes("/") ? modelId.split("/").slice(1).join("/") : modelId;
  if (map[bare] !== undefined) return map[bare];
  const last = modelId.split("/").pop() || modelId;
  if (map[last] !== undefined) return map[last];
  return undefined;
}

function extractSnapshot(
  detail: ExperimentDetail,
  modelId: string
): ModelParamSnapshot {
  const evalSpec = detail.eval_spec || {};
  const tempsMap: Record<string, number> = {
    ...(evalSpec.model_temperatures || {}),
    ...(detail.model_temperatures || {}),
  };
  const repeatsMap: Record<string, number> = {
    ...(evalSpec.model_repeat_penalties || {}),
    ...(detail.model_repeat_penalties || {}),
  };
  const globalOpts = (evalSpec.ollama_options || {}) as Record<string, any>;
  const perModelOptsMap = (evalSpec.ollama_model_options || {}) as Record<
    string,
    Record<string, any>
  >;
  const mergedOpts = { ...globalOpts, ...(getOllamaParam(perModelOptsMap, modelId) || {}) };

  const numOrNull = (v: any): number | null => {
    if (v === undefined || v === null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const rawTemp = getOllamaParam(tempsMap, modelId);
  const rawRepeat = getOllamaParam(repeatsMap, modelId);
  const lowerId = modelId.toLowerCase();
  const isOllama = lowerId.startsWith("ollama/") || lowerId.includes("ollama");
  const isGemini = lowerId.startsWith("gemini/") || lowerId.includes("gemini");
  const defaultTemp = isOllama ? 0.8 : isGemini ? 0.1 : null;

  return {
    temperature: rawTemp !== undefined ? Number(rawTemp) : defaultTemp,
    repeat_penalty: rawRepeat !== undefined ? Number(rawRepeat) : (isOllama ? 1.1 : null),
    seed: numOrNull(mergedOpts.seed),
    top_k: numOrNull(mergedOpts.top_k),
    top_p: numOrNull(mergedOpts.top_p),
    num_predict: numOrNull(mergedOpts.num_predict),
  };
}

function snapshotsEqual(a: ModelParamSnapshot, b: ModelParamSnapshot): boolean {
  const numEq = (x: number | null, y: number | null) => {
    if (x === null && y === null) return true;
    if (x === null || y === null) return false;
    return Math.abs(x - y) < 1e-6;
  };
  return (
    numEq(a.temperature, b.temperature) &&
    numEq(a.repeat_penalty, b.repeat_penalty) &&
    numEq(a.seed, b.seed) &&
    numEq(a.top_k, b.top_k) &&
    numEq(a.top_p, b.top_p) &&
    numEq(a.num_predict, b.num_predict)
  );
}

export const ExperimentModelConfigBar: React.FC<ExperimentModelConfigBarProps> = ({
  experimentDetail,
  hiddenModelIds = [],
  stagedEntries = [],
  onRemoveStagedEntry,
  onUpdateStagedEntry,
  onRerunStarted,
  onOpenAddModel,
}) => {
  const { t } = useTranslation();

  // Baseline executed snapshots captured when experiment loads/changes
  const [baselineByModel, setBaselineByModel] = useState<Record<string, ModelParamSnapshot>>({});
  // Local unsaved/pending parameter edits keyed by modelId
  const [localEdits, setLocalEdits] = useState<Record<string, ModelParamSnapshot>>({});

  // Inline row edit state
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [draftTemp, setDraftTemp] = useState<string>("");
  const [draftRepeat, setDraftRepeat] = useState<string>("");
  const [draftSeed, setDraftSeed] = useState<string>("");
  const [draftTopK, setDraftTopK] = useState<string>("");
  const [draftTopP, setDraftTopP] = useState<string>("");
  const [draftNumPredict, setDraftNumPredict] = useState<string>("");

  // Execution picker modal state
  const [showRunModal, setShowRunModal] = useState<boolean>(false);
  const [selectedToRun, setSelectedToRun] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [rerunError, setRerunError] = useState<string | null>(null);

  useEffect(() => {
    if (!experimentDetail) return;
    const executedIds = Object.keys(experimentDetail.summaries || {}).filter(
      (id) => !id.startsWith("human_expert")
    );
    const snap: Record<string, ModelParamSnapshot> = {};
    for (const id of executedIds) {
      snap[id] = extractSnapshot(experimentDetail, id);
    }
    setBaselineByModel(snap);
    setLocalEdits({});
    setEditingModelId(null);
    setRerunError(null);
  }, [experimentDetail?.id]);

  const modelIds = useMemo(() => {
    if (!experimentDetail) return [];
    return (experimentDetail.model_ids || []).filter((id) => !hiddenModelIds.includes(id));
  }, [experimentDetail, hiddenModelIds]);

  const isOllamaModel = (id: string) =>
    id.toLowerCase().startsWith("ollama/") || id.toLowerCase().includes("ollama");

  const tableModels = useMemo(
    () => modelIds.filter((id) => !id.startsWith("human_expert")),
    [modelIds]
  );

  // Determine which rows are eligible to run: base models (new or modified) + staged duplicate rows (if params differ)
  const rowStates = useMemo(() => {
    if (!experimentDetail) return [];
    const baseRows = tableModels.map((modelId) => {
      const current = localEdits[modelId] || extractSnapshot(experimentDetail, modelId);
      const baseline = baselineByModel[modelId];
      const isExecuted = Boolean(baseline);
      const isModified = isExecuted ? !snapshotsEqual(current, baseline) : false;
      const isNew = !isExecuted;
      const eligible = isNew || isModified;
      return {
        rowKey: modelId,
        modelId,
        isStagedDuplicate: false,
        current,
        baseline,
        isExecuted,
        isNew,
        isModified,
        sameParamsAsExecuted: false,
        eligible,
      };
    });

    const extraRows = stagedEntries.map((entry) => {
      const current: ModelParamSnapshot = {
        temperature: entry.temperature ?? 0.8,
        repeat_penalty: entry.repeat_penalty ?? 1.1,
        seed: entry.seed ?? null,
        top_k: entry.top_k ?? null,
        top_p: entry.top_p ?? null,
        num_predict: entry.num_predict ?? null,
      };
      const baseline = baselineByModel[entry.modelId];
      const sameParams = baseline ? snapshotsEqual(current, baseline) : false;
      return {
        rowKey: entry.rowKey,
        modelId: entry.modelId,
        isStagedDuplicate: true,
        current,
        baseline,
        isExecuted: Boolean(baseline),
        isNew: !baseline,
        isModified: Boolean(baseline && !sameParams),
        sameParamsAsExecuted: sameParams,
        eligible: !sameParams,
      };
    });

    return [...baseRows, ...extraRows];
  }, [experimentDetail, tableModels, localEdits, baselineByModel, stagedEntries]);

  const eligibleRows = useMemo(() => rowStates.filter((r) => r.eligible), [rowStates]);

  if (!experimentDetail || (tableModels.length === 0 && stagedEntries.length === 0 && !onOpenAddModel)) return null;

  const evalSpec = experimentDetail.eval_spec || {};
  const thinksMap: Record<string, string | boolean> = {
    ...(evalSpec.model_thinking || {}),
    ...(experimentDetail.model_thinking || {}),
  };
  const globalOpts = (evalSpec.ollama_options || {}) as Record<string, any>;
  const perModelOptsMap = (evalSpec.ollama_model_options || {}) as Record<
    string,
    Record<string, any>
  >;

  const canEdit =
    experimentDetail.status !== "running" &&
    (!experimentDetail.is_shared || experimentDetail.share_mode === "edit");

  const startEdit = (modelId: string, current: ModelParamSnapshot) => {
    setDraftTemp(current.temperature !== null ? String(current.temperature) : "0.8");
    setDraftRepeat(current.repeat_penalty !== null ? String(current.repeat_penalty) : "1.1");
    setDraftSeed(current.seed !== null ? String(current.seed) : "");
    setDraftTopK(current.top_k !== null ? String(current.top_k) : "");
    setDraftTopP(current.top_p !== null ? String(current.top_p) : "");
    setDraftNumPredict(current.num_predict !== null ? String(current.num_predict) : "");
    setRerunError(null);
    setEditingModelId(modelId);
  };

  const handleSaveLocalEdit = (rowKey: string, isStagedDuplicate: boolean) => {
    const parseNum = (s: string) => {
      const clean = s.trim();
      if (clean === "") return null;
      const n = Number(clean);
      return Number.isFinite(n) ? n : null;
    };
    const parseIntOrNull = (s: string) => {
      const n = parseNum(s);
      return n === null ? null : Math.trunc(n);
    };
    const nextSnap: ModelParamSnapshot = {
      temperature: parseNum(draftTemp),
      repeat_penalty: parseNum(draftRepeat),
      seed: parseIntOrNull(draftSeed),
      top_k: parseIntOrNull(draftTopK),
      top_p: parseNum(draftTopP),
      num_predict: parseIntOrNull(draftNumPredict),
    };
    if (isStagedDuplicate && onUpdateStagedEntry) {
      onUpdateStagedEntry(rowKey, nextSnap);
    } else {
      setLocalEdits((prev) => ({
        ...prev,
        [rowKey]: nextSnap,
      }));
    }
    setEditingModelId(null);
  };

  const openRunModal = () => {
    setSelectedToRun(eligibleRows.map((r) => r.rowKey));
    setRerunError(null);
    setShowRunModal(true);
  };

  const toggleRunModel = (key: string) => {
    setSelectedToRun((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]
    );
  };

  const handleConfirmRun = async () => {
    if (!experimentDetail || selectedToRun.length === 0) return;
    setSubmitting(true);
    setRerunError(null);
    try {
      for (const rk of selectedToRun) {
        const row = rowStates.find((r) => r.rowKey === rk);
        if (!row) continue;
        const snap = row.current;
        await reconfigureAndRerunModel(experimentDetail.id, {
          model_id: row.modelId,
          temperature: snap.temperature,
          repeat_penalty: snap.repeat_penalty,
          seed: snap.seed,
          top_k: snap.top_k,
          top_p: snap.top_p,
          num_predict: snap.num_predict,
        });
      }
      setShowRunModal(false);
      onRerunStarted?.();
    } catch (err: any) {
      setRerunError(err?.message || "No se pudieron ejecutar los modelos seleccionados.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <details
        open
        className="group bg-card border border-border rounded-sm overflow-hidden"
      >
        <summary className="list-none cursor-pointer p-3 px-4 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors select-none">
          <div className="flex items-center gap-2 text-xs font-serif font-bold text-foreground">
            <ChevronDown className="w-4 h-4 text-primary transition-transform duration-200 -rotate-90 group-open:rotate-0 shrink-0" />
            <Sliders className="w-4 h-4 text-primary shrink-0" />
            <span>{t("results.modelConfigTitle")}</span>
          </div>
          <Badge
            variant="outline"
            className="text-[10px] font-mono bg-muted text-muted-foreground border-border"
          >
            {rowStates.length} {rowStates.length === 1 ? "modelo" : "modelos"}
          </Badge>
        </summary>

        <div className="p-3 px-4 border-t border-border bg-muted/15 overflow-x-auto space-y-2">
          {rerunError && (
            <div className="p-2 rounded-sm border border-destructive/40 bg-destructive/10 text-xs text-destructive">
              {rerunError}
            </div>
          )}
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-border/60 text-left text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                <th className="py-1.5 pr-4 font-semibold">Modelo</th>
                <th className="py-1.5 px-3 font-semibold whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <Thermometer className="w-3 h-3 text-amber-500" />
                    Temperatura
                  </span>
                </th>
                <th className="py-1.5 px-3 font-semibold whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <Repeat2 className="w-3 h-3 text-blue-500" />
                    repeat_penalty
                  </span>
                </th>
                <th className="py-1.5 px-3 font-semibold whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <Hash className="w-3 h-3 text-muted-foreground" />
                    {t("models.seedLabel")}
                  </span>
                </th>
                <th className="py-1.5 px-3 font-semibold whitespace-nowrap">Otros</th>
                {canEdit && (
                  <th className="py-1.5 pl-3 text-right font-semibold whitespace-nowrap">
                    Acciones
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {rowStates.map(({ rowKey, modelId, isStagedDuplicate, current, isNew, isModified, sameParamsAsExecuted }) => {
                const isOllama = isOllamaModel(modelId);
                const shortName = modelId.startsWith("ollama/")
                  ? modelId.slice("ollama/".length)
                  : modelId.includes("/")
                  ? modelId.split("/").slice(1).join("/")
                  : modelId;

                const perModelOpts = getOllamaParam(perModelOptsMap, modelId) || {};
                const mergedOpts = { ...globalOpts, ...perModelOpts };
                const rawThink = getOllamaParam(thinksMap, modelId);
                const thinkLabel =
                  rawThink === true || rawThink === "true"
                    ? "on"
                    : rawThink === false || rawThink === "false"
                    ? "off"
                    : rawThink != null
                    ? String(rawThink)
                    : null;

                const extras: string[] = [];
                if (thinkLabel) extras.push(`thinking=${thinkLabel}`);
                if (current.num_predict != null) extras.push(`num_predict=${current.num_predict}`);
                if (current.top_k != null) extras.push(`top_k=${current.top_k}`);
                if (current.top_p != null) extras.push(`top_p=${current.top_p}`);
                if (Array.isArray(mergedOpts.stop) && mergedOpts.stop.length > 0) {
                  extras.push(`stop=[${mergedOpts.stop.join(", ")}]`);
                }

                const isEditing = editingModelId === rowKey;

                return (
                  <tr key={rowKey} className="hover:bg-muted/20">
                    <td className="py-1.5 pr-4 font-mono font-semibold text-foreground whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{shortName}</span>
                        {isNew && (
                          <Badge
                            variant="outline"
                            className="text-[9px] px-1.5 py-0 border-primary/40 text-primary bg-primary/5"
                          >
                            Nuevo
                          </Badge>
                        )}
                        {!isNew && isModified && (
                          <Badge
                            variant="outline"
                            className="text-[9px] px-1.5 py-0 border-amber-500/50 text-amber-700 dark:text-amber-300 bg-amber-500/10"
                          >
                            Modificado
                          </Badge>
                        )}
                        {isStagedDuplicate && sameParamsAsExecuted && (
                          <Badge
                            variant="outline"
                            className="text-[9px] px-1.5 py-0 border-border text-muted-foreground bg-muted/40"
                            title="Tiene los mismos parámetros que la ejecución previa. Edita algún parámetro para poder ejecutarlo."
                          >
                            Mismos parámetros
                          </Badge>
                        )}
                      </span>
                    </td>
                    <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                      {isEditing ? (
                        <Input
                          type="number"
                          step="0.05"
                          min="0"
                          max="2"
                          value={draftTemp}
                          onChange={(e) => setDraftTemp(e.target.value)}
                          className="h-7 w-20 text-xs font-mono rounded-sm"
                        />
                      ) : (
                        <span className="text-foreground font-semibold">
                          {(current.temperature ?? 0.8).toFixed(2)}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                      {isEditing ? (
                        isOllama ? (
                          <Input
                            type="number"
                            step="0.05"
                            min="0.5"
                            max="2"
                            value={draftRepeat}
                            onChange={(e) => setDraftRepeat(e.target.value)}
                            className="h-7 w-20 text-xs font-mono rounded-sm"
                          />
                        ) : (
                          <span className="text-muted-foreground">N/A</span>
                        )
                      ) : isOllama ? (
                        <span className="text-foreground font-semibold">
                          {(current.repeat_penalty ?? 1.1).toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">N/A</span>
                      )}
                    </td>
                    <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                      {isEditing ? (
                        isOllama ? (
                          <Input
                            type="number"
                            placeholder="Auto"
                            value={draftSeed}
                            onChange={(e) => setDraftSeed(e.target.value)}
                            className="h-7 w-24 text-xs font-mono rounded-sm"
                          />
                        ) : (
                          <span className="text-muted-foreground">N/A</span>
                        )
                      ) : !isOllama ? (
                        <span className="text-muted-foreground">N/A</span>
                      ) : current.seed != null ? (
                        <span className="text-foreground font-semibold">{String(current.seed)}</span>
                      ) : (
                        <span className="text-muted-foreground">Auto</span>
                      )}
                    </td>
                    <td className="py-1.5 px-3 font-mono text-[10px] text-muted-foreground">
                      {isEditing ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <label className="inline-flex items-center gap-1">
                            <span>top_k</span>
                            <Input
                              type="number"
                              placeholder="—"
                              value={draftTopK}
                              onChange={(e) => setDraftTopK(e.target.value)}
                              className="h-7 w-16 text-xs font-mono rounded-sm"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1">
                            <span>top_p</span>
                            <Input
                              type="number"
                              step="0.05"
                              placeholder="—"
                              value={draftTopP}
                              onChange={(e) => setDraftTopP(e.target.value)}
                              className="h-7 w-16 text-xs font-mono rounded-sm"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1">
                            <span>max_tok</span>
                            <Input
                              type="number"
                              placeholder="—"
                              value={draftNumPredict}
                              onChange={(e) => setDraftNumPredict(e.target.value)}
                              className="h-7 w-20 text-xs font-mono rounded-sm"
                            />
                          </label>
                        </div>
                      ) : extras.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {extras.map((ex) => (
                            <Badge
                              key={ex}
                              variant="outline"
                              className="text-[10px] font-mono bg-background border-border px-1.5 py-0 gap-1"
                            >
                              {ex.startsWith("thinking=") && <Brain className="w-2.5 h-2.5 text-purple-500" />}
                              {ex}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{isOllama ? "—" : "N/A"}</span>
                      )}
                    </td>
                    {canEdit && (
                      <td className="py-1.5 pl-3 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleSaveLocalEdit(rowKey, isStagedDuplicate)}
                              className="h-7 px-2.5 text-[11px] gap-1 rounded-sm"
                              title="Guardar los cambios de parámetros (luego podrás ejecutarlo desde el botón Ejecutar modelos)"
                            >
                              <Check className="w-3 h-3" />
                              <span>Guardar</span>
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => setEditingModelId(null)}
                              className="h-8 w-8 rounded-sm"
                              title="Cancelar"
                            >
                              <X className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Editar parámetros"
                              onClick={() => startEdit(rowKey, current)}
                              className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-sm"
                              title="Editar parámetros de este modelo"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            {(() => {
                              const canDelete = isStagedDuplicate || isNew;
                              const tooltip = canDelete
                                ? "Eliminar este modelo de la tabla"
                                : "No se puede eliminar un modelo inicial con el que se creó el experimento.";
                              const handleDeleteClick = async () => {
                                if (!canDelete) return;
                                if (isStagedDuplicate && onRemoveStagedEntry) {
                                  onRemoveStagedEntry(rowKey);
                                  return;
                                }
                                if (onRemoveStagedEntry) {
                                  onRemoveStagedEntry(rowKey);
                                }
                                if (experimentDetail && isNew) {
                                  try {
                                    await deleteExperimentModel(experimentDetail.id, modelId);
                                  } catch {
                                    // Local-only staged model not yet persisted in DB — ignore
                                  }
                                }
                              };
                              return (
                                <span title={tooltip} className="inline-flex">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label="Eliminar modelo"
                                    disabled={!canDelete}
                                    onClick={handleDeleteClick}
                                    className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-sm disabled:opacity-35 disabled:cursor-not-allowed"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                </span>
                              );
                            })()}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>

      {/* Bottom-right actions bar: + Añadir Modelo & Ejecutar modelos (enabled only if new/modified models exist) */}
      {(onOpenAddModel || canEdit) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onOpenAddModel && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenAddModel}
              className="h-8 text-xs font-medium gap-1.5 border-primary/40 text-primary hover:bg-primary/10 rounded-md cursor-pointer"
              title="Añadir un nuevo modelo o reconfigurar uno existente"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Añadir Modelo</span>
            </Button>
          )}
          {canEdit && (
            <Button
              type="button"
              size="sm"
              disabled={eligibleRows.length === 0 || submitting}
              onClick={openRunModal}
              className="h-8 text-xs font-semibold gap-1.5 rounded-md cursor-pointer disabled:opacity-45"
              title={
                eligibleRows.length === 0
                  ? "Añade un modelo nuevo o modifica los parámetros de uno existente para habilitar la ejecución"
                  : "Seleccionar y ejecutar los modelos nuevos o con parámetros modificados"
              }
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {t("results.runModels")}{eligibleRows.length > 0 ? ` (${eligibleRows.length})` : ""}
              </span>
            </Button>
          )}
        </div>
      )}

      {/* Model selection modal before running */}
      <Dialog open={showRunModal} onOpenChange={(o) => !o && setShowRunModal(false)}>
        <DialogContent className="sm:max-w-md bg-card border-border rounded-sm shadow-none">
          <DialogHeader className="border-b border-border pb-3">
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <Play className="w-4 h-4 text-primary" />
              <span>{t("results.runModels")}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Selecciona qué modelos nuevos o con parámetros modificados quieres ejecutar sobre este experimento.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 max-h-64 overflow-y-auto py-1">
            {eligibleRows.map(({ rowKey, modelId, current, isNew }) => {
              const shortName = modelId.startsWith("ollama/")
                ? modelId.slice("ollama/".length)
                : modelId;
              return (
                <label
                  key={rowKey}
                  className="flex items-center gap-2.5 p-2.5 rounded-sm border border-border bg-background hover:border-primary/50 cursor-pointer text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selectedToRun.includes(rowKey)}
                    onChange={() => toggleRunModel(rowKey)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-semibold text-foreground flex items-center gap-1.5">
                      <span className="truncate">{shortName}</span>
                      <Badge
                        variant="outline"
                        className={`text-[9px] px-1.5 py-0 ${
                          isNew
                            ? "border-primary/40 text-primary bg-primary/5"
                            : "border-amber-500/50 text-amber-700 dark:text-amber-300 bg-amber-500/10"
                        }`}
                      >
                        {isNew ? "Nuevo" : "Modificado"}
                      </Badge>
                    </div>
                    <div className="text-[10px] font-mono text-muted-foreground">
                      temp={(current.temperature ?? 0.8).toFixed(2)} · repeat={(current.repeat_penalty ?? 1.1).toFixed(2)} · seed={current.seed ?? "Auto"}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
          {rerunError && (
            <div className="p-2 rounded-sm border border-destructive/40 bg-destructive/10 text-xs text-destructive">
              {rerunError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setShowRunModal(false)}
              className="h-8 text-xs rounded-sm border-border"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={selectedToRun.length === 0 || submitting}
              onClick={handleConfirmRun}
              className="h-8 text-xs rounded-sm gap-1.5"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>
                {submitting ? "Ejecutando..." : `Ejecutar (${selectedToRun.length})`}
              </span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
