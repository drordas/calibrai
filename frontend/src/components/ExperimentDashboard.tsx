import React, { useState, useEffect, useRef } from "react";
import {
  ExperimentSummary,
  ExperimentDetail,
  ModelCatalogItem,
  ShareEntry,
  ShareUser,
} from "../types";
import {
  fetchExperiments,
  fetchExperimentDetail,
  pauseExperiment,
  resumeExperiment,
  retryFailedExperiment,
  updateExperimentRetryConfig,
  toggleOmitExperimentModel,
  deleteExperimentModel,
  deleteExperiment,
  renameExperiment,
  fetchDatasetShares,
  fetchExperimentShares,
  revokeExperimentShare,
  updateExperimentShareMode,
  shareExperimentWithUser,
  respondToExperimentShare,
} from "../services/api";
import { ShareableUserItem, ShareUserPicker } from "./ShareUserPicker";
import { AddModelsToExperimentModal } from "./AddModelsToExperimentModal";
import { useTranslation } from "../i18n";
import {
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Plus,
  Layers,
  Bot,
  FileCode,
  Clock,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  RefreshCw,
  Zap,
  ListOrdered,
  Loader2,
  Database,
  ChevronDown,
  Share2,
  Users,
  Check,
  X,
  FlaskConical,
  LayoutTemplate,
  Plug,
  Pencil,
} from "lucide-react";
import { DashboardDatasetsModal } from "./DashboardDatasetsModal";
import { DashboardConnectionsModal } from "./DashboardConnectionsModal";
import { SharedAccessModal } from "./SharedAccessModal";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Card,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

interface ExperimentDashboardProps {
  onNewExperiment: () => void;
  onNewFromTemplate?: () => void;
  onNewTemplate?: () => void;
  onUseAsTemplate?: (exp: ExperimentSummary) => void;
  onInspectExperimentResults: (exp: ExperimentDetail) => void;
  availableModels: ModelCatalogItem[];
  openDatasetsSignal?: number;
  onDatasetsChanged?: () => void;
  demoExperiments?: ExperimentSummary[];
}

export const ExperimentDashboard: React.FC<ExperimentDashboardProps> = ({
  onNewExperiment,
  onNewFromTemplate,
  onNewTemplate,
  onUseAsTemplate,
  onInspectExperimentResults,
  availableModels,
  openDatasetsSignal = 0,
  onDatasetsChanged,
  demoExperiments,
}) => {
  const { t } = useTranslation();
  const [realExperiments, setExperiments] = useState<ExperimentSummary[]>([]);
  const experiments = demoExperiments ?? realExperiments;
  const [loading, setLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [activeExpDetail, setActiveExpDetail] = useState<ExperimentDetail | null>(null);
  const [showDetailModal, setShowDetailModal] = useState<boolean>(false);
  const [showCreateMenu, setShowCreateMenu] = useState<boolean>(false);
  const [showDatasetsModal, setShowDatasetsModal] = useState<boolean>(false);
  const [showConnectionsModal, setShowConnectionsModal] = useState<boolean>(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [selectedRetryModels, setSelectedRetryModels] = useState<Record<string, string[]>>({});
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [dashboardFeedback, setDashboardFeedback] = useState<string | null>(null);

  // Share Experiment state
  const [shareExpTarget, setShareExpTarget] = useState<ExperimentSummary | null>(null);
  const [shareDatasetMode, setShareDatasetMode] = useState<"view" | "edit" | "copy">("view");
  const [templateDatasetShares, setTemplateDatasetShares] = useState<ShareEntry[]>([]);
  const [accessModalExp, setAccessModalExp] = useState<ExperimentSummary | null>(null);
  const [addModelExp, setAddModelExp] = useState<ExperimentSummary | null>(null);
  const [deleteModelTarget, setDeleteModelTarget] = useState<{
    expId: string;
    modelId: string;
    shortName: string;
  } | null>(null);
  const [deletingModel, setDeletingModel] = useState<boolean>(false);
  const [deleteExpTarget, setDeleteExpTarget] = useState<ExperimentSummary | null>(null);
  const [deletingExp, setDeletingExp] = useState<boolean>(false);
  const [renameTarget, setRenameTarget] = useState<ExperimentSummary | null>(null);
  const [renameInput, setRenameInput] = useState<string>("");
  const [renaming, setRenaming] = useState<boolean>(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [shareExpMode, setShareExpMode] = useState<"view" | "edit" | "copy">("view");
  const [selectedShareExpUser, setSelectedShareExpUser] = useState<ShareableUserItem | null>(null);
  const [activeExpShares, setActiveExpShares] = useState<ShareEntry[]>([]);
  const [sharingUserId, setSharingUserId] = useState<number | null>(null);
  const [revokingShareId, setRevokingShareId] = useState<number | null>(null);
  const [respondingShareId, setRespondingShareId] = useState<number | null>(null);

  useEffect(() => {
    if (openDatasetsSignal > 0) {
      setShowDatasetsModal(true);
    }
  }, [openDatasetsSignal]);

  // Load all experiments on mount and on poll so tab & dropdown counts stay accurate
  const isFetchingListRef = useRef(false);
  const loadExperimentsList = async () => {
    if (isFetchingListRef.current) return;
    isFetchingListRef.current = true;
    try {
      const data = await fetchExperiments();
      setExperiments(data);
    } catch (err) {
      console.error("Error loading experiments:", err);
    } finally {
      isFetchingListRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    loadExperimentsList();
    // Poll every 3 seconds to keep progress and queue state live
    const interval = setInterval(loadExperimentsList, 3000);
    return () => clearInterval(interval);
  }, []);

  // Handle Pause
  const handlePause = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setActionLoadingId(id);
    setDashboardError(null);
    try {
      await pauseExperiment(id);
      await loadExperimentsList();
    } catch (err: any) {
      console.error("Error pausing experiment:", err);
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setActionLoadingId(null);
    }
  };

  // Handle Resume
  const handleResume = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setActionLoadingId(id);
    setDashboardError(null);
    try {
      await resumeExperiment(id);
      await loadExperimentsList();
    } catch (err: any) {
      console.error("Error resuming experiment:", err);
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setActionLoadingId(null);
    }
  };

  // Handle Retry Failed Samples (supports selective modelIds)
  const handleRetryFailed = async (id: string, modelIds: string[] | undefined, e: React.MouseEvent) => {
    e.stopPropagation();
    setActionLoadingId(id);
    setDashboardError(null);
    try {
      await retryFailedExperiment(id, modelIds);
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleOmitModel = async (
    expId: string,
    modelId: string,
    omit: boolean,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    setActionLoadingId(expId);
    setDashboardError(null);
    try {
      await toggleOmitExperimentModel(expId, modelId, omit);
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDeleteModel = (
    expId: string,
    modelId: string,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    const shortName = modelId.split("/").pop() || modelId;
    setDeleteModelTarget({ expId, modelId, shortName });
  };

  const confirmDeleteModel = async () => {
    if (!deleteModelTarget) return;
    const { expId, modelId } = deleteModelTarget;
    setDeletingModel(true);
    setActionLoadingId(expId);
    setDashboardError(null);
    try {
      await deleteExperimentModel(expId, modelId);
      setDeleteModelTarget(null);
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setDeletingModel(false);
      setActionLoadingId(null);
    }
  };

  const handleChangeRetryMode = async (
    expId: string,
    mode: "auto" | "manual" | "omit",
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    setActionLoadingId(expId);
    setDashboardError(null);
    try {
      await updateExperimentRetryConfig(expId, { mode });
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setActionLoadingId(null);
    }
  };

  // Handle Delete
  const handleDelete = (exp: ExperimentSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeleteExpTarget(exp);
  };

  const confirmDeleteExp = async () => {
    if (!deleteExpTarget) return;
    const id = deleteExpTarget.id;
    setDeletingExp(true);
    setActionLoadingId(id);
    setDashboardError(null);
    setDashboardFeedback(null);
    try {
      await deleteExperiment(id);
      setDeleteExpTarget(null);
      await loadExperimentsList();
      if (activeExpDetail?.id === id) {
        setShowDetailModal(false);
      }
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setDeletingExp(false);
      setActionLoadingId(null);
    }
  };

  const handleOpenShareExp = async (exp: ExperimentSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setShareExpTarget(exp);
    setShareExpMode("view");
    setShareDatasetMode("view");
    setActiveExpShares([]);
    setTemplateDatasetShares([]);
    setDashboardError(null);
    setDashboardFeedback(null);
    try {
      const [shares, dsShares] = await Promise.all([
        fetchExperimentShares(exp.id).catch(() => []),
        exp.status === "draft" && exp.dataset_id
          ? fetchDatasetShares(exp.dataset_id).catch(() => [])
          : Promise.resolve([]),
      ]);
      setActiveExpShares(shares);
      setTemplateDatasetShares(dsShares);
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
      setShareExpTarget(null);
    }
  };

  const handleShareExpWithUser = async (targetUser: ShareUser) => {
    if (!shareExpTarget) return;
    setSharingUserId(targetUser.id);
    try {
      const isTemplate = shareExpTarget.status === "draft";
      const existingDsShare = isTemplate
        ? templateDatasetShares.find((s) => s.target_user_id === targetUser.id)
        : undefined;
      await shareExperimentWithUser(
        shareExpTarget.id,
        targetUser.id,
        shareExpMode,
        isTemplate && !existingDsShare ? shareDatasetMode : undefined
      );
      setShareExpTarget(null);
      setDashboardFeedback(
        isTemplate
          ? `Plantilla compartida con @${targetUser.username}.`
          : t("dashboardDatasets.shareExpSuccess", { username: targetUser.username })
      );
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setSharingUserId(null);
    }
  };

  const handleRevokeExpShare = async (shareId: number) => {
    if (!shareExpTarget) return;
    setRevokingShareId(shareId);
    try {
      await revokeExperimentShare(shareExpTarget.id, shareId);
      setActiveExpShares((prev) => prev.filter((s) => s.id !== shareId));
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setRevokingShareId(null);
    }
  };

  const handleRespondExpShare = async (shareId: number, accept: boolean, e: React.MouseEvent) => {
    e.stopPropagation();
    setRespondingShareId(shareId);
    try {
      await respondToExperimentShare(shareId, accept);
      await loadExperimentsList();
    } catch (err: any) {
      setDashboardError(err?.message || t("common.error"));
    } finally {
      setRespondingShareId(null);
    }
  };

  const getExpModeLabel = (mode?: string | null) => {
    if (mode === "edit") return t("dashboardDatasets.modeShortEdit");
    if (mode === "copy") return t("dashboardDatasets.modeShortCopy");
    return t("dashboardDatasets.modeShortView");
  };

  // Open detail / live stream inspector (or go straight to results if completed)
  const handleViewDetail = async (expSummary: ExperimentSummary) => {
    try {
      const detail = await fetchExperimentDetail(expSummary.id);
      const totalRows = Math.max(1, detail.total_samples || detail.sample_size || 1);
      const omittedSet = new Set<string>([
        ...(detail.eval_spec?.omitted_models || []),
        ...(detail.eval_spec?.permanent_failed_models || []),
      ]);
      const hasCompletedCleanModel = Boolean(
        detail.summaries &&
          Object.entries(detail.summaries).some(([mId, s]) => {
            if (!s || omittedSet.has(mId)) return false;
            const summarySamples = s.total_samples ?? 0;
            const okRate = Math.min(s.success_rate ?? 100, s.json_validity_rate ?? 100);
            const failedCount = s.failed_samples ?? (okRate < 100 ? 1 : 0);
            return summarySamples >= totalRows && failedCount === 0 && okRate >= 100;
          })
      );
      if (detail.status === "completed" || hasCompletedCleanModel) {
        onInspectExperimentResults(detail);
      } else {
        setActiveExpDetail(detail);
        setShowDetailModal(true);
      }
    } catch (err: any) {
      console.error("Error loading experiment detail:", err);
      setDashboardError(err?.message || t("common.error"));
    }
  };

  // Helper status badge renderer
  const renderStatusBadge = (status: string, progress: number) => {
    switch (status) {
      case "running":
        return (
          <Badge variant="outline" className="border-border bg-muted/40 text-foreground text-[11px] font-medium gap-1.5 py-0.5 rounded-md">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>{t("dashboard.statusRunning", { progress: Math.min(99, Math.floor(progress)) })}</span>
          </Badge>
        );
      case "queued":
        return (
          <Badge variant="outline" className="border-border bg-muted/20 text-muted-foreground text-[11px] font-medium gap-1.5 py-0.5 rounded-md">
            <Clock className="w-3 h-3 text-muted-foreground" />
            <span>{t("dashboard.statusQueued")}</span>
          </Badge>
        );
      case "paused":
        return (
          <Badge variant="outline" className="border-border bg-muted/30 text-muted-foreground text-[11px] font-medium gap-1.5 py-0.5 rounded-md">
            <Pause className="w-3 h-3 text-muted-foreground" />
            <span>{t("dashboard.statusPaused")}</span>
          </Badge>
        );
      case "completed":
        return (
          <Badge variant="outline" className="border-border bg-muted/60 text-foreground text-[11px] font-medium gap-1.5 py-0.5 rounded-md">
            <CheckCircle2 className="w-3 h-3 text-muted-foreground" />
            <span>{t("dashboard.statusCompleted")}</span>
          </Badge>
        );
      case "failed":
        return (
          <Badge variant="destructive" className="text-[11px] font-medium gap-1.5 py-0.5 rounded-md">
            <AlertCircle className="w-3 h-3" />
            <span>{t("dashboard.statusFailed")}</span>
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary text-[11px] font-medium gap-1.5 py-0.5 rounded-md">
            <FileCode className="w-3 h-3" />
            <span>{t("templates.badgeLabel")}</span>
          </Badge>
        );
    }
  };

  const runningCount = experiments.filter((e) => e.status === "running").length;
  const queuedCount = experiments.filter((e) => e.status === "queued").length;
  const pausedCount = experiments.filter((e) => e.status === "paused").length;
  const completedCount = experiments.filter((e) => e.status === "completed").length;
  const draftCount = experiments.filter((e) => e.status === "draft").length;

  return (
    <div className="space-y-6">
      {/* Top Editorial Monograph Abstract & Overview Command Section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-6 border-b-2 border-foreground/85">
        <div className="lg:col-span-5 p-5 rounded-none bg-secondary/60 border border-border ring-1 ring-inset ring-primary/25 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <h1 className="font-serif text-2xl font-bold tracking-tight text-foreground">
              {t("dashboard.title")}
            </h1>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t("dashboard.subtitle")}
            </p>
          </div>
          <div className="pt-2 grid grid-cols-1 sm:inline-grid sm:grid-cols-2 gap-2">
            {/* + Crear Experimento (click or hover opens 2 equal-width options) */}
            <div
              className="relative"
              onMouseEnter={() => setShowCreateMenu(true)}
              onMouseLeave={() => setShowCreateMenu(false)}
            >
              <Button
                type="button"
                data-tour="tour-new-experiment"
                onClick={() => setShowCreateMenu((prev) => !prev)}
                aria-expanded={showCreateMenu}
                className="h-9 w-full justify-start px-3.5 text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5 rounded-sm cursor-pointer transition-colors"
              >
                <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t("dashboard.createExperiment")}</span>
                <ChevronDown className="w-3.5 h-3.5 ml-auto opacity-80 shrink-0" />
              </Button>

              {showCreateMenu && (
                <div className="absolute left-0 top-full pt-1 z-30 min-w-full w-max">
                  <div className="bg-card border border-border rounded-sm p-1 flex flex-col gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setShowCreateMenu(false);
                        onNewExperiment();
                      }}
                      className="h-8 w-full justify-start px-2.5 text-xs font-medium text-foreground hover:bg-muted gap-2 rounded-sm cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>{t("dashboardDatasets.newExperimentOption")}</span>
                    </Button>
                    {onNewFromTemplate && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setShowCreateMenu(false);
                          onNewFromTemplate();
                        }}
                        className="h-8 w-full justify-start px-2.5 text-xs font-medium text-foreground hover:bg-muted gap-2 rounded-sm cursor-pointer"
                      >
                        <FileCode className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span>{t("dashboardDatasets.fromTemplateOption")}</span>
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {onNewTemplate && (
              <Button
                type="button"
                variant="outline"
                data-tour="tour-new-template"
                onClick={onNewTemplate}
                className="h-9 w-full justify-start px-3.5 text-xs font-semibold border-border bg-card hover:bg-muted text-foreground gap-1.5 rounded-sm cursor-pointer transition-colors"
              >
                <LayoutTemplate className="w-3.5 h-3.5 text-primary shrink-0" />
                <span>{t("templates.createTemplate")}</span>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              data-tour="tour-datasets"
              onClick={() => setShowDatasetsModal(true)}
              className="h-9 w-full justify-start px-3.5 text-xs font-semibold border-border bg-card hover:bg-muted text-foreground gap-1.5 rounded-sm cursor-pointer transition-colors"
            >
              <Database className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>Datasets y Prompts</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              data-tour="tour-connections"
              onClick={() => setShowConnectionsModal(true)}
              className="h-9 w-full justify-start px-3.5 text-xs font-semibold border-border bg-card hover:bg-muted text-foreground gap-1.5 rounded-sm cursor-pointer transition-colors"
            >
              <Plug className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>Gestionar Conexiones</span>
            </Button>
          </div>
        </div>

        {/* 4 Booktabs Top-Ruled Monograph Figures */}
        <div
          data-tour="tour-kpis"
          className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-5 items-start"
        >
          <div className="border-t-2 border-foreground pt-3 space-y-1">
            <span className="font-serif text-xs font-semibold text-muted-foreground block">
              I. {t("dashboard.kpiTotal")}
            </span>
            <div className="font-serif text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {experiments.length}
            </div>
          </div>

          <div className="border-t-2 border-foreground pt-3 space-y-1">
            <span className="font-serif text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" />
              <span>II. {t("dashboard.kpiRunning")}</span>
            </span>
            <div className="font-serif text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {runningCount}
            </div>
          </div>

          <div className="border-t-2 border-foreground pt-3 space-y-1">
            <span className="font-serif text-xs font-semibold text-muted-foreground block">
              III. {t("dashboard.kpiQueued")}
            </span>
            <div className="font-serif text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {queuedCount + pausedCount}
            </div>
          </div>

          <div className="border-t-2 border-primary pt-3 space-y-1">
            <span className="font-serif text-xs font-semibold text-primary block">
              IV. {t("dashboard.kpiCompleted")}
            </span>
            <div className="font-serif text-3xl font-bold tracking-tight text-primary tabular-nums">
              {completedCount}
            </div>
          </div>
        </div>
      </section>

      {/* Filter bar & list */}
      {dashboardError && (
        <div className="p-2.5 rounded-sm bg-destructive/10 border border-destructive/30 flex items-center justify-between gap-2 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{dashboardError}</span>
          </div>
          <button type="button" onClick={() => setDashboardError(null)} className="hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {dashboardFeedback && (
        <div className="p-2.5 rounded-sm bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs text-emerald-700 dark:text-emerald-400">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{dashboardFeedback}</span>
          </div>
          <button type="button" onClick={() => setDashboardFeedback(null)} className="hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div
        data-tour="tour-catalog"
        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
      >
        {(() => {
          const nonDraftCount = experiments.filter((e) => e.status !== "draft").length;
          const isExpFilterActive = ["experiments_all", "completed", "running", "queued", "paused"].includes(statusFilter);
          const expSubLabel =
            statusFilter === "completed"
              ? "Finalizados"
              : statusFilter === "running"
              ? t("dashboard.kpiRunning")
              : statusFilter === "queued"
              ? t("dashboard.statusQueued")
              : statusFilter === "paused"
              ? t("dashboard.statusPaused")
              : null;
          const expSubCount =
            statusFilter === "completed"
              ? completedCount
              : statusFilter === "running"
              ? runningCount
              : statusFilter === "queued"
              ? queuedCount
              : statusFilter === "paused"
              ? pausedCount
              : nonDraftCount;

          return (
            <div className="flex items-center gap-1 p-1 bg-card rounded-sm border border-border flex-wrap">
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`px-3 py-1 rounded-sm text-xs font-serif transition-colors cursor-pointer ${
                  statusFilter === "all"
                    ? "bg-primary text-primary-foreground font-bold"
                    : "text-foreground/80 hover:text-foreground hover:bg-muted/60 font-medium"
                }`}
              >
                <span>{t("common.all")}</span>
                <span className="ml-1.5 text-[10px] opacity-80 font-mono">({experiments.length})</span>
              </button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={`inline-flex items-center px-3 py-1 rounded-sm text-xs font-serif transition-colors cursor-pointer ${
                      isExpFilterActive
                        ? "bg-primary text-primary-foreground font-bold"
                        : "text-foreground/80 hover:text-foreground hover:bg-muted/60 font-medium"
                    }`}
                  >
                    <span>
                      Experimentos{expSubLabel ? `: ${expSubLabel}` : ""}
                    </span>
                    <span className="ml-1.5 text-[10px] opacity-80 font-mono">({expSubCount})</span>
                    <ChevronDown className="w-3 h-3 ml-1 opacity-80" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-52 bg-card border-border rounded-sm shadow-none">
                  <DropdownMenuItem
                    onClick={() => setStatusFilter("experiments_all")}
                    className={`text-xs font-serif justify-between cursor-pointer ${
                      statusFilter === "experiments_all" ? "bg-primary/10 text-primary font-semibold" : ""
                    }`}
                  >
                    <span>Todos los experimentos</span>
                    <span className="font-mono text-[11px] text-muted-foreground">({nonDraftCount})</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setStatusFilter("completed")}
                    className={`text-xs font-serif justify-between cursor-pointer ${
                      statusFilter === "completed" ? "bg-primary/10 text-primary font-semibold" : ""
                    }`}
                  >
                    <span>Finalizados</span>
                    <span className="font-mono text-[11px] text-muted-foreground">({completedCount})</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setStatusFilter("running")}
                    className={`text-xs font-serif justify-between cursor-pointer ${
                      statusFilter === "running" ? "bg-primary/10 text-primary font-semibold" : ""
                    }`}
                  >
                    <span>{t("dashboard.kpiRunning")}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">({runningCount})</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setStatusFilter("queued")}
                    className={`text-xs font-serif justify-between cursor-pointer ${
                      statusFilter === "queued" ? "bg-primary/10 text-primary font-semibold" : ""
                    }`}
                  >
                    <span>{t("dashboard.statusQueued")}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">({queuedCount})</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setStatusFilter("paused")}
                    className={`text-xs font-serif justify-between cursor-pointer ${
                      statusFilter === "paused" ? "bg-primary/10 text-primary font-semibold" : ""
                    }`}
                  >
                    <span>{t("dashboard.statusPaused")}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">({pausedCount})</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <button
                type="button"
                onClick={() => setStatusFilter("draft")}
                className={`px-3 py-1 rounded-sm text-xs font-serif transition-colors cursor-pointer ${
                  statusFilter === "draft"
                    ? "bg-primary text-primary-foreground font-bold"
                    : "text-foreground/80 hover:text-foreground hover:bg-muted/60 font-medium"
                }`}
              >
                <span>{t("templates.tabLabel")}</span>
                <span className="ml-1.5 text-[10px] opacity-80 font-mono">({draftCount})</span>
              </button>
            </div>
          );
        })()}

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={loadExperimentsList}
          className="h-8 px-3 text-xs text-foreground hover:bg-muted gap-1.5 rounded-sm border-border transition-colors"
        >
          <RefreshCw className="w-3 h-3" />
          <span>{t("common.refresh")}</span>
        </Button>
      </div>

      {/* Experiments Grid */}
      {loading ? (
        <div className="flex items-center justify-center p-12 text-muted-foreground text-xs font-mono">
          <RefreshCw className="w-4 h-4 mr-2 animate-spin text-muted-foreground" />
          <span>{t("dashboard.loadingExperiments")}</span>
        </div>
      ) : experiments.length === 0 ? (
        <Card className="border border-dashed border-border p-12 text-center space-y-4 rounded-lg bg-card">
          <div className="w-10 h-10 rounded-md bg-muted text-muted-foreground flex items-center justify-center mx-auto">
            <Layers className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="font-semibold text-sm text-foreground">{t("dashboard.emptyTitle")}</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t("dashboard.emptySubtitle")}
            </p>
          </div>
          {statusFilter === "draft" && onNewTemplate ? (
            <Button
              type="button"
              variant="outline"
              onClick={onNewTemplate}
              className="h-9 px-3.5 text-xs font-semibold border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary gap-1.5 rounded-sm cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("templates.createTemplate")}</span>
            </Button>
          ) : !["running", "queued", "paused"].includes(statusFilter) ? (
            <Button
              type="button"
              onClick={onNewExperiment}
              className="h-8 px-3 text-xs font-medium bg-primary text-primary-foreground gap-2 rounded-md cursor-pointer transition-all duration-150"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("dashboard.createExperiment")}</span>
            </Button>
          ) : null}
        </Card>
      ) : (() => {
        const computeExperimentProgress = (exp: ExperimentSummary) => {
          const totalRows = Math.max(1, exp.total_samples || exp.sample_size || 1);
          const modelIds = exp.model_ids || [];
          const nModels = modelIds.length;
          const omittedList: string[] = exp.eval_spec?.omitted_models || [];
          const permList: string[] = exp.eval_spec?.permanent_failed_models || [];

          let completedModelsCount = 0;
          let doneRowsTotal = 0;
          for (const m of modelIds) {
            const s = exp.summaries?.[m];
            const isClosedModel = omittedList.includes(m) || permList.includes(m);
            if (!s) {
              if (isClosedModel && exp.status !== "running") {
                completedModelsCount += 1;
              }
              continue;
            }
            const summarySamples = Math.min(totalRows, Math.max(0, s.total_samples ?? 0));
            const okRate = Math.min(s.success_rate ?? 100, s.json_validity_rate ?? 100);
            const failedCount =
              s.failed_samples != null
                ? Math.max(0, s.failed_samples)
                : okRate < 100
                ? Math.max(1, Math.round(summarySamples * (1 - okRate / 100)))
                : 0;
            const validSamples = Math.max(0, Math.min(totalRows, summarySamples - failedCount));
            doneRowsTotal += validSamples;
            if (isClosedModel && exp.status !== "running") {
              completedModelsCount += 1;
            } else if (summarySamples >= totalRows && failedCount === 0 && okRate >= 100) {
              completedModelsCount += 1;
            }
          }

          const hasSummaries = Boolean(exp.summaries && Object.keys(exp.summaries).length > 0);
          let overallProgressPct = exp.progress_pct ?? 0;
          if (exp.status === "completed") {
            overallProgressPct = 100.0;
          } else if (nModels > 0 && hasSummaries) {
            const rawPct = (doneRowsTotal / (nModels * totalRows)) * 100;
            overallProgressPct = Math.min(99.9, Math.max(0, rawPct));
          } else {
            overallProgressPct = Math.min(99.9, Math.max(0, overallProgressPct));
          }

          return { totalRows, completedModelsCount, overallProgressPct };
        };

        const renderExperimentRow = (exp: ExperimentSummary) => {
            const isProcessing = exp.status === "running";
            const isPaused = exp.status === "paused";
            const isQueued = exp.status === "queued";
            const isActionLoading = actionLoadingId === exp.id;
            const { totalRows, completedModelsCount, overallProgressPct } = computeExperimentProgress(exp);
            const allModelsDone = exp.model_ids.length > 0 && completedModelsCount >= exp.model_ids.length;
            const effectiveStatus =
              (isPaused || exp.status === "failed" || isQueued) && allModelsDone
                ? "completed"
                : exp.status;

            return (
              <div
                key={exp.id}
                className="bg-card transition-colors p-4 group"
              >
                <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
                  {/* Left Column: Title & Info */}
                  <div className="space-y-2 flex-1 w-full min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {(exp.is_shared || exp.is_shared_by_owner) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAccessModalExp(exp);
                          }}
                          title={
                            exp.shared_by
                              ? t("dashboardDatasets.sharedBy", { username: exp.shared_by })
                              : "Ver y gestionar accesos compartidos"
                          }
                          className="inline-flex items-center justify-center p-1 -ml-1 rounded-sm text-primary hover:bg-primary/10 transition-colors cursor-pointer shrink-0"
                        >
                          <Users className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <h3 className="font-serif font-bold text-base text-foreground group-hover:text-primary transition-colors">
                        {exp.name}
                      </h3>
                      {(!exp.is_shared || exp.share_mode === "edit") && !demoExperiments && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenameTarget(exp);
                            setRenameInput(exp.name);
                            setRenameError(null);
                          }}
                          title="Cambiar nombre del experimento"
                          className="inline-flex items-center justify-center p-1 -ml-1 rounded-sm text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer shrink-0"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {renderStatusBadge(effectiveStatus, overallProgressPct)}
                      <Badge variant="outline" className="text-[10px] font-mono border-border bg-muted/30 text-muted-foreground flex items-center gap-1 rounded-sm">
                        {exp.execution_mode === "parallel" ? (
                          <>
                            <Zap className="w-2.5 h-2.5 text-primary" />
                            <span>{t("dashboard.parallel")}</span>
                          </>
                        ) : (
                          <>
                            <ListOrdered className="w-2.5 h-2.5 text-muted-foreground" />
                            <span>{t("dashboard.sequential")}</span>
                          </>
                        )}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] font-mono border-border bg-muted/30 text-foreground rounded-sm">
                        {exp.task_type}
                      </Badge>
                    </div>

                    {exp.description && (
                      <p className="text-xs text-muted-foreground line-clamp-1">{exp.description}</p>
                    )}

                    {/* Metadata chips */}
                    <div className="flex flex-wrap items-center gap-2 text-xs pt-0.5">
                      <span className="flex items-center gap-1 text-muted-foreground text-[11px]">
                        <Layers className="w-3 h-3 text-muted-foreground" />
                        <span>Dataset: <strong className="text-foreground">{exp.dataset_name || exp.dataset_id}</strong></span>
                      </span>

                      <span className="text-border">&bull;</span>

                      <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-[11px] w-full min-w-0">
                        <Bot className="w-3 h-3 text-muted-foreground shrink-0" />
                        <span className="shrink-0">{t("common.models")} ({exp.model_ids.length}):</span>
                        <div className="flex items-center gap-1 font-mono flex-wrap min-w-0 max-w-full">
                          {exp.model_ids.map((m, mIdx) => {
                            const isCurrentRunning = isProcessing && (exp.current_model_index ?? 0) === mIdx;
                            const isCurrentPaused = isPaused && (exp.current_model_index ?? 0) === mIdx;
                            const isFailedModel = exp.status === "failed" && (exp.current_model_index ?? 0) === mIdx;
                            const modelSummary = exp.summaries?.[m];
                            const expectedTotal = exp.total_samples || exp.sample_size || 0;
                            const summarySamples = modelSummary?.total_samples ?? 0;
                            const hasSummaryData = Boolean(modelSummary && summarySamples > 0);
                            const isModelDone =
                              exp.status === "completed" ||
                              ((isProcessing || isPaused || exp.status === "failed") && (exp.current_model_index ?? 0) > mIdx) ||
                              isFailedModel ||
                              (hasSummaryData && summarySamples >= expectedTotal);
                            const okRate = modelSummary
                              ? Math.min(modelSummary.success_rate ?? 100, modelSummary.json_validity_rate ?? 100)
                              : 0;
                            const permanentFailedModels: string[] = exp.eval_spec?.permanent_failed_models || [];
                            const isPermFailed = permanentFailedModels.includes(m);
                            const hasModelErrors =
                              isFailedModel ||
                              isPermFailed ||
                              Boolean(isModelDone && modelSummary && okRate < 100);
                            const isTotalFailure =
                              isPermFailed ||
                              (isFailedModel && !hasSummaryData) ||
                              (isModelDone && hasModelErrors && (!hasSummaryData || okRate <= 0));
                            const isPartialFailure =
                              !isPermFailed &&
                              isModelDone &&
                              hasModelErrors &&
                              hasSummaryData &&
                              okRate > 0 &&
                              okRate < 100;

                            let badgeClass = "bg-muted border border-border text-muted-foreground";
                            if (isCurrentRunning) {
                              badgeClass =
                                "bg-blue-500/15 border-blue-500/50 text-blue-700 dark:text-blue-400 font-bold ring-1 ring-blue-500/30 animate-pulse";
                            } else if (isTotalFailure) {
                              badgeClass =
                                "bg-destructive/15 border-destructive/50 text-destructive font-semibold";
                            } else if (isPartialFailure || isCurrentPaused) {
                              badgeClass =
                                "bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300 font-semibold";
                            } else if (isModelDone && !hasModelErrors) {
                              badgeClass =
                                "bg-emerald-500/15 border-emerald-600/40 text-emerald-700 dark:text-emerald-300 font-semibold";
                            }

                            const badgeTitle =
                              isModelDone && hasModelErrors
                                ? (() => {
                                    const total = modelSummary?.total_samples ?? exp.total_samples ?? exp.sample_size;
                                    const failed =
                                      modelSummary?.failed_samples ??
                                      Math.max(
                                        1,
                                        Math.round(
                                          total * (1 - Math.min(modelSummary?.success_rate ?? 100, modelSummary?.json_validity_rate ?? 100) / 100)
                                        )
                                      );
                                    const errText = modelSummary?.sample_errors?.[0] || exp.error_message || "Error en la ejecución del modelo";
                                    return `${failed}/${total} muestras fallidas — ${errText}`;
                                  })()
                                : undefined;

                            const omittedModels: string[] = exp.eval_spec?.omitted_models || [];
                            const isOmitted = omittedModels.includes(m);
                            const canManageModels =
                              (!exp.is_shared || exp.share_mode === "edit") &&
                              !isProcessing &&
                              !isQueued &&
                              !demoExperiments;

                            return (
                              <Badge
                                key={m}
                                variant="secondary"
                                title={
                                  isOmitted
                                    ? `${badgeTitle ? badgeTitle + " · " : ""}Omitido de los resultados`
                                    : badgeTitle
                                }
                                className={`text-[9px] px-1.5 py-0 border transition-all flex items-center gap-1 ${badgeClass} ${
                                  isOmitted ? "opacity-45 line-through" : ""
                                }`}
                              >
                                {isCurrentRunning && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 inline-block mr-0.5" />
                                )}
                                {isCurrentPaused && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block mr-0.5" />
                                )}
                                <span>{m.split("/").pop() || m}</span>
                                {isModelDone && !hasModelErrors && (
                                  <span className="text-[8px] text-emerald-600 dark:text-emerald-400 font-sans font-bold">✓</span>
                                )}
                                {isModelDone && hasModelErrors && (
                                  <span className="text-[8px] text-destructive font-sans font-bold">✕</span>
                                )}
                                {canManageModels && (
                                  <span className="inline-flex items-center gap-0.5 ml-1 pl-1 border-l border-current/20">
                                    <button
                                      type="button"
                                      onClick={(e) => handleToggleOmitModel(exp.id, m, !isOmitted, e)}
                                      title={isOmitted ? "Incluir modelo en resultados" : "Omitir modelo de los resultados"}
                                      className="hover:text-foreground cursor-pointer p-0.5"
                                    >
                                      {isOmitted ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                                    </button>
                                    {exp.model_ids.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={(e) => handleDeleteModel(exp.id, m, e)}
                                        title="Eliminar modelo del experimento"
                                        className="hover:text-destructive cursor-pointer p-0.5"
                                      >
                                        <X className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                  </span>
                                )}
                              </Badge>
                            );
                          })}
                          {effectiveStatus !== "running" && effectiveStatus !== "queued" && effectiveStatus !== "draft" && !(exp.is_shared && exp.share_mode === "view") && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAddModelExp(exp);
                              }}
                              title="Añadir nuevo LLM al experimento"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm border border-dashed border-primary/50 text-[10px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                            >
                              <Plus className="w-2.5 h-2.5" />
                              <span>LLM</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <span className="text-border">&bull;</span>

                      <span className="text-[11px] text-muted-foreground font-mono">
                        {t("common.samples")}: <strong className="text-foreground">{exp.total_samples || exp.sample_size}</strong>
                      </span>
                    </div>

                    {/* Model Error Summary Banner (when completed/failed with partial or total model errors) */}
                    {(exp.status === "completed" || exp.status === "failed") && (() => {
                      const erroredModels = exp.model_ids
                        .map((m) => {
                          const s = exp.summaries?.[m];
                          const hasErr =
                            (exp.status === "failed" && exp.model_ids.indexOf(m) === (exp.current_model_index ?? 0)) ||
                            Boolean(s && ((s.success_rate ?? 100) < 100 || (s.json_validity_rate ?? 100) < 100));
                          if (!hasErr) return null;
                          const total = s?.total_samples ?? exp.total_samples ?? exp.sample_size;
                          const okRate = Math.min(s?.success_rate ?? 100, s?.json_validity_rate ?? 100);
                          const failedCount =
                            s?.failed_samples ??
                            Math.max(1, Math.round(total * (1 - okRate / 100)));
                          const firstErr = s?.sample_errors?.[0] || exp.error_message || null;
                          return { modelId: m, failedCount, total, okRate, firstErr };
                        })
                        .filter(Boolean) as Array<{
                        modelId: string;
                        failedCount: number;
                        total: number;
                        okRate: number;
                        firstErr: string | null;
                      }>;

                      if (erroredModels.length === 0) return null;

                      const erroredIds = erroredModels.map((em) => em.modelId);
                      const chosenRetryIds =
                        selectedRetryModels[exp.id] !== undefined
                          ? selectedRetryModels[exp.id].filter((id) => erroredIds.includes(id))
                          : erroredIds;

                      const toggleRetryChoice = (mId: string) => {
                        setSelectedRetryModels((prev) => {
                          const current =
                            prev[exp.id] !== undefined
                              ? prev[exp.id].filter((id) => erroredIds.includes(id))
                              : erroredIds;
                          const next = current.includes(mId)
                            ? current.filter((id) => id !== mId)
                            : [...current, mId];
                          return { ...prev, [exp.id]: next };
                        });
                      };

                      return (
                        <div className="mt-2 p-2.5 rounded-md bg-destructive/10 border border-destructive/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-1.5 font-semibold text-destructive">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>{t("dashboard.modelErrorsNotice")}</span>
                            </div>
                            <ul className="space-y-1 text-[11px] text-foreground/90 pl-1">
                              {erroredModels.map((em) => {
                                const checked = chosenRetryIds.includes(em.modelId);
                                return (
                                  <li key={em.modelId} className="break-words flex items-start gap-2">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleRetryChoice(em.modelId)}
                                      onClick={(e) => e.stopPropagation()}
                                      className="mt-0.5 h-3.5 w-3.5 accent-primary cursor-pointer shrink-0"
                                      title="Seleccionar modelo para reintentar"
                                    />
                                    <div>
                                      <span className="font-mono font-semibold">{em.modelId.split("/").pop() || em.modelId}</span>
                                      {": "}
                                      <span>
                                        {em.failedCount}/{em.total} fallidas ({em.okRate.toFixed(0)}% válidas)
                                      </span>
                                      {em.firstErr && (
                                        <span className="text-muted-foreground"> — {em.firstErr}</span>
                                      )}
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                          {(!exp.is_shared || exp.share_mode === "edit") && (
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 shrink-0 self-start sm:self-center">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isActionLoading || chosenRetryIds.length === 0}
                                onClick={(e) => handleRetryFailed(exp.id, chosenRetryIds, e)}
                                title={t("dashboard.retryFailedTitle")}
                                className="h-7 px-2.5 text-xs font-medium border-destructive/40 text-destructive hover:bg-destructive/10 gap-1.5 rounded-md"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>
                                  {t("dashboard.retryFailed")} ({chosenRetryIds.length})
                                </span>
                              </Button>
                              {exp.eval_spec?._retry_runtime?.expired && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={isActionLoading}
                                  onClick={(e) => handleChangeRetryMode(exp.id, "omit", e)}
                                  title="Omitir modelos fallidos de los resultados"
                                  className="h-7 px-2.5 text-xs font-medium border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 gap-1.5 rounded-md"
                                >
                                  <EyeOff className="w-3 h-3" />
                                  <span>Omitir fallidos</span>
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Progress Bar (Visible if running, queued or paused with pending models) */}
                    {(isProcessing || isQueued || (isPaused && !allModelsDone)) && (() => {
                      const safeModelIdx = Math.min(
                        Math.max(0, exp.current_model_index ?? 0),
                        Math.max(0, (exp.model_ids?.length || 1) - 1)
                      );
                      const currentModelName =
                        exp.model_ids?.[safeModelIdx]?.split("/").pop() ||
                        exp.model_ids?.[safeModelIdx] ||
                        "Modelo";
                      const isLoadingVram =
                        isProcessing &&
                        (exp.eval_spec?._runtime_phase === "loading_vram" ||
                          ((exp.current_sample_index ?? 0) === 0 && exp.eval_spec?._runtime_phase !== "processing_rows"));
                      const activeRow =
                        exp.eval_spec?._current_row ||
                        Math.min((exp.current_sample_index || 0) + 1, exp.total_samples || exp.sample_size);

                      const hasMultipleModels = Boolean(exp.model_ids && exp.model_ids.length > 1);
                      const displayedModelStep = completedModelsCount;
                      const modelProgressPct = Math.min(
                        100,
                        Math.max(0, ((exp.current_sample_index || 0) / totalRows) * 100)
                      );

                      return (
                        <div className="pt-1.5 space-y-2 w-full max-w-xl min-w-0">
                          {/* Overall Experiment Progress */}
                          <div className="space-y-1">
                            <div className="flex items-start sm:items-center justify-between gap-2 text-[11px] font-mono text-muted-foreground">
                              <span className="flex items-center gap-1.5 flex-wrap min-w-0">
                                {hasMultipleModels ? (
                                  <span>
                                    Progreso general ({displayedModelStep}/{exp.model_ids.length} modelos)
                                  </span>
                                ) : isLoadingVram ? (
                                  <span className="flex items-center gap-1.5 text-blue-700 dark:text-blue-400 font-semibold">
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    <span>
                                      [{currentModelName}] · Cargando modelo en VRAM...
                                    </span>
                                  </span>
                                ) : isProcessing ? (
                                  t("dashboard.processingRow", {
                                    current: activeRow,
                                    total: totalRows,
                                  })
                                ) : isPaused ? (
                                  t("dashboard.pausedAtRow", { current: exp.current_sample_index })
                                ) : (
                                  t("dashboard.queuedStatus")
                                )}
                              </span>
                              <span className="font-semibold text-foreground shrink-0">{overallProgressPct.toFixed(1)}%</span>
                            </div>
                            <Progress value={overallProgressPct} className="h-1.5 bg-muted" />
                          </div>

                          {/* Current Model Progress (shown when experiment has > 1 model) */}
                          {hasMultipleModels && (
                            <div className="space-y-1">
                              <div className="flex items-start sm:items-center justify-between gap-2 text-[11px] font-mono text-muted-foreground">
                                <span className="flex items-center gap-1.5 flex-wrap min-w-0">
                                  {isLoadingVram ? (
                                    <span className="flex items-center gap-1.5 text-blue-700 dark:text-blue-400 font-semibold">
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      <span>
                                        [Modelo {safeModelIdx + 1}/{exp.model_ids.length}: {currentModelName}] · Cargando modelo en VRAM...
                                      </span>
                                    </span>
                                  ) : isProcessing ? (
                                    t("dashboard.processingModelRow", {
                                      modelIndex: safeModelIdx + 1,
                                      totalModels: exp.model_ids.length,
                                      model: currentModelName,
                                      current: activeRow,
                                      total: totalRows,
                                    })
                                  ) : isPaused ? (
                                    t("dashboard.pausedAtModelRow", {
                                      modelIndex: safeModelIdx + 1,
                                      totalModels: exp.model_ids.length,
                                      model: currentModelName,
                                      current: exp.current_sample_index,
                                    })
                                  ) : (
                                    <span>{currentModelName} · {t("dashboard.queuedStatus")}</span>
                                  )}
                                </span>
                                <span className="font-semibold text-foreground shrink-0">{modelProgressPct.toFixed(1)}%</span>
                              </div>
                              <Progress value={modelProgressPct} className="h-1.5 bg-muted" />
                            </div>
                          )}

                          {/* Live Auto-Retry Telemetry Box (only shown while waiting between retry attempts) */}
                          {isProcessing && exp.eval_spec?._retry_runtime?.waiting && (() => {
                            const rr = exp.eval_spec._retry_runtime;
                            const nowMs = Date.now();
                            const remWindowSec = rr.expires_at
                              ? Math.max(0, Math.round((new Date(rr.expires_at).getTime() - nowMs) / 1000))
                              : 0;
                            const nextSec = rr.next_retry_at
                              ? Math.max(0, Math.round((new Date(rr.next_retry_at).getTime() - nowMs) / 1000))
                              : 0;
                            const fmtDur = (sec: number) => {
                              const h = Math.floor(sec / 3600);
                              const m = Math.floor((sec % 3600) / 60);
                              const s = sec % 60;
                              return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
                            };
                            return (
                              <div className="p-2 rounded-sm border border-primary/30 bg-primary/5 text-[11px] space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-primary">
                                    Reintento automático · Intento #{rr.attempts || 1}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-muted-foreground">
                                  <span>
                                    {rr.waiting ? `Próximo reintento: ${fmtDur(nextSec)}` : ""}
                                  </span>
                                  <span className="text-left sm:text-right sm:ml-auto">
                                    Tiempo restante de auto-reintentos: {fmtDur(remWindowSec)}
                                  </span>
                                </div>
                                {(rr.last_message || rr.next_timeout_seconds) && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                                    <p className="break-words sm:truncate min-w-0 flex-1" title={rr.last_message || ""}>
                                      {rr.last_message ? `Mensaje LLM: ${rr.last_message}` : ""}
                                    </p>
                                    {rr.next_timeout_seconds ? (
                                      <span className="font-mono shrink-0">
                                        Timeout reintento: {rr.next_timeout_seconds}s/{rr.max_timeout_seconds || 600}s
                                      </span>
                                    ) : null}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Right Column: Timestamp (top-right) & Actions */}
                  <div className="flex flex-row flex-wrap lg:flex-nowrap lg:flex-col items-center lg:items-end justify-between gap-2 w-full lg:w-auto self-stretch shrink-0 pt-2 lg:pt-0 border-t border-border/50 lg:border-t-0">
                    {exp.created_at && (
                      <span className="flex items-center gap-1 text-[11px] text-muted-foreground font-mono whitespace-nowrap">
                        <Clock className="w-3 h-3 text-muted-foreground" />
                        <span>
                          {new Date(exp.created_at).toLocaleString("es-ES", {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </span>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-1.5 my-auto ml-auto lg:ml-0">
                    {/* Dynamic Retry Mode Selector (only while running/queued/paused with pending models) */}
                    {(isProcessing || isQueued || isPaused) && !allModelsDone && (!exp.is_shared || exp.share_mode === "edit") && !demoExperiments && (
                      <div
                        className="flex items-center gap-0.5 rounded-sm border border-border bg-muted/40 p-0.5 text-[10px] font-mono mr-1.5"
                        onClick={(e) => e.stopPropagation()}
                        title="Política de reintentos ante errores de conexión"
                      >
                        {(["auto", "manual", "omit"] as const).map((m) => {
                          const currentMode: string = exp.eval_spec?.retry_config?.mode || "manual";
                          const isActive = currentMode === m;
                          const label = m === "auto" ? "Auto" : m === "manual" ? "Manual" : "Omitir";
                          return (
                            <button
                              key={m}
                              type="button"
                              disabled={isActionLoading}
                              onClick={(e) => handleChangeRetryMode(exp.id, m, e)}
                              className={`px-2.5 py-1.5 sm:px-1.5 sm:py-0.5 rounded-xs transition-colors cursor-pointer ${
                                isActive
                                  ? "bg-primary text-primary-foreground font-semibold"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Pause Button (icon-only, matching Eye and Trash2) */}
                    {isProcessing && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon" aria-label="Pausar"
                        disabled={isActionLoading}
                        onClick={(e) => handlePause(exp.id, e)}
                        className="h-9 w-9 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-all duration-150"
                        title={t("dashboard.pause")}
                      >
                        <Pause className="w-3.5 h-3.5" />
                      </Button>
                    )}

                    {/* Resume Button (only when there are still models pending) */}
                    {isPaused && !allModelsDone && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isActionLoading}
                        onClick={(e) => handleResume(exp.id, e)}
                        className="h-9 sm:h-7 px-2.5 text-xs font-medium border-border hover:bg-muted text-foreground gap-1.5 rounded-md transition-all duration-150"
                        title={t("dashboard.resume")}
                      >
                        <Play className="w-3 h-3" />
                        <span>{t("dashboard.resume")}</span>
                      </Button>
                    )}

                    {/* Use Template Button (strictly for saved templates) */}
                    {onUseAsTemplate && exp.status === "draft" && (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUseAsTemplate(exp);
                        }}
                        className="h-9 sm:h-7 px-2.5 text-xs font-medium gap-1.5 rounded-md transition-all duration-150 bg-primary text-primary-foreground hover:bg-primary/90"
                        title={t("templates.modalDesc")}
                      >
                        <FileCode className="w-3 h-3" />
                        <span>{t("templates.useTemplate")}</span>
                      </Button>
                    )}

                    {/* Inspect Details Button (icon-only) */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon" aria-label="Ver"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleViewDetail(exp);
                      }}
                      className="h-9 w-9 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-all duration-150"
                      title={exp.status === "completed" ? t("dashboard.viewMetrics") : t("dashboard.liveMonitor")}
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </Button>

                    {/* Pending Share Accept/Reject OR Share Experiment Button (after Ver Métricas, before Trash) */}
                    {exp.is_shared && exp.share_status === "pending" && exp.share_id ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={respondingShareId === exp.share_id}
                          onClick={(e) => handleRespondExpShare(exp.share_id!, true, e)}
                          className="h-9 sm:h-7 px-2 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90 gap-1"
                        >
                          <Check className="w-3 h-3" />
                          <span>{t("dashboardDatasets.acceptShare")}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={respondingShareId === exp.share_id}
                          onClick={(e) => handleRespondExpShare(exp.share_id!, false, e)}
                          className="h-9 sm:h-7 px-2 text-xs rounded-md border-border text-muted-foreground hover:text-destructive gap-1"
                        >
                          <X className="w-3 h-3" />
                          <span>{t("dashboardDatasets.rejectShare")}</span>
                        </Button>
                      </>
                    ) : (
                      (exp.status === "completed" || exp.status === "running" || exp.status === "queued" || exp.status === "paused" || exp.status === "draft") ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon" aria-label="Compartir"
                          disabled={Boolean(exp.is_shared)}
                          onClick={(e) => {
                            if (exp.is_shared) return;
                            handleOpenShareExp(exp, e);
                          }}
                          className={`h-9 w-9 sm:h-7 sm:w-7 rounded-md transition-all duration-150 ${
                            exp.is_shared
                              ? "text-muted-foreground/40 opacity-40 cursor-not-allowed"
                              : "text-muted-foreground hover:text-primary hover:bg-primary/10"
                          }`}
                          title={
                            exp.is_shared
                              ? "Solo el propietario puede compartir este experimento"
                              : exp.status === "draft"
                              ? "Compartir plantilla"
                              : t("dashboardDatasets.shareExperimentTitle")
                          }
                        >
                          <Share2 className="w-3 h-3" />
                        </Button>
                      ) : (
                        <span className="h-9 w-9 sm:h-7 sm:w-7 shrink-0" aria-hidden="true" />
                      )
                    )}

                    {/* Delete Button */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon" aria-label="Eliminar"
                      disabled={isActionLoading}
                      onClick={(e) => handleDelete(exp, e)}
                      className="h-9 w-9 sm:h-7 sm:w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-all duration-150"
                      title={t("dashboard.deleteExpTitle")}
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>
                    </div>
                  </div>
                </div>
              </div>
            );
        };

        const nonDraftExperiments =
          statusFilter === "all" || statusFilter === "experiments_all"
            ? experiments.filter((e) => e.status !== "draft")
            : statusFilter === "draft"
            ? []
            : experiments.filter((e) => e.status === statusFilter);
        const templateExperiments =
          statusFilter === "all" || statusFilter === "draft"
            ? experiments.filter((e) => e.status === "draft")
            : [];

        if (nonDraftExperiments.length === 0 && templateExperiments.length === 0) {
          return (
            <Card className="p-10 text-center bg-card border border-border rounded-sm">
              <p className="text-xs text-muted-foreground font-mono">
                No hay elementos que coincidan con este filtro.
              </p>
            </Card>
          );
        }

        return (
          <div className="space-y-6">
            {nonDraftExperiments.length > 0 && (
              <div className="space-y-4">
                <div className="px-1">
                  <h2 className="font-serif text-base font-bold text-foreground">
                    <span className="text-primary mr-1.5">Registro I.</span>
                    <span>{t("dashboard.catalogTitle")}</span>
                  </h2>
                </div>
                <div className="border-t-2 border-b-2 border-foreground divide-y divide-border bg-card border-x border-x-border">
                  {nonDraftExperiments.map(renderExperimentRow)}
                </div>
              </div>
            )}

            {templateExperiments.length > 0 && (
              <div className="space-y-4">
                <div className="px-1">
                  <h2 className="font-serif text-base font-bold text-foreground">
                    <span className="text-primary mr-1.5">Registro II.</span>
                    <span>Catálogo de Plantillas</span>
                  </h2>
                </div>
                <div className="border-t-2 border-b-2 border-foreground divide-y divide-border bg-card border-x border-x-border">
                  {templateExperiments.map(renderExperimentRow)}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Detail / Live Monitor Modal */}
      {showDetailModal && activeExpDetail && (
        <Dialog open={showDetailModal} onOpenChange={setShowDetailModal}>
          <DialogContent className="max-w-4xl max-h-[90vh] bg-card border border-border p-6 flex flex-col rounded-lg">
            <DialogHeader className="border-b border-border pb-3 pr-8">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <DialogTitle className="text-base font-semibold tracking-tight flex items-center gap-2">
                    <Layers className="w-4 h-4 text-muted-foreground" />
                    <span>{activeExpDetail.name}</span>
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground font-mono">
                    {t("dashboard.modalDataset", { name: activeExpDetail.dataset_name || activeExpDetail.dataset_id, id: activeExpDetail.id })}
                  </DialogDescription>
                </div>
                <div className="flex items-center gap-2">
                  {renderStatusBadge(activeExpDetail.status, activeExpDetail.progress_pct)}
                </div>
              </div>
            </DialogHeader>

            {/* Modal Body */}
            <ScrollArea className="flex-1 max-h-[60vh] pr-4 space-y-4 py-3">
              {/* Columns & Execution Configuration */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3 rounded-md bg-muted/20 border border-border space-y-1">
                  <span className="text-[10px] font-mono font-medium uppercase tracking-wider text-muted-foreground">{t("dashboard.modalMainText")}</span>
                  <div className="text-xs font-mono font-medium text-foreground">
                    {activeExpDetail.input_columns?.join(", ") || t("dashboard.modalNotAssigned")}
                  </div>
                </div>
                <div className="p-3 rounded-md bg-muted/20 border border-border space-y-1">
                  <span className="text-[10px] font-mono font-medium uppercase tracking-wider text-muted-foreground">{t("dashboard.modalContext")}</span>
                  <div className="text-xs font-mono font-medium text-foreground">
                    {activeExpDetail.context_columns?.join(", ") || t("dashboard.modalNone")}
                  </div>
                </div>
                <div className="p-3 rounded-md bg-muted/20 border border-border space-y-1">
                  <span className="text-[10px] font-mono font-medium uppercase tracking-wider text-muted-foreground">{t("dashboard.modalRowId")}</span>
                  <div className="text-xs font-mono font-medium text-foreground">
                    {activeExpDetail.id_column || t("dashboard.modalUnassigned")}
                  </div>
                </div>
              </div>

              {/* Progress Summary if not completed */}
              <div className="p-3.5 rounded-md bg-muted/20 border border-border space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">{t("dashboard.modalProgressTitle")}</span>
                  <span className="font-mono font-semibold text-foreground">{activeExpDetail.progress_pct.toFixed(1)}%</span>
                </div>
                <Progress value={activeExpDetail.progress_pct} className="h-2 bg-muted" />
                <div className="text-[11px] text-muted-foreground flex items-center justify-between pt-1 font-mono">
                  <span>
                    {(() => {
                      const modalModelName =
                        activeExpDetail.model_ids?.[activeExpDetail.current_model_index ?? 0]?.split("/").pop() ||
                        activeExpDetail.model_ids?.[activeExpDetail.current_model_index ?? 0] ||
                        "Modelo";
                      const modalLoadingVram =
                        activeExpDetail.status === "running" &&
                        (activeExpDetail.eval_spec?._runtime_phase === "loading_vram" ||
                          ((activeExpDetail.current_sample_index ?? 0) === 0 &&
                            activeExpDetail.eval_spec?._runtime_phase !== "processing_rows"));
                      const modalActiveRow =
                        activeExpDetail.status === "running"
                          ? activeExpDetail.eval_spec?._current_row ||
                            Math.min(
                              (activeExpDetail.current_sample_index || 0) + 1,
                              activeExpDetail.total_samples || activeExpDetail.sample_size
                            )
                          : activeExpDetail.current_sample_index;

                      if (modalLoadingVram) {
                        return (
                          <span className="flex items-center gap-1.5 text-blue-700 dark:text-blue-400 font-semibold">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>
                              [Modelo {(activeExpDetail.current_model_index ?? 0) + 1}/
                              {activeExpDetail.model_ids?.length || 1}: {modalModelName}] · Cargando modelo en VRAM...
                            </span>
                          </span>
                        );
                      }

                      return activeExpDetail.model_ids && activeExpDetail.model_ids.length > 1 ? (
                        <span className="flex items-center gap-1.5">
                          <strong className="text-blue-700 dark:text-blue-400">
                            [Modelo {(activeExpDetail.current_model_index ?? 0) + 1}/{activeExpDetail.model_ids.length}:{" "}
                            {modalModelName}]
                          </strong>
                          <span>&bull;</span>
                          <span>
                            {t("dashboard.modalCurrentSample", {
                              current: modalActiveRow,
                              total: activeExpDetail.total_samples,
                            })}
                          </span>
                        </span>
                      ) : (
                        t("dashboard.modalCurrentSample", {
                          current: modalActiveRow,
                          total: activeExpDetail.total_samples,
                        })
                      );
                    })()}
                  </span>
                  <span>{t("dashboard.modalMode", { mode: activeExpDetail.execution_mode })}</span>
                </div>
              </div>

              {/* Prompt Template Preview */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {t("dashboard.modalTemplate")}
                </span>
                <pre className="p-3 rounded-md bg-muted/30 border border-border text-xs font-mono whitespace-pre-wrap max-h-48 overflow-y-auto leading-relaxed">
                  {activeExpDetail.template}
                </pre>
              </div>

              {/* Action Bar inside modal */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                {activeExpDetail.status === "running" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={(e) => handlePause(activeExpDetail.id, e)}
                    className="h-8 px-3 text-xs border-border hover:bg-muted text-muted-foreground hover:text-foreground gap-1.5 rounded-md"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>{t("dashboard.modalPauseExp")}</span>
                  </Button>
                )}
                {activeExpDetail.status === "paused" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={(e) => handleResume(activeExpDetail.id, e)}
                    className="h-8 px-3 text-xs border-border hover:bg-muted text-foreground gap-1.5 rounded-md"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t("dashboard.modalResumeExp")}</span>
                  </Button>
                )}
                {activeExpDetail.status === "completed" && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setShowDetailModal(false);
                      onInspectExperimentResults(activeExpDetail);
                    }}
                    className="h-8 px-3 text-xs bg-primary text-primary-foreground font-medium rounded-md gap-1.5 transition-all duration-150"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{t("dashboard.modalViewMetrics")}</span>
                  </Button>
                )}
              </div>
            </ScrollArea>
          </DialogContent>
        </Dialog>
      )}

      <DashboardDatasetsModal
        isOpen={showDatasetsModal}
        onClose={() => {
          setShowDatasetsModal(false);
          onDatasetsChanged?.();
        }}
      />

      <DashboardConnectionsModal
        isOpen={showConnectionsModal}
        onClose={() => setShowConnectionsModal(false)}
      />

      {/* Share Experiment / Template Dialog */}
      <Dialog open={Boolean(shareExpTarget)} onOpenChange={(open) => !open && setShareExpTarget(null)}>
        <DialogContent className="sm:max-w-lg bg-card border-border rounded-sm shadow-none">
          <DialogHeader className="border-b border-border pb-3">
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <Share2 className="w-4 h-4 text-primary" />
              {shareExpTarget?.status === "draft" ? "Compartir Plantilla" : t("dashboardDatasets.shareExperimentTitle")}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {shareExpTarget?.status === "draft"
                ? `Comparte la plantilla "${shareExpTarget?.name || ""}" junto con su dataset asociado.`
                : t("dashboardDatasets.shareExperimentDesc", { name: shareExpTarget?.name || "" })}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                Usuario destinatario
              </Label>
              <ShareUserPicker
                excludedUserIds={activeExpShares.map((sh) => sh.target_user_id)}
                selectedUserId={selectedShareExpUser?.id ?? ""}
                onSelectUser={(u) => setSelectedShareExpUser(u)}
                renderUserExtra={(u) => {
                  const existingDsShare =
                    shareExpTarget?.status === "draft"
                      ? templateDatasetShares.find((s) => s.target_user_id === u.id)
                      : undefined;
                  if (!existingDsShare) return null;
                  return (
                    <div className="pt-0.5">
                      <Select value={existingDsShare.share_mode} disabled>
                        <SelectTrigger className="h-6 w-48 text-[10px] font-mono bg-muted/40 border-border rounded-sm opacity-80">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="view" className="text-xs">{t("dashboardDatasets.modeView")}</SelectItem>
                          <SelectItem value="edit" className="text-xs">{t("dashboardDatasets.modeEdit")}</SelectItem>
                          <SelectItem value="copy" className="text-xs">{t("dashboardDatasets.modeCopy")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  );
                }}
              />
            </div>

            {selectedShareExpUser && (
              <div className="p-2.5 border border-primary/30 rounded-sm bg-primary/5 space-y-2.5">
                {shareExpTarget?.status === "draft" && (
                  <div className="space-y-1.5 pb-2 border-b border-border/60">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                        Dataset asociado
                      </Label>
                      <Badge variant="outline" className="text-[11px] font-mono rounded-sm gap-1">
                        <Database className="w-3 h-3 text-primary" />
                        <span>{shareExpTarget.dataset_name || shareExpTarget.dataset_id}</span>
                      </Badge>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">
                        Modo de compartición del dataset (si aún no está compartido con @{selectedShareExpUser.username})
                      </Label>
                      <Select value={shareDatasetMode} onValueChange={(v) => setShareDatasetMode(v as "view" | "edit" | "copy")}>
                        <SelectTrigger className="h-8 text-xs bg-background border-border rounded-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-card border-border rounded-sm shadow-none">
                          <SelectItem value="view" className="text-xs">{t("dashboardDatasets.modeView")}</SelectItem>
                          <SelectItem value="edit" className="text-xs">{t("dashboardDatasets.modeEdit")}</SelectItem>
                          <SelectItem value="copy" className="text-xs">{t("dashboardDatasets.modeCopy")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                    {shareExpTarget?.status === "draft" ? "Modo de compartición de la plantilla" : t("dashboardDatasets.shareModeLabel")} · <strong className="text-foreground">@{selectedShareExpUser.username}</strong>
                  </Label>
                  <div className="flex items-center gap-2">
                    <Select value={shareExpMode} onValueChange={(v) => setShareExpMode(v as "view" | "edit" | "copy")}>
                      <SelectTrigger className="h-9 text-xs bg-background border-border rounded-sm flex-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-card border-border rounded-sm shadow-none">
                        <SelectItem value="view" className="text-xs">{t("dashboardDatasets.modeView")}</SelectItem>
                        <SelectItem value="edit" className="text-xs">{t("dashboardDatasets.modeEdit")}</SelectItem>
                        <SelectItem value="copy" className="text-xs">{t("dashboardDatasets.modeCopy")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      disabled={sharingUserId === selectedShareExpUser.id}
                      onClick={async () => {
                        const target = selectedShareExpUser;
                        await handleShareExpWithUser(target);
                        setSelectedShareExpUser(null);
                      }}
                      className="h-9 px-4 text-xs rounded-sm bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                    >
                      {sharingUserId === selectedShareExpUser.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        t("dashboardDatasets.shareBtn")
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {activeExpShares.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <Label className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                  {t("dashboardDatasets.sharedWithTitle")}
                </Label>
                <div className="space-y-1.5 max-h-28 overflow-y-auto">
                  {activeExpShares.map((sh) => (
                    <div
                      key={sh.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 border border-border rounded-sm bg-muted/30"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-mono truncate">@{sh.target_username}</span>
                        <Badge variant="outline" className="text-[10px] font-mono rounded-sm">
                          {getExpModeLabel(sh.share_mode)}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("dashboardDatasets.revokeShareTooltip")}
                        disabled={revokingShareId === sh.id}
                        onClick={() => handleRevokeExpShare(sh.id)}
                        className="h-8 w-8 sm:h-6 sm:w-6 text-muted-foreground hover:text-destructive"
                        title={t("dashboardDatasets.revokeShareTooltip")}
                      >
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShareExpTarget(null)}
              className="h-8 text-xs rounded-sm border-border"
            >
              {t("common.close")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <SharedAccessModal
        isOpen={Boolean(accessModalExp)}
        onClose={() => setAccessModalExp(null)}
        resourceTypeLabel="Experimento"
        resourceName={accessModalExp?.name || ""}
        isOwner={Boolean(accessModalExp && !accessModalExp.is_shared)}
        sharedBy={accessModalExp?.shared_by}
        recipientShareMode={accessModalExp?.share_mode}
        loadShares={accessModalExp ? () => fetchExperimentShares(accessModalExp.id) : undefined}
        onUpdateShareMode={
          accessModalExp
            ? (shareId, mode) => updateExperimentShareMode(accessModalExp.id, shareId, mode)
            : undefined
        }
        onRevokeShare={
          accessModalExp
            ? (shareId) => revokeExperimentShare(accessModalExp.id, shareId)
            : undefined
        }
        onChanged={loadExperimentsList}
      />

      <AddModelsToExperimentModal
        isOpen={Boolean(addModelExp)}
        experimentId={addModelExp?.id || null}
        experimentName={addModelExp?.name || ""}
        existingModelIds={Array.from(
          new Set([
            ...(addModelExp?.model_ids || []),
            ...Object.keys(addModelExp?.summaries || {}),
          ])
        )}
        onClose={() => setAddModelExp(null)}
        onAdded={() => {
          loadExperimentsList();
        }}
      />

      {/* Confirm Delete Model Modal */}
      <Dialog
        open={Boolean(deleteModelTarget)}
        onOpenChange={(open) => {
          if (!open && !deletingModel) setDeleteModelTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-card border-border rounded-sm shadow-none">
          <DialogHeader>
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-destructive" />
              <span>Eliminar modelo del experimento</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
              ¿Eliminar el modelo{" "}
              <span className="font-mono font-semibold text-foreground">
                {deleteModelTarget?.shortName}
              </span>{" "}
              de este experimento? Sus resultados en este experimento se borrarán.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deletingModel}
              onClick={() => setDeleteModelTarget(null)}
              className="h-9 sm:h-8 text-xs rounded-sm border-border"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deletingModel}
              onClick={confirmDeleteModel}
              className="h-9 sm:h-8 text-xs rounded-sm gap-1.5"
            >
              {deletingModel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{deletingModel ? "Eliminando..." : "Eliminar modelo"}</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete Experiment Modal */}
      <Dialog
        open={Boolean(deleteExpTarget)}
        onOpenChange={(open) => {
          if (!open && !deletingExp) setDeleteExpTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-card border-border rounded-sm shadow-none">
          <DialogHeader>
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-destructive" />
              <span>{t("dashboard.deleteExperiment")}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
              {deleteExpTarget?.name ? (
                <>
                  {t("dashboard.confirmDeleteExp")}{" "}
                  <span className="font-mono font-semibold text-foreground">
                    ({deleteExpTarget.name})
                  </span>
                </>
              ) : (
                t("dashboard.confirmDeleteExp")
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deletingExp}
              onClick={() => setDeleteExpTarget(null)}
              className="h-9 sm:h-8 text-xs rounded-sm border-border"
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deletingExp}
              onClick={confirmDeleteExp}
              className="h-9 sm:h-8 text-xs rounded-sm gap-1.5"
            >
              {deletingExp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{deletingExp ? "Eliminando..." : t("common.delete")}</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Rename Experiment Modal */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="sm:max-w-md bg-card border-border rounded-sm shadow-none">
          <DialogHeader className="border-b border-border pb-3">
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <Pencil className="w-4 h-4 text-primary" />
              <span>Cambiar nombre del experimento</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Introduce el nuevo nombre para este experimento.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!renameTarget) return;
              const clean = renameInput.trim();
              if (!clean) {
                setRenameError("El nombre no puede estar vacío.");
                return;
              }
              setRenaming(true);
              setRenameError(null);
              try {
                const updated = await renameExperiment(renameTarget.id, clean);
                setExperiments((prev) =>
                  prev.map((item) =>
                    item.id === updated.id ? { ...item, name: updated.name } : item
                  )
                );
                setRenameTarget(null);
              } catch (err: any) {
                setRenameError(err?.message || "Error al renombrar el experimento");
              } finally {
                setRenaming(false);
              }
            }}
            className="space-y-3 pt-1"
          >
            <div className="space-y-1.5">
              <Label htmlFor="rename-exp-input" className="text-xs font-semibold">
                Nuevo nombre
              </Label>
              <Input
                id="rename-exp-input"
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                placeholder="Nombre del experimento"
                className="h-9 text-xs"
                autoFocus
              />
            </div>
            {renameError && (
              <div className="p-2 rounded-sm bg-destructive/10 border border-destructive/30 text-xs text-destructive">
                {renameError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRenameTarget(null)}
                className="h-8 text-xs rounded-sm border-border"
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={renaming || !renameInput.trim()}
                className="h-8 text-xs rounded-sm gap-1.5"
              >
                {renaming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{renaming ? "Guardando..." : "Guardar"}</span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
