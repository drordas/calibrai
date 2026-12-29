import React, { useState, useEffect, useRef } from "react";
import {
  DatasetSummary,
  ModelCatalogItem,
  ModelBenchmarkSummary,
  PairwiseComparison,
  User,
  UserConfig,
  SavedBenchmarkDetail,
  ExperimentSummary,
  AppNotification,
  RetryConfig,
  OllamaAdvancedOptions,
} from "./types";
import {
  fetchDatasets,
  fetchModels,
  runBenchmarkStream,
  fetchMe,
  removeToken,
  updateUserConfig,
  recalculateExperimentMetrics,
  fetchExperiments,
  fetchExperimentDetail,
  deleteExperiment,
  createExperiment,
  updateExperimentTemplate,
  fetchNotifications,
  markExperimentNotificationRead,
  markShareNotificationRead,
  markAllNotificationsRead,
  dismissExperimentNotification,
  dismissShareNotification,
  exportExperimentModelsJson,
  downloadExperimentManifest,
} from "./services/api";
import { LoginPage } from "./components/LoginPage";
import { LandingPage } from "./components/LandingPage";
const DatasetViewer = React.lazy(() =>
  import("./components/DatasetViewer").then((m) => ({ default: m.DatasetViewer }))
);
const SavedBenchmarksModal = React.lazy(() => import("./components/SavedBenchmarksModal"));
const PromptEditor = React.lazy(() =>
  import("./components/PromptEditor").then((m) => ({ default: m.PromptEditor }))
);
const ModelSelector = React.lazy(() =>
  import("./components/ModelSelector").then((m) => ({ default: m.ModelSelector }))
);
const Leaderboard = React.lazy(() =>
  import("./components/Leaderboard").then((m) => ({ default: m.Leaderboard }))
);
import { ExperimentModelConfigBar, type StagedModelEntry } from "./components/ExperimentModelConfigBar";
const PairwiseMatrix = React.lazy(() =>
  import("./components/PairwiseMatrix").then((m) => ({ default: m.PairwiseMatrix }))
);
const LiveBenchmarkView = React.lazy(() =>
  import("./components/LiveBenchmarkView").then((m) => ({ default: m.LiveBenchmarkView }))
);
const ExperimentDashboard = React.lazy(() =>
  import("./components/ExperimentDashboard").then((m) => ({ default: m.ExperimentDashboard }))
);
const LaunchExperimentView = React.lazy(() =>
  import("./components/LaunchExperimentView").then((m) => ({ default: m.LaunchExperimentView }))
);
import { LanguageSelector } from "./components/LanguageSelector";
import { buildLeaderboardLatexTable } from "./utils/latexExport";
import { UserProfileModal } from "./components/UserProfileModal";
const ValidationMethodologyView = React.lazy(() =>
  import("./components/ValidationMethodologyView").then((m) => ({ default: m.ValidationMethodologyView }))
);
import { AddModelsToExperimentModal } from "./components/AddModelsToExperimentModal";
import { AddGroundTruthsModal } from "./components/AddGroundTruthsModal";
import { ExperimentAssertionsModal } from "./components/PaperToolsModals";
import {
  AppTutorial,
  TourLauncherMenuContent,
  VideoTutorialModal,
  InteractiveTour,
  APP_TOUR_STORAGE_KEY,
} from "./components/AppTutorial";
import {
  TOUR_DEMO_COMPAT_GT,
  TOUR_DEMO_DATASET,
  TOUR_DEMO_EXPERIMENTS,
  TOUR_DEMO_GT_DATASET,
  TOUR_DEMO_GT_ID,
  TOUR_DEMO_MODELS,
  TOUR_DEMO_PAIRWISE,
  TOUR_DEMO_SUMMARIES,
  TOUR_DEMO_SYSTEM_PROMPT,
  TOUR_DEMO_TEMPLATE,
} from "./data/tourDemoData";
import { useTranslation } from "./i18n";
import { ExperimentDetail } from "./types";
import {
  Database,
  FileCode,
  Cpu,
  BarChart3,
  Grid,
  Sun,
  Moon,
  ArrowRight,
  ArrowLeft,
  Activity,
  User as UserIcon,
  LogOut,
  Save,
  Rocket,
  Lock,
  CheckCircle2,
  ChevronRight,
  ShieldCheck,
  Trash2,
  Loader2,
  Bell,
  Check,
  CheckCheck,
  Download,
  Upload,
  HelpCircle,
  AlertTriangle,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

export function App() {
  const { t, syncWithUserConfig } = useTranslation();
  const [isDark, setIsDark] = useState<boolean>(false);
  const [authView, setAuthView] = useState<"landing" | "login" | "register">("landing");
  const [showExportJsonModal, setShowExportJsonModal] = useState(false);
  const [exportSelectedModelIds, setExportSelectedModelIds] = useState<string[]>([]);
  const [isExportingJson, setIsExportingJson] = useState(false);
  const [exportJsonError, setExportJsonError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [, setUserConfig] = useState<UserConfig | null>(null);
  const [checkingAuth, setCheckingAuth] = useState<boolean>(true);

  // Data states
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [selectedDataset, setSelectedDataset] = useState<DatasetSummary | null>(null);
  const [inputColumns, setInputColumns] = useState<string[]>([]);
  const [contextColumns, setContextColumns] = useState<string[]>([]);
  const [specColumns, setSpecColumns] = useState<string[]>([]);
  const [idColumn, setIdColumn] = useState<string>("");

  // Ground truth states
  const [groundTruthDatasetId, setGroundTruthDatasetId] = useState<string | null>(null);
  const [groundTruthDatasetIds, setGroundTruthDatasetIds] = useState<string[]>([]);
  const [groundTruthName, setGroundTruthName] = useState<string>(() => t("results.humanExpert"));
  const [groundTruthSchema, setGroundTruthSchema] = useState<any>(null);

  // Prompt states
  const [template, setTemplate] = useState<string>("");
  const [systemPrompt, setSystemPrompt] = useState<string>("");
  const [taskType, setTaskType] = useState<string>("numeric_math");

  // Model states
  const [availableModels, setAvailableModels] = useState<ModelCatalogItem[]>([]);
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([]);
  const [modelTemperatures, setModelTemperatures] = useState<Record<string, number>>({});
  const [modelRepeatPenalties, setModelRepeatPenalties] = useState<Record<string, number>>({});
  const [modelThinking, setModelThinking] = useState<Record<string, string | boolean>>({});
  const [ollamaOptions, setOllamaOptions] = useState<OllamaAdvancedOptions>({});
  const [ollamaModelOptions, setOllamaModelOptions] = useState<Record<string, OllamaAdvancedOptions>>({});
  const [sampleSize, setSampleSize] = useState<number>(25);
  const [batchSize, setBatchSize] = useState<number>(1);
  const [retryConfig, setRetryConfig] = useState<RetryConfig>({
    mode: "manual",
    duration_hours: 1,
    duration_days: 0,
    interval_mode: "app",
    interval_seconds: 60,
  });
  const [apiKeys, setApiKeys] = useState<Record<string, string>>({});

  // Execution & Streaming states
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [showAssertionsModal, setShowAssertionsModal] = useState<boolean>(false);
  const [downloadingManifest, setDownloadingManifest] = useState<boolean>(false);
  const [currentModel, setCurrentModel] = useState<string>("");
  const [modelIndex, setModelIndex] = useState<number>(0);
  const [totalModels, setTotalModels] = useState<number>(0);
  const [sampleIndex, setSampleIndex] = useState<number>(0);
  const [totalSamples, setTotalSamples] = useState<number>(0);
  const [latestResult, setLatestResult] = useState<any>(null);

  // Result metrics states
  const [summaries, setSummaries] = useState<Record<string, ModelBenchmarkSummary>>({});
  const [pairwiseList, setPairwiseList] = useState<PairwiseComparison[]>([]);
  const [bestPerformers, setBestPerformers] = useState<Record<string, string>>({});

  // Workflow navigation
  // "dashboard": Listado de experimentos
  // "wizard": Asistente secuencial de 4 pasos para crear un experimento
  // "results": Inspección de resultados y matriz 1 vs 1
  const [currentMode, setCurrentMode] = useState<"dashboard" | "wizard" | "results">("dashboard");
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [resultsTab, setResultsTab] = useState<"leaderboard" | "matrix" | "methodology">("leaderboard");
  const [showSavedModal, setShowSavedModal] = useState<boolean>(false);
  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [openDatasetsSignal, setOpenDatasetsSignal] = useState<number>(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  // Interactive App Tutorial state (manual trigger only — never auto-launches)
  const [activeTour, setActiveTour] = useState<InteractiveTour | null>(null);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [completedTourIds, setCompletedTourIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(APP_TOUR_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const tourSnapshotRef = useRef<{
    currentMode: "dashboard" | "wizard" | "results";
    wizardStep: 1 | 2 | 3 | 4;
    resultsTab: "leaderboard" | "matrix" | "methodology";
    selectedDataset: DatasetSummary | null;
    inputColumns: string[];
    contextColumns: string[];
    specColumns: string[];
    idColumn: string;
    groundTruthDatasetId: string | null;
    groundTruthDatasetIds: string[];
    groundTruthName: string;
    groundTruthSchema: any;
    template: string;
    systemPrompt: string;
    selectedModelIds: string[];
    sampleSize: number;
    summaries: Record<string, ModelBenchmarkSummary>;
    pairwiseList: PairwiseComparison[];
    currentExperimentId: string | null;
    isTemplateMode: boolean;
  } | null>(null);

  const startTourWithDemoData = (tour: InteractiveTour) => {
    if (!tourSnapshotRef.current) {
      tourSnapshotRef.current = {
        currentMode,
        wizardStep,
        resultsTab,
        selectedDataset,
        inputColumns,
        contextColumns,
        specColumns,
        idColumn,
        groundTruthDatasetId,
        groundTruthDatasetIds,
        groundTruthName,
        groundTruthSchema,
        template,
        systemPrompt,
        selectedModelIds,
        sampleSize,
        summaries,
        pairwiseList,
        currentExperimentId,
        isTemplateMode,
      };
    }

    // Populate isolated synthetic demo data for the duration of the tour
    setIsTemplateMode(false);
    setSelectedDataset(TOUR_DEMO_DATASET);
    setSampleSize(TOUR_DEMO_DATASET.total_rows);
    setIdColumn("caso_id");
    setInputColumns(["informe_clinico"]);
    setContextColumns(["contexto_paciente"]);
    setSpecColumns(["umbral_riesgo"]);
    setGroundTruthDatasetId(TOUR_DEMO_GT_ID);
    setGroundTruthDatasetIds([TOUR_DEMO_GT_ID]);
    setGroundTruthName("Experto Clínico (Demo)");
    setGroundTruthSchema(TOUR_DEMO_COMPAT_GT[0].schema);
    setSystemPrompt(TOUR_DEMO_SYSTEM_PROMPT);
    setTemplate(TOUR_DEMO_TEMPLATE);
    setSelectedModelIds(["demo/gpt-4o-mini", "demo/llama-3.3-70b"]);
    setSummaries(TOUR_DEMO_SUMMARIES);
    setPairwiseList(TOUR_DEMO_PAIRWISE);
    setCurrentExperimentId("__tour_demo_exp_1__");
    setWizardLoadKey((k) => k + 1);

    if (tour.id === "dashboard-overview" || tour.id === "create-experiment") {
      setCurrentMode("dashboard");
    } else if (tour.id === "results-audit") {
      setCurrentMode("results");
      setResultsTab("leaderboard");
    }
    setActiveTour(tour);
  };

  const currentTourRoute =
    currentMode === "dashboard"
      ? "#dashboard"
      : currentMode === "wizard"
      ? `#wizard/step-${wizardStep}`
      : `#results/${resultsTab}`;

  const handleNavigateTourRoute = (route: string) => {
    if (route === "#dashboard") {
      setCurrentMode("dashboard");
    } else if (route.startsWith("#wizard/step-")) {
      const stepNum = Number(route.replace("#wizard/step-", "")) as 1 | 2 | 3 | 4;
      if (stepNum >= 1 && stepNum <= 4) {
        setCurrentMode("wizard");
        setWizardStep(stepNum);
      }
    } else if (route.startsWith("#results/")) {
      const tab = route.replace("#results/", "") as "leaderboard" | "matrix" | "methodology";
      setCurrentMode("results");
      if (tab === "leaderboard" || tab === "matrix" || tab === "methodology") {
        setResultsTab(tab);
      }
    }
  };

  const handleCloseTour = (tourId: string, _reason: "completed" | "dismissed") => {
    setActiveTour(null);
    const snap = tourSnapshotRef.current;
    if (snap) {
      setCurrentMode(snap.currentMode);
      setWizardStep(snap.wizardStep);
      setResultsTab(snap.resultsTab);
      setSelectedDataset(snap.selectedDataset);
      setInputColumns(snap.inputColumns);
      setContextColumns(snap.contextColumns);
      setSpecColumns(snap.specColumns);
      setIdColumn(snap.idColumn);
      setGroundTruthDatasetId(snap.groundTruthDatasetId);
      setGroundTruthDatasetIds(snap.groundTruthDatasetIds);
      setGroundTruthName(snap.groundTruthName);
      setGroundTruthSchema(snap.groundTruthSchema);
      setTemplate(snap.template);
      setSystemPrompt(snap.systemPrompt);
      setSelectedModelIds(snap.selectedModelIds);
      setSampleSize(snap.sampleSize);
      setSummaries(snap.summaries);
      setPairwiseList(snap.pairwiseList);
      setCurrentExperimentId(snap.currentExperimentId);
      setIsTemplateMode(snap.isTemplateMode);
      setWizardLoadKey((k) => k + 1);
      tourSnapshotRef.current = null;
    }
    setCompletedTourIds((prev) => {
      const next = prev.includes(tourId) ? prev : [...prev, tourId];
      try {
        localStorage.setItem(APP_TOUR_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [currentExperimentId, setCurrentExperimentId] = useState<string | null>(null);
  const [currentExperimentDetail, setCurrentExperimentDetail] = useState<ExperimentDetail | null>(null);
  const [hiddenModelIds, setHiddenModelIds] = useState<string[]>([]);
  const [showAddModelsModal, setShowAddModelsModal] = useState<boolean>(false);
  const [stagedModelEntries, setStagedModelEntries] = useState<StagedModelEntry[]>([]);
  const [showAddGtModal, setShowAddGtModal] = useState<boolean>(false);
  const [isRecalculating, setIsRecalculating] = useState<boolean>(false);
  const [recalculateErrorMsg, setRecalculateErrorMsg] = useState<string | null>(null);
  const [wizardLoadKey, setWizardLoadKey] = useState<number>(0);
  const [initialLaunchConfig, setInitialLaunchConfig] = useState<{
    name?: string;
    description?: string;
    executionMode?: "sequential" | "parallel";
    evalSpec?: Record<string, any>;
  } | null>(null);

  const isApplyingPopstateRef = useRef(false);
  const hasInitHistoryRef = useRef(false);

  const buildNavHash = (
    mode: "dashboard" | "wizard" | "results",
    step: 1 | 2 | 3 | 4,
    tab: "leaderboard" | "matrix" | "methodology",
    expId: string | null
  ) => {
    if (mode === "wizard") return `#wizard/step-${step}`;
    if (mode === "results") return `#results/${tab}${expId ? `/${expId}` : ""}`;
    return "#dashboard";
  };

  const parseNavHash = (
    hash: string
  ): {
    mode: "dashboard" | "wizard" | "results";
    wizardStep: 1 | 2 | 3 | 4;
    resultsTab: "leaderboard" | "matrix" | "methodology";
    experimentId: string | null;
  } | null => {
    const clean = (hash || "").replace(/^#/, "");
    if (!clean || clean === "dashboard") {
      return { mode: "dashboard", wizardStep: 1, resultsTab: "leaderboard", experimentId: null };
    }
    const wizMatch = clean.match(/^wizard\/step-([1-4])$/);
    if (wizMatch) {
      return {
        mode: "wizard",
        wizardStep: Number(wizMatch[1]) as 1 | 2 | 3 | 4,
        resultsTab: "leaderboard",
        experimentId: null,
      };
    }
    const resMatch = clean.match(/^results\/(leaderboard|matrix|methodology)(?:\/([^/]+))?$/);
    if (resMatch) {
      return {
        mode: "results",
        wizardStep: 1,
        resultsTab: resMatch[1] as "leaderboard" | "matrix" | "methodology",
        experimentId: resMatch[2] || null,
      };
    }
    return null;
  };

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      const state = e.state && e.state.mode ? e.state : parseNavHash(window.location.hash);
      if (!state) return;
      isApplyingPopstateRef.current = true;
      if (state.mode === "wizard") {
        setCurrentMode("wizard");
        setWizardStep((state.wizardStep as 1 | 2 | 3 | 4) || 1);
      } else if (state.mode === "results") {
        const targetTab = (state.resultsTab as "leaderboard" | "matrix" | "methodology") || "leaderboard";
        if (state.experimentId && state.experimentId !== currentExperimentId) {
          fetchExperimentDetail(state.experimentId)
            .then((detail) => {
              handleInspectExperimentResults(detail);
              setResultsTab(targetTab);
            })
            .catch(() => {
              setCurrentMode("dashboard");
            });
        } else {
          setCurrentMode("results");
          setResultsTab(targetTab);
        }
      } else {
        setCurrentMode("dashboard");
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [currentExperimentId]);

  useEffect(() => {
    if (!currentUser) {
      hasInitHistoryRef.current = false;
      return;
    }
    const nextHash = buildNavHash(currentMode, wizardStep, resultsTab, currentExperimentId);
    const stateObj = {
      mode: currentMode,
      wizardStep,
      resultsTab,
      experimentId: currentExperimentId,
    };

    if (!hasInitHistoryRef.current) {
      hasInitHistoryRef.current = true;
      const parsed = parseNavHash(window.location.hash);
      if (parsed && parsed.mode === "results" && parsed.experimentId) {
        isApplyingPopstateRef.current = true;
        fetchExperimentDetail(parsed.experimentId)
          .then((detail) => {
            handleInspectExperimentResults(detail);
            setResultsTab(parsed.resultsTab);
          })
          .catch(() => {
            window.history.replaceState(stateObj, "", "#dashboard");
          });
        return;
      }
      window.history.replaceState(stateObj, "", nextHash);
      return;
    }

    if (isApplyingPopstateRef.current) {
      isApplyingPopstateRef.current = false;
      return;
    }

    if (window.location.hash !== nextHash) {
      window.history.pushState(stateObj, "", nextHash);
    }
  }, [currentUser, currentMode, wizardStep, resultsTab, currentExperimentId]);
  const [showTemplateModal, setShowTemplateModal] = useState<boolean>(false);
  const [templateCandidates, setTemplateCandidates] = useState<ExperimentSummary[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState<boolean>(false);
  const [loadingTemplateId, setLoadingTemplateId] = useState<string | null>(null);
  const [isTemplateMode, setIsTemplateMode] = useState<boolean>(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [parentExperimentId, setParentExperimentId] = useState<string | null>(null);
  const [savingTemplateStep, setSavingTemplateStep] = useState<boolean>(false);
  const [templateSavedFeedback, setTemplateSavedFeedback] = useState<boolean>(false);
  const [isPromptLinterValid, setIsPromptLinterValid] = useState<boolean>(true);

  // Sequential Validation Rules:
  // Paso 1 válido: Dataset seleccionado, rol MUESTRA asignado a una columna, y rol ID asignado si hay Ground Truth
  const hasGroundTruthSelected = Boolean(groundTruthDatasetId || groundTruthDatasetIds.length > 0);
  const isStep1Valid = Boolean(
    selectedDataset &&
      inputColumns.length > 0 &&
      (!hasGroundTruthSelected || Boolean(idColumn && idColumn.trim()))
  );
  // Paso 2 válido: Paso 1 completado, plantilla no vacía y sin errores en el linter
  const isStep2Valid = isStep1Valid && template.trim().length > 0 && isPromptLinterValid;
  // Paso 3 válido: Paso 2 completado Y al menos un modelo seleccionado (Modelos & Hardware)
  const isStep3Valid = isStep2Valid && selectedModelIds.length > 0 && sampleSize >= 1;

  // Dynamic Tab Visibility Rule:
  // Methodology tab is shown whenever the experiment has summaries/pairwise results to validate
  const isQualitativeValidation = Boolean(
    Object.keys(summaries).length > 0 || pairwiseList.length > 0
  );
  const activeResultsTab = (!isQualitativeValidation && resultsTab === "methodology") ? "leaderboard" : resultsTab;

  const startNewExperiment = () => {
    void refreshDatasets();
    setIsTemplateMode(false);
    setEditingTemplateId(null);
    setParentExperimentId(null);
    setTemplateSavedFeedback(false);
    setSelectedDataset(null);
    setInputColumns([]);
    setContextColumns([]);
    setSpecColumns([]);
    setIdColumn("");
    setTemplate("");
    setSystemPrompt("");
    setSelectedModelIds([]);
    setModelTemperatures({});
    setModelRepeatPenalties({});
    setModelThinking({});
    setOllamaOptions({});
    setOllamaModelOptions({});
    setGroundTruthDatasetId(null);
    setGroundTruthDatasetIds([]);
    setGroundTruthName(t("results.humanExpert"));
    setGroundTruthSchema(null);
    setInitialLaunchConfig(null);
    setPromptEvalSpecPatch({});
    setCurrentExperimentId(null);
    setWizardLoadKey((k) => k + 1);
    setWizardStep(1);
    setCurrentMode("wizard");
  };

  const startNewTemplate = () => {
    startNewExperiment();
    setIsTemplateMode(true);
    setEditingTemplateId(null);
  };

  const [showSaveTemplateModal, setShowSaveTemplateModal] = useState<boolean>(false);
  const [templateNameInput, setTemplateNameInput] = useState<string>("");
  const [templateNameError, setTemplateNameError] = useState<string | null>(null);
  const [promptEvalSpecPatch, setPromptEvalSpecPatch] = useState<Record<string, any>>({});
  const [existingTemplatesForSave, setExistingTemplatesForSave] = useState<ExperimentSummary[]>([]);
  const [selectedOverwriteTemplateId, setSelectedOverwriteTemplateId] = useState<string | null>(null);

  const handleSaveTemplateStep = () => {
    if (!selectedDataset) return;
    setSelectedOverwriteTemplateId(editingTemplateId);
    setTemplateNameInput(
      initialLaunchConfig?.name?.trim() ||
        `Plantilla: ${selectedDataset.name.replace(/\.[^/.]+$/, "")} — ${taskType}`
    );
    setTemplateNameError(null);
    setShowSaveTemplateModal(true);
    fetchExperiments()
      .then((list) => {
        setExistingTemplatesForSave(
          list.filter((exp) => exp.status === "draft" || exp.id === editingTemplateId)
        );
      })
      .catch(() => {});
  };

  const handleConfirmSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDataset) return;
    const cleanName = templateNameInput.trim();
    if (!cleanName) {
      setTemplateNameError("Introduce un nombre para la plantilla.");
      return;
    }
    setSavingTemplateStep(true);
    setTemplateSavedFeedback(false);
    setTemplateNameError(null);
    try {
      const mergedEvalSpec = {
        ...(initialLaunchConfig?.evalSpec || {}),
        ...(promptEvalSpecPatch || {}),
        spec_columns: specColumns,
        ...(Object.keys(ollamaOptions || {}).length > 0 ? { ollama_options: ollamaOptions } : {}),
        ...(Object.keys(ollamaModelOptions || {}).length > 0 ? { ollama_model_options: ollamaModelOptions } : {}),
      };
      const payload = {
        name: cleanName,
        description: initialLaunchConfig?.description || "",
        dataset_id: selectedDataset.id,
        dataset_name: selectedDataset.name,
        input_columns: inputColumns,
        context_columns: contextColumns,
        spec_columns: specColumns,
        id_column: idColumn || undefined,
        model_ids: selectedModelIds,
        ground_truth_dataset_id: groundTruthDatasetIds[0] || groundTruthDatasetId || undefined,
        ground_truth_dataset_ids: groundTruthDatasetIds,
        ground_truth_name: groundTruthName || t("results.humanExpert"),
        template: template || "",
        system_prompt: systemPrompt || "",
        task_type: taskType,
        eval_spec: mergedEvalSpec,
        sample_size: sampleSize,
        execution_mode: initialLaunchConfig?.executionMode || "sequential",
        model_temperatures: modelTemperatures || {},
        model_repeat_penalties: modelRepeatPenalties || {},
        model_thinking: modelThinking || {},
      };
      const targetOverwriteId = selectedOverwriteTemplateId;
      if (targetOverwriteId) {
        const updated = await updateExperimentTemplate(targetOverwriteId, payload);
        setEditingTemplateId(updated.id);
      } else {
        const created = await createExperiment(payload, false);
        setEditingTemplateId(created.id);
      }
      setInitialLaunchConfig((prev) => ({
        ...(prev || {
          name: cleanName,
          description: "",
          executionMode: "sequential",
          evalSpec: {},
        }),
        name: cleanName,
        evalSpec: mergedEvalSpec,
      }));
      setShowSaveTemplateModal(false);
      setTemplateSavedFeedback(true);
      setTimeout(() => setTemplateSavedFeedback(false), 3000);
    } catch (err: any) {
      console.error("Error saving template step:", err);
      setTemplateNameError(err?.message || "Error al guardar la plantilla.");
    } finally {
      setSavingTemplateStep(false);
    }
  };

  const openTemplateSelector = async () => {
    setShowTemplateModal(true);
    setLoadingTemplates(true);
    try {
      const list = await fetchExperiments();
      setTemplateCandidates(list);
    } catch (err) {
      console.error("Error loading experiment templates:", err);
    } finally {
      setLoadingTemplates(false);
    }
  };

  const loadExperimentAsTemplate = async (expId: string) => {
    setLoadingTemplateId(expId);
    try {
      const detail = await fetchExperimentDetail(expId);
      const matchedDataset = datasets.find((d) => d.id === detail.dataset_id) || null;
      setSelectedDataset(matchedDataset);
      setInputColumns(detail.input_columns || []);
      setContextColumns(detail.context_columns || []);
      setSpecColumns(
        Array.isArray(detail.eval_spec?.spec_columns)
          ? (detail.eval_spec.spec_columns as string[])
          : []
      );
      setIdColumn(detail.id_column || "");
      setGroundTruthDatasetId(detail.ground_truth_dataset_id || null);
      setGroundTruthDatasetIds(
        detail.ground_truth_dataset_ids && detail.ground_truth_dataset_ids.length > 0
          ? detail.ground_truth_dataset_ids
          : detail.ground_truth_dataset_id
          ? [detail.ground_truth_dataset_id]
          : []
      );
      setGroundTruthName(detail.ground_truth_name || t("results.humanExpert"));
      setGroundTruthSchema(null);
      setTemplate(detail.template || "");
      setSystemPrompt(detail.system_prompt || "");
      setTaskType(detail.task_type || "numeric_math");
      setSelectedModelIds(detail.model_ids || []);
      setModelTemperatures(detail.model_temperatures || {});
      setModelRepeatPenalties(detail.model_repeat_penalties || {});
      setModelThinking(detail.model_thinking || {});
      setOllamaOptions((detail.eval_spec?.ollama_options as OllamaAdvancedOptions) || {});
      setOllamaModelOptions((detail.eval_spec?.ollama_model_options as Record<string, OllamaAdvancedOptions>) || {});
      setSampleSize(detail.sample_size || matchedDataset?.total_rows || 25);
      setInitialLaunchConfig({
        name: detail.status === "draft" ? detail.name : `${detail.name} (Copia)`,
        description: detail.description || "",
        executionMode: detail.execution_mode === "parallel" ? "parallel" : "sequential",
        evalSpec: detail.eval_spec || {},
      });
      setPromptEvalSpecPatch(detail.eval_spec || {});
      setCurrentExperimentId(null);
      setParentExperimentId(null);
      setIsTemplateMode(true);
      setEditingTemplateId(detail.status === "draft" ? detail.id : null);
      setTemplateSavedFeedback(false);
      setWizardLoadKey((k) => k + 1);
      setWizardStep(1);
      setCurrentMode("wizard");
      setShowTemplateModal(false);
    } catch (err) {
      console.error("Error loading template into wizard:", err);
    } finally {
      setLoadingTemplateId(null);
    }
  };

  const loadExperimentAsVersion = async (expId: string) => {
    setLoadingTemplateId(expId);
    try {
      const detail = await fetchExperimentDetail(expId);
      const matchedDataset = datasets.find((d) => d.id === detail.dataset_id) || null;
      const cleanSpec: Record<string, any> = { ...(detail.eval_spec || {}) };
      delete cleanSpec._runtime_phase;
      delete cleanSpec._current_row;
      delete cleanSpec._retry_runtime;
      delete cleanSpec.omitted_models;
      delete cleanSpec.permanent_failed_models;

      setSelectedDataset(matchedDataset);
      setInputColumns(detail.input_columns || []);
      setContextColumns(detail.context_columns || []);
      setSpecColumns(
        Array.isArray(cleanSpec.spec_columns)
          ? (cleanSpec.spec_columns as string[])
          : []
      );
      setIdColumn(detail.id_column || "");
      setGroundTruthDatasetId(detail.ground_truth_dataset_id || null);
      setGroundTruthDatasetIds(
        detail.ground_truth_dataset_ids && detail.ground_truth_dataset_ids.length > 0
          ? detail.ground_truth_dataset_ids
          : detail.ground_truth_dataset_id
          ? [detail.ground_truth_dataset_id]
          : []
      );
      setGroundTruthName(detail.ground_truth_name || t("results.humanExpert"));
      setGroundTruthSchema(null);
      setTemplate(detail.template || "");
      setSystemPrompt(detail.system_prompt || "");
      setTaskType(detail.task_type || "numeric_math");
      setSelectedModelIds(detail.model_ids || []);
      setModelTemperatures(detail.model_temperatures || {});
      setModelRepeatPenalties(detail.model_repeat_penalties || {});
      setModelThinking(detail.model_thinking || {});
      setOllamaOptions((cleanSpec.ollama_options as OllamaAdvancedOptions) || {});
      setOllamaModelOptions(
        (cleanSpec.ollama_model_options as Record<string, OllamaAdvancedOptions>) || {}
      );
      if (cleanSpec.retry_config) {
        setRetryConfig(cleanSpec.retry_config as RetryConfig);
      }
      setSampleSize(detail.sample_size || matchedDataset?.total_rows || 25);
      setInitialLaunchConfig({
        name: detail.name,
        description: detail.description || "",
        executionMode: detail.execution_mode === "parallel" ? "parallel" : "sequential",
        evalSpec: cleanSpec,
      });
      setPromptEvalSpecPatch(cleanSpec);
      setCurrentExperimentId(null);
      setParentExperimentId(detail.parent_experiment_id || detail.id);
      setIsTemplateMode(false);
      setEditingTemplateId(null);
      setTemplateSavedFeedback(false);
      setWizardLoadKey((k) => k + 1);
      setWizardStep(1);
      setCurrentMode("wizard");
    } catch (err) {
      console.error("Error loading experiment as new version:", err);
    } finally {
      setLoadingTemplateId(null);
    }
  };

  const handleDeleteTemplate = async (expId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteExperiment(expId);
      setTemplateCandidates((prev) => prev.filter((item) => item.id !== expId));
    } catch (err) {
      console.error("Error deleting template:", err);
    }
  };

  // Auth verification on mount
  useEffect(() => {
    checkInitialAuth();
  }, []);

  // Sync dark theme
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [isDark]);

  const checkInitialAuth = async () => {
    setCheckingAuth(true);
    try {
      const data = await fetchMe();
      setCurrentUser(data.user);
      setUserConfig(data.config);
      applyUserConfig(data.config);
      await loadInitialData();
    } catch {
      setCurrentUser(null);
    } finally {
      setCheckingAuth(false);
    }
  };

  const handleLoginSuccess = async (user: User, config: UserConfig) => {
    setCurrentUser(user);
    setUserConfig(config);
    applyUserConfig(config);
    await loadInitialData();
  };

  const applyUserConfig = (config: UserConfig) => {
    if (config.selected_models && config.selected_models.length > 0) {
      setSelectedModelIds(config.selected_models);
    }
    if (config.default_sample_size) {
      setSampleSize(config.default_sample_size);
    }
    if (config.default_task_type) {
      setTaskType(config.default_task_type === "aaker_dimensions" ? "aspect_polarity" : config.default_task_type);
    }
    if (config.api_keys) {
      setApiKeys(config.api_keys);
    }
    if (config.language) {
      syncWithUserConfig(config.language);
    }
  };

  const handleLogout = () => {
    removeToken();
    setCurrentUser(null);
    setUserConfig(null);
    setCurrentMode("dashboard");
    setSummaries({});
    setPairwiseList([]);
    setDatasets([]);
    if (window.location.hash !== "#dashboard") {
      window.location.hash = "#dashboard";
    }
  };

  const refreshDatasets = async () => {
    try {
      const dsList = await fetchDatasets();
      setDatasets(dsList);
    } catch (err) {
      console.error("Error refreshing datasets:", err);
    }
  };

  const loadInitialData = async () => {
    try {
      const [dsList, mList] = await Promise.all([fetchDatasets(), fetchModels()]);
      setDatasets(dsList);
      setAvailableModels(mList);
    } catch (err) {
      console.error("Error loading initial data:", err);
    }
  };

  const handleStartBenchmark = async () => {
    if (!selectedDataset || selectedModelIds.length === 0) return;

    setIsRunning(true);
    setSummaries({});
    setPairwiseList([]);
    setBestPerformers({});
    setCurrentMode("results");
    setResultsTab("leaderboard");

    // Sync selected models & config to PostgreSQL
    updateUserConfig({
      selected_models: selectedModelIds,
      default_sample_size: sampleSize,
      api_keys: apiKeys,
    }).catch(() => {});

    await runBenchmarkStream(
      {
        dataset_id: selectedDataset.id,
        model_ids: selectedModelIds,
        template,
        system_prompt: systemPrompt,
        sample_size: sampleSize,
        batch_size: batchSize,
        api_keys: apiKeys,
        task_type: taskType,
      },
      (eventType, data) => {
        if (eventType === "benchmark_start") {
          setTotalModels(data.models.length);
          setTotalSamples(data.total_samples);
        } else if (eventType === "model_start") {
          setCurrentModel(data.model_id);
          setModelIndex(data.model_index);
          setSampleIndex(0);
        } else if (eventType === "sample_update") {
          setSampleIndex(data.sample_index);
          setLatestResult(data.latest_result);
          setSummaries((prev) => ({
            ...prev,
            [data.model_id]: data.current_summary,
          }));
        } else if (eventType === "model_finished") {
          setSummaries((prev) => ({
            ...prev,
            [data.model_id]: data.summary,
          }));
        } else if (eventType === "benchmark_completed") {
          setIsRunning(false);
          setSummaries(data.summaries);
          setPairwiseList(data.pairwise_matrix);
          setBestPerformers(data.best_performers);
        }
      },
      (err) => {
        console.error("Benchmark stream error:", err);
        setIsRunning(false);
      }
    );
  };

  const handleLoadSavedBenchmark = (detail: SavedBenchmarkDetail) => {
    setSummaries(detail.model_summaries);
    setPairwiseList(detail.pairwise_matrix);
    setBestPerformers(detail.best_performers);
    setSelectedModelIds(detail.model_ids);
    setSampleSize(detail.sample_size);
    setTemplate(detail.template);
    setSystemPrompt(detail.system_prompt || "");
    setTaskType(detail.task_type);
    setCurrentMode("results");
    setResultsTab("leaderboard");
  };

  const handleInspectExperimentResults = (exp: ExperimentDetail) => {
    setHiddenModelIds([]);
    const isPartialView = exp.status !== "completed";
    const excludedModels = new Set<string>([
      ...(exp.eval_spec?.omitted_models || []),
      ...(exp.eval_spec?.permanent_failed_models || []),
    ]);

    if (isPartialView && exp.summaries) {
      for (const [mId, s] of Object.entries(exp.summaries)) {
        if (!s) {
          excludedModels.add(mId);
          continue;
        }
        if (mId.startsWith("human_expert")) continue;
        // Include partial in-progress models as long as they have at least 1 processed sample
        if ((s.total_samples ?? 0) <= 0) {
          excludedModels.add(mId);
        }
      }
    }

    if (exp.summaries && Object.keys(exp.summaries).length > 0) {
      const filteredSummaries = Object.fromEntries(
        Object.entries(exp.summaries).filter(([mId]) => !excludedModels.has(mId))
      );
      setSummaries(filteredSummaries);
    } else {
      setSummaries({});
    }
    if (exp.pairwise_matrix && exp.pairwise_matrix.length > 0) {
      setPairwiseList(
        exp.pairwise_matrix.filter(
          (p) => !excludedModels.has(p.model_a) && !excludedModels.has(p.model_b)
        )
      );
    } else {
      setPairwiseList([]);
    }
    if (!isPartialView && exp.best_performers && Object.keys(exp.best_performers).length > 0) {
      setBestPerformers(exp.best_performers);
    } else {
      setBestPerformers({});
    }
    if (exp.template) {
      setTemplate(exp.template);
    }
    if (exp.system_prompt) {
      setSystemPrompt(exp.system_prompt);
    }
    if (exp.task_type) {
      setTaskType(exp.task_type);
    }
    if (exp.sample_size) {
      setSampleSize(exp.sample_size);
    }
    if (exp.model_ids && exp.model_ids.length > 0) {
      setSelectedModelIds(exp.model_ids);
    }
    const foundDs = datasets.find((d) => d.id === exp.dataset_id);
    if (foundDs) {
      setSelectedDataset(foundDs);
      setInputColumns(exp.input_columns || []);
      setContextColumns(exp.context_columns || []);
      setSpecColumns(exp.spec_columns || []);
      setIdColumn(exp.id_column || "");
    }
    setCurrentExperimentDetail(exp);
    setCurrentExperimentId(exp.id);
    setCurrentMode("results");
    setResultsTab("leaderboard");
  };

  const handleToggleHideModel = (modelId: string) => {
    setHiddenModelIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((id) => id !== modelId);
      }
      const visibleCount = Object.keys(summaries).filter((id) => !prev.includes(id)).length;
      if (visibleCount <= 1) return prev;
      return [...prev, modelId];
    });
  };

  const hiddenSet = React.useMemo(() => new Set(hiddenModelIds), [hiddenModelIds]);

  const visibleSummaries = React.useMemo(() => {
    if (hiddenSet.size === 0) return summaries;
    return Object.fromEntries(
      Object.entries(summaries).filter(([id]) => !hiddenSet.has(id))
    );
  }, [summaries, hiddenSet]);

  const visiblePairwiseList = React.useMemo(() => {
    if (hiddenSet.size === 0) return pairwiseList;
    return pairwiseList.filter(
      (p) => !hiddenSet.has(p.model_a) && !hiddenSet.has(p.model_b)
    );
  }, [pairwiseList, hiddenSet]);

  const visibleSelectedModelIds = React.useMemo(() => {
    if (hiddenSet.size === 0) return selectedModelIds;
    return selectedModelIds.filter((id) => !hiddenSet.has(id));
  }, [selectedModelIds, hiddenSet]);

  const visibleBestPerformers = React.useMemo(() => {
    if (hiddenSet.size === 0) return bestPerformers;
    const visModels = Object.values(visibleSummaries);
    if (visModels.length === 0) return {};
    const next: Record<string, string> = {};
    for (const [metricId, winnerId] of Object.entries(bestPerformers)) {
      if (!hiddenSet.has(winnerId) && visibleSummaries[winnerId]) {
        next[metricId] = winnerId;
        continue;
      }
      // Recompute winner among visible models for this metric card
      const candidates = visModels
        .map((m) => ({
          id: m.model_id,
          card: m.metric_cards?.find((c) => c.id === metricId),
        }))
        .filter((x) => x.card && x.card.value !== null && x.card.value !== undefined);
      if (candidates.length > 0) {
        const higherIsBetter = candidates[0].card!.higher_is_better;
        candidates.sort((a, b) =>
          higherIsBetter ? b.card!.value - a.card!.value : a.card!.value - b.card!.value
        );
        next[metricId] = candidates[0].id;
      } else if (metricId === "latency") {
        next[metricId] = [...visModels].sort((a, b) => a.mean_latency_ms - b.mean_latency_ms)[0].model_id;
      } else if (metricId === "cost") {
        next[metricId] = [...visModels].sort((a, b) => a.total_cost_usd - b.total_cost_usd)[0].model_id;
      } else if (metricId === "consistency") {
        next[metricId] = [...visModels].sort((a, b) => b.internal_consistency_score - a.internal_consistency_score)[0].model_id;
      }
    }
    return next;
  }, [bestPerformers, visibleSummaries, hiddenSet]);

  const handleRecalculateMetrics = async (newSpec?: Record<string, any>) => {
    if (!currentExperimentId) return;
    try {
      setIsRecalculating(true);
      const updated = await recalculateExperimentMetrics(currentExperimentId, newSpec);
      handleInspectExperimentResults(updated);
    } catch (err) {
      console.error("Error al recalcular métricas:", err);
      setRecalculateErrorMsg("Error al recalcular métricas del experimento.");
    } finally {
      setIsRecalculating(false);
    }
  };

  // If loading or not logged in, show login page
  useEffect(() => {
    if (!currentUser) {
      setNotifications([]);
      return;
    }
    const loadNotifs = () => {
      fetchNotifications()
        .then((res) => setNotifications(res.notifications || []))
        .catch(() => {});
    };
    loadNotifs();
    const timer = setInterval(loadNotifs, 15000);
    return () => clearInterval(timer);
  }, [currentUser]);

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground spatial-mesh">
        <Card className="glass-panel border-border/80 shadow-none p-6 flex items-center gap-3">
          <Database className="w-5 h-5 text-primary animate-pulse" />
          <span className="text-xs font-semibold text-muted-foreground">
            Verificando sesión segura con PostgreSQL...
          </span>
        </Card>
      </div>
    );
  }

  if (!currentUser) {
    if (authView === "landing") {
      return (
        <LandingPage
          onLoginClick={() => setAuthView("login")}
          onRegisterClick={() => setAuthView("register")}
          isDark={isDark}
          onToggleTheme={() => setIsDark(!isDark)}
        />
      );
    }
    return (
      <LoginPage
        key={authView}
        initialMode={authView === "register" ? "register" : "login"}
        onBackToLanding={() => setAuthView("landing")}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  const hasBenchmarkResults = Object.keys(summaries).length > 0;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans relative overflow-x-hidden">
      {/* Monograph Double-Ruled Editorial Masthead */}
      <header className="sticky top-0 z-30 bg-background/95 border-t-[3px] border-t-foreground border-b border-b-foreground/85">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 min-h-16 py-2.5 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 lg:gap-3">
          {/* Left Editorial Masthead & Active Dataset Telemetry */}
          <button
            type="button"
            onClick={() => setCurrentMode("dashboard")}
            title={t("nav.experiments")}
            className="flex items-center gap-3 text-left py-0.5 rounded hover:opacity-90 transition-opacity cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-w-0"
          >
            <img
              src="/favicon.svg?v=3.0"
              alt="CalibrAI Logo"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-sm shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="font-serif font-bold text-base sm:text-lg tracking-tight text-foreground group-hover:text-primary transition-colors truncate">
                  CalibrAI
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground font-mono truncate">
                <span className="text-muted-foreground truncate">
                  {t("nav.appSubtitle")}
                </span>
              </div>
            </div>
          </button>

          {/* Center Monograph Section Navigation (Responsive on both mobile and desktop) */}
          <nav aria-label="Secciones principales" className="order-3 lg:order-2 w-full lg:w-auto flex flex-nowrap items-center justify-start gap-1 border border-border bg-card/80 p-1 rounded-sm shrink-0 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setCurrentMode("dashboard")}
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 xl:px-3.5 py-1.5 text-xs font-serif whitespace-nowrap transition-colors cursor-pointer rounded-sm ${
                currentMode === "dashboard"
                  ? "bg-primary text-primary-foreground font-bold"
                  : "text-foreground/80 hover:text-foreground hover:bg-muted/60 font-medium"
              }`}
            >
              <span className="font-mono text-[10px] opacity-80">I.</span>
              <span>{t("nav.experiments")}</span>
            </button>

            <button
              type="button"
              disabled={!selectedDataset && currentMode !== "wizard"}
              onClick={() => {
                if (selectedDataset) {
                  setCurrentMode("wizard");
                }
              }}
              title={
                !selectedDataset && currentMode !== "wizard"
                  ? t("nav.tooltipNewBenchmark")
                  : undefined
              }
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 xl:px-3.5 py-1.5 text-xs font-serif whitespace-nowrap transition-colors rounded-sm ${
                !selectedDataset && currentMode !== "wizard"
                  ? "opacity-40 cursor-not-allowed text-muted-foreground"
                  : currentMode === "wizard"
                  ? "bg-primary text-primary-foreground font-bold cursor-pointer"
                  : "text-foreground/80 hover:text-foreground hover:bg-muted/60 font-medium cursor-pointer"
              }`}
            >
              <span className="font-mono text-[10px] opacity-80">II.</span>
              <span>{t("nav.newBenchmark")}</span>
              {currentMode === "wizard" && (
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-mono bg-background/20 text-primary-foreground border-primary-foreground/30">
                  {wizardStep}/4
                </Badge>
              )}
            </button>

            <button
              type="button"
              disabled={!selectedDataset || !hasBenchmarkResults}
              onClick={() => {
                if (selectedDataset && hasBenchmarkResults) {
                  setCurrentMode("results");
                  setResultsTab("leaderboard");
                }
              }}
              title={
                !selectedDataset
                  ? t("nav.tooltipResultsNoDataset")
                  : !hasBenchmarkResults
                  ? t("nav.tooltipResultsNoData")
                  : undefined
              }
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 xl:px-3.5 py-1.5 text-xs font-serif whitespace-nowrap transition-colors rounded-sm ${
                !selectedDataset || !hasBenchmarkResults
                  ? "opacity-40 cursor-not-allowed text-muted-foreground"
                  : currentMode === "results"
                  ? "bg-primary text-primary-foreground font-bold cursor-pointer"
                  : "text-foreground/80 hover:text-foreground hover:bg-muted/60 font-medium cursor-pointer"
              }`}
            >
              <span className="font-mono text-[10px] opacity-80">III.</span>
              <span>{t("nav.resultsMatrix")}</span>
              {hasBenchmarkResults && (
                <Badge
                  variant="secondary"
                  className={`text-[10px] px-1.5 py-0 font-mono ${
                    currentMode === "results"
                      ? "bg-background/20 text-primary-foreground border-primary-foreground/30"
                      : "bg-muted text-foreground border-border"
                  }`}
                >
                  {Object.keys(summaries).length}
                </Badge>
              )}
            </button>
          </nav>

          {/* Right Action Suite */}
          <div className="order-2 lg:order-3 ml-auto lg:ml-0 flex items-center gap-1 sm:gap-1.5 shrink-0">
            {isRunning && (
              <Badge
                variant="outline"
                className="flex items-center gap-1.5 px-2 py-0.5 border-primary/40 bg-primary/10 text-primary text-[11px] font-mono"
              >
                <Activity className="w-3 h-3 animate-pulse" />
                <span className="hidden sm:inline">Streaming SSE</span>
              </Badge>
            )}

            {/* User Session / Profile Button */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowProfileModal(true)}
              className="flex items-center gap-1.5 h-8 px-2.5 bg-card hover:bg-muted text-xs border-border font-mono font-medium rounded-sm transition-colors"
              title={t("profile.openTooltip")}
            >
              <UserIcon className="w-3.5 h-3.5 text-primary" />
              <span className="hidden xl:inline text-foreground">{currentUser.username}</span>
            </Button>

            {/* Notifications Bell */}
            {(() => {
              const unreadCount = notifications.filter((n) => !n.is_read).length;
              return (
                <DropdownMenu onOpenChange={(open) => {
                  if (open && currentUser) {
                    fetchNotifications().then((res) => setNotifications(res.notifications || [])).catch(() => {});
                  }
                }}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                        aria-label={t("notifications.title")}
                      className="relative h-8 w-8 rounded-sm border-border bg-card text-foreground hover:bg-muted transition-colors"
                      title={t("notifications.title")}
                    >
                      <Bell className="w-3.5 h-3.5" />
                      {unreadCount > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[9px] font-mono font-bold flex items-center justify-center tabular-nums">
                          {unreadCount}
                        </span>
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-80 bg-card border border-border rounded-sm shadow-none p-1">
                    <DropdownMenuLabel className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground px-2 py-1.5 flex items-center justify-between gap-2">
                      <span>{t("notifications.title")} ({unreadCount})</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await markAllNotificationsRead();
                              setNotifications((prev) => prev.map((item) => ({ ...item, is_read: true })));
                            } catch {}
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-sans normal-case font-medium text-primary hover:underline cursor-pointer"
                        >
                          <CheckCheck className="w-3 h-3" />
                          <span>{t("notifications.markAllRead")}</span>
                        </button>
                      )}
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator className="bg-border my-1" />
                    {notifications.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                        {t("notifications.empty")}
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto space-y-1">
                        {notifications.map((n) => {
                          const isRead = Boolean(n.is_read);
                          return (
                            <div
                              key={n.id}
                              className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-sm transition-colors ${
                                isRead
                                  ? "opacity-70 hover:bg-muted/40"
                                  : "bg-primary/5 hover:bg-primary/10"
                              }`}
                            >
                              <button
                                type="button"
                                className="min-w-0 flex-1 text-left cursor-pointer group"
                                onClick={async () => {
                                  try {
                                    if (n.type === "experiment_completed") {
                                      await markExperimentNotificationRead(n.resource_id);
                                      setNotifications((prev) =>
                                        prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
                                      );
                                      const detail = await fetchExperimentDetail(n.resource_id);
                                      handleInspectExperimentResults(detail);
                                    } else if (n.type === "dataset_shared") {
                                      if (n.share_id) {
                                        await markShareNotificationRead("dataset", n.share_id);
                                      }
                                      setNotifications((prev) =>
                                        prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
                                      );
                                      setCurrentMode("dashboard");
                                      setOpenDatasetsSignal((k) => k + 1);
                                    } else if (n.type === "experiment_shared") {
                                      if (n.share_id) {
                                        await markShareNotificationRead("experiment", n.share_id);
                                      }
                                      setNotifications((prev) =>
                                        prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
                                      );
                                      try {
                                        const detail = await fetchExperimentDetail(n.resource_id);
                                        handleInspectExperimentResults(detail);
                                      } catch {
                                        setCurrentMode("dashboard");
                                      }
                                    }
                                  } catch (err) {
                                    console.error("Error handling notification:", err);
                                  }
                                }}
                              >
                                <div
                                  className={`text-[10px] font-mono uppercase tracking-wider ${
                                    isRead ? "text-muted-foreground" : "text-primary font-semibold"
                                  }`}
                                >
                                  {n.type === "experiment_completed"
                                    ? t("notifications.expCompleted")
                                    : n.type === "dataset_shared"
                                      ? t("notifications.datasetShared", { username: n.from_username || "" })
                                      : t("notifications.expShared", { username: n.from_username || "" })}
                                </div>
                                <div
                                  className={`text-xs truncate group-hover:underline ${
                                    isRead ? "text-muted-foreground font-normal" : "text-foreground font-semibold"
                                  }`}
                                >
                                  {n.title}
                                </div>
                              </button>

                              <div className="flex items-center gap-0.5 shrink-0">
                                {!isRead && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                        aria-label={t("notifications.markRead")}
                                    className="h-9 w-9 sm:h-7 sm:w-7 rounded-sm text-muted-foreground hover:text-primary hover:bg-primary/10"
                                    title={t("notifications.markRead")}
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      try {
                                        if (n.type === "experiment_completed") {
                                          await markExperimentNotificationRead(n.resource_id);
                                        } else if (n.type === "dataset_shared" && n.share_id) {
                                          await markShareNotificationRead("dataset", n.share_id);
                                        } else if (n.type === "experiment_shared" && n.share_id) {
                                          await markShareNotificationRead("experiment", n.share_id);
                                        }
                                        setNotifications((prev) =>
                                          prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
                                        );
                                      } catch (err) {
                                        console.error("Error marking notification read:", err);
                                      }
                                    }}
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                        aria-label={t("notifications.deleteNotification")}
                                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-sm text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                  title={t("notifications.deleteNotification")}
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                      if (n.type === "experiment_completed") {
                                        await dismissExperimentNotification(n.resource_id);
                                      } else if (n.type === "dataset_shared" && n.share_id) {
                                        await dismissShareNotification("dataset", n.share_id);
                                      } else if (n.type === "experiment_shared" && n.share_id) {
                                        await dismissShareNotification("experiment", n.share_id);
                                      }
                                      setNotifications((prev) => prev.filter((item) => item.id !== n.id));
                                    } catch (err) {
                                      console.error("Error deleting notification:", err);
                                    }
                                  }}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            })()}

            {/* Interactive Tutorial Menu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 rounded-sm border-border bg-card text-foreground hover:bg-muted transition-colors"
                  title="Tutorial interactivo y guías"
                  aria-label="Tutorial interactivo y guías"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-80 p-1 bg-card border-border">
                <TourLauncherMenuContent
                  completedTourIds={completedTourIds}
                  hasActiveExperimentResults={true}
                  onSelectTour={startTourWithDemoData}
                  onSelectVideo={(videoId) => setActiveVideoId(videoId)}
                />
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Language Selector (only short code: ES, UK, US) */}
            <LanguageSelector variant="outline" showLabel={false} />

            {/* Theme Toggle */}
            <Button
              variant="outline"
              size="icon" aria-label="Cambiar tema"
              onClick={() => setIsDark(!isDark)}
              className="h-8 w-8 rounded-sm border-border bg-card text-foreground hover:bg-muted transition-colors"
              title={t("nav.toggleTheme")}
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </Button>

            {/* Logout */}
            <Button
              variant="ghost"
              size="icon"
                        aria-label={t("auth.logout")}
              onClick={handleLogout}
              className="h-8 w-8 rounded-sm text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
              title={t("auth.logout")}
            >
              <LogOut className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>


        {currentMode === "wizard" && (
          <div className="border-t border-border bg-card/60 py-2 px-4 sm:px-6 overflow-x-auto no-scrollbar">
            <div className="max-w-7xl mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 sm:min-w-[700px]">
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setCurrentMode("dashboard")}
                  className="text-xs h-7 gap-1.5 text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-md shrink-0 transition-all duration-150"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t("wizard.exitToExperiments")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={openTemplateSelector}
                  className="text-xs h-7 gap-1.5 border-border bg-card hover:bg-muted text-foreground rounded-md shrink-0 transition-all duration-150"
                  title={t("templates.modalDesc")}
                >
                  <FileCode className="w-3 h-3 text-primary" />
                  <span>{t("templates.loadTemplate")}</span>
                </Button>
              </div>

              <div className="hidden sm:block h-4 w-px bg-border mx-1 shrink-0" />

              {/* Minimal Architectural Stepper */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar w-full sm:w-auto pb-1 sm:pb-0">
                {/* Step 1: Dataset & Columnas */}
                <button
                  type="button"
                  id="wizard-step-1-btn"
                  onClick={() => setWizardStep(1)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all duration-150 cursor-pointer border ${
                    wizardStep === 1
                      ? "bg-primary text-primary-foreground border-primary font-semibold"
                      : isStep1Valid
                      ? "bg-muted/40 text-foreground border-border hover:bg-muted"
                      : "bg-transparent text-muted-foreground border-border/50"
                  }`}
                >
                  {isStep1Valid && wizardStep !== 1 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-muted-foreground" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded bg-foreground/10 font-mono flex items-center justify-center text-[10px]">1</span>
                  )}
                  <Database className="w-3.5 h-3.5" />
                  <span>{t("wizard.step1Nav")}</span>
                </button>

                <ChevronRight className="w-3 h-3 text-muted-foreground/40 shrink-0" />

                {/* Step 2: Prompt & Métricas */}
                <button
                  type="button"
                  id="wizard-step-2-btn"
                  disabled={!isStep1Valid}
                  onClick={() => isStep1Valid && setWizardStep(2)}
                  title={!isStep1Valid ? t("wizard.step1Tooltip") : ""}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all duration-150 border ${
                    wizardStep === 2
                      ? "bg-primary text-primary-foreground border-primary font-semibold cursor-pointer"
                      : isStep2Valid
                      ? "bg-muted/40 text-foreground border-border hover:bg-muted cursor-pointer"
                      : isStep1Valid
                      ? "bg-transparent text-foreground/80 border-border hover:bg-muted cursor-pointer"
                      : "opacity-40 cursor-not-allowed text-muted-foreground border-border/40"
                  }`}
                >
                  {!isStep1Valid ? (
                    <Lock className="w-3 h-3 text-muted-foreground/60" />
                  ) : isStep2Valid && wizardStep !== 2 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-muted-foreground" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded bg-foreground/10 font-mono flex items-center justify-center text-[10px]">2</span>
                  )}
                  <FileCode className="w-3.5 h-3.5" />
                  <span>{t("wizard.step2Nav")}</span>
                </button>

                <ChevronRight className="w-3 h-3 text-muted-foreground/40 shrink-0" />

                {/* Step 3: Modelos & Hardware */}
                <button
                  type="button"
                  id="wizard-step-3-btn"
                  disabled={!isStep2Valid}
                  onClick={() => isStep2Valid && setWizardStep(3)}
                  title={!isStep2Valid ? t("wizard.step2Tooltip") : ""}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all duration-150 border ${
                    wizardStep === 3
                      ? "bg-primary text-primary-foreground border-primary font-semibold cursor-pointer"
                      : isStep3Valid
                      ? "bg-muted/40 text-foreground border-border hover:bg-muted cursor-pointer"
                      : isStep2Valid
                      ? "bg-transparent text-foreground/80 border-border hover:bg-muted cursor-pointer"
                      : "opacity-40 cursor-not-allowed text-muted-foreground border-border/40"
                  }`}
                >
                  {!isStep2Valid ? (
                    <Lock className="w-3 h-3 text-muted-foreground/60" />
                  ) : isStep3Valid && wizardStep !== 3 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-muted-foreground" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded bg-foreground/10 font-mono flex items-center justify-center text-[10px]">3</span>
                  )}
                  <Cpu className="w-3.5 h-3.5" />
                  <span>{t("wizard.step3Nav")}</span>
                </button>

                <ChevronRight className="w-3 h-3 text-muted-foreground/40 shrink-0" />

                {/* Step 4: Lanzar */}
                <button
                  type="button"
                  id="wizard-step-4-btn"
                  disabled={!isStep3Valid}
                  onClick={() => isStep3Valid && setWizardStep(4)}
                  title={!isStep3Valid ? t("wizard.step3Tooltip") : ""}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all duration-150 border ${
                    wizardStep === 4
                      ? "bg-primary text-primary-foreground border-primary font-semibold cursor-pointer"
                      : isStep3Valid
                      ? "bg-transparent text-foreground/80 border-border hover:bg-muted cursor-pointer"
                      : "opacity-40 cursor-not-allowed text-muted-foreground border-border/40"
                  }`}
                >
                  {!isStep3Valid ? (
                    <Lock className="w-3 h-3 text-muted-foreground/60" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded bg-foreground/10 font-mono flex items-center justify-center text-[10px]">4</span>
                  )}
                  <Rocket className="w-3.5 h-3.5" />
                  <span>{t("wizard.step4Nav")}</span>
                </button>
              </div>

              <Badge variant="outline" className="hidden lg:flex items-center text-[11px] text-muted-foreground font-mono bg-muted/20 border-border">
                {t("nav.stepProgress", { step: wizardStep })}
              </Badge>
            </div>
          </div>
        )}

        {currentMode === "results" && (
          <div className="border-t border-border bg-card/60 py-2 px-4 sm:px-6">
            <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setCurrentMode("dashboard")}
                  className="text-xs h-7 gap-1.5 text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-md transition-all duration-150"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t("wizard.exitToExperiments")}</span>
                </Button>

                <div className="h-4 w-px bg-border mx-1 hidden sm:block" />

                <div
                  data-tour="tour-results-tabs"
                  className="flex items-center bg-muted/40 p-0.5 rounded-md border border-border"
                >
                  <button
                    type="button"
                    onClick={() => setResultsTab("leaderboard")}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-all duration-150 cursor-pointer ${
                      activeResultsTab === "leaderboard"
                        ? "bg-card text-foreground border border-border font-semibold shadow-none"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>{t("results.tabLeaderboard")}</span>
                    {Object.keys(summaries).length > 0 && (
                      <Badge
                        variant="secondary"
                        className="text-[10px] px-1 py-0 font-mono bg-muted text-muted-foreground border border-border"
                      >
                        {Object.keys(summaries).length}
                      </Badge>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setResultsTab("matrix")}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-all duration-150 cursor-pointer ${
                      activeResultsTab === "matrix"
                        ? "bg-card text-foreground border border-border font-semibold shadow-none"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Grid className="w-3.5 h-3.5" />
                    <span>{t("results.tabMatrix")}</span>
                    {pairwiseList.length > 0 && (
                      <Badge
                        variant="secondary"
                        className="text-[10px] px-1 py-0 font-mono bg-muted text-muted-foreground border border-border"
                      >
                        {pairwiseList.length}
                      </Badge>
                    )}
                  </button>

                  {isQualitativeValidation && (
                    <button
                      type="button"
                      onClick={() => setResultsTab("methodology")}
                      className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-all duration-150 cursor-pointer ${
                        activeResultsTab === "methodology"
                          ? "bg-card text-foreground border border-border font-semibold shadow-none"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                      <span>Validación Metodológica</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Content View */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex-1 w-full space-y-6 relative z-10">
        <React.Suspense
          fallback={
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cargando vista...</span>
            </div>
          }
        >
        {/* DASHBOARD MODE: Experiments List & Monitor */}
        {currentMode === "dashboard" && (
          <ExperimentDashboard
            onNewExperiment={startNewExperiment}
            onNewFromTemplate={openTemplateSelector}
            onNewTemplate={startNewTemplate}
            onUseAsTemplate={(exp) => loadExperimentAsTemplate(exp.id)}
            onCreateVersion={(exp) => loadExperimentAsVersion(exp.id)}
            onInspectExperimentResults={handleInspectExperimentResults}
            availableModels={activeTour ? TOUR_DEMO_MODELS : availableModels}
            openDatasetsSignal={openDatasetsSignal}
            onDatasetsChanged={refreshDatasets}
            demoExperiments={activeTour ? TOUR_DEMO_EXPERIMENTS : undefined}
          />
        )}

        {/* WIZARD MODE: Strictly Sequential 4 Steps */}
        {currentMode === "wizard" && (
          <>
            {/* Step 1: Dataset & Columns */}
            {wizardStep === 1 && (
              <div className="space-y-4">
                <div data-tour="tour-step1-dataset">
                  <DatasetViewer
                    datasets={activeTour ? [TOUR_DEMO_DATASET, TOUR_DEMO_GT_DATASET] : datasets}
                  selectedDataset={selectedDataset}
                  lockDataset={Boolean(parentExperimentId)}
                  onSelectDataset={(ds) => {
                    if (parentExperimentId) return;
                    setSelectedDataset(ds);
                    if (ds) {
                      setSampleSize(ds.total_rows);
                    }
                    setInputColumns([]);
                    setContextColumns([]);
                    setSpecColumns([]);
                    const detectedId =
                      ds?.detected_id_column ||
                      ds?.columns.find((c) => c.is_id_candidate)?.name ||
                      ds?.columns.find((c) => c.is_unique)?.name ||
                      "";
                    setIdColumn(detectedId);
                    setTemplate("");
                  }}
                  inputColumns={inputColumns}
                  setInputColumns={setInputColumns}
                  contextColumns={contextColumns}
                  setContextColumns={setContextColumns}
                  specColumns={specColumns}
                  setSpecColumns={setSpecColumns}
                  idColumn={idColumn}
                  setIdColumn={setIdColumn}
                  onRefreshDatasets={loadInitialData}
                  groundTruthDatasetId={groundTruthDatasetId}
                  setGroundTruthDatasetId={setGroundTruthDatasetId}
                  groundTruthDatasetIds={groundTruthDatasetIds}
                  setGroundTruthDatasetIds={setGroundTruthDatasetIds}
                  groundTruthName={groundTruthName}
                  setGroundTruthName={setGroundTruthName}
                  onGroundTruthSchemaDetected={setGroundTruthSchema}
                  />
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrentMode("dashboard")}
                    className="h-9 px-4 text-xs font-semibold rounded-sm"
                  >
                    {t("wizard.cancelAndExit")}
                  </Button>

                  <div className="flex items-center gap-3 flex-wrap justify-end">
                    {!isStep1Valid && (
                      <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                        {!selectedDataset || inputColumns.length === 0
                          ? "Asigna el rol MUESTRA a una columna del dataset para continuar."
                          : "Asigna el rol ID a una columna para comparar con el Ground Truth."}
                      </span>
                    )}
                    {isTemplateMode && selectedDataset && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={savingTemplateStep}
                        onClick={handleSaveTemplateStep}
                        className="h-10 px-4 text-xs font-semibold rounded-sm gap-1.5 border-primary/40 text-primary hover:bg-primary/10"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingTemplateStep
                            ? t("templates.savingTemplate")
                            : templateSavedFeedback
                            ? t("templates.savedTemplateOk")
                            : t("templates.saveTemplateStep")}
                        </span>
                      </Button>
                    )}
                    <Button
                      id="btn-continue-prompt"
                      data-tour="tour-step1-continue"
                      disabled={!isStep1Valid}
                      onClick={() => setWizardStep(2)}
                      className={`gap-2 h-10 px-5 text-xs font-bold rounded-sm transition-colors ${
                        isStep1Valid
                          ? "bg-primary text-primary-foreground hover:bg-primary/90"
                          : "opacity-50 cursor-not-allowed"
                      }`}
                    >
                      <span>{t("wizard.continueToStep2")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Step 2: Prompt Editor & Evaluation Spec */}
            {wizardStep === 2 && (
              <div className="space-y-4">
                {selectedDataset ? (
                  <div data-tour="tour-step2-editor">
                    <PromptEditor
                      key={`prompt-${wizardLoadKey}`}
                      dataset={selectedDataset}
                      inputColumns={inputColumns}
                      contextColumns={contextColumns}
                      specColumns={specColumns}
                      template={template}
                      setTemplate={setTemplate}
                      systemPrompt={systemPrompt}
                      setSystemPrompt={setSystemPrompt}
                      taskType={taskType}
                      setTaskType={setTaskType}
                      groundTruthDatasetId={groundTruthDatasetId}
                      groundTruthDatasetIds={groundTruthDatasetIds}
                      groundTruthSchema={groundTruthSchema}
                      idColumn={idColumn}
                      initialEvalSpec={initialLaunchConfig?.evalSpec}
                      onEvalSpecChange={setPromptEvalSpecPatch}
                      onValidationStateChange={(isValid, isValidating) =>
                        setIsPromptLinterValid(isValid && !isValidating)
                      }
                    />
                  </div>
                ) : (
                  <Card
                    data-tour="tour-step2-editor"
                    className="p-6 border-dashed border-border bg-card text-center text-sm text-muted-foreground"
                  >
                    Selecciona un dataset en el Paso 1 para configurar aquí el prompt, el formato JSON y las especificaciones de evaluación.
                  </Card>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <Button
                    id="btn-back-dataset"
                    variant="secondary"
                    size="sm"
                    onClick={() => setWizardStep(1)}
                    className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("wizard.backToStep1")}</span>
                  </Button>

                  <div className="flex items-center gap-3 flex-wrap justify-end">
                    {!isStep2Valid && (
                      <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                        {template.trim().length > 0 && !isPromptLinterValid
                          ? "Corrige los errores del linter para continuar"
                          : t("wizard.step2Warning")}
                      </span>
                    )}
                    {isTemplateMode && selectedDataset && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={savingTemplateStep}
                        onClick={handleSaveTemplateStep}
                        className="h-10 px-4 text-xs font-semibold rounded-sm gap-1.5 border-primary/40 text-primary hover:bg-primary/10"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingTemplateStep
                            ? t("templates.savingTemplate")
                            : templateSavedFeedback
                            ? t("templates.savedTemplateOk")
                            : t("templates.saveTemplateStep")}
                        </span>
                      </Button>
                    )}
                    <Button
                      id="btn-continue-models"
                      disabled={!isStep2Valid}
                      onClick={() => setWizardStep(3)}
                      className={`gap-2 h-10 px-5 text-xs font-bold rounded-sm transition-colors ${
                        isStep2Valid
                          ? "bg-primary text-primary-foreground hover:bg-primary/90"
                          : "opacity-50 cursor-not-allowed"
                      }`}
                    >
                      <span>{t("wizard.continueToStep3")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Step 3: Models & Sample Size & Hardware sizing */}
            {wizardStep === 3 && (
              <div className="space-y-4">
                {selectedDataset ? (
                  <div data-tour="tour-step3-models">
                    <ModelSelector
                      availableModels={activeTour ? TOUR_DEMO_MODELS : availableModels}
                      setAvailableModels={setAvailableModels}
                      selectedModelIds={selectedModelIds}
                      setSelectedModelIds={setSelectedModelIds}
                      modelTemperatures={modelTemperatures}
                      setModelTemperatures={setModelTemperatures}
                      modelRepeatPenalties={modelRepeatPenalties}
                      setModelRepeatPenalties={setModelRepeatPenalties}
                      modelThinking={modelThinking}
                      setModelThinking={setModelThinking}
                      ollamaOptions={ollamaOptions}
                      setOllamaOptions={setOllamaOptions}
                      ollamaModelOptions={ollamaModelOptions}
                      setOllamaModelOptions={setOllamaModelOptions}
                      sampleSize={sampleSize}
                      setSampleSize={setSampleSize}
                      maxSamples={selectedDataset.total_rows}
                      batchSize={batchSize}
                      setBatchSize={setBatchSize}
                      apiKeys={apiKeys}
                      setApiKeys={setApiKeys}
                      onStartBenchmark={handleStartBenchmark}
                      isRunning={isRunning}
                      selectedDataset={selectedDataset}
                      inputTextColumns={inputColumns}
                      contextColumns={contextColumns}
                      template={template}
                      systemPrompt={systemPrompt}
                      taskType={taskType}
                      retryConfig={retryConfig}
                      setRetryConfig={setRetryConfig}
                    />
                  </div>
                ) : (
                  <Card
                    data-tour="tour-step3-models"
                    className="p-6 border-dashed border-border bg-card text-center text-sm text-muted-foreground"
                  >
                    Selecciona un dataset en el Paso 1 para elegir los modelos LLM y ajustar la temperatura y el tamaño de muestra.
                  </Card>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <Button
                    id="btn-back-prompt"
                    variant="secondary"
                    size="sm"
                    onClick={() => setWizardStep(2)}
                    className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("wizard.backToStep2")}</span>
                  </Button>

                  <div className="flex items-center gap-3 flex-wrap justify-end">
                    {!isStep3Valid && (
                      <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                        {t("wizard.step3Warning")}
                      </span>
                    )}
                    {isTemplateMode && selectedDataset && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={savingTemplateStep}
                        onClick={handleSaveTemplateStep}
                        className="h-10 px-4 text-xs font-semibold rounded-sm gap-1.5 border-primary/40 text-primary hover:bg-primary/10"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingTemplateStep
                            ? t("templates.savingTemplate")
                            : templateSavedFeedback
                            ? t("templates.savedTemplateOk")
                            : t("templates.saveTemplateStep")}
                        </span>
                      </Button>
                    )}
                    <Button
                      id="btn-continue-launch"
                      disabled={!isStep3Valid}
                      onClick={() => setWizardStep(4)}
                      className={`gap-2 h-10 px-5 text-xs font-bold rounded-sm transition-colors ${
                        isStep3Valid
                          ? "bg-primary text-primary-foreground hover:bg-primary/90"
                          : "opacity-50 cursor-not-allowed"
                      }`}
                    >
                      <span>{isTemplateMode ? t("templates.executeFromTemplate") : t("wizard.continueToStep4")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Step 4: Launch Experiment & Execution Strategy */}
            {wizardStep === 4 && (
              <div data-tour="tour-step4-launch">
                <LaunchExperimentView
                  key={`launch-${wizardLoadKey}`}
                  dataset={selectedDataset}
                  inputColumns={inputColumns}
                  contextColumns={contextColumns}
                  specColumns={specColumns}
                  idColumn={idColumn}
                  selectedModelIds={selectedModelIds}
                  modelTemperatures={modelTemperatures}
                  modelRepeatPenalties={modelRepeatPenalties}
                  modelThinking={modelThinking}
                  ollamaOptions={ollamaOptions}
                  ollamaModelOptions={ollamaModelOptions}
                  availableModels={activeTour ? TOUR_DEMO_MODELS : availableModels}
                  template={template}
                  systemPrompt={systemPrompt}
                  taskType={taskType}
                  sampleSize={sampleSize}
                  setSampleSize={setSampleSize}
                  availableDatasets={activeTour ? [TOUR_DEMO_DATASET, TOUR_DEMO_GT_DATASET] : datasets}
                  groundTruthDatasetId={groundTruthDatasetId}
                  groundTruthDatasetIds={groundTruthDatasetIds}
                  groundTruthName={groundTruthName}
                  retryConfig={retryConfig}
                  initialConfig={initialLaunchConfig}
                  parentExperimentId={parentExperimentId}
                  onLaunchSuccess={() => {
                    setParentExperimentId(null);
                    setCurrentMode("dashboard");
                  }}
                  onBackToModels={() => setWizardStep(3)}
                  onBackToPrompt={() => setWizardStep(3)}
                />
              </div>
            )}
          </>
        )}

        {/* RESULTS MODE: Leaderboard & Pairwise Matrix */}
        {currentMode === "results" && (
          <>
            {activeResultsTab === "leaderboard" && (
              <div className="space-y-6">
                {isRunning && (
                  <LiveBenchmarkView
                    currentModel={currentModel}
                    modelIndex={modelIndex}
                    totalModels={totalModels}
                    sampleIndex={sampleIndex}
                    totalSamples={totalSamples}
                    latestResult={latestResult}
                    isRunning={isRunning}
                  />
                )}

                <Leaderboard
                  summaries={visibleSummaries}
                  allSummaries={summaries}
                  hiddenModelIds={hiddenModelIds}
                  onToggleHideModel={handleToggleHideModel}
                  bestPerformers={visibleBestPerformers}
                  experimentName={currentExperimentDetail?.name}
                  datasetName={selectedDataset?.name || currentExperimentDetail?.dataset_name}
                  template={template || currentExperimentDetail?.template}
                  systemPrompt={systemPrompt || currentExperimentDetail?.system_prompt}
                  inputColumns={inputColumns.length > 0 ? inputColumns : currentExperimentDetail?.input_columns}
                  contextColumns={contextColumns.length > 0 ? contextColumns : currentExperimentDetail?.context_columns}
                  experimentDetail={currentExperimentDetail}
                  onOpenAddModel={
                    currentExperimentId &&
                    currentExperimentDetail?.status === "completed" &&
                    !(currentExperimentDetail?.is_shared && currentExperimentDetail?.share_mode === "view")
                      ? () => setShowAddModelsModal(true)
                      : undefined
                  }
                  onRerunStarted={() => {
                    setStagedModelEntries([]);
                    setCurrentMode("dashboard");
                  }}
                  stagedEntries={stagedModelEntries}
                  onRemoveStagedEntry={(rk) => {
                    setStagedModelEntries((prev) => prev.filter((x) => x.rowKey !== rk));
                    setCurrentExperimentDetail((prev) => {
                      if (!prev) return prev;
                      if ((prev.summaries || {})[rk]) return prev;
                      return {
                        ...prev,
                        model_ids: (prev.model_ids || []).filter((id) => id !== rk),
                      };
                    });
                  }}
                  onUpdateStagedEntry={(rk, next) =>
                    setStagedModelEntries((prev) =>
                      prev.map((x) => (x.rowKey === rk ? { ...x, ...next } : x))
                    )
                  }
                  onOpenAddGroundTruth={
                    currentExperimentId &&
                    currentExperimentDetail?.status === "completed" &&
                    currentExperimentDetail?.dataset_id &&
                    !(currentExperimentDetail?.is_shared && currentExperimentDetail?.share_mode === "view")
                      ? () => setShowAddGtModal(true)
                      : undefined
                  }
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <Button
                    id="btn-back-to-experiments"
                    variant="outline"
                    onClick={() => setCurrentMode("dashboard")}
                    className="gap-2 h-10 px-4 text-xs font-semibold rounded-sm border-border self-start sm:self-auto"
                  >
                    <ArrowLeft className="w-4 h-4 text-muted-foreground" />
                    <span>Volver a Experimentos</span>
                  </Button>

                  <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    {(Object.keys(summaries).length > 0 || currentExperimentId) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            id="btn-export-menu"
                            variant="secondary"
                            disabled={downloadingManifest}
                            className="gap-2 h-10 px-4 text-xs font-semibold rounded-sm border border-border"
                          >
                            {downloadingManifest ? (
                              <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
                            ) : (
                              <Download className="w-4 h-4 text-muted-foreground" />
                            )}
                            <span>Exportar</span>
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-60 bg-card border-border rounded-sm">
                          <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground font-mono">
                            Formato de exportación
                          </DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          {currentExperimentId && Object.values(summaries).some((s) => !s.is_human_baseline) && (
                            <DropdownMenuItem
                              id="btn-export-models-json"
                              onClick={() => {
                                const modelIds = Object.values(summaries)
                                  .filter((s) => !s.is_human_baseline)
                                  .map((s) => s.model_id);
                                setExportSelectedModelIds(modelIds);
                                setExportJsonError(null);
                                setShowExportJsonModal(true);
                              }}
                              className="text-xs gap-2 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-muted-foreground" />
                              <span>Resultados por modelo (.json)</span>
                            </DropdownMenuItem>
                          )}
                          {Object.keys(summaries).length > 0 && (
                            <DropdownMenuItem
                              id="btn-export-models-latex"
                              onClick={() => {
                                const expLabel = currentExperimentDetail?.name || currentExperimentId || undefined;
                                const tex = buildLeaderboardLatexTable(
                                  summaries,
                                  pairwiseList,
                                  expLabel
                                );
                                const blob = new Blob([tex], { type: "text/x-tex;charset=utf-8" });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement("a");
                                const slug = (expLabel || "calibrai")
                                  .toLowerCase()
                                  .replace(/[^a-z0-9]+/g, "_")
                                  .replace(/^_|_$/g, "");
                                a.href = url;
                                a.download = `${slug || "calibrai"}_leaderboard.tex`;
                                document.body.appendChild(a);
                                a.click();
                                a.remove();
                                URL.revokeObjectURL(url);
                              }}
                              className="text-xs gap-2 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-muted-foreground" />
                              <span>Tabla comparativa (.tex LaTeX)</span>
                            </DropdownMenuItem>
                          )}
                          {currentExperimentId && (
                            <DropdownMenuItem
                              id="btn-download-manifest"
                              onClick={async () => {
                                if (!currentExperimentId) return;
                                setDownloadingManifest(true);
                                try {
                                  const { blob, filename } = await downloadExperimentManifest(currentExperimentId);
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement("a");
                                  a.href = url;
                                  a.download = filename;
                                  document.body.appendChild(a);
                                  a.click();
                                  a.remove();
                                  URL.revokeObjectURL(url);
                                } catch (err: any) {
                                  setRecalculateErrorMsg(
                                    err?.message || "No se pudo descargar el manifiesto del experimento."
                                  );
                                } finally {
                                  setDownloadingManifest(false);
                                }
                              }}
                              className="text-xs gap-2 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-muted-foreground" />
                              <span>Manifiesto reproducible (.json)</span>
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}

                    {currentExperimentId && (
                      <Button
                        id="btn-open-assertions"
                        onClick={() => setShowAssertionsModal(true)}
                        variant="secondary"
                        title="Comprueba reglas lógicas sobre las respuestas guardadas (sin volver a ejecutar los modelos)"
                        className="gap-2 h-10 px-4 text-xs font-semibold rounded-sm border border-border"
                      >
                        <ShieldCheck className="w-4 h-4 text-muted-foreground" />
                        <span>Reglas / Aserciones</span>
                      </Button>
                    )}

                    {pairwiseList.length > 0 && (
                      <Button
                        id="btn-continue-matrix"
                        onClick={() => setResultsTab("matrix")}
                        variant="secondary"
                        className="gap-2 h-10 px-4 text-xs font-semibold rounded-sm border border-border"
                      >
                        <Grid className="w-4 h-4 text-muted-foreground" />
                        <span>{t("results.viewMatrix")}</span>
                      </Button>
                    )}

                    {isQualitativeValidation && (
                      <Button
                        id="btn-view-methodology"
                        onClick={() => setResultsTab("methodology")}
                        className="gap-2 h-10 px-5 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-sm transition-colors"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>Validación Metodológica</span>
                        <ArrowRight className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeResultsTab === "matrix" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setResultsTab("leaderboard")}
                    className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("results.backToLeaderboard")}</span>
                  </Button>

                  {isQualitativeValidation && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setResultsTab("methodology")}
                      className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5 border-border"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                      <span>Validación Metodológica</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
                <ExperimentModelConfigBar
                  experimentDetail={currentExperimentDetail}
                  hiddenModelIds={hiddenModelIds}
                  onRerunStarted={() => {
                    setStagedModelEntries([]);
                    setCurrentMode("dashboard");
                  }}
                  stagedEntries={stagedModelEntries}
                  onRemoveStagedEntry={(rk) => {
                    setStagedModelEntries((prev) => prev.filter((x) => x.rowKey !== rk));
                    setCurrentExperimentDetail((prev) => {
                      if (!prev) return prev;
                      if ((prev.summaries || {})[rk]) return prev;
                      return {
                        ...prev,
                        model_ids: (prev.model_ids || []).filter((id) => id !== rk),
                      };
                    });
                  }}
                  onUpdateStagedEntry={(rk, next) =>
                    setStagedModelEntries((prev) =>
                      prev.map((x) => (x.rowKey === rk ? { ...x, ...next } : x))
                    )
                  }
                />
                <PairwiseMatrix
                  pairwiseList={visiblePairwiseList}
                  modelIds={visibleSelectedModelIds}
                  summaries={visibleSummaries}
                  experimentId={currentExperimentId || undefined}
                />
              </div>
            )}

            {activeResultsTab === "methodology" && isQualitativeValidation && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setResultsTab("leaderboard")}
                    className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("results.backToLeaderboard")}</span>
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setResultsTab("matrix")}
                    className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5 border-border"
                  >
                    <Grid className="w-3.5 h-3.5" />
                    <span>Matriz de Concordancia 1vs1</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
                <ValidationMethodologyView
                  experimentDetail={currentExperimentDetail}
                  hiddenModelIds={hiddenModelIds}
                  summaries={visibleSummaries}
                  pairwiseList={visiblePairwiseList}
                  selectedModelIds={visibleSelectedModelIds}
                  experimentId={currentExperimentId || undefined}
                  datasetId={currentExperimentDetail?.dataset_id}
                  groundTruthDatasetIds={
                    currentExperimentDetail?.ground_truth_dataset_ids ||
                    (currentExperimentDetail?.ground_truth_dataset_id
                      ? [currentExperimentDetail.ground_truth_dataset_id]
                      : [])
                  }
                  evalSpec={currentExperimentDetail?.eval_spec}
                  onRecalculate={
                    currentExperimentDetail?.is_shared && currentExperimentDetail?.share_mode === "view"
                      ? undefined
                      : handleRecalculateMetrics
                  }
                  onGroundTruthsAdded={
                    currentExperimentDetail?.is_shared && currentExperimentDetail?.share_mode === "view"
                      ? undefined
                      : (updated) => {
                          handleInspectExperimentResults(updated);
                          setResultsTab("methodology");
                        }
                  }
                />
              </div>
            )}
          </>
        )}
        </React.Suspense>
      </main>

      {/* Add LLM to Completed Experiment Modal */}
      <AddModelsToExperimentModal
        isOpen={showAddModelsModal}
        experimentId={currentExperimentId}
        experimentName={currentExperimentDetail?.name || ""}
        existingModelIds={Array.from(
          new Set([
            ...(currentExperimentDetail?.model_ids || selectedModelIds),
            ...Object.keys(currentExperimentDetail?.summaries || {}),
          ])
        )}
        onClose={() => setShowAddModelsModal(false)}
        onAdded={(updated) => {
          setCurrentExperimentDetail(updated);
          setSelectedModelIds(updated.model_ids || []);
          setCurrentMode("dashboard");
        }}
        onStageModels={(stagedIds, temps, penalties, thinks, advOpts) => {
          setCurrentExperimentDetail((prev) => {
            if (!prev) return prev;
            const existingIds = prev.model_ids || [];
            const brandNewIds = stagedIds.filter((id) => !existingIds.includes(id));
            const duplicateIds = stagedIds.filter((id) => existingIds.includes(id));

            if (duplicateIds.length > 0) {
              const globalOpts = ((prev.eval_spec || {}).ollama_options || {}) as Record<string, any>;
              const perModelOpts = ((prev.eval_spec || {}).ollama_model_options || {}) as Record<string, Record<string, any>>;
              const newEntries: StagedModelEntry[] = duplicateIds.map((id) => {
                const merged = { ...globalOpts, ...(perModelOpts[id] || {}), ...(advOpts[id] || {}) };
                const tVal = temps[id] !== undefined ? temps[id] : prev.model_temperatures?.[id];
                const rVal = penalties[id] !== undefined ? penalties[id] : prev.model_repeat_penalties?.[id];
                return {
                  rowKey: `${id}__dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  modelId: id,
                  temperature: tVal !== undefined ? Number(tVal) : 0.8,
                  repeat_penalty: rVal !== undefined ? Number(rVal) : 1.1,
                  seed: merged.seed != null && merged.seed !== "" ? Number(merged.seed) : null,
                  top_k: merged.top_k != null ? Number(merged.top_k) : null,
                  top_p: merged.top_p != null ? Number(merged.top_p) : null,
                  num_predict: merged.num_predict != null ? Number(merged.num_predict) : null,
                };
              });
              setStagedModelEntries((old) => [...old, ...newEntries]);
            }

            if (brandNewIds.length === 0) return prev;

            const prevEval = (prev.eval_spec || {}) as Record<string, any>;
            const prevPerModel = (prevEval.ollama_model_options || {}) as Record<string, Record<string, unknown>>;
            const newTemps: Record<string, number> = {};
            const newPenalties: Record<string, number> = {};
            const newThinks: Record<string, string | boolean> = {};
            const newAdv: Record<string, Record<string, unknown>> = {};
            for (const id of brandNewIds) {
              if (temps[id] !== undefined) newTemps[id] = temps[id];
              if (penalties[id] !== undefined) newPenalties[id] = penalties[id];
              if (thinks[id] !== undefined) newThinks[id] = thinks[id];
              if (advOpts[id] !== undefined) newAdv[id] = advOpts[id];
            }
            return {
              ...prev,
              model_ids: [...existingIds, ...brandNewIds],
              model_temperatures: { ...(prev.model_temperatures || {}), ...newTemps },
              model_repeat_penalties: { ...(prev.model_repeat_penalties || {}), ...newPenalties },
              model_thinking: { ...(prev.model_thinking || {}), ...newThinks },
              eval_spec: {
                ...prevEval,
                ollama_model_options: { ...prevPerModel, ...newAdv },
              },
            };
          });
        }}
      />

      {/* Add Ground Truth to Completed Experiment Modal */}
      <AddGroundTruthsModal
        isOpen={showAddGtModal}
        experimentId={currentExperimentId}
        datasetId={currentExperimentDetail?.dataset_id}
        linkedGroundTruthIds={
          currentExperimentDetail?.ground_truth_dataset_ids ||
          (currentExperimentDetail?.ground_truth_dataset_id
            ? [currentExperimentDetail.ground_truth_dataset_id]
            : [])
        }
        onClose={() => setShowAddGtModal(false)}
        onAdded={(updated) => {
          handleInspectExperimentResults(updated);
        }}
      />

      {/* Saved Benchmarks Modal */}
      {showSavedModal && (
        <React.Suspense fallback={null}>
          <SavedBenchmarksModal
            isOpen={showSavedModal}
            onClose={() => setShowSavedModal(false)}
            canSaveCurrent={hasBenchmarkResults}
            currentData={
              selectedDataset && hasBenchmarkResults
                ? {
                    datasetId: selectedDataset.id,
                    datasetName: selectedDataset.name,
                    taskType: taskType,
                    template: template,
                    systemPrompt: systemPrompt,
                    modelIds: selectedModelIds,
                    sampleSize: sampleSize,
                    modelSummaries: summaries,
                    pairwiseMatrix: pairwiseList,
                    bestPerformers: bestPerformers,
                  }
                : undefined
            }
            onLoadBenchmark={handleLoadSavedBenchmark}
          />
        </React.Suspense>
      )}

      {/* Experiment Templates Selector Modal (strictly saved templates, never executed experiments) */}
      <Dialog open={showTemplateModal} onOpenChange={setShowTemplateModal}>
        <DialogContent className="max-w-2xl max-h-[82vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-serif">
              <FileCode className="w-4 h-4 text-primary" />
              <span>{t("templates.modalTitle")}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t("templates.modalDesc")}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 pr-1 py-2">
            {loadingTemplates ? (
              <div className="flex items-center justify-center py-10 gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span>{t("templates.loading")}</span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground font-semibold">
                  {t("templates.savedHeading", {
                    count: templateCandidates.filter((e) => e.status === "draft").length,
                  })}
                </div>
                {templateCandidates.filter((e) => e.status === "draft").length === 0 ? (
                  <div className="p-4 rounded-md border border-dashed border-border text-xs text-muted-foreground text-center space-y-1">
                    <div className="font-medium text-foreground">{t("templates.emptyTitle")}</div>
                    <div>{t("templates.emptyHint")}</div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {templateCandidates
                      .filter((e) => e.status === "draft")
                      .map((tpl) => (
                        <div
                          key={tpl.id}
                          onClick={() => loadExperimentAsTemplate(tpl.id)}
                          className="p-3 rounded-md border border-border bg-card hover:border-primary/50 hover:bg-muted/30 transition-all cursor-pointer flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2">
                              <span title={t("templates.badgeLabel")} className="inline-flex items-center text-primary shrink-0">
                                <FileCode className="w-4 h-4" />
                              </span>
                              <span className="text-xs font-semibold text-foreground truncate">{tpl.name}</span>
                            </div>
                            <div className="text-[11px] text-muted-foreground font-mono flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>{t("templates.datasetPrefix")} {tpl.dataset_name || tpl.dataset_id}</span>
                              <span>{t("templates.modelsPrefix")} {tpl.model_ids?.length || 0}</span>
                              <span>{t("templates.samplesPrefix")} {tpl.sample_size}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              disabled={loadingTemplateId === tpl.id}
                              title={t("templates.loadBtn")}
                              aria-label={t("templates.loadBtn")}
                              className="h-7 w-7 text-muted-foreground hover:text-primary"
                            >
                              {loadingTemplateId === tpl.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon" aria-label="Eliminar"
                              onClick={(e) => handleDeleteTemplate(tpl.id, e)}
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              title={t("templates.deleteBtn")}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showSaveTemplateModal} onOpenChange={(open) => !open && setShowSaveTemplateModal(false)}>
        <DialogContent className="sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Save className="w-4 h-4 text-primary" />
              <span>{selectedOverwriteTemplateId ? "Actualizar / Sobrescribir Plantilla" : "Guardar Plantilla"}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Introduce un nombre nuevo o selecciona una plantilla existente para sobrescribirla.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmSaveTemplate} className="space-y-3">
            {existingTemplatesForSave.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-[11px] font-semibold text-muted-foreground">
                  Plantillas guardadas (haz clic para seleccionar y sobrescribir):
                </Label>
                <div className="max-h-32 overflow-y-auto rounded-sm border border-border bg-muted/15 divide-y divide-border/60">
                  {existingTemplatesForSave.map((tpl) => {
                    const isSelected = selectedOverwriteTemplateId === tpl.id;
                    const isCurrent = editingTemplateId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setSelectedOverwriteTemplateId(null);
                          } else {
                            setSelectedOverwriteTemplateId(tpl.id);
                            setTemplateNameInput(tpl.name);
                          }
                        }}
                        className={`w-full text-left px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors ${
                          isSelected
                            ? "bg-primary/15 text-primary font-semibold"
                            : "hover:bg-muted/50 text-foreground"
                        }`}
                      >
                        <span className="truncate">{tpl.name}</span>
                        <span className="text-[10px] shrink-0 text-muted-foreground">
                          {isSelected ? "✓ Sobrescribir" : isCurrent ? "Actual" : "Seleccionar"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="save-template-name-input" className="text-xs font-semibold">
                Nombre de la plantilla
              </Label>
              <Input
                id="save-template-name-input"
                value={templateNameInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setTemplateNameInput(val);
                  if (selectedOverwriteTemplateId) {
                    const matched = existingTemplatesForSave.find((t) => t.id === selectedOverwriteTemplateId);
                    if (matched && matched.name !== val.trim()) {
                      setSelectedOverwriteTemplateId(null);
                    }
                  }
                }}
                placeholder="Ej. Aaker Reviews v3 (Qwen + Gemini)"
                autoFocus
                className="text-xs h-9"
              />
              {selectedOverwriteTemplateId && (
                <p className="text-[11px] text-primary font-medium">
                  Se sobrescribirá la plantilla seleccionada.
                </p>
              )}
            </div>

            {templateNameError && (
              <p className="text-xs text-destructive font-medium">{templateNameError}</p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowSaveTemplateModal(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={savingTemplateStep} className="gap-1.5">
                {savingTemplateStep ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>{selectedOverwriteTemplateId ? "Sobrescribir" : "Guardar"}</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <UserProfileModal
        isOpen={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        user={currentUser}
        onProfileUpdated={(updatedUser, updatedConfig) => {
          setCurrentUser(updatedUser);
          syncWithUserConfig(updatedConfig.language);
        }}
        onAccountDeleted={() => {
          setShowProfileModal(false);
          handleLogout();
        }}
      />

      {/* Export Model JSON / ZIP Dialog */}
      <Dialog open={showExportJsonModal} onOpenChange={setShowExportJsonModal}>
        <DialogContent className="sm:max-w-md bg-card border-border rounded-sm shadow-none">
          <DialogHeader className="border-b border-border pb-3">
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <Download className="w-4 h-4 text-primary" />
              <span>Exportar JSON generado</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Elige un modelo para descargar su archivo <span className="font-mono">.json</span>, o selecciona varios/todos para exportarlos en un archivo <span className="font-mono">.zip</span>.
            </DialogDescription>
          </DialogHeader>

          {(() => {
            const exportableModels = Object.values(summaries).filter((s) => !s.is_human_baseline);
            const allSelected =
              exportableModels.length > 0 &&
              exportSelectedModelIds.length === exportableModels.length;

            const toggleModel = (modelId: string) => {
              setExportSelectedModelIds((prev) =>
                prev.includes(modelId) ? prev.filter((id) => id !== modelId) : [...prev, modelId]
              );
            };

            const handleExportConfirm = async () => {
              if (!currentExperimentId || exportSelectedModelIds.length === 0) return;
              setIsExportingJson(true);
              setExportJsonError(null);
              try {
                const { blob, filename } = await exportExperimentModelsJson(
                  currentExperimentId,
                  exportSelectedModelIds
                );
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                setShowExportJsonModal(false);
              } catch (err: any) {
                setExportJsonError(err?.message || "Error al exportar los resultados JSON");
              } finally {
                setIsExportingJson(false);
              }
            };

            return (
              <div className="space-y-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {exportSelectedModelIds.length} de {exportableModels.length} seleccionados
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setExportSelectedModelIds(
                        allSelected ? [] : exportableModels.map((m) => m.model_id)
                      )
                    }
                    className="h-7 px-2 text-xs text-primary"
                  >
                    {allSelected ? "Deseleccionar todos" : "Seleccionar todos"}
                  </Button>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-1.5 border border-border rounded-sm p-2 bg-background">
                  {exportableModels.map((m) => {
                    const checked = exportSelectedModelIds.includes(m.model_id);
                    return (
                      <label
                        key={m.model_id}
                        className={`flex items-center justify-between gap-2 p-2 rounded-sm border cursor-pointer transition-colors ${
                          checked
                            ? "border-primary/40 bg-primary/5"
                            : "border-transparent hover:bg-muted/40"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleModel(m.model_id)}
                            className="h-3.5 w-3.5 accent-primary rounded-sm"
                          />
                          <span className="text-xs font-mono font-medium text-foreground truncate">
                            {m.model_name || m.model_id.split("/").slice(1).join("/") || m.model_id}
                          </span>
                        </div>
                        <Badge variant="outline" className="text-[10px] font-mono uppercase shrink-0">
                          {m.model_id.includes("/") ? m.model_id.split("/")[0] : "llm"}
                        </Badge>
                      </label>
                    );
                  })}
                </div>

                {exportJsonError && (
                  <p className="text-xs text-destructive font-medium">{exportJsonError}</p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowExportJsonModal(false)}
                    className="h-8 text-xs rounded-sm"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isExportingJson || exportSelectedModelIds.length === 0}
                    onClick={handleExportConfirm}
                    className="h-8 text-xs rounded-sm gap-1.5"
                  >
                    {isExportingJson ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {exportSelectedModelIds.length > 1
                        ? `Exportar ZIP (${exportSelectedModelIds.length} modelos)`
                        : "Exportar JSON"}
                    </span>
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      <AppTutorial
        activeTour={activeTour}
        currentRoute={currentTourRoute}
        onNavigateRoute={handleNavigateTourRoute}
        onCloseTour={handleCloseTour}
        onOpenVideo={(videoId) => setActiveVideoId(videoId)}
      />

      <VideoTutorialModal
        activeVideoId={activeVideoId}
        onSelectVideo={setActiveVideoId}
        onClose={() => setActiveVideoId(null)}
      />

      <Dialog
        open={Boolean(recalculateErrorMsg)}
        onOpenChange={(open) => {
          if (!open) setRecalculateErrorMsg(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-card border-border rounded-sm shadow-none">
          <DialogHeader>
            <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-destructive" />
              <span>{t("common.error")}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
              {recalculateErrorMsg}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRecalculateErrorMsg(null)}
              className="h-9 sm:h-8 text-xs rounded-sm border-border"
            >
              {t("common.close")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ExperimentAssertionsModal
        open={showAssertionsModal}
        onClose={() => setShowAssertionsModal(false)}
        experimentId={currentExperimentId}
      />

    </div>
  );
}

export default App;
