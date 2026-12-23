import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Search, X, Cpu, Cloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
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
}

function normalizeModelId(id: string): string {
  return (id || "").trim().toLowerCase();
}

function bareModelId(id: string): string {
  const norm = normalizeModelId(id);
  const slashIdx = norm.indexOf("/");
  return slashIdx >= 0 ? norm.slice(slashIdx + 1) : norm;
}

export const AddModelsToExperimentModal: React.FC<AddModelsToExperimentModalProps> = ({
  isOpen,
  experimentId,
  experimentName,
  existingModelIds,
  onClose,
  onAdded,
}) => {
  const [models, setModels] = useState<ModelCatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds([]);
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

  const availableModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (isAlreadyExecuted(m.id)) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q)
      );
    });
  }, [models, existingExact, existingBare, search]);

  if (!isOpen || !experimentId) return null;

  const toggleModel = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleConfirm = async () => {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const updated = await addExperimentModels(experimentId, selectedIds);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-md border border-border bg-card shadow-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Añadir LLM al experimento
            </h3>
            <p className="text-xs text-muted-foreground truncate max-w-md">
              {experimentName} · Se ejecutarán solo los modelos nuevos con el mismo dataset y prompt.
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} className="h-9 w-9 sm:h-7 sm:w-7 cursor-pointer">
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
                return (
                  <label
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-muted/40 cursor-pointer text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleModel(m.id)}
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-foreground truncate">{m.name}</div>
                        <div className="text-[11px] font-mono text-muted-foreground truncate">{m.id}</div>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-[10px] shrink-0 gap-1">
                      {m.provider === "ollama" ? <Cpu className="w-2.5 h-2.5" /> : <Cloud className="w-2.5 h-2.5" />}
                      {m.provider}
                    </Badge>
                  </label>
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
              <span>{submitting ? "Lanzando..." : "Añadir y ejecutar"}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
