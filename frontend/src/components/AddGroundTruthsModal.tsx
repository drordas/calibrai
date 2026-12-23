import React, { useEffect, useState } from "react";
import { Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  addExperimentGroundTruths,
  CompatibleGroundTruth,
  fetchCompatibleGroundTruths,
} from "@/services/api";
import type { ExperimentDetail } from "@/types";

interface AddGroundTruthsModalProps {
  isOpen: boolean;
  experimentId: string | null;
  datasetId: string | undefined;
  linkedGroundTruthIds: string[];
  onClose: () => void;
  onAdded: (updated: ExperimentDetail) => void;
}

export const AddGroundTruthsModal: React.FC<AddGroundTruthsModalProps> = ({
  isOpen,
  experimentId,
  datasetId,
  linkedGroundTruthIds,
  onClose,
  onAdded,
}) => {
  const [compatibleGts, setCompatibleGts] = useState<CompatibleGroundTruth[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !datasetId) return;
    setSelectedIds([]);
    setError(null);
    setLoading(true);
    fetchCompatibleGroundTruths(datasetId)
      .then((allCompat) => {
        const linkedSet = new Set(linkedGroundTruthIds);
        setCompatibleGts(allCompat.filter((g) => !linkedSet.has(g.dataset_id)));
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Error al cargar corpus compatibles")
      )
      .finally(() => setLoading(false));
  }, [isOpen, datasetId, linkedGroundTruthIds]);

  if (!isOpen || !experimentId || !datasetId) return null;

  const handleConfirm = async () => {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const updated = await addExperimentGroundTruths(experimentId, selectedIds);
      onAdded(updated);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al añadir corpus de validación");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <Card
        className="w-full max-w-lg bg-card border-border shadow-none"
        onClick={(e) => e.stopPropagation()}
      >
        <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold">
              Añadir Corpus de Validación (Ground Truth)
            </CardTitle>
            <CardDescription className="text-xs">
              Solo muestra corpus compatibles con el dataset del experimento. Recalcula métricas sin coste de LLM.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cerrar"
            onClick={onClose}
            className="h-9 w-9 sm:h-7 sm:w-7 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </Button>
        </CardHeader>
        <CardContent className="p-4 space-y-3">
          {error && (
            <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm px-2.5 py-1.5">
              {error}
            </div>
          )}
          <div className="max-h-64 overflow-y-auto border border-border rounded-sm divide-y divide-border/60">
            {loading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Buscando corpus compatibles...</span>
              </div>
            ) : compatibleGts.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No hay otros corpus Ground Truth compatibles disponibles para añadir.
              </div>
            ) : (
              compatibleGts.map((gt) => {
                const checked = selectedIds.includes(gt.dataset_id);
                return (
                  <label
                    key={gt.dataset_id}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-muted/40 cursor-pointer text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() =>
                          setSelectedIds((prev) =>
                            prev.includes(gt.dataset_id)
                              ? prev.filter((x) => x !== gt.dataset_id)
                              : [...prev, gt.dataset_id]
                          )
                        }
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-foreground truncate">{gt.dataset_name}</div>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {gt.common_ids_count} filas coincidentes ({gt.overlap_percentage}%)
                        </div>
                      </div>
                    </div>
                  </label>
                );
              })
            )}
          </div>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-8 text-xs cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={selectedIds.length === 0 || submitting}
              onClick={handleConfirm}
              className="h-8 text-xs gap-1.5 cursor-pointer"
            >
              {submitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{submitting ? "Añadiendo..." : "Añadir y recalcular"}</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
