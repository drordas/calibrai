import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Search, X, Cpu, Cloud, Settings2, Thermometer, Repeat2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  fetchConnectionProfiles,
  discoverLocalModels,
  discoverRemoteModels,
  addExperimentModels,
} from "@/services/api";
import type { ExperimentDetail, ModelCatalogItem } from "@/types";

interface AddModelsToExperimentModalProps {
  isOpen: boolean;
  experimentId: string | null;
  experimentName: string;
  existingModelIds: string[];
  onClose: () => void;
  onAdded: (updated: ExperimentDetail) => void;
  onStageModels?: (
    modelIds: string[],
    temps: Record<string, number>,
    penalties: Record<string, number>,
    thinks: Record<string, string | boolean>,
    advOpts: Record<string, Record<string, unknown>>
  ) => void;
}

function normalizeModelId(id: string): string {
  return (id || "").trim().toLowerCase();
}

function bareModelId(id: string): string {
  const norm = normalizeModelId(id);
  const slashIdx = norm.indexOf("/");
  return slashIdx >= 0 ? norm.slice(slashIdx + 1) : norm;
}

function formatProviderLabel(provider: string): string {
  switch (provider.toLowerCase()) {
    case "ollama":
      return "Ollama";
    case "openai":
      return "OpenAI";
    case "gemini":
      return "Gemini";
    case "anthropic":
      return "Anthropic";
    case "openai_compatible":
      return "OpenAI-compat";
    default:
      return provider;
  }
}

interface ModelParamOverride {
  temperature?: number;
  repeat_penalty?: number;
  num_predict?: number;
  top_k?: number;
  top_p?: number;
  seed?: number;
  stop?: string[];
  thinking?: string | boolean;
}

const PROVIDER_ORDER = ["ollama", "openai", "gemini", "anthropic", "openai_compatible"];

export const AddModelsToExperimentModal: React.FC<AddModelsToExperimentModalProps> = ({
  isOpen,
  experimentId,
  experimentName,
  existingModelIds,
  onClose,
  onAdded,
  onStageModels,
}) => {
  const [models, setModels] = useState<ModelCatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedProviders, setSelectedProviders] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modelOverrides, setModelOverrides] = useState<Record<string, ModelParamOverride>>({});
  const [configTarget, setConfigTarget] = useState<ModelCatalogItem | null>(null);
  const [cfgTemp, setCfgTemp] = useState<string>("");
  const [cfgRepeat, setCfgRepeat] = useState<string>("");
  const [cfgNumPredict, setCfgNumPredict] = useState<string>("");
  const [cfgTopK, setCfgTopK] = useState<string>("");
  const [cfgTopP, setCfgTopP] = useState<string>("");
  const [cfgSeed, setCfgSeed] = useState<string>("");
  const [cfgStop, setCfgStop] = useState<string>("");
  const [cfgThinking, setCfgThinking] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds([]);
    setSelectedProviders([]);
    setModelOverrides({});
    setConfigTarget(null);
    setSearch("");
    setError(null);
    setLoading(true);

    (async () => {
      try {
        const merged = new Map<string, ModelCatalogItem>();
        const addItems = (items?: ModelCatalogItem[]) => {
          if (!items) return;
          for (const item of items) {
            if (!merged.has(item.id)) {
              merged.set(item.id, item);
            }
          }
        };

        const profiles = await fetchConnectionProfiles().catch(() => []);
        const ollamaProfiles = profiles.filter((p) => p.provider?.toLowerCase() === "ollama");
        const cloudProfiles = profiles.filter((p) =>
          ["openai", "gemini", "anthropic", "openai_compatible"].includes((p.provider || "").toLowerCase())
        );

        const discoveryTasks: Promise<unknown>[] = [];

        if (ollamaProfiles.length > 0) {
          for (const p of ollamaProfiles) {
            discoveryTasks.push(
              discoverLocalModels(p.ollama_url || undefined, p.id)
                .then((res) => {
                  if (res?.is_online) addItems(res.models);
                })
                .catch(() => {})
            );
          }
        } else {
          discoveryTasks.push(
            discoverLocalModels()
              .then((res) => {
                if (res?.is_online) addItems(res.models);
              })
              .catch(() => {})
          );
        }

        for (const p of cloudProfiles) {
          discoveryTasks.push(
            discoverRemoteModels(p.provider.toLowerCase(), "", p.id)
              .then((res) => {
                if (res?.is_valid) addItems(res.models);
              })
              .catch(() => {})
          );
        }

        await Promise.allSettled(discoveryTasks);
        setModels(Array.from(merged.values()));
      } catch {
        setError("No se pudo cargar el catálogo de modelos configurados");
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen]);

  const { existingExact, existingBare } = useMemo(() => {
    const exact = new Set<string>();
    const bare = new Set<string>();
    for (const id of existingModelIds) {
      const norm = normalizeModelId(id);
      if (!norm) continue;
      exact.add(norm);
      bare.add(bareModelId(norm));
    }
    return { existingExact: exact, existingBare: bare };
  }, [existingModelIds]);

  const isAlreadyExecuted = (id: string) => {
    const norm = normalizeModelId(id);
    if (existingExact.has(norm)) return true;
    return existingBare.has(bareModelId(norm));
  };

  const nonExecutedModels = useMemo(() => {
    // Allow selecting both new models AND already-executed models (for re-configuration / re-runs)
    return models;
  }, [models]);

  const providerOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of nonExecutedModels) {
      const p = (m.provider || "").trim().toLowerCase();
      if (!p) continue;
      counts.set(p, (counts.get(p) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([provider, count]) => ({ provider, count }))
      .sort((a, b) => {
        const ia = PROVIDER_ORDER.indexOf(a.provider);
        const ib = PROVIDER_ORDER.indexOf(b.provider);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.provider.localeCompare(b.provider);
      });
  }, [nonExecutedModels]);

  const availableModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nonExecutedModels.filter((m) => {
      const p = (m.provider || "").trim().toLowerCase();
      if (selectedProviders.length > 0 && !selectedProviders.includes(p)) {
        return false;
      }
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q)
      );
    });
  }, [nonExecutedModels, selectedProviders, search]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !experimentId) return null;

  const toggleProvider = (provider: string) => {
    setSelectedProviders((prev) =>
      prev.includes(provider)
        ? prev.filter((item) => item !== provider)
        : [...prev, provider]
    );
  };

  const toggleModel = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const hasOverride = (id: string) => {
    const o = modelOverrides[id];
    if (!o) return false;
    return Object.values(o).some((v) => v !== undefined && v !== null && (!Array.isArray(v) || v.length > 0));
  };

  const openModelConfig = (m: ModelCatalogItem) => {
    const existing = modelOverrides[m.id] || {};
    setCfgTemp(existing.temperature !== undefined ? String(existing.temperature) : "");
    setCfgRepeat(existing.repeat_penalty !== undefined ? String(existing.repeat_penalty) : "");
    setCfgNumPredict(existing.num_predict !== undefined ? String(existing.num_predict) : "");
    setCfgTopK(existing.top_k !== undefined ? String(existing.top_k) : "");
    setCfgTopP(existing.top_p !== undefined ? String(existing.top_p) : "");
    setCfgSeed(existing.seed !== undefined ? String(existing.seed) : "");
    setCfgStop(existing.stop && existing.stop.length > 0 ? existing.stop.join(", ") : "");
    setCfgThinking(
      existing.thinking !== undefined && existing.thinking !== null
        ? String(existing.thinking)
        : ""
    );
    setConfigTarget(m);
  };

  const handleSaveModelConfig = (e: React.FormEvent) => {
    e.preventDefault();
    if (!configTarget) return;
    const next: ModelParamOverride = {};
    if (cfgTemp.trim() !== "" && Number.isFinite(Number(cfgTemp))) {
      next.temperature = Math.min(2, Math.max(0, Number(cfgTemp)));
    }
    if (cfgRepeat.trim() !== "" && Number.isFinite(Number(cfgRepeat))) {
      next.repeat_penalty = Math.min(2, Math.max(0, Number(cfgRepeat)));
    }
    if (cfgNumPredict.trim() !== "" && Number.isFinite(Number(cfgNumPredict))) {
      next.num_predict = Math.round(Number(cfgNumPredict));
    }
    if (cfgTopK.trim() !== "" && Number.isFinite(Number(cfgTopK))) {
      next.top_k = Math.round(Number(cfgTopK));
    }
    if (cfgTopP.trim() !== "" && Number.isFinite(Number(cfgTopP))) {
      next.top_p = Math.min(1, Math.max(0, Number(cfgTopP)));
    }
    if (cfgSeed.trim() !== "" && Number.isFinite(Number(cfgSeed))) {
      next.seed = Math.round(Number(cfgSeed));
    }
    const stopList = cfgStop
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (stopList.length > 0) {
      next.stop = stopList;
    }
    if (cfgThinking.trim() !== "") {
      if (cfgThinking === "true") next.thinking = true;
      else if (cfgThinking === "false") next.thinking = false;
      else next.thinking = cfgThinking;
    }

    setModelOverrides((prev) => {
      const updated = { ...prev };
      if (Object.keys(next).length > 0) {
        updated[configTarget.id] = next;
      } else {
        delete updated[configTarget.id];
      }
      return updated;
    });
    if (!selectedIds.includes(configTarget.id)) {
      setSelectedIds((prev) => [...prev, configTarget.id]);
    }
    setConfigTarget(null);
  };

  const handleResetModelConfig = () => {
    if (!configTarget) return;
    setModelOverrides((prev) => {
      const updated = { ...prev };
      delete updated[configTarget.id];
      return updated;
    });
    setConfigTarget(null);
  };

  const handleConfirm = async () => {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const temps: Record<string, number> = {};
      const penalties: Record<string, number> = {};
      const thinks: Record<string, string | boolean> = {};
      const advOpts: Record<string, Record<string, unknown>> = {};

      for (const id of selectedIds) {
        const o = modelOverrides[id];
        if (!o) continue;
        if (o.temperature !== undefined) temps[id] = o.temperature;
        if (o.repeat_penalty !== undefined) penalties[id] = o.repeat_penalty;
        if (o.thinking !== undefined) thinks[id] = o.thinking;
        const extra: Record<string, unknown> = {};
        if (o.num_predict !== undefined) extra.num_predict = o.num_predict;
        if (o.top_k !== undefined) extra.top_k = o.top_k;
        if (o.top_p !== undefined) extra.top_p = o.top_p;
        if (o.seed !== undefined) extra.seed = o.seed;
        if (o.stop && o.stop.length > 0) extra.stop = o.stop;
        if (Object.keys(extra).length > 0) advOpts[id] = extra;
      }

      if (onStageModels) {
        onStageModels(selectedIds, temps, penalties, thinks, advOpts);
        onClose();
        return;
      }

      const updated = await addExperimentModels(
        experimentId,
        selectedIds,
        Object.keys(temps).length > 0 ? temps : undefined,
        Object.keys(penalties).length > 0 ? penalties : undefined,
        Object.keys(thinks).length > 0 ? thinks : undefined,
        Object.keys(advOpts).length > 0 ? advOpts : undefined
      );
      onAdded(updated);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al añadir modelos");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-models-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/90 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-sm border border-border bg-card shadow-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20">
          <div>
            <h3 id="add-models-modal-title" className="text-sm font-semibold text-foreground">
              Añadir Modelo al experimento
            </h3>
            <p className="text-xs text-muted-foreground truncate max-w-md">
              {experimentName} · {onStageModels ? "Se añadirán al panel Configuración de Modelos para editarlos y lanzarlos cuando quieras." : "Se ejecutarán solo los modelos nuevos con el mismo dataset y prompt."}
            </p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Cerrar" onClick={onClose} className="h-9 w-9 sm:h-7 sm:w-7 cursor-pointer">
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="p-4 space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar modelo o proveedor (ollama, openai, anthropic...)"
              className="pl-8 h-8 text-xs"
            />
          </div>

          {!loading && providerOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por conector">
              {providerOptions.map(({ provider, count }) => {
                const active = selectedProviders.includes(provider);
                return (
                  <button
                    key={provider}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleProvider(provider)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-primary text-primary-foreground border-primary hover:bg-primary/90"
                        : "bg-background text-muted-foreground border-border hover:bg-muted/60 hover:text-foreground"
                    }`}
                  >
                    {provider === "ollama" ? (
                      <Cpu className="w-3 h-3 shrink-0" />
                    ) : (
                      <Cloud className="w-3 h-3 shrink-0" />
                    )}
                    <span>{formatProviderLabel(provider)}</span>
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        active ? "text-primary-foreground/80" : "text-muted-foreground/80"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {error && (
            <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5">
              {error}
            </div>
          )}

          <div className="max-h-72 overflow-y-auto border border-border rounded-sm divide-y divide-border/60">
            {loading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Cargando modelos disponibles...</span>
              </div>
            ) : availableModels.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No hay otros modelos disponibles que no estén ya en el experimento.
              </div>
            ) : (
              availableModels.map((m) => {
                const checked = selectedIds.includes(m.id);
                const customized = hasOverride(m.id);
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-muted/40 text-xs"
                  >
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleModel(m.id)}
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-foreground truncate flex items-center gap-1.5">
                          <span className="truncate">{m.name}</span>
                          {isAlreadyExecuted(m.id) && (
                            <Badge variant="outline" className="text-[9px] px-1 py-0 border-primary/40 text-primary bg-primary/5 shrink-0">
                              Ya ejecutado
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-muted-foreground truncate">{m.id}</div>
                      </div>
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openModelConfig(m)}
                        className={`inline-flex items-center justify-center h-9 w-9 sm:h-6 sm:w-6 rounded-sm border transition-colors cursor-pointer ${
                          customized
                            ? "border-primary/50 bg-primary/15 text-primary hover:bg-primary/25"
                            : "border-border bg-background text-muted-foreground hover:text-foreground hover:bg-muted/60"
                        }`}
                        title={
                          customized
                            ? "Parámetros personalizados (pulsa para editar o restaurar los del experimento)"
                            : "Configurar parámetros individuales (opcional; si no se modifica, mantiene los del experimento)"
                        }
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                      </button>
                      <Badge variant="outline" className="text-[10px] shrink-0 gap-1">
                        {m.provider === "ollama" ? <Cpu className="w-2.5 h-2.5" /> : <Cloud className="w-2.5 h-2.5" />}
                        {m.provider}
                      </Badge>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-muted/10">
          <span className="text-xs text-muted-foreground">
            {selectedIds.length} seleccionado{selectedIds.length === 1 ? "" : "s"}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} className="h-8 text-xs cursor-pointer">
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={selectedIds.length === 0 || submitting}
              onClick={handleConfirm}
              className="h-8 text-xs gap-1.5 cursor-pointer"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{submitting ? "Añadiendo..." : onStageModels ? "Añadir a la tabla" : "Añadir y ejecutar"}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Per-model parameter override dialog */}
      <Dialog
        open={Boolean(configTarget)}
        onOpenChange={(open) => !open && setConfigTarget(null)}
      >
        <DialogContent
          className="w-[calc(100vw-2rem)] sm:max-w-xl bg-card border-border overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DialogHeader className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Settings2 className="w-4 h-4 text-primary shrink-0" />
              <span>Configuración individual</span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed whitespace-normal break-words">
              <span className="font-mono font-semibold text-foreground">{configTarget?.name}</span> · Los campos que dejes vacíos mantendrán la configuración del experimento.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveModelConfig} className="space-y-4 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
              <div className="space-y-2 min-w-0 sm:col-span-2">
                <Label htmlFor="add-cfg-temp" className="text-[11px] font-semibold flex items-center gap-1.5">
                  <Thermometer className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>temperature</span>
                </Label>
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-bold text-primary w-14 shrink-0">
                    {cfgTemp !== "" && Number.isFinite(Number(cfgTemp)) ? Number(cfgTemp).toFixed(2) : "Exp."}
                  </span>
                  <Slider
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={[cfgTemp !== "" && Number.isFinite(Number(cfgTemp)) ? Math.min(1.5, Math.max(0, Number(cfgTemp))) : 0]}
                    onValueChange={([val]) => setCfgTemp(String(val))}
                    className="flex-1"
                  />
                  <Input
                    id="add-cfg-temp"
                    type="number"
                    min={0}
                    max={2}
                    step={0.05}
                    placeholder="Exp."
                    value={cfgTemp}
                    onChange={(e) => setCfgTemp(e.target.value)}
                    className="w-16 h-7 text-[11px] font-mono p-1 text-center bg-background border-border/80"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCfgTemp("")}
                    className="h-7 px-2 text-[10px] text-muted-foreground hover:text-foreground border border-border/40 shrink-0"
                    title="Mantener valor del experimento"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </Button>
                </div>
              </div>

              <div className="space-y-2 min-w-0 sm:col-span-2">
                <Label htmlFor="add-cfg-repeat" className="text-[11px] font-semibold flex items-center gap-1.5">
                  <Repeat2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span>repeat_penalty</span>
                </Label>
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-bold text-primary w-14 shrink-0">
                    {cfgRepeat !== "" && Number.isFinite(Number(cfgRepeat)) ? Number(cfgRepeat).toFixed(2) : "Exp."}
                  </span>
                  <Slider
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={[cfgRepeat !== "" && Number.isFinite(Number(cfgRepeat)) ? Math.min(2.0, Math.max(0.5, Number(cfgRepeat))) : 1.1]}
                    onValueChange={([val]) => setCfgRepeat(String(val))}
                    className="flex-1"
                  />
                  <Input
                    id="add-cfg-repeat"
                    type="number"
                    min={0}
                    max={2}
                    step={0.05}
                    placeholder="Exp."
                    value={cfgRepeat}
                    onChange={(e) => setCfgRepeat(e.target.value)}
                    className="w-16 h-7 text-[11px] font-mono p-1 text-center bg-background border-border/80"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCfgRepeat("")}
                    className="h-7 px-2 text-[10px] text-muted-foreground hover:text-foreground border border-border/40 shrink-0"
                    title="Mantener valor del experimento"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </Button>
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <Label htmlFor="add-cfg-num-predict" className="text-[11px] font-medium">num_predict</Label>
                <Input
                  id="add-cfg-num-predict"
                  type="number"
                  step={1}
                  placeholder="Del experimento"
                  value={cfgNumPredict}
                  onChange={(e) => setCfgNumPredict(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <Label htmlFor="add-cfg-seed" className="text-[11px] font-medium">semilla</Label>
                <Input
                  id="add-cfg-seed"
                  type="number"
                  step={1}
                  placeholder="Del experimento"
                  value={cfgSeed}
                  onChange={(e) => setCfgSeed(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <Label htmlFor="add-cfg-top-k" className="text-[11px] font-medium">top_k</Label>
                <Input
                  id="add-cfg-top-k"
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  placeholder="Del experimento"
                  value={cfgTopK}
                  onChange={(e) => setCfgTopK(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <Label htmlFor="add-cfg-top-p" className="text-[11px] font-medium">top_p</Label>
                <Input
                  id="add-cfg-top-p"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  placeholder="Del experimento"
                  value={cfgTopP}
                  onChange={(e) => setCfgTopP(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>

              <div className="space-y-1 min-w-0 sm:col-span-2">
                <Label htmlFor="add-cfg-stop" className="text-[11px] font-medium">stop (separadas por coma)</Label>
                <Input
                  id="add-cfg-stop"
                  type="text"
                  placeholder="Del experimento (ej: ###, </think>)"
                  value={cfgStop}
                  onChange={(e) => setCfgStop(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>

              {configTarget?.thinking_values && configTarget.thinking_values.length > 0 && (
                <div className="space-y-1 min-w-0 sm:col-span-2">
                  <Label htmlFor="add-cfg-thinking" className="text-[11px] font-medium">thinking</Label>
                  <select
                    id="add-cfg-thinking"
                    value={cfgThinking}
                    onChange={(e) => setCfgThinking(e.target.value)}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-mono"
                  >
                    <option value="">Mantener del experimento</option>
                    {configTarget.thinking_values.map((tv) => (
                      <option key={String(tv)} value={String(tv)}>
                        {String(tv) === "false" ? "Desactivado (false)" : String(tv)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <DialogFooter className="flex flex-row items-center justify-between sm:justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetModelConfig}
                className="h-8 text-xs gap-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Usar del experimento</span>
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfigTarget(null)}
                  className="h-8 text-xs cursor-pointer"
                >
                  Cancelar
                </Button>
                <Button type="submit" size="sm" className="h-8 text-xs cursor-pointer">
                  Guardar
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
