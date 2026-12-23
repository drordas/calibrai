import React, { useState, useEffect } from "react";
import {
  ModelCatalogItem,
  DatasetSummary,
  ContextCalculationResponse,
  DetectVramResponse,
  RetryConfig,
  OllamaAdvancedOptions,
} from "../types";
import { useTranslation } from "../i18n";
import {
  Cpu,
  Cloud,
  Check,
  Server,
  Key,
  Plus,
  Trash2,
  RotateCcw,
  Sparkles,
  Layers,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  Gauge,
  Info,
  AlertTriangle,
  Zap,
  Thermometer,
  Repeat2,
  Brain,
  Save,
  FolderOpen,
  Share2,
  Lock,
  Plug,
  Users,
  X,
  Sliders,
  Settings2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

const PlugOffIcon: React.FC<{ className?: string; title?: string }> = ({
  className = "w-3.5 h-3.5",
  title,
}) => (
  <span className={`relative inline-flex items-center justify-center ${className}`} title={title}>
    <Plug className="w-full h-full" />
    <svg
      viewBox="0 0 24 24"
      className="absolute inset-0 w-full h-full pointer-events-none"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
    >
      <line x1="3" y1="3" x2="21" y2="21" />
    </svg>
  </span>
);
import {
  discoverLocalModels,
  discoverRemoteModels,
  updateUserConfig,
  detectSystemVram,
  calculateContextSize,
  fetchConnectionProfiles,
  saveConnectionProfile,
  updateConnectionProfile,
  deleteConnectionProfile,
  fetchProfileShares,
  shareConnectionProfile,
  revokeProfileShare,
  ConnectionProfileItem,
  ConnectionProfileShareItem,
} from "../services/api";
import { ShareUserPicker } from "./ShareUserPicker";
import {
  Card,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ModelSelectorProps {
  availableModels: ModelCatalogItem[];
  setAvailableModels?: React.Dispatch<React.SetStateAction<ModelCatalogItem[]>>;
  selectedModelIds: string[];
  setSelectedModelIds: (ids: string[]) => void;
  modelTemperatures?: Record<string, number>;
  setModelTemperatures?: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  modelRepeatPenalties?: Record<string, number>;
  setModelRepeatPenalties?: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  modelThinking?: Record<string, string | boolean>;
  setModelThinking?: React.Dispatch<React.SetStateAction<Record<string, string | boolean>>>;
  ollamaOptions?: OllamaAdvancedOptions;
  setOllamaOptions?: React.Dispatch<React.SetStateAction<OllamaAdvancedOptions>>;
  ollamaModelOptions?: Record<string, OllamaAdvancedOptions>;
  setOllamaModelOptions?: React.Dispatch<React.SetStateAction<Record<string, OllamaAdvancedOptions>>>;
  sampleSize: number;
  setSampleSize: (size: number) => void;
  maxSamples: number;
  batchSize?: number;
  setBatchSize?: (size: number) => void;
  apiKeys: Record<string, string>;
  setApiKeys: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onStartBenchmark: () => void;
  isRunning: boolean;
  selectedDataset?: DatasetSummary | null;
  inputTextColumns?: string[];
  contextColumns?: string[];
  template?: string;
  systemPrompt?: string;
  taskType?: string;
  retryConfig?: RetryConfig;
  setRetryConfig?: (cfg: RetryConfig) => void;
}

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  availableModels,
  setAvailableModels,
  selectedModelIds,
  setSelectedModelIds,
  modelTemperatures,
  setModelTemperatures,
  modelRepeatPenalties,
  setModelRepeatPenalties,
  modelThinking,
  setModelThinking,
  ollamaOptions,
  setOllamaOptions,
  ollamaModelOptions,
  setOllamaModelOptions,
  sampleSize,
  setSampleSize,
  maxSamples,
  batchSize = 1,
  setBatchSize,
  apiKeys,
  setApiKeys,
  selectedDataset,
  inputTextColumns = [],
  contextColumns = [],
  template = "",
  systemPrompt = "",
  taskType = "numeric_math",
  retryConfig = {
    mode: "manual",
    duration_hours: 1,
    duration_days: 0,
    interval_mode: "app",
    interval_seconds: 60,
  },
  setRetryConfig,
}) => {
  const { t } = useTranslation();
  // Ollama Temperature state (bulk vs individual)
  const [isSameOllamaTemp, setIsSameOllamaTemp] = useState<boolean>(true);
  const [commonOllamaTemp, setCommonOllamaTemp] = useState<number>(0.8);
  // Ollama repeat_penalty state (bulk vs individual)
  const [isSameOllamaRepeatPenalty, setIsSameOllamaRepeatPenalty] = useState<boolean>(true);
  const [commonOllamaRepeatPenalty, setCommonOllamaRepeatPenalty] = useState<number>(1.1);
  // Selected thinking value per discovered Ollama model (pre-selection)
  const [pendingThinking, setPendingThinking] = useState<Record<string, string | boolean>>({});
  // Disable thinking globally by default across all Ollama models
  const [disableThinkingAll, setDisableThinkingAll] = useState<boolean>(true);
  // Collapsible toggle for advanced Ollama sampling options
  const [showAdvancedOllamaOpts, setShowAdvancedOllamaOpts] = useState<boolean>(false);
  const [autoSyncTopKTopP, setAutoSyncTopKTopP] = useState<boolean>(true);
  const [stopSeqDraft, setStopSeqDraft] = useState<string>(() =>
    Array.isArray(ollamaOptions?.stop) ? ollamaOptions.stop.join(", ") : ""
  );
  // Per-model individual Ollama config modal state
  const [configModelTarget, setConfigModelTarget] = useState<ModelCatalogItem | null>(null);
  const [cfgTemp, setCfgTemp] = useState<string>("");
  const [cfgRepeat, setCfgRepeat] = useState<string>("");
  const [cfgNumPredict, setCfgNumPredict] = useState<string>("");
  const [cfgTopK, setCfgTopK] = useState<string>("");
  const [cfgTopP, setCfgTopP] = useState<string>("");
  const [cfgStop, setCfgStop] = useState<string>("");

  // Mode for adding models on demand: "local" | "cloud" | "simulated"
  const [activeAddTab, setActiveAddTab] = useState<"local" | "cloud" | "simulated">("local");

  const simulatedModels: ModelCatalogItem[] = [
    {
      id: "sim/evaluador-rapido",
      name: t("models.simQuickEvalName"),
      provider: "sim",
      is_local: true,
      is_available: true,
      context_window: 128000,
      cost_per_million_input: 0.0,
      cost_per_million_output: 0.0,
      description: t("models.simQuickEvalDesc"),
    },
    {
      id: "sim/llama3-sim",
      name: t("models.simLlamaName"),
      provider: "sim",
      is_local: true,
      is_available: true,
      context_window: 128000,
      cost_per_million_input: 0.0,
      cost_per_million_output: 0.0,
      description: t("models.simLlamaDesc"),
    },
    {
      id: "sim/gpt4o-sim",
      name: t("models.simGptName"),
      provider: "sim",
      is_local: true,
      is_available: true,
      context_window: 128000,
      cost_per_million_input: 0.0,
      cost_per_million_output: 0.0,
      description: t("models.simGptDesc"),
    },
  ];

  // Local Ollama discovery states (default empty per user requirement)
  const [ollamaUrl, setOllamaUrl] = useState<string>("");
  const [discoveringLocal, setDiscoveringLocal] = useState<boolean>(false);
  const [localDiscoveredModels, setLocalDiscoveredModels] = useState<ModelCatalogItem[]>([]);
  const [selectedOllamaFamilies, setSelectedOllamaFamilies] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccessMsg, setLocalSuccessMsg] = useState<string | null>(null);

  // Saved Connection Profiles (Ollama URLs & Cloud API Keys)
  const [connectionProfiles, setConnectionProfiles] = useState<ConnectionProfileItem[]>([]);
  const [activeLocalProfile, setActiveLocalProfile] = useState<ConnectionProfileItem | null>(null);
  const [activeCloudProfiles, setActiveCloudProfiles] = useState<Record<string, ConnectionProfileItem | null>>({});
  const [saveProfileModal, setSaveProfileModal] = useState<{
    open: boolean;
    provider: string;
    value: string;
    existingProfile?: ConnectionProfileItem | null;
  } | null>(null);
  const [saveProfileMode, setSaveProfileMode] = useState<"new" | "overwrite">("new");
  const [profileNameInput, setProfileNameInput] = useState<string>("");
  const [isSavingProfile, setIsSavingProfile] = useState<boolean>(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Share Connection Profile Modal states
  const [shareProfileTarget, setShareProfileTarget] = useState<ConnectionProfileItem | null>(null);
  const [profileShares, setProfileShares] = useState<ConnectionProfileShareItem[]>([]);
  const [shareTargetUserId, setShareTargetUserId] = useState<number | "">("");
  const [shareMaxVramGb, setShareMaxVramGb] = useState<string>("");
  const [isSharingProfile, setIsSharingProfile] = useState<boolean>(false);
  const [shareError, setShareError] = useState<string | null>(null);

  useEffect(() => {
    fetchConnectionProfiles()
      .then((rows) => {
        setConnectionProfiles(rows);
      })
      .catch(() => {});
  }, []);

  const handleOpenSaveProfile = (provider: string, value: string) => {
    const candidate =
      provider === "ollama"
        ? activeLocalProfile
        : activeCloudProfiles[provider] || null;
    const editableExisting = candidate && !candidate.is_shared ? candidate : null;
    setSaveProfileMode(editableExisting ? "overwrite" : "new");
    setProfileNameInput(editableExisting ? editableExisting.name : "");
    setProfileError(null);
    setSaveProfileModal({
      open: true,
      provider,
      value: value.trim(),
      existingProfile: editableExisting,
    });
  };

  const handleConfirmSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveProfileModal) return;
    const cleanName = profileNameInput.trim();
    if (!cleanName) {
      setProfileError("Introduce un nombre para el perfil.");
      return;
    }
    if (saveProfileModal.provider === "ollama" && (systemVramGb === null || systemVramGb <= 0)) {
      setProfileError("Debes seleccionar la VRAM del sistema (GPU) antes de guardar un perfil local.");
      return;
    }
    setIsSavingProfile(true);
    setProfileError(null);
    try {
      const payload = {
        name: cleanName,
        provider: saveProfileModal.provider,
        ollama_url:
          saveProfileModal.provider === "ollama"
            ? saveProfileModal.value
            : saveProfileModal.provider === "openai_compatible"
            ? compatBaseUrl.trim().replace(/\/+$/, "")
            : "",
        api_key: saveProfileModal.provider === "ollama" ? "" : saveProfileModal.value,
        vram_gb: saveProfileModal.provider === "ollama" ? systemVramGb : null,
        config_json: (() => {
          const prevCfg =
            saveProfileMode === "overwrite" &&
            saveProfileModal.existingProfile?.config_json &&
            typeof saveProfileModal.existingProfile.config_json === "object"
              ? { ...saveProfileModal.existingProfile.config_json }
              : {};
          if (saveProfileModal.provider === "ollama") {
            return {
              ...prevCfg,
              temperature: commonOllamaTemp,
              apply_same_temp: isSameOllamaTemp,
              repeat_penalty: commonOllamaRepeatPenalty,
              apply_same_repeat_penalty: isSameOllamaRepeatPenalty,
              disable_thinking_all: disableThinkingAll,
              auto_sync_top_k_top_p: autoSyncTopKTopP,
              seed: ollamaOptions?.seed ?? null,
              num_predict: ollamaOptions?.num_predict ?? null,
              top_k: ollamaOptions?.top_k ?? null,
              top_p: ollamaOptions?.top_p ?? null,
              stop: ollamaOptions?.stop ?? null,
            };
          }
          if (saveProfileModal.provider !== "openai_compatible") return null;
          if (!compatExtraBody.trim()) {
            delete prevCfg.extra_body;
            return Object.keys(prevCfg).length > 0 ? prevCfg : null;
          }
          try {
            const parsed = JSON.parse(compatExtraBody);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              prevCfg.extra_body = parsed;
            }
            return prevCfg;
          } catch {
            return Object.keys(prevCfg).length > 0 ? prevCfg : null;
          }
        })(),
      };

      if (saveProfileMode === "overwrite" && saveProfileModal.existingProfile) {
        const updated = await updateConnectionProfile(
          saveProfileModal.existingProfile.id,
          payload
        );
        setConnectionProfiles((prev) =>
          prev.map((p) => (p.id === updated.id ? updated : p))
        );
        if (updated.provider === "ollama") {
          setActiveLocalProfile(updated);
        } else {
          setActiveCloudProfiles((prev) => ({ ...prev, [updated.provider]: updated }));
        }
      } else {
        const created = await saveConnectionProfile(payload);
        setConnectionProfiles((prev) => [created, ...prev]);
        if (created.provider === "ollama") {
          setActiveLocalProfile(created);
        } else {
          setActiveCloudProfiles((prev) => ({ ...prev, [created.provider]: created }));
        }
      }
      setSaveProfileModal(null);
      setProfileNameInput("");
    } catch (err: any) {
      setProfileError(err.message || "Error al guardar el perfil.");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (profileId: number) => {
    try {
      await deleteConnectionProfile(profileId);
      setConnectionProfiles((prev) => prev.filter((p) => p.id !== profileId));
      if (activeLocalProfile?.id === profileId) setActiveLocalProfile(null);
    } catch (err) {
      console.error("Error deleting connection profile:", err);
    }
  };

  const handleOpenShareProfile = async (profile: ConnectionProfileItem) => {
    setShareProfileTarget(profile);
    setShareTargetUserId("");
    setShareMaxVramGb(profile.provider === "ollama" && profile.vram_gb ? String(profile.vram_gb) : "");
    setShareError(null);
    try {
      const shares = await fetchProfileShares(profile.id);
      setProfileShares(shares);
    } catch (err: any) {
      setShareError(err.message || "Error al cargar usuarios o comparticiones.");
    }
  };

  const handleConfirmShareProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareProfileTarget || !shareTargetUserId) return;
    setShareError(null);
    let maxVram: number | null = null;
    if (shareProfileTarget.provider === "ollama") {
      const parsed = parseFloat(shareMaxVramGb);
      const ownerVram = shareProfileTarget.vram_gb || 0;
      if (isNaN(parsed) || parsed <= 0 || parsed > ownerVram) {
        setShareError(`La VRAM compartida debe estar entre 1 y ${ownerVram} GB.`);
        return;
      }
      maxVram = parsed;
    }
    setIsSharingProfile(true);
    try {
      const created = await shareConnectionProfile(shareProfileTarget.id, {
        target_user_id: Number(shareTargetUserId),
        max_vram_gb: maxVram,
      });
      setProfileShares((prev) => [
        created,
        ...prev.filter((s) => s.target_user_id !== created.target_user_id),
      ]);
      setShareTargetUserId("");
    } catch (err: any) {
      setShareError(err.message || "Error al compartir el perfil.");
    } finally {
      setIsSharingProfile(false);
    }
  };

  const handleRevokeShare = async (shareId: number) => {
    if (!shareProfileTarget) return;
    try {
      await revokeProfileShare(shareProfileTarget.id, shareId);
      setProfileShares((prev) => prev.filter((s) => s.id !== shareId));
    } catch (err: any) {
      setShareError(err.message || "Error al revocar el acceso.");
    }
  };

  const renderProfileControls = (
    provider: string,
    currentValue: string,
    onLoadProfile: (profile: ConnectionProfileItem) => void
  ) => {
    const matchingProfiles = connectionProfiles.filter(
      (p) => p.provider.toLowerCase() === provider.toLowerCase()
    );
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-[11px] font-medium gap-1.5 bg-background/80 hover:bg-muted border-border"
            >
              <FolderOpen className="w-3 h-3 text-primary" />
              <span>Cargar perfil ({matchingProfiles.length})</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel className="text-[11px] text-muted-foreground font-normal">
              Perfiles guardados ({provider === "ollama" ? "Ollama" : provider.toUpperCase()})
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {matchingProfiles.length === 0 ? (
              <div className="px-2.5 py-2 text-[11px] text-muted-foreground">
                No hay perfiles guardados para {provider === "ollama" ? "Ollama" : provider.toUpperCase()}.
              </div>
            ) : (
              matchingProfiles.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => onLoadProfile(p)}
                  className="flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold truncate">{p.name}</span>
                      {p.is_shared && (
                        <Badge variant="outline" className="text-[9px] py-0 px-1 bg-primary/10 text-primary border-primary/30 shrink-0">
                          @{p.owner_username}
                        </Badge>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-muted-foreground truncate">
                      {p.is_shared
                        ? p.provider === "ollama"
                          ? `URL oculta · Máx ${p.max_vram_gb ?? "?"} GB VRAM`
                          : "API-Key oculta (compartido)"
                        : p.provider === "ollama"
                        ? `${p.ollama_url} · ${p.vram_gb ?? "?"} GB VRAM`
                        : p.api_key.includes("••••")
                        ? p.api_key
                        : p.api_key.length > 8
                        ? `${p.api_key.slice(0, 4)}••••${p.api_key.slice(-4)}`
                        : "••••••••"}
                    </div>
                  </div>
                  {!p.is_shared && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenShareProfile(p);
                        }}
                        title="Compartir perfil"
                        aria-label={`Compartir perfil ${p.name}`}
                        className="p-1 rounded hover:bg-primary/15 text-muted-foreground hover:text-primary transition-colors"
                      >
                        <Share2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteProfile(p.id);
                        }}
                        title="Eliminar perfil"
                        aria-label={`Eliminar perfil ${p.name}`}
                        className="p-1 rounded hover:bg-destructive/15 text-muted-foreground hover:text-destructive transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!currentValue.trim()}
          onClick={() => handleOpenSaveProfile(provider, currentValue)}
          className="h-7 px-2.5 text-[11px] font-medium gap-1.5 bg-background/80 hover:bg-muted border-border"
          title={
            provider === "ollama"
              ? "Guardar esta URL y VRAM como perfil de conexión"
              : "Guardar esta API-Key como perfil de conexión"
          }
        >
          <Save className="w-3 h-3 text-primary" />
          <span>Guardar perfil</span>
        </Button>
      </div>
    );
  };

  // Preset VRAM sizes (GB)
  const VRAM_PRESETS = [6, 8, 12, 16, 24, 32, 48, 80];

  // VRAM & Context Sizing States (starts null until selected or autodetected)
  const [systemVramGb, setSystemVramGb] = useState<number | null>(() => {
    const saved = apiKeys["system_vram_gb"];
    if (saved && !isNaN(parseFloat(saved)) && parseFloat(saved) > 0) {
      return parseFloat(saved);
    }
    return null;
  });
  const [isDetectingVram, setIsDetectingVram] = useState<boolean>(false);
  const [detectedVramInfo, setDetectedVramInfo] = useState<DetectVramResponse | null>(null);

  // Context Calculation State
  const [contextCalc, setContextCalc] = useState<ContextCalculationResponse | null>(null);
  const [isCalculatingContext, setIsCalculatingContext] = useState<boolean>(false);
  const [requiredContextTokens, setRequiredContextTokens] = useState<number>(2048);

  // 1. Calculate required context size based on fixed prompt (system + user template) + longest injected row + completion margin
  useEffect(() => {
    let isMounted = true;
    if (selectedDataset?.id) {
      setIsCalculatingContext(true);
      const combinedTemplate = systemPrompt ? `${systemPrompt}\n\n${template || ""}` : (template || "");
      calculateContextSize({
        dataset_id: selectedDataset.id,
        input_columns: inputTextColumns,
        context_columns: contextColumns,
        template: combinedTemplate,
        completion_tokens: 512,
      })
        .then((res) => {
          if (isMounted) {
            setContextCalc(res);
            setRequiredContextTokens(res.required_context_tokens);
          }
        })
        .catch((err) => {
          console.warn("Context calculation fallback used:", err);
        })
        .finally(() => {
          if (isMounted) setIsCalculatingContext(false);
        });
    }
    return () => {
      isMounted = false;
    };
  }, [selectedDataset?.id, inputTextColumns, contextColumns, template, systemPrompt]);

  // 2. Autodetect System VRAM
  const handleDetectVram = async (targetUrl?: string, profileId?: number) => {
    setIsDetectingVram(true);
    try {
      const pid = profileId ?? (activeLocalProfile?.is_shared ? activeLocalProfile.id : undefined);
      const urlToUse = pid ? undefined : (targetUrl || ollamaUrl);
      const res = await detectSystemVram(urlToUse, pid);
      setDetectedVramInfo(res);
      if (res.detected && res.vram_gb && res.vram_gb > 0) {
        const cap = activeLocalProfile?.is_shared && activeLocalProfile.max_vram_gb
          ? activeLocalProfile.max_vram_gb
          : null;
        const finalVram = cap !== null ? Math.min(res.vram_gb, cap) : res.vram_gb;
        setSystemVramGb(finalVram);
        const updated = { ...apiKeys, system_vram_gb: String(finalVram) };
        setApiKeys(updated);
        updateUserConfig({ api_keys: updated }).catch(() => {});
      }
    } catch (err: any) {
      setDetectedVramInfo({
        detected: false,
        is_local: false,
        recommended_options: VRAM_PRESETS,
        message: err.message || t("models.gpuQueryErrorFallback"),
      });
    } finally {
      setIsDetectingVram(false);
    }
  };

  // 3. Set VRAM manually or via preset (respecting shared profile cap)
  const handleSetVram = (vram: number) => {
    if (vram > 0) {
      const cap = activeLocalProfile?.is_shared && activeLocalProfile.max_vram_gb
        ? activeLocalProfile.max_vram_gb
        : null;
      const clamped = cap !== null ? Math.min(vram, cap) : vram;
      setSystemVramGb(clamped);
      const updated = { ...apiKeys, system_vram_gb: String(clamped) };
      setApiKeys(updated);
      updateUserConfig({ api_keys: updated }).catch(() => {});
    }
  };

  // Helper to parse parameter billions
  const parseParameterBillions = (paramStr?: string, modelName: string = ""): number => {
    if (paramStr) {
      const clean = paramStr.toLowerCase().trim();
      const match = clean.match(/([\d.]+)\s*b/);
      if (match) return parseFloat(match[1]);
    }
    const nameMatch = modelName.toLowerCase().match(/(\d+)b/);
    if (nameMatch) return parseFloat(nameMatch[1]);
    return 7.0;
  };

  // Helper to compute VRAM requirement for a local model
  const computeModelVramRequirement = (
    model: ModelCatalogItem,
    contextTokens: number
  ) => {
    const sizeBytes = model.size_bytes || 0;
    let weightsGb = 0;
    if (sizeBytes > 0) {
      weightsGb = (sizeBytes / (1024 * 1024 * 1024)) * 1.05;
    } else if (model.estimated_vram_gb) {
      weightsGb = model.estimated_vram_gb * 0.8;
    } else {
      weightsGb = 4.5;
    }

    const paramB = parseParameterBillions(model.parameter_size, model.name || model.id);
    const paramFactor = Math.max(paramB, 3.0);
    // ~35KB per token per billion parameters for fp16 KV cache
    const kvCacheGb = contextTokens * paramFactor * 0.000035;
    const overheadGb = 0.6;
    const totalVramGb = Math.round((weightsGb + kvCacheGb + overheadGb) * 10) / 10;
    const fitsInVram = systemVramGb !== null ? totalVramGb <= systemVramGb : true;

    return {
      weightsGb: Math.round(weightsGb * 10) / 10,
      kvCacheGb: Math.round(kvCacheGb * 10) / 10,
      overheadGb,
      totalVramGb,
      fitsInVram,
      paramB,
    };
  };

  // Attempt initial background VRAM detection on mount if ollamaUrl is configured
  useEffect(() => {
    if (ollamaUrl) {
      handleDetectVram(ollamaUrl);
    }
  }, []);

  // Cloud API discovery states (never auto-load saved connections; user loads profile manually)
  const [selectedCloudProvider, setSelectedCloudProvider] = useState<"openai" | "gemini" | "anthropic" | "openai_compatible">("openai");
  const [compatBaseUrl, setCompatBaseUrl] = useState<string>("");
  const [compatExtraBody, setCompatExtraBody] = useState<string>("");
  const [currentKeyInput, setCurrentKeyInput] = useState<string>("");
  const [showKeyText, setShowKeyText] = useState<boolean>(false);
  const [discoveringRemote, setDiscoveringRemote] = useState<boolean>(false);
  const [remoteDiscoveredModels, setRemoteDiscoveredModels] = useState<ModelCatalogItem[]>([]);
  const [remoteCategoryFilter, setRemoteCategoryFilter] = useState<string>("all");
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteSuccessMsg, setRemoteSuccessMsg] = useState<string | null>(null);

  // Ensure any lingering proxy models are purged from selected models
  useEffect(() => {
    if (selectedModelIds.some(id => id.startsWith("ollama/") && (id.includes(":cloud") || id.includes("deepseek-v4")))) {
      setSelectedModelIds(selectedModelIds.filter(id => !(id.startsWith("ollama/") && (id.includes(":cloud") || id.includes("deepseek-v4")))));
    }
  }, [selectedModelIds, setSelectedModelIds]);

  // When switching cloud provider, clear key input unless user explicitly loads a profile
  const handleSelectCloudProvider = (provider: "openai" | "gemini" | "anthropic" | "openai_compatible") => {
    setSelectedCloudProvider(provider);
    const loadedProfile = activeCloudProfiles[provider];
    setCurrentKeyInput(loadedProfile && !loadedProfile.is_shared ? loadedProfile.api_key || "" : "");
    if (provider === "openai_compatible") {
      setCompatBaseUrl(loadedProfile && !loadedProfile.is_shared ? loadedProfile.ollama_url || "" : "");
      setCompatExtraBody(
        loadedProfile && !loadedProfile.is_shared && loadedProfile.config_json?.extra_body
          ? JSON.stringify(loadedProfile.config_json.extra_body, null, 2)
          : ""
      );
    }
    setRemoteError(null);
    setRemoteSuccessMsg(null);
    setRemoteDiscoveredModels([]);
    setRemoteCategoryFilter("all");
  };

  // 1. Discover Local Models
  const handleDiscoverLocal = async (overrideProfile?: ConnectionProfileItem) => {
    const targetProfile = overrideProfile ?? activeLocalProfile;
    const isSharedLocal = Boolean(targetProfile?.is_shared);
    const targetUrl = isSharedLocal ? "" : (overrideProfile?.ollama_url ?? ollamaUrl);
    if (!isSharedLocal && !targetUrl.trim()) {
      setLocalError("Introduce la URL del servidor Ollama o carga un perfil antes de detectar modelos.");
      return;
    }
    setDiscoveringLocal(true);
    setLocalError(null);
    setLocalSuccessMsg(null);
    try {
      const res = isSharedLocal && targetProfile
        ? await discoverLocalModels(undefined, targetProfile.id)
        : await discoverLocalModels(targetUrl);
      if (res.is_online && res.models.length > 0) {
        setLocalDiscoveredModels(res.models);
        setSelectedOllamaFamilies([]);
        const excludedNote = (res.excluded_remote_models && res.excluded_remote_models > 0)
          ? ` (${res.excluded_remote_models} modelos remotos/cloud tipo proxy fueron excluidos para asegurar ejecución estrictamente local)`
          : "";
        setLocalSuccessMsg(
          isSharedLocal
            ? `Perfil compartido conectado. Se encontraron ${res.models.length} modelos disponibles${excludedNote}.`
            : `Servidor conectado en ${res.resolved_url}. Se encontraron ${res.models.length} modelos instalados localmente en disco${excludedNote}.`
        );

        if (!isSharedLocal) {
          const updatedKeys = {
            ...apiKeys,
            ollama_url: res.resolved_url || targetUrl,
            ...(targetProfile?.vram_gb ? { system_vram_gb: String(targetProfile.vram_gb) } : {}),
          };
          setApiKeys(updatedKeys);
          updateUserConfig({ ollama_url: res.resolved_url || targetUrl, api_keys: updatedKeys }).catch(() => {});
          if (!(targetProfile && !targetProfile.is_shared && targetProfile.vram_gb && targetProfile.vram_gb > 0)) {
            handleDetectVram(res.resolved_url || targetUrl);
          }
        } else if (targetProfile) {
          handleDetectVram(undefined, targetProfile.id);
        }

        // Merge into availableModels if not present, pruning non-local ollama items
        if (setAvailableModels) {
          setAvailableModels((prev) => {
            const cleanPrev = prev.filter(m => !(m.provider === "ollama" && (m.id.includes(":cloud") || !m.is_local)));
            const existingIds = new Set(cleanPrev.map((m) => m.id));
            const newItems = res.models.filter((m) => !existingIds.has(m.id));
            return [...cleanPrev, ...newItems];
          });
        }
      } else if (res.is_online && res.models.length === 0) {
        setLocalDiscoveredModels([]);
        const excludedNote = (res.excluded_remote_models && res.excluded_remote_models > 0)
          ? t("models.ollamaExcludedRemoteNote", { count: res.excluded_remote_models })
          : "";
        setLocalSuccessMsg(t("models.ollamaConnectedNoModels", { url: res.resolved_url, excludedNote }));
      } else {
        setLocalDiscoveredModels([]);
        setLocalError(res.error || t("models.ollamaConnectErrorAt", { url: ollamaUrl }));
      }
    } catch (err: any) {
      setLocalError(err.message || t("models.ollamaConnectErrorFallback"));
    } finally {
      setDiscoveringLocal(false);
    }
  };

  // 2. Discover Remote Models
  const handleDiscoverRemote = async (overrideProfile?: ConnectionProfileItem) => {
    const sharedCloud = overrideProfile ?? activeCloudProfiles[selectedCloudProvider];
    const isSharedCloud = Boolean(sharedCloud?.is_shared);
    const keyToUse =
      overrideProfile && !overrideProfile.is_shared
        ? overrideProfile.api_key || ""
        : currentKeyInput;
    const isCompat = selectedCloudProvider === "openai_compatible";
    const baseUrlToUse =
      overrideProfile && !overrideProfile.is_shared
        ? overrideProfile.ollama_url || ""
        : compatBaseUrl;
    const cfgToUse =
      overrideProfile && !overrideProfile.is_shared
        ? overrideProfile.config_json || null
        : null;
    if (!isSharedCloud && !isCompat && !keyToUse.trim()) {
      setRemoteError(t("models.enterApiKeyPrompt", { provider: selectedCloudProvider.toUpperCase() }));
      return;
    }
    if (!isSharedCloud && isCompat && !baseUrlToUse.trim()) {
      setRemoteError("Debes configurar la Base URL del conector OpenAI-compatible (ej. https://integrate.api.nvidia.com/v1).");
      return;
    }

    setDiscoveringRemote(true);
    setRemoteError(null);
    setRemoteSuccessMsg(null);
    try {
      const res = overrideProfile && !overrideProfile.is_shared && overrideProfile.id
        ? await discoverRemoteModels(selectedCloudProvider, "", overrideProfile.id)
        : isSharedCloud && sharedCloud
        ? await discoverRemoteModels(selectedCloudProvider, "", sharedCloud.id)
        : await discoverRemoteModels(
            selectedCloudProvider,
            keyToUse.trim(),
            undefined,
            isCompat ? baseUrlToUse.trim().replace(/\/+$/, "") : undefined,
            isCompat ? cfgToUse : undefined
          );
      if (res.is_valid && res.models.length > 0) {
        setRemoteDiscoveredModels(res.models);
        setRemoteCategoryFilter("all");
        setRemoteSuccessMsg(t("models.credentialsVerifiedMsg", { provider: selectedCloudProvider.toUpperCase(), count: res.models.length }));

        if (!isSharedCloud) {
          const updatedKeys = { ...apiKeys, [selectedCloudProvider]: keyToUse.trim() };
          setApiKeys(updatedKeys);
          updateUserConfig({ api_keys: updatedKeys }).catch(() => {});
        }

        // Merge into availableModels
        if (setAvailableModels) {
          setAvailableModels((prev) => {
            const existingIds = new Set(prev.map((m) => m.id));
            const newItems = res.models.filter((m) => !existingIds.has(m.id));
            return [...prev, ...newItems];
          });
        }
      } else {
        setRemoteDiscoveredModels([]);
        setRemoteError(res.error || t("models.couldNotFetchRemoteModels"));
      }
    } catch (err: any) {
      setRemoteError(err.message || t("models.verifyKeyErrorWithProvider", { provider: selectedCloudProvider.toUpperCase() }));
    } finally {
      setDiscoveringRemote(false);
    }
  };

  // Helper to compute recommended top_k / top_p from temperature
  const getRecommendedTopKTopP = (temp: number): { top_k: number; top_p: number } => {
    if (temp <= 0) return { top_k: 1, top_p: 1.0 };
    if (temp <= 0.15) return { top_k: 10, top_p: 0.9 };
    if (temp <= 0.4) return { top_k: 20, top_p: 0.85 };
    if (temp <= 0.8) return { top_k: 40, top_p: 0.9 };
    return { top_k: 60, top_p: 0.95 };
  };

  // Ollama Temperature helpers
  const handleCommonTempChange = (temp: number) => {
    setCommonOllamaTemp(temp);
    if (autoSyncTopKTopP && setOllamaOptions) {
      const rec = getRecommendedTopKTopP(temp);
      setOllamaOptions((prev) => ({ ...(prev || {}), top_k: rec.top_k, top_p: rec.top_p }));
    }
    if (!setModelTemperatures) return;
    setModelTemperatures((prev) => {
      const updated = { ...prev };
      selectedModelIds.forEach((id) => {
        const details = getModelDetails(id);
        if (details.provider === "ollama") {
          updated[id] = temp;
        }
      });
      return updated;
    });
  };

  const handleModelTempChange = (modelId: string, temp: number) => {
    if (!setModelTemperatures) return;
    setModelTemperatures((prev) => ({
      ...prev,
      [modelId]: temp,
    }));
  };

  const handleToggleSameTemp = (same: boolean) => {
    setIsSameOllamaTemp(same);
    if (same && setModelTemperatures) {
      setModelTemperatures((prev) => {
        const updated = { ...prev };
        selectedModelIds.forEach((id) => {
          const details = getModelDetails(id);
          if (details.provider === "ollama") {
            updated[id] = commonOllamaTemp;
          }
        });
        return updated;
      });
    }
  };

  // Ollama repeat_penalty helpers
  const handleCommonRepeatPenaltyChange = (penalty: number) => {
    setCommonOllamaRepeatPenalty(penalty);
    if (!setModelRepeatPenalties) return;
    setModelRepeatPenalties((prev) => {
      const updated = { ...prev };
      selectedModelIds.forEach((id) => {
        const details = getModelDetails(id);
        if (details.provider === "ollama") {
          updated[id] = penalty;
        }
      });
      return updated;
    });
  };

  const handleModelRepeatPenaltyChange = (modelId: string, penalty: number) => {
    if (!setModelRepeatPenalties) return;
    setModelRepeatPenalties((prev) => ({
      ...prev,
      [modelId]: penalty,
    }));
  };

  const handleToggleSameRepeatPenalty = (same: boolean) => {
    setIsSameOllamaRepeatPenalty(same);
    if (same && setModelRepeatPenalties) {
      setModelRepeatPenalties((prev) => {
        const updated = { ...prev };
        selectedModelIds.forEach((id) => {
          const details = getModelDetails(id);
          if (details.provider === "ollama") {
            updated[id] = commonOllamaRepeatPenalty;
          }
        });
        return updated;
      });
    }
  };

  const updateOllamaOption = (patch: Partial<OllamaAdvancedOptions>) => {
    if (!setOllamaOptions) return;
    setOllamaOptions((prev) => {
      const next: OllamaAdvancedOptions = { ...(prev || {}), ...patch };
      (Object.keys(next) as (keyof OllamaAdvancedOptions)[]).forEach((k) => {
        const v = next[k];
        if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) {
          delete next[k];
        }
      });
      return next;
    });
  };

  const suggestTopKTopPFromTemp = () => {
    setAutoSyncTopKTopP(true);
    updateOllamaOption(getRecommendedTopKTopP(commonOllamaTemp));
  };

  const hasModelCustomConfig = (modelId: string): boolean => {
    const perModel = ollamaModelOptions?.[modelId];
    const hasPerOpts = Boolean(perModel && Object.keys(perModel).length > 0);
    const hasCustomTemp = modelTemperatures?.[modelId] !== undefined && modelTemperatures[modelId] !== commonOllamaTemp;
    const hasCustomRepeat = modelRepeatPenalties?.[modelId] !== undefined && modelRepeatPenalties[modelId] !== commonOllamaRepeatPenalty;
    return hasPerOpts || hasCustomTemp || hasCustomRepeat;
  };

  const openModelConfigModal = (model: ModelCatalogItem) => {
    const perModel = ollamaModelOptions?.[model.id] || {};
    setConfigModelTarget(model);
    setCfgTemp(modelTemperatures?.[model.id] !== undefined ? String(modelTemperatures[model.id]) : "");
    setCfgRepeat(modelRepeatPenalties?.[model.id] !== undefined ? String(modelRepeatPenalties[model.id]) : "");
    setCfgNumPredict(perModel.num_predict != null ? String(perModel.num_predict) : "");
    setCfgTopK(perModel.top_k != null ? String(perModel.top_k) : "");
    setCfgTopP(perModel.top_p != null ? String(perModel.top_p) : "");
    setCfgStop(Array.isArray(perModel.stop) ? perModel.stop.join(", ") : "");
  };

  const handleSaveModelConfig = (e: React.FormEvent) => {
    e.preventDefault();
    if (!configModelTarget) return;
    const mid = configModelTarget.id;

    if (setModelTemperatures) {
      setModelTemperatures((prev) => {
        const next = { ...prev };
        if (cfgTemp.trim() !== "" && Number.isFinite(Number(cfgTemp))) {
          next[mid] = Number(cfgTemp);
        } else {
          delete next[mid];
        }
        return next;
      });
    }
    if (setModelRepeatPenalties) {
      setModelRepeatPenalties((prev) => {
        const next = { ...prev };
        if (cfgRepeat.trim() !== "" && Number.isFinite(Number(cfgRepeat))) {
          next[mid] = Number(cfgRepeat);
        } else {
          delete next[mid];
        }
        return next;
      });
    }
    if (setOllamaModelOptions) {
      const nextOpts: OllamaAdvancedOptions = {};
      if (cfgNumPredict.trim() !== "" && Number.isFinite(Number(cfgNumPredict))) {
        nextOpts.num_predict = parseInt(cfgNumPredict, 10);
      }
      if (cfgTopK.trim() !== "" && Number.isFinite(Number(cfgTopK))) {
        nextOpts.top_k = parseInt(cfgTopK, 10);
      }
      if (cfgTopP.trim() !== "" && Number.isFinite(Number(cfgTopP))) {
        nextOpts.top_p = Number(cfgTopP);
      }
      const parsedStop = cfgStop
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (parsedStop.length > 0) {
        nextOpts.stop = parsedStop;
      }
      setOllamaModelOptions((prev) => {
        const next = { ...(prev || {}) };
        if (Object.keys(nextOpts).length > 0) {
          next[mid] = nextOpts;
        } else {
          delete next[mid];
        }
        return next;
      });
    }
    setConfigModelTarget(null);
  };

  const handleResetModelConfig = () => {
    if (!configModelTarget) return;
    setCfgTemp("");
    setCfgRepeat("");
    setCfgNumPredict("");
    setCfgTopK("");
    setCfgTopP("");
    setCfgStop("");
  };

  const handleStopSeqChange = (raw: string) => {
    setStopSeqDraft(raw);
    const parsed = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    updateOllamaOption({ stop: parsed.length > 0 ? parsed : null });
  };

  const formatThinkingLabel = (val: string | boolean): string => {
    if (val === true || val === "true") return "on";
    if (val === false || val === "false") return "off";
    return String(val);
  };

  const handleToggleDisableThinkingAll = (disabled: boolean) => {
    setDisableThinkingAll(disabled);
    if (disabled) {
      setPendingThinking((prev) => {
        const updated = { ...prev };
        localDiscoveredModels.forEach((m) => {
          if (m.thinking_values && m.thinking_values.length > 0) {
            updated[m.id] = false;
          }
        });
        return updated;
      });
      if (setModelThinking) {
        setModelThinking((prev) => {
          const updated = { ...prev };
          selectedModelIds.forEach((id) => {
            const details = getModelDetails(id);
            if (details.provider === "ollama" && details.thinking_values && details.thinking_values.length > 0) {
              updated[id] = false;
            }
          });
          return updated;
        });
      }
    }
  };

  const handleModelThinkingChange = (modelId: string, value: string | boolean) => {
    if (value !== false && value !== "false" && disableThinkingAll) {
      setDisableThinkingAll(false);
    }
    setPendingThinking((prev) => ({ ...prev, [modelId]: value }));
    if (setModelThinking) {
      setModelThinking((prev) => ({
        ...prev,
        [modelId]: value,
      }));
    }
  };

  // Add a model to active experiment
  const addModelToExperiment = (model: ModelCatalogItem) => {
    if (!selectedModelIds.includes(model.id)) {
      setSelectedModelIds([...selectedModelIds, model.id]);
      if (model.provider === "ollama" && setModelTemperatures) {
        setModelTemperatures((prev) => ({
          ...prev,
          [model.id]: isSameOllamaTemp ? commonOllamaTemp : (prev[model.id] ?? 0.8),
        }));
      }
      if (model.provider === "ollama" && setModelRepeatPenalties) {
        setModelRepeatPenalties((prev) => ({
          ...prev,
          [model.id]: isSameOllamaRepeatPenalty ? commonOllamaRepeatPenalty : (prev[model.id] ?? 1.1),
        }));
      }
      if (
        model.provider === "ollama" &&
        model.thinking_values &&
        model.thinking_values.length > 0 &&
        setModelThinking
      ) {
        const chosen = disableThinkingAll
          ? false
          : (pendingThinking[model.id] ?? model.thinking_default ?? false);
        setModelThinking((prev) => ({
          ...prev,
          [model.id]: chosen,
        }));
      }
    }
    // Ensure it exists in availableModels so it displays cleanly everywhere
    if (setAvailableModels) {
      setAvailableModels((prev) => {
        if (!prev.some((m) => m.id === model.id)) {
          return [...prev, model];
        }
        return prev;
      });
    }
  };

  // Remove a model from active experiment
  const removeModelFromExperiment = (id: string) => {
    setSelectedModelIds(selectedModelIds.filter((m) => m !== id));
    if (setModelTemperatures) {
      setModelTemperatures((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }
    if (setModelRepeatPenalties) {
      setModelRepeatPenalties((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }
    if (setModelThinking) {
      setModelThinking((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }
  };

  // Lookup model metadata from availableModels or discovered lists
  const getModelDetails = (id: string): ModelCatalogItem => {
    const found =
      availableModels.find((m) => m.id === id) ||
      localDiscoveredModels.find((m) => m.id === id) ||
      remoteDiscoveredModels.find((m) => m.id === id) ||
      simulatedModels.find((m) => m.id === id);

    if (found) return found;

    // Fallback if not found yet
    const isLocal = id.startsWith("ollama/");
    const provider = id.split("/")[0] || (isLocal ? "ollama" : "cloud");
    const name = id.split("/").pop() || id;
    return {
      id,
      name,
      provider,
      is_local: isLocal,
      is_available: true,
      context_window: 128000,
      cost_per_million_input: isLocal ? 0.0 : 0.5,
      cost_per_million_output: isLocal ? 0.0 : 1.5,
      description: isLocal ? t("models.localModelDesc") : t("models.cloudModelDesc"),
    };
  };

  // Dynamic calculation of maximum safe concurrent batch size based on selected models and VRAM
  const { maxBatchSize, bottleneckModelName, estimatedVramWithBatch } = React.useMemo(() => {
    const selectedLocalDetails = selectedModelIds
      .map((id) => getModelDetails(id))
      .filter((m) => m.is_local || m.provider === "ollama");

    if (selectedLocalDetails.length === 0) {
      // If only cloud or simulated models are selected, allow up to 10 parallel requests (or sampleSize)
      const cap = Math.min(10, Math.max(1, sampleSize));
      return {
        maxBatchSize: cap,
        bottleneckModelName: null,
        estimatedVramWithBatch: null,
      };
    }

    let minBatchCap = 32; // practical hardware limit
    let bottleneck = "";
    let maxWeights = 0;
    let maxKvPerStream = 0;

    for (const m of selectedLocalDetails) {
      const vramReq = computeModelVramRequirement(m, requiredContextTokens);
      if (!vramReq.fitsInVram) {
        // If a model doesn't even fit in sequential, batch size cannot be > 1
        return {
          maxBatchSize: 1,
          bottleneckModelName: m.name,
          estimatedVramWithBatch: vramReq.totalVramGb,
        };
      }
      const vramFree = Math.max(0, (systemVramGb ?? 16) - vramReq.weightsGb - vramReq.overheadGb);
      const kvPerStream = Math.max(0.01, vramReq.kvCacheGb);
      const modelBatchLimit = Math.max(1, Math.floor(vramFree / kvPerStream));
      if (modelBatchLimit < minBatchCap) {
        minBatchCap = modelBatchLimit;
        bottleneck = m.name;
        maxWeights = vramReq.weightsGb;
        maxKvPerStream = kvPerStream;
      }
    }

    const finalMaxBatch = Math.max(1, Math.min(minBatchCap, sampleSize, 32));
    const estVram = maxWeights > 0
      ? Math.round((maxWeights + (batchSize * maxKvPerStream) + 0.6) * 10) / 10
      : null;

    return {
      maxBatchSize: finalMaxBatch,
      bottleneckModelName: bottleneck,
      estimatedVramWithBatch: estVram,
    };
  }, [selectedModelIds, systemVramGb, requiredContextTokens, sampleSize, batchSize, availableModels, localDiscoveredModels]);

  // Auto-clamp batchSize when maxBatchSize changes
  useEffect(() => {
    if (setBatchSize) {
      if (batchSize > maxBatchSize) {
        setBatchSize(maxBatchSize);
      } else if (batchSize < 1) {
        setBatchSize(1);
      }
    }
  }, [maxBatchSize, batchSize, setBatchSize]);

  const getProviderBadge = (provider: string, isLocal: boolean) => {
    if (isLocal || provider === "ollama") {
      return (
        <Badge variant="outline" className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px] font-mono gap-1">
          <Server className="w-3 h-3" />
          <span>Local (Ollama)</span>
        </Badge>
      );
    }
    if (provider === "openai") {
      return (
        <Badge variant="outline" className="bg-violet-500/15 text-violet-300 border-violet-500/30 text-[10px] font-mono gap-1">
          <Cloud className="w-3 h-3" />
          <span>OpenAI</span>
        </Badge>
      );
    }
    if (provider === "gemini") {
      return (
        <Badge variant="outline" className="bg-sky-500/15 text-sky-300 border-sky-500/30 text-[10px] font-mono gap-1">
          <Cloud className="w-3 h-3" />
          <span>Google Gemini</span>
        </Badge>
      );
    }
    if (provider === "anthropic") {
      return (
        <Badge variant="outline" className="bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px] font-mono gap-1">
          <Cloud className="w-3 h-3" />
          <span>Anthropic Claude</span>
        </Badge>
      );
    }
    if (provider === "sim") {
      return (
        <Badge variant="outline" className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] font-mono gap-1">
          <Sparkles className="w-3 h-3" />
          <span>{t("models.badgeSimTest")}</span>
        </Badge>
      );
    }
    if (provider === "openai_compatible") {
      return (
        <Badge variant="outline" className="bg-orange-500/15 text-orange-800 dark:text-orange-200 border-orange-500/40 text-[10px] font-mono gap-1">
          <Cloud className="w-3 h-3" />
          <span>OpenAI-compatible</span>
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="bg-orange-500/15 text-orange-800 dark:text-orange-200 border-orange-500/40 text-[10px] font-mono gap-1">
        <Cloud className="w-3 h-3" />
        <span className="capitalize">{provider}</span>
      </Badge>
    );
  };

  return (
    <div className="space-y-6">
      {/* Execution Sample Size & Batch Concurrency Card */}
      <Card className="neo-panel border-border shadow-spatial p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-muted-foreground" />
              <h3 className="font-semibold text-sm text-foreground">
                {t("models.title")}
              </h3>
            </div>
            <p className="text-xs text-muted-foreground max-w-xl">
              {t("models.subtitle")}
            </p>
          </div>

        </div>
      </Card>

      {/* SECTION 2: Add Models On Demand */}
      <Card className="neo-panel border-border shadow-spatial p-5 space-y-5">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-border">
          <div>
            <h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-muted-foreground" />
              <span>{t("models.addModelsTitle")}</span>
            </h4>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t("models.addModelsDesc")}
            </p>
          </div>

          {/* Toggle between Local and Cloud */}
          <div className="flex items-center p-1 bg-muted/40 rounded-xl border border-border/60">
            <button
              type="button"
              onClick={() => setActiveAddTab("local")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                activeAddTab === "local"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              <span>{t("models.tabLocal")}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveAddTab("cloud")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                activeAddTab === "cloud"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{t("models.tabCloud")}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveAddTab("simulated")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                activeAddTab === "simulated"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{t("models.tabSim")}</span>
            </button>
          </div>
        </div>

        {/* TAB 1: LOCAL OLLAMA DISCOVERY */}
        {activeAddTab === "local" && (
          <div className="space-y-4">
            {/* Ollama Server URL input */}
            <div className="p-4 rounded-xl bg-muted/20 border border-border/60 space-y-3">
              <div className="space-y-1">
                <Label htmlFor="ollama-url-input" className="text-xs font-semibold text-foreground flex items-center gap-2">
                  <Server className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{t("models.ollamaServerUrl")}</span>
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {t("models.ollamaServerDesc")}
                </p>
              </div>

              {selectedCloudProvider === "openai_compatible" && !activeCloudProfiles[selectedCloudProvider]?.is_shared && (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="compat-base-url-input" className="text-xs font-semibold text-foreground">
                      Base URL
                    </Label>
                    <Input
                      id="compat-base-url-input"
                      value={compatBaseUrl}
                      onChange={(e) => setCompatBaseUrl(e.target.value)}
                      placeholder="https://integrate.api.nvidia.com/v1"
                      className="font-mono text-xs bg-background/80 h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="compat-extra-body-input" className="text-xs font-semibold text-foreground">
                      Parámetros extra body (JSON, opcional)
                    </Label>
                    <textarea
                      id="compat-extra-body-input"
                      rows={2}
                      value={compatExtraBody}
                      onChange={(e) => setCompatExtraBody(e.target.value)}
                      placeholder='{"chat_template_kwargs": {"enable_thinking": false}}'
                      className="flex w-full rounded-md border border-input bg-background/80 px-3 py-1.5 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center gap-2.5">
                {activeLocalProfile?.is_shared ? (
                  <div className="w-full h-9 px-3 rounded-md border border-primary/30 bg-primary/10 flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 text-foreground font-medium truncate">
                      <Lock className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="truncate">
                        Perfil compartido: <strong>{activeLocalProfile.name}</strong> (@{activeLocalProfile.owner_username}) · URL oculta
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveLocalProfile(null);
                        const updatedKeys = { ...apiKeys, ollama_profile_id: "" };
                        setApiKeys(updatedKeys);
                        updateUserConfig({ api_keys: updatedKeys }).catch(() => {});
                      }}
                      title="Desconectar perfil compartido"
                      className="p-1 rounded hover:bg-primary/20 text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <Input
                    id="ollama-url-input"
                    type="text"
                    value={ollamaUrl}
                    onChange={(e) => {
                      setOllamaUrl(e.target.value);
                      if (activeLocalProfile) setActiveLocalProfile(null);
                    }}
                    placeholder="http://localhost:11434"
                    className="font-mono text-xs bg-background/80 h-9"
                  />
                )}
                <Button
                  type="button"
                  onClick={() => handleDiscoverLocal()}
                  disabled={discoveringLocal}
                  className="w-full sm:w-auto h-9 px-4 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl gap-2 shrink-0 cursor-pointer shadow-md shadow-primary/20"
                >
                  {discoveringLocal ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{t("models.connecting")}</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t("models.discoverModels")}</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* VRAM & CONTEXT SMART ESTIMATOR CONTROL PANEL */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Card 1: Contexto Requerido */}
              <div className="p-4 rounded-xl bg-card/60 border border-border/80 shadow-sm space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-border/40">
                  <div className="flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-primary" />
                    <span className="font-bold text-xs text-foreground">
                      {t("models.contextCardTitle")}
                    </span>
                  </div>
                  <Badge
                    variant="outline"
                    className="font-mono text-xs font-bold bg-primary/10 text-primary border-primary/30"
                  >
                    {isCalculatingContext ? (
                      <span className="flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" /> {t("models.calculating")}
                      </span>
                    ) : (
                      `${requiredContextTokens.toLocaleString()} tokens`
                    )}
                  </Badge>
                </div>

                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {t("models.contextDesc", { count: inputTextColumns.length + contextColumns.length })}
                </p>

                {contextCalc ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] font-mono pt-1">
                      <div className="p-2 rounded-lg bg-muted/40 border border-border/40">
                        <div className="text-muted-foreground">{t("models.fixedPromptLabel")}</div>
                        <div className="font-bold text-foreground text-xs mt-0.5">
                          ~{contextCalc.fixed_prompt_tokens} tok
                        </div>
                        <div className="text-[9px] text-muted-foreground/70">{contextCalc.fixed_prompt_chars} {t("models.chars")}</div>
                      </div>
                      <div className="p-2 rounded-lg bg-muted/40 border border-border/40">
                        <div className="text-muted-foreground">{t("models.longestRowLabel")}</div>
                        <div className="font-bold text-foreground text-xs mt-0.5">
                          ~{contextCalc.max_injected_tokens} tok
                        </div>
                        <div className="text-[9px] text-muted-foreground/70">{contextCalc.max_injected_chars} {t("models.chars")}</div>
                      </div>
                      <div className="p-2 rounded-lg bg-muted/40 border border-border/40">
                        <div className="text-muted-foreground">{t("models.outputMarginLabel")}</div>
                        <div className="font-bold text-foreground text-xs mt-0.5">
                          +{contextCalc.completion_tokens} tok
                        </div>
                        <div className="text-[9px] text-muted-foreground/70">{t("models.generation")}</div>
                      </div>
                    </div>

                    {contextCalc.avg_total_raw_tokens ? (
                      <div className="flex flex-wrap items-center justify-between text-[11px] pt-1 px-1 text-muted-foreground border-t border-border/30 gap-1">
                        <span>{t("models.maxPeakWorstCase")} <strong className="text-foreground font-mono">~{contextCalc.total_raw_tokens} tok</strong></span>
                        <span>{t("models.corpusAverage")} <strong className="text-foreground font-mono">~{contextCalc.avg_total_raw_tokens} tok</strong></span>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="text-[11px] text-muted-foreground italic flex items-center gap-1.5 p-2 rounded-lg bg-muted/20 border border-border/30">
                    <Info className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span>{t("models.standardContextNotice", { tokens: requiredContextTokens })}</span>
                  </div>
                )}
              </div>

              {/* Card 2: VRAM del Sistema */}
              <div
                aria-disabled={!(localDiscoveredModels.length > 0 && !localError)}
                className={`p-4 rounded-xl bg-card/60 border border-border/80 shadow-sm space-y-3 transition-opacity ${
                  localDiscoveredModels.length > 0 && !localError ? "" : "opacity-55"
                }`}
              >
                <div className="flex items-center justify-between pb-2 border-b border-border/40">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-emerald-400" />
                    <span className="font-bold text-xs text-foreground">
                      {t("models.vramCardHeader")}
                    </span>
                    {!(localDiscoveredModels.length > 0 && !localError) && (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        Conecta Ollama primero
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {activeLocalProfile?.is_shared && activeLocalProfile.max_vram_gb != null && (
                      <Badge
                        variant="outline"
                        className="font-mono text-[10px] bg-amber-500/10 text-amber-400 border-amber-500/30"
                      >
                        Máx: {activeLocalProfile.max_vram_gb} GB
                      </Badge>
                    )}
                    <Badge
                      variant="outline"
                      className={`font-mono text-xs font-bold ${
                        systemVramGb !== null
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                          : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                      }`}
                    >
                      {systemVramGb !== null ? `${systemVramGb} GB VRAM` : "Sin seleccionar"}
                    </Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDetectVram()}
                      disabled={isDetectingVram}
                      className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground"
                      title={t("models.detectGpuTitle")}
                    >
                      {isDetectingVram ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3 h-3" />
                      )}
                      <span className="ml-1 hidden sm:inline">{t("models.autodetect")}</span>
                    </Button>
                  </div>
                </div>

                <fieldset
                  disabled={!(localDiscoveredModels.length > 0 && !localError)}
                  className={`space-y-3 min-w-0 border-0 p-0 m-0 ${
                    localDiscoveredModels.length > 0 && !localError ? "" : "pointer-events-none select-none"
                  }`}
                >
                {detectedVramInfo?.detected ? (
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {t("models.detectedGpu", { gpu: detectedVramInfo.gpu_name || "", vram: detectedVramInfo.vram_gb ?? 0 })}
                    </span>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    {detectedVramInfo?.message || t("models.selectVramDesc")}
                  </p>
                )}

                {/* Preset VRAM Buttons */}
                <div className="space-y-1.5 pt-0.5">
                  <div className="text-[11px] font-semibold text-foreground">
                    {t("models.selectVramLabel")}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {VRAM_PRESETS.map((vram) => {
                      const maxCap =
                        activeLocalProfile?.is_shared && activeLocalProfile.max_vram_gb != null
                          ? activeLocalProfile.max_vram_gb
                          : null;
                      const disabledByCap = maxCap !== null && vram > maxCap;
                      return (
                        <Button
                          key={vram}
                          size="sm"
                          type="button"
                          disabled={disabledByCap}
                          variant={systemVramGb === vram ? "default" : "secondary"}
                          onClick={() => handleSetVram(vram)}
                          title={disabledByCap ? `Límite compartido: ${maxCap} GB` : undefined}
                          className={`h-7 px-2.5 text-[11px] font-mono font-bold transition-all ${
                            systemVramGb === vram ? "shadow-md shadow-primary/20" : ""
                          }`}
                        >
                          {vram} GB
                        </Button>
                      );
                    })}
                    <div className="flex items-center gap-1 ml-auto">
                      <Input
                        type="number"
                        min={1}
                        max={
                          activeLocalProfile?.is_shared && activeLocalProfile.max_vram_gb != null
                            ? activeLocalProfile.max_vram_gb
                            : 512
                        }
                        value={systemVramGb ?? ""}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          if (!isNaN(val) && val > 0) handleSetVram(val);
                        }}
                        className="w-16 h-7 text-[11px] font-mono text-center px-1"
                        placeholder="GB"
                      />
                      <span className="text-[11px] text-muted-foreground font-mono">GB</span>
                    </div>
                  </div>
                </div>
                </fieldset>
              </div>
            </div>

            {/* Card 3: Generación y Parámetros Avanzados (Ollama) */}
            <div
              aria-disabled={!(localDiscoveredModels.length > 0 && !localError)}
              className={`p-4 rounded-xl bg-card/60 border border-border/80 shadow-sm space-y-3 transition-opacity ${
                localDiscoveredModels.length > 0 && !localError ? "" : "opacity-55"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/40">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-primary" />
                  <span className="font-bold text-xs text-foreground">
                    3. Generación y Parámetros Avanzados (Ollama)
                  </span>
                  {!(localDiscoveredModels.length > 0 && !localError) && (
                    <Badge variant="outline" className="text-[10px] text-muted-foreground">
                      Conecta Ollama primero
                    </Badge>
                  )}
                </div>
                <div className="flex items-center flex-wrap gap-1.5">
                  <Badge variant="outline" className="text-[10px] font-mono bg-muted/40 text-muted-foreground">
                    repeat {commonOllamaRepeatPenalty.toFixed(2)}
                  </Badge>
                  {ollamaOptions?.seed != null && (
                    <Badge variant="outline" className="text-[10px] font-mono bg-primary/10 text-primary border-primary/30">
                      {t("models.seedLabel")} {ollamaOptions.seed}
                    </Badge>
                  )}
                  {ollamaOptions?.num_predict != null && (
                    <Badge variant="outline" className="text-[10px] font-mono bg-primary/10 text-primary border-primary/30">
                      num_predict {ollamaOptions.num_predict}
                    </Badge>
                  )}
                  {ollamaOptions?.top_k != null && (
                    <Badge variant="outline" className="text-[10px] font-mono bg-primary/10 text-primary border-primary/30">
                      top_k {ollamaOptions.top_k}
                    </Badge>
                  )}
                  {ollamaOptions?.top_p != null && (
                    <Badge variant="outline" className="text-[10px] font-mono bg-primary/10 text-primary border-primary/30">
                      top_p {ollamaOptions.top_p}
                    </Badge>
                  )}
                  {ollamaOptions?.stop && ollamaOptions.stop.length > 0 && (
                    <Badge variant="outline" className="text-[10px] font-mono bg-primary/10 text-primary border-primary/30">
                      stop ({ollamaOptions.stop.length})
                    </Badge>
                  )}
                </div>
              </div>

              {/* Row 1: temperature & repeat_penalty */}
              <fieldset
                disabled={!(localDiscoveredModels.length > 0 && !localError)}
                className={`space-y-3 min-w-0 border-0 p-0 m-0 ${
                  localDiscoveredModels.length > 0 && !localError ? "" : "pointer-events-none select-none"
                }`}
              >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* temperature */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="toggle-same-temp-top"
                      className="text-[11px] font-semibold text-foreground flex items-center gap-1.5 cursor-pointer"
                    >
                      <Thermometer className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>{t("models.applySameTempToAll")}</span>
                      <TooltipProvider delayDuration={120}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center text-muted-foreground hover:text-primary cursor-help"
                              aria-label="¿Qué es la temperatura?"
                            >
                              <Info className="w-3 h-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent
                            side="top"
                            align="start"
                            className="w-72 p-2.5 bg-card text-foreground border border-border shadow-lg rounded-sm text-[11px] space-y-1 z-50"
                          >
                            <div className="font-serif font-bold border-b border-border pb-1">
                              ¿Qué es la temperatura?
                            </div>
                            <p className="text-muted-foreground">
                              Controla el grado de aleatoriedad en la generación de respuestas del modelo:
                            </p>
                            <ul className="space-y-0.5 text-[10px] font-mono">
                              <li>&bull; <strong>0.0 – 0.2:</strong> Respuestas deterministas y precisas (ideal para evaluación y JSON estricto).</li>
                              <li>&bull; <strong>0.4 – 0.8:</strong> Equilibrio entre consistencia y variedad (0.8 por defecto en Ollama).</li>
                              <li>&bull; <strong>&gt; 1.0:</strong> Mayor creatividad, con más riesgo de variaciones o errores de formato.</li>
                            </ul>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </Label>
                    <Switch
                      id="toggle-same-temp-top"
                      checked={isSameOllamaTemp}
                      onCheckedChange={handleToggleSameTemp}
                    />
                  </div>
                  <div
                    className={`flex items-center gap-2.5 transition-opacity ${
                      isSameOllamaTemp ? "" : "opacity-50 pointer-events-none select-none"
                    }`}
                    aria-disabled={!isSameOllamaTemp}
                  >
                    <span className="font-mono text-xs font-bold text-primary w-9 shrink-0">
                      {commonOllamaTemp.toFixed(2)}
                    </span>
                    <Slider
                      disabled={!isSameOllamaTemp}
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={[commonOllamaTemp]}
                      onValueChange={([val]) => handleCommonTempChange(val)}
                      className="flex-1"
                    />
                    <Input
                      disabled={!isSameOllamaTemp}
                      type="number"
                      min={0}
                      max={2.0}
                      step={0.05}
                      value={commonOllamaTemp}
                      onChange={(e) => handleCommonTempChange(parseFloat(e.target.value) || 0.0)}
                      className="w-14 h-7 text-[11px] font-mono p-1 text-center bg-background border-border/80"
                    />
                    <Button
                      disabled={!isSameOllamaTemp}
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleCommonTempChange(0.8)}
                      className="h-7 px-2 text-[10px] text-muted-foreground hover:text-foreground border border-border/40 shrink-0"
                      title={t("models.resetDefault")}
                    >
                      <RotateCcw className="w-3 h-3" />
                    </Button>
                  </div>
                </div>

                {/* repeat_penalty */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="toggle-same-repeat-top"
                      className="text-[11px] font-semibold text-foreground flex items-center gap-1.5 cursor-pointer"
                    >
                      <Repeat2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      <span>repeat_penalty</span>
                      <TooltipProvider delayDuration={120}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center text-muted-foreground hover:text-primary cursor-help"
                              aria-label={t("models.repeatPenaltyHelpTitle")}
                            >
                              <Info className="w-3 h-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent
                            side="top"
                            align="start"
                            className="w-72 p-2.5 bg-card text-foreground border border-border shadow-lg rounded-sm text-[11px] space-y-1 z-50"
                          >
                            <div className="font-serif font-bold border-b border-border pb-1">
                              {t("models.repeatPenaltyHelpTitle")}
                            </div>
                            <p className="text-muted-foreground">{t("models.repeatPenaltyHelpIntro")}</p>
                            <ul className="space-y-0.5 text-[10px] font-mono">
                              <li>&bull; {t("models.repeatPenaltyHelpLow")}</li>
                              <li>&bull; {t("models.repeatPenaltyHelpDefault")}</li>
                              <li>&bull; {t("models.repeatPenaltyHelpHigh")}</li>
                            </ul>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-muted-foreground">Todos</span>
                      <Switch
                        id="toggle-same-repeat-top"
                        checked={isSameOllamaRepeatPenalty}
                        onCheckedChange={handleToggleSameRepeatPenalty}
                      />
                    </div>
                  </div>
                  <div
                    className={`flex items-center gap-2.5 transition-opacity ${
                      isSameOllamaRepeatPenalty ? "" : "opacity-50 pointer-events-none select-none"
                    }`}
                    aria-disabled={!isSameOllamaRepeatPenalty}
                  >
                    <span className="font-mono text-xs font-bold text-primary w-9 shrink-0">
                      {commonOllamaRepeatPenalty.toFixed(2)}
                    </span>
                    <Slider
                      disabled={!isSameOllamaRepeatPenalty}
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={[commonOllamaRepeatPenalty]}
                      onValueChange={([val]) => handleCommonRepeatPenaltyChange(val)}
                      className="flex-1"
                    />
                    <Input
                      disabled={!isSameOllamaRepeatPenalty}
                      type="number"
                      min={0}
                      max={2.0}
                      step={0.05}
                      value={commonOllamaRepeatPenalty}
                      onChange={(e) => {
                        const parsed = parseFloat(e.target.value);
                        handleCommonRepeatPenaltyChange(Number.isFinite(parsed) ? parsed : 1.1);
                      }}
                      className="w-14 h-7 text-[11px] font-mono p-1 text-center bg-background border-border/80"
                    />
                    <Button
                      disabled={!isSameOllamaRepeatPenalty}
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleCommonRepeatPenaltyChange(1.1)}
                      className="h-7 px-2 text-[10px] text-muted-foreground hover:text-foreground border border-border/40 shrink-0"
                      title={t("models.resetDefaultRepeatPenalty")}
                    >
                      <RotateCcw className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
              </div>

              {/* Row 2: disable thinking & seed */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-border/30">
                {/* disable thinking */}
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <Label
                      htmlFor="toggle-disable-thinking-all"
                      className="text-[11px] font-semibold text-foreground flex items-center gap-1.5 cursor-pointer"
                    >
                      <Brain className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                      <span>{t("models.disableThinkingAll")}</span>
                      <TooltipProvider delayDuration={120}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center text-muted-foreground hover:text-primary cursor-help"
                              aria-label="¿Qué es thinking?"
                            >
                              <Info className="w-3 h-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent
                            side="top"
                            align="start"
                            className="w-72 p-2.5 bg-card text-foreground border border-border shadow-lg rounded-sm text-[11px] space-y-1 z-50"
                          >
                            <div className="font-serif font-bold border-b border-border pb-1">
                              ¿Qué es thinking (razonamiento)?
                            </div>
                            <p className="text-muted-foreground">
                              Algunos modelos de Ollama (ej. Qwen 3, DeepSeek-R1, GPT-OSS) pueden generar un bloque interno de razonamiento antes de responder.
                            </p>
                            <ul className="space-y-0.5 text-[10px] font-mono">
                              <li>&bull; <strong>Desactivado (off):</strong> Respuestas más rápidas, menor consumo de tokens y formato JSON más directo.</li>
                              <li>&bull; <strong>Activado (on / low / medium / high):</strong> Permite razonar antes de contestar, útil en tareas complejas a costa de mayor latencia.</li>
                            </ul>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </Label>
                    <p className="text-[10px] text-muted-foreground">
                      {t("models.disableThinkingAllDesc")}
                    </p>
                  </div>
                  <Switch
                    id="toggle-disable-thinking-all"
                    checked={disableThinkingAll}
                    onCheckedChange={handleToggleDisableThinkingAll}
                  />
                </div>

                {/* seed */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="ollama-opt-seed" className="text-[11px] font-semibold text-foreground">
                      {t("models.seedLabel")}
                    </Label>
                    <TooltipProvider delayDuration={120}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="inline-flex items-center justify-center text-muted-foreground hover:text-primary cursor-help"
                            aria-label={t("models.seedHelpAria")}
                          >
                            <Info className="w-3 h-3" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent
                          side="top"
                          align="start"
                          className="w-64 p-2.5 bg-card text-foreground border border-border shadow-lg rounded-sm text-[11px] z-50"
                        >
                          {t("models.seedHelpText")}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                    <span className="text-[10px] text-muted-foreground ml-auto">Vacío = aleatorio</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      id="ollama-opt-seed"
                      type="number"
                      step={1}
                      placeholder="Auto (aleatorio)"
                      value={ollamaOptions?.seed ?? ""}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        updateOllamaOption({ seed: raw === "" ? null : parseInt(raw, 10) });
                      }}
                      className="h-7 text-[11px] font-mono bg-background border-border/80"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => updateOllamaOption({ seed: 42 })}
                      className="h-7 px-2 text-[10px] font-mono shrink-0"
                    >
                      42
                    </Button>
                    {ollamaOptions?.seed != null && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => updateOllamaOption({ seed: null })}
                        className="h-7 px-2 text-[10px] text-muted-foreground hover:text-foreground border border-border/40 shrink-0"
                        title={t("models.seedClearTitle")}
                      >
                        <X className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* Collapsible Advanced Sampling Parameters */}
              <div className="pt-2 border-t border-border/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedOllamaOpts((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
                  >
                    {showAdvancedOllamaOpts ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                    <span>Parámetros avanzados (num_predict, top_k, top_p, stop)</span>
                  </button>
                  {showAdvancedOllamaOpts && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={suggestTopKTopPFromTemp}
                      className="h-6 px-2 text-[10px] gap-1"
                    >
                      <Sparkles className="w-3 h-3 text-primary" />
                      <span>Sugerir top_k / top_p (temp {commonOllamaTemp.toFixed(2)})</span>
                    </Button>
                  )}
                </div>

                {showAdvancedOllamaOpts && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3">
                    {/* num_predict */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-1">
                        <Label htmlFor="ollama-opt-num-predict" className="text-[11px] font-medium">
                          num_predict
                        </Label>
                        <TooltipProvider delayDuration={120}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button type="button" className="text-muted-foreground hover:text-primary cursor-help">
                                <Info className="w-3 h-3" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="w-60 p-2 bg-card border border-border shadow-lg text-[11px] z-50">
                              Número máximo de tokens a generar por respuesta. Usa <code>-1</code> para ilimitado o déjalo vacío para el valor por defecto de Ollama.
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                      <Input
                        id="ollama-opt-num-predict"
                        type="number"
                        step={1}
                        placeholder="Por defecto"
                        value={ollamaOptions?.num_predict ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          updateOllamaOption({ num_predict: raw === "" ? null : parseInt(raw, 10) });
                        }}
                        className="h-7 text-[11px] font-mono bg-background"
                      />
                    </div>

                    {/* top_k */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-1">
                        <Label htmlFor="ollama-opt-top-k" className="text-[11px] font-medium">
                          top_k
                        </Label>
                        <TooltipProvider delayDuration={120}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button type="button" className="text-muted-foreground hover:text-primary cursor-help">
                                <Info className="w-3 h-3" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="w-60 p-2 bg-card border border-border shadow-lg text-[11px] z-50">
                              Limita el muestreo a los <code>K</code> tokens más probables. Valores bajos reducen ruido; vacío usa el valor por defecto de Ollama (40).
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                      <Input
                        id="ollama-opt-top-k"
                        type="number"
                        min={1}
                        max={200}
                        step={1}
                        placeholder="Auto (según temp)"
                        value={ollamaOptions?.top_k ?? ""}
                        onChange={(e) => {
                          setAutoSyncTopKTopP(false);
                          const raw = e.target.value.trim();
                          updateOllamaOption({ top_k: raw === "" ? null : parseInt(raw, 10) });
                        }}
                        className="h-7 text-[11px] font-mono bg-background"
                      />
                    </div>

                    {/* top_p */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-1">
                        <Label htmlFor="ollama-opt-top-p" className="text-[11px] font-medium">
                          top_p
                        </Label>
                        <TooltipProvider delayDuration={120}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button type="button" className="text-muted-foreground hover:text-primary cursor-help">
                                <Info className="w-3 h-3" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="w-60 p-2 bg-card border border-border shadow-lg text-[11px] z-50">
                              Muestreo de núcleo (0–1): conserva los tokens cuya probabilidad acumulada alcanza <code>top_p</code>. Vacío usa el valor por defecto (0.90).
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                      <Input
                        id="ollama-opt-top-p"
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        placeholder="Auto (según temp)"
                        value={ollamaOptions?.top_p ?? ""}
                        onChange={(e) => {
                          setAutoSyncTopKTopP(false);
                          const raw = e.target.value.trim();
                          updateOllamaOption({ top_p: raw === "" ? null : parseFloat(raw) });
                        }}
                        className="h-7 text-[11px] font-mono bg-background"
                      />
                    </div>

                    {/* stop */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-1">
                        <Label htmlFor="ollama-opt-stop" className="text-[11px] font-medium">
                          stop
                        </Label>
                        <TooltipProvider delayDuration={120}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button type="button" className="text-muted-foreground hover:text-primary cursor-help">
                                <Info className="w-3 h-3" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="w-60 p-2 bg-card border border-border shadow-lg text-[11px] z-50">
                              Secuencias de parada separadas por coma. La generación se detendrá al encontrar cualquiera de ellas (ej: <code>###, &lt;/json&gt;</code>).
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                      <Input
                        id="ollama-opt-stop"
                        type="text"
                        placeholder="ej: ###, </think>"
                        value={stopSeqDraft}
                        onChange={(e) => handleStopSeqChange(e.target.value)}
                        className="h-7 text-[11px] font-mono bg-background"
                      />
                    </div>
                  </div>
                )}
              </div>
              </fieldset>
            </div>

            {/* Connection Profiles Bar (below 2. VRAM del Sistema, right-aligned) */}
            <div className="flex justify-end">
              {renderProfileControls("ollama", ollamaUrl, (profile) => {
                setLocalError(null);
                setActiveLocalProfile(profile);
                if (profile.is_shared) {
                  setOllamaUrl("");
                  const cap = profile.max_vram_gb ?? null;
                  if (cap !== null) {
                    const nextVram = systemVramGb !== null ? Math.min(systemVramGb, cap) : cap;
                    setSystemVramGb(nextVram);
                    const updatedKeys = {
                      ...apiKeys,
                      ollama_url: "",
                      ollama_profile_id: String(profile.id),
                      system_vram_gb: String(nextVram),
                    };
                    setApiKeys(updatedKeys);
                    updateUserConfig({ ollama_url: "", api_keys: updatedKeys }).catch(() => {});
                  } else {
                    const updatedKeys = { ...apiKeys, ollama_url: "", ollama_profile_id: String(profile.id) };
                    setApiKeys(updatedKeys);
                    updateUserConfig({ ollama_url: "", api_keys: updatedKeys }).catch(() => {});
                  }
                } else {
                  setOllamaUrl(profile.ollama_url);
                  const profVram = profile.vram_gb ?? systemVramGb;
                  if (profVram !== null && profVram > 0) setSystemVramGb(profVram);
                  const updatedKeys = {
                    ...apiKeys,
                    ollama_url: profile.ollama_url,
                    ollama_profile_id: String(profile.id),
                    ...(profVram ? { system_vram_gb: String(profVram) } : {}),
                  };
                  setApiKeys(updatedKeys);
                  updateUserConfig({ ollama_url: profile.ollama_url, api_keys: updatedKeys }).catch(() => {});
                }
                const profCfg = profile.config_json;
                if (profCfg && typeof profCfg === "object") {
                  if (typeof profCfg.disable_thinking_all === "boolean") {
                    handleToggleDisableThinkingAll(profCfg.disable_thinking_all);
                  }
                  if (typeof profCfg.apply_same_temp === "boolean") {
                    handleToggleSameTemp(profCfg.apply_same_temp);
                  }
                  if (typeof profCfg.temperature === "number" && Number.isFinite(profCfg.temperature)) {
                    setCommonOllamaTemp(profCfg.temperature);
                  }
                  if (typeof profCfg.apply_same_repeat_penalty === "boolean") {
                    handleToggleSameRepeatPenalty(profCfg.apply_same_repeat_penalty);
                  }
                  if (typeof profCfg.repeat_penalty === "number" && Number.isFinite(profCfg.repeat_penalty)) {
                    setCommonOllamaRepeatPenalty(profCfg.repeat_penalty);
                  }
                  if (typeof profCfg.auto_sync_top_k_top_p === "boolean") {
                    setAutoSyncTopKTopP(profCfg.auto_sync_top_k_top_p);
                  }
                  const restoredOpts: OllamaAdvancedOptions = {};
                  if (profCfg.seed != null) restoredOpts.seed = Number(profCfg.seed);
                  if (profCfg.num_predict != null) restoredOpts.num_predict = Number(profCfg.num_predict);
                  if (profCfg.top_k != null) restoredOpts.top_k = Number(profCfg.top_k);
                  if (profCfg.top_p != null) restoredOpts.top_p = Number(profCfg.top_p);
                  if (Array.isArray(profCfg.stop) && profCfg.stop.length > 0) {
                    restoredOpts.stop = profCfg.stop.map(String);
                    setStopSeqDraft(restoredOpts.stop.join(", "));
                  } else {
                    setStopSeqDraft("");
                  }
                  if (setOllamaOptions) setOllamaOptions(restoredOpts);
                }
                handleDiscoverLocal(profile);
              })}
            </div>

            {/* Local Error feedback */}
            {localError && (
              <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs space-y-1 flex items-start gap-3 animate-in fade-in">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-bold">{t("models.ollamaErrorTitle")}</span>
                  <p className="text-muted-foreground leading-relaxed">{localError}</p>
                </div>
              </div>
            )}

            {/* Local Success feedback */}
            {localSuccessMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2.5 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{localSuccessMsg}</span>
              </div>
            )}

            {/* Discovered Local Models Grid */}
            {localDiscoveredModels.length > 0 && (() => {
              const getModelFamily = (m: ModelCatalogItem): string => {
                let raw = "";
                if (m.family && m.family.trim()) {
                  raw = m.family.trim().toLowerCase();
                } else {
                  const match = (m.description || "").match(/Modelo local \(([^\s)]+)/i);
                  raw = match?.[1]?.toLowerCase() || "llm";
                }
                const knownPrefixes = [
                  "qwen",
                  "gemma",
                  "llama",
                  "mistral",
                  "mixtral",
                  "deepseek",
                  "phi",
                  "glm",
                  "lfm",
                  "granite",
                  "command",
                  "gpt-oss",
                  "internlm",
                  "yi",
                  "codellama",
                  "starcoder",
                  "olmo",
                  "falcon",
                  "vicuna",
                  "solar",
                ];
                for (const prefix of knownPrefixes) {
                  if (raw === prefix || raw.startsWith(prefix)) {
                    return prefix;
                  }
                }
                const stripped = raw
                  .replace(/(moelite|moe|lite|vl|omni|instruct|chat|coder|reasoning)+$/g, "")
                  .replace(/[._-]*\d+[a-z0-9._-]*$/g, "")
                  .trim();
                return stripped || raw || "llm";
              };
              const familyCounts = new Map<string, number>();
              localDiscoveredModels.forEach((m) => {
                const fam = getModelFamily(m);
                familyCounts.set(fam, (familyCounts.get(fam) || 0) + 1);
              });
              const familyOptions = Array.from(familyCounts.entries())
                .map(([family, count]) => ({ family, count }))
                .sort((a, b) => a.family.localeCompare(b.family));
              const filteredLocalModels =
                selectedOllamaFamilies.length === 0
                  ? localDiscoveredModels
                  : localDiscoveredModels.filter((m) => selectedOllamaFamilies.includes(getModelFamily(m)));
              const toggleFamily = (family: string) => {
                setSelectedOllamaFamilies((prev) =>
                  prev.includes(family)
                    ? prev.filter((f) => f !== family)
                    : [...prev, family]
                );
              };

              return (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-foreground">
                      {t("models.detectedLocalModels", { count: filteredLocalModels.length })}
                    </div>
                    <div className="text-[11px] font-normal text-muted-foreground">
                      {systemVramGb !== null
                        ? t("models.compatibleWithVram", { vram: systemVramGb, tokens: requiredContextTokens.toLocaleString() })
                        : "VRAM sin seleccionar"}
                    </div>
                  </div>

                  {familyOptions.length > 0 && (
                    <div className="flex flex-wrap items-center sm:justify-end gap-1.5" role="group" aria-label="Filtrar modelos Ollama por familia">
                      <button
                        type="button"
                        aria-pressed={selectedOllamaFamilies.length === 0}
                        onClick={() => setSelectedOllamaFamilies([])}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border text-[10px] font-medium transition-colors cursor-pointer ${
                          selectedOllamaFamilies.length === 0
                            ? "bg-primary text-primary-foreground border-primary hover:bg-primary/90"
                            : "bg-background text-muted-foreground border-border hover:bg-muted/60 hover:text-foreground"
                        }`}
                      >
                        <span>Todos</span>
                        <span
                          className={`font-mono tabular-nums ${
                            selectedOllamaFamilies.length === 0 ? "text-primary-foreground/80" : "text-muted-foreground/80"
                          }`}
                        >
                          {localDiscoveredModels.length}
                        </span>
                      </button>
                      {familyOptions.map(({ family, count }) => {
                        const active = selectedOllamaFamilies.includes(family);
                        return (
                          <button
                            key={family}
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleFamily(family)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border text-[10px] font-mono font-medium transition-colors cursor-pointer ${
                              active
                                ? "bg-primary text-primary-foreground border-primary hover:bg-primary/90"
                                : "bg-background text-muted-foreground border-border hover:bg-muted/60 hover:text-foreground"
                            }`}
                          >
                            <span>{family}</span>
                            <span
                              className={`tabular-nums ${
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
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredLocalModels.map((m) => {
                    const isAdded = selectedModelIds.includes(m.id);
                    const vramReq = computeModelVramRequirement(m, requiredContextTokens);
                    const fitsInVram = vramReq.fitsInVram;

                    return (
                      <div
                        key={m.id}
                        className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                          !fitsInVram
                            ? "opacity-65 bg-muted/10 border-destructive/30 hover:opacity-85"
                            : isAdded
                            ? "bg-emerald-500/10 border-emerald-500/40"
                            : "glass-panel-subtle hover:bg-muted/40 border-border/70"
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-sm text-foreground break-all">{m.name}</span>
                            <Badge variant="outline" className="text-[10px] font-mono text-emerald-400 border-emerald-500/30 bg-emerald-500/10">
                              Local
                            </Badge>
                          </div>

                          {/* VRAM Requirement Badge & Details */}
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {fitsInVram ? (
                              <Badge
                                variant="outline"
                                className="text-[10px] font-mono text-emerald-400 border-emerald-500/30 bg-emerald-500/15 gap-1"
                              >
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span>~{vramReq.totalVramGb} GB VRAM</span>
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-[10px] font-mono text-destructive border-destructive/40 bg-destructive/15 gap-1"
                              >
                                <AlertTriangle className="w-3 h-3 text-destructive" />
                                <span>~{vramReq.totalVramGb} GB ({t("models.exceedsSystemVram", { vram: systemVramGb ?? 0 })})</span>
                              </Badge>
                            )}

                            {m.parameter_size && (
                              <Badge variant="secondary" className="text-[10px] font-mono">
                                {m.parameter_size}
                              </Badge>
                            )}
                            {m.quantization_level && (
                              <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground">
                                {m.quantization_level}
                              </Badge>
                            )}
                          </div>

                          <p className="text-[11px] text-muted-foreground leading-relaxed">{m.description}</p>

                          {/* Memory breakdown details */}
                          <div className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-2 pt-0.5">
                            <span>{t("models.weightsLabel", { weights: vramReq.weightsGb })}</span>
                            <span>•</span>
                            <span>KV: {vramReq.kvCacheGb} GB ({requiredContextTokens} tok)</span>
                          </div>

                          {/* Ollama Thinking level selector */}
                          {m.thinking_values && m.thinking_values.length > 0 && (() => {
                            const currentThink = disableThinkingAll
                              ? false
                              : (isAdded ? modelThinking?.[m.id] : pendingThinking[m.id]) ??
                                pendingThinking[m.id] ??
                                m.thinking_default ??
                                false;
                            return (
                              <div className="pt-1.5 flex items-center flex-wrap gap-1.5" title={t("models.thinkingTooltip")}>
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-purple-600 dark:text-purple-400">
                                  <Brain className="w-3 h-3" />
                                  <span>{t("models.thinkingLabel")}:</span>
                                </span>
                                {m.thinking_values.map((val) => {
                                  const isSelected = String(currentThink) === String(val);
                                  const label = formatThinkingLabel(val);
                                  return (
                                    <button
                                      key={String(val)}
                                      type="button"
                                      aria-pressed={isSelected}
                                      onClick={() => handleModelThinkingChange(m.id, val)}
                                      className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold transition-colors cursor-pointer ${
                                        isSelected
                                          ? "bg-purple-600 text-white border-purple-600"
                                          : "bg-background text-muted-foreground border-border hover:border-purple-500/50 hover:text-foreground"
                                      }`}
                                    >
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40">
                          <span className="text-[10px] font-mono text-muted-foreground shrink-0">{t("models.freeCost")}</span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant={hasModelCustomConfig(m.id) ? "secondary" : "outline"}
                              onClick={() => openModelConfigModal(m)}
                              className={`h-7 px-2 text-[11px] gap-1 rounded-lg ${
                                hasModelCustomConfig(m.id)
                                  ? "border-primary/40 text-primary bg-primary/10 hover:bg-primary/15"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                              title="Configuración individual del modelo"
                            >
                              <Settings2 className="w-3 h-3" />
                              <span className="hidden sm:inline">Config.</span>
                            </Button>
                            {isAdded ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => removeModelFromExperiment(m.id)}
                                className="h-7 px-2.5 text-[11px] text-destructive hover:bg-destructive/10 border-destructive/30 rounded-lg"
                              >
                                {t("models.removeButton")}
                              </Button>
                            ) : !fitsInVram ? (
                              <Button
                                type="button"
                                size="sm"
                                disabled={true}
                                variant="outline"
                                className="h-7 px-2.5 text-[11px] font-semibold text-destructive/80 border-destructive/30 opacity-70 cursor-not-allowed gap-1.5"
                                title={t("models.doesNotFitVramTooltip", { req: vramReq.totalVramGb, tokens: requiredContextTokens, avail: systemVramGb ?? 0 })}
                              >
                                <AlertTriangle className="w-3 h-3 text-destructive" />
                                <span>{t("models.doesNotFitVram")}</span>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => addModelToExperiment(m)}
                                className="h-7 px-2.5 text-[11px] font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg gap-1 shadow-sm"
                              >
                                <Plus className="w-3 h-3" />
                                <span>{t("models.addToExperiment")}</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })()}
          </div>
        )}

        {/* TAB 2: CLOUD API MODELS DISCOVERY */}
        {activeAddTab === "cloud" && (
          <div className="space-y-4">
            {/* Provider Selector Buttons */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground">
                {t("models.selectCloudProvider")}
              </Label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: "openai", name: "OpenAI", desc: "GPT-4o, Mini, o1" },
                  { id: "gemini", name: "Google Gemini", desc: "Flash, Pro 1.5/2.5" },
                  { id: "anthropic", name: "Anthropic Claude", desc: "Sonnet, Haiku" },
                  { id: "openai_compatible", name: "OpenAI-compatible", desc: "NVIDIA NIM, OpenRouter, vLLM..." },
                ].map((prov) => {
                  const isSelected = selectedCloudProvider === prov.id;
                  const matchingCount = connectionProfiles.filter(
                    (p) => p.provider.toLowerCase() === prov.id
                  ).length;
                  return (
                    <button
                      key={prov.id}
                      type="button"
                      onClick={() => handleSelectCloudProvider(prov.id as any)}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer space-y-1 ${
                        isSelected
                          ? "bg-primary/10 border-primary shadow-sm ring-1 ring-primary/40"
                          : "bg-muted/20 border-border/70 hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-xs text-foreground">{prov.name}</span>
                        {matchingCount > 0 ? (
                          <span
                            title={`${matchingCount} perfil(es) de conexión asociado(s)`}
                            className="inline-flex items-center text-primary shrink-0"
                          >
                            <Plug className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <PlugOffIcon
                            className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0"
                            title="Sin perfiles de conexión asociados"
                          />
                        )}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{prov.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* API Key Input Card */}
            <div className="p-4 rounded-xl bg-muted/20 border border-border/60 space-y-3">
              <div className="space-y-1">
                <Label htmlFor="cloud-key-input" className="text-xs font-semibold text-foreground flex items-center gap-2">
                  <Key className="w-3.5 h-3.5 text-primary" />
                  <span>{t("models.apiKeyFor", { provider: selectedCloudProvider.toUpperCase() })}</span>
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {t("models.apiKeyVerifyDesc", { provider: selectedCloudProvider.toUpperCase() })}
                </p>
              </div>

              {selectedCloudProvider === "openai_compatible" && !activeCloudProfiles[selectedCloudProvider]?.is_shared && (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="compat-base-url-input" className="text-xs font-semibold text-foreground">
                      Base URL
                    </Label>
                    <Input
                      id="compat-base-url-input"
                      value={compatBaseUrl}
                      onChange={(e) => setCompatBaseUrl(e.target.value)}
                      placeholder="https://integrate.api.nvidia.com/v1"
                      className="font-mono text-xs bg-background/80 h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="compat-extra-body-input" className="text-xs font-semibold text-foreground">
                      Parámetros extra body (JSON, opcional)
                    </Label>
                    <textarea
                      id="compat-extra-body-input"
                      rows={2}
                      value={compatExtraBody}
                      onChange={(e) => setCompatExtraBody(e.target.value)}
                      placeholder='{"chat_template_kwargs": {"enable_thinking": false}}'
                      className="flex w-full rounded-md border border-input bg-background/80 px-3 py-1.5 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center gap-2.5">
                {activeCloudProfiles[selectedCloudProvider]?.is_shared ? (
                  <div className="w-full h-9 px-3 rounded-md border border-primary/30 bg-primary/10 flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 text-foreground font-medium truncate">
                      <Lock className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="truncate">
                        Perfil compartido: <strong>{activeCloudProfiles[selectedCloudProvider]?.name}</strong> (@
                        {activeCloudProfiles[selectedCloudProvider]?.owner_username}) · API-Key oculta
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCloudProfiles((prev) => ({ ...prev, [selectedCloudProvider]: null }));
                        const updatedKeys = { ...apiKeys, [`${selectedCloudProvider}_profile_id`]: "" };
                        setApiKeys(updatedKeys);
                        updateUserConfig({ api_keys: updatedKeys }).catch(() => {});
                      }}
                      title="Desconectar perfil compartido"
                      className="p-1 rounded hover:bg-primary/20 text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="relative w-full">
                    <Input
                      id="cloud-key-input"
                      type={showKeyText ? "text" : "password"}
                      value={currentKeyInput}
                      onChange={(e) => {
                        setCurrentKeyInput(e.target.value);
                      }}
                      placeholder={
                        selectedCloudProvider === "openai"
                          ? "sk-proj-..."
                          : selectedCloudProvider === "gemini"
                          ? "AIzaSy..."
                          : selectedCloudProvider === "anthropic"
                          ? "sk-ant-..."
                          : "nvapi-... / sk-... (opcional para servidores locales)"
                      }
                      className="font-mono text-xs bg-background/80 h-9 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKeyText(!showKeyText)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      title={showKeyText ? t("models.hideKey") : t("models.showKey")}
                    >
                      {showKeyText ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}

                <Button
                  type="button"
                  onClick={() => handleDiscoverRemote()}
                  disabled={discoveringRemote}
                  className="w-full sm:w-auto h-9 px-4 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl gap-2 shrink-0 cursor-pointer shadow-md shadow-primary/20"
                >
                  {discoveringRemote ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{t("models.validatingKey")}</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>{t("models.verifyAndList")}</span>
                    </>
                  )}
                </Button>
              </div>

              <div className="flex justify-end">
                {renderProfileControls(selectedCloudProvider, currentKeyInput, (profile) => {
                  setRemoteError(null);
                  setActiveCloudProfiles((prev) => ({ ...prev, [selectedCloudProvider]: profile }));
                  if (profile.is_shared) {
                    setCurrentKeyInput("");
                    const updatedKeys = {
                      ...apiKeys,
                      [selectedCloudProvider]: "",
                      [`${selectedCloudProvider}_profile_id`]: String(profile.id),
                    };
                    setApiKeys(updatedKeys);
                    updateUserConfig({ api_keys: updatedKeys }).catch(() => {});
                  } else {
                    setCurrentKeyInput(profile.api_key);
                    if (selectedCloudProvider === "openai_compatible") {
                      setCompatBaseUrl(profile.ollama_url || "");
                      setCompatExtraBody(
                        profile.config_json?.extra_body
                          ? JSON.stringify(profile.config_json.extra_body, null, 2)
                          : ""
                      );
                    }
                    const updatedKeys = {
                      ...apiKeys,
                      [selectedCloudProvider]: profile.api_key,
                      [`${selectedCloudProvider}_profile_id`]: String(profile.id),
                    };
                    setApiKeys(updatedKeys);
                    updateUserConfig({ api_keys: updatedKeys }).catch(() => {});
                  }
                  handleDiscoverRemote(profile);
                })}
              </div>
            </div>

            {/* Remote Error feedback */}
            {remoteError && (
              <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs space-y-1 flex items-start gap-3 animate-in fade-in">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-bold">{t("models.authErrorWith", { provider: selectedCloudProvider.toUpperCase() })}</span>
                  <p className="text-muted-foreground leading-relaxed">{remoteError}</p>
                </div>
              </div>
            )}

            {/* Remote Success feedback */}
            {remoteSuccessMsg && (
              <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-300 text-xs flex items-center gap-2.5 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-sky-400" />
                <span>{remoteSuccessMsg}</span>
              </div>
            )}

            {/* Discovered Remote Models Grid */}
            {remoteDiscoveredModels.length > 0 && (() => {
              const categoryDefs = [
                { id: "all", label: "Todos" },
                { id: "texto", label: "Texto" },
                { id: "programacion", label: "Programación" },
                { id: "omnimodales", label: "Omnimodales" },
                { id: "imagenes", label: "Imágenes" },
              ];
              const getCategoryBadge = (cat?: string) => {
                const c = (cat || "texto").toLowerCase();
                if (c === "programacion") {
                  return (
                    <Badge variant="outline" className="text-[10px] font-mono bg-indigo-500/10 text-indigo-400 border-indigo-500/30">
                      Programación
                    </Badge>
                  );
                }
                if (c === "omnimodales") {
                  return (
                    <Badge variant="outline" className="text-[10px] font-mono bg-amber-500/10 text-amber-500 border-amber-500/30">
                      Omnimodal
                    </Badge>
                  );
                }
                if (c === "imagenes") {
                  return (
                    <Badge variant="outline" className="text-[10px] font-mono bg-pink-500/10 text-pink-400 border-pink-500/30">
                      Imágenes
                    </Badge>
                  );
                }
                return (
                  <Badge variant="outline" className="text-[10px] font-mono bg-emerald-500/10 text-emerald-500 border-emerald-500/30">
                    Texto
                  </Badge>
                );
              };

              const visibleRemoteModels =
                remoteCategoryFilter === "all"
                  ? remoteDiscoveredModels
                  : remoteDiscoveredModels.filter((m) => (m.category || "texto") === remoteCategoryFilter);

              return (
              <div className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-xs font-bold text-foreground flex items-center gap-2">
                    <span>{t("models.availableAccountModels", { count: visibleRemoteModels.length })}</span>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    {categoryDefs.map((cat) => {
                      const count =
                        cat.id === "all"
                          ? remoteDiscoveredModels.length
                          : remoteDiscoveredModels.filter((m) => (m.category || "texto") === cat.id).length;
                      if (cat.id !== "all" && count === 0) return null;
                      const active = remoteCategoryFilter === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setRemoteCategoryFilter(cat.id)}
                          className={`px-2 py-1 rounded-sm text-[11px] font-medium border transition-colors cursor-pointer ${
                            active
                              ? "bg-primary text-primary-foreground border-primary font-semibold"
                              : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          {cat.label} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {visibleRemoteModels.map((m) => {
                    const isAdded = selectedModelIds.includes(m.id);
                    return (
                      <div
                        key={m.id}
                        className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                          isAdded
                            ? "bg-primary/10 border-primary/40"
                            : "glass-panel-subtle hover:bg-muted/40 border-border/70"
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-sm text-foreground break-all">{m.name}</span>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              {getProviderBadge(m.provider, m.is_local)}
                              {getCategoryBadge(m.category)}
                            </div>
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-relaxed line-clamp-2">
                            {m.description}
                          </p>
                          {(m.rpm_limit || m.tpm_limit) && (
                            <div className="flex items-center gap-2 text-[10px] font-mono text-muted-foreground pt-0.5">
                              {m.rpm_limit ? <span>RPM: {m.rpm_limit.toLocaleString()}</span> : null}
                              {m.tpm_limit ? <span>TPM: {m.tpm_limit.toLocaleString()}</span> : null}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-border/40 text-[10px] font-mono text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            {m.billing_tier === "free" ? (
                              <>
                                <span className="line-through opacity-60">${(m.cost_per_million_input ?? 0).toFixed(2)} / M</span>
                                <Badge variant="outline" className="text-[9px] py-0 px-1 bg-emerald-500/10 text-emerald-500 border-emerald-500/30">
                                  Free Tier
                                </Badge>
                              </>
                            ) : m.provider === "openai_compatible" && (m.cost_per_million_input ?? 0) === 0 ? (
                              <span>Precio según proveedor</span>
                            ) : (
                              <span>${(m.cost_per_million_input ?? 0).toFixed(2)} / M tokens</span>
                            )}
                          </span>
                          {isAdded ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => removeModelFromExperiment(m.id)}
                              className="h-7 px-2.5 text-[11px] text-destructive hover:bg-destructive/10 border-destructive/30 rounded-lg"
                            >
                              {t("models.removeButton")}
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => addModelToExperiment(m)}
                              className="h-7 px-2.5 text-[11px] font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg gap-1 shadow-sm"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{t("models.addToExperiment")}</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })()}
          </div>
        )}

        {/* TAB 3: SIMULATED TEST MODELS */}
        {activeAddTab === "simulated" && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-muted/20 border border-border/60 space-y-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <h5 className="font-bold text-xs text-foreground">
                  {t("models.simModelsTitle")}
                </h5>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {t("models.simModelsDesc")}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {simulatedModels.map((m) => {
                const isAdded = selectedModelIds.includes(m.id);
                return (
                  <div
                    key={m.id}
                    className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                      isAdded
                        ? "bg-emerald-500/10 border-emerald-500/40"
                        : "glass-panel-subtle hover:bg-muted/40 border-border/70"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-foreground break-all">{m.name}</span>
                        {getProviderBadge(m.provider, m.is_local)}
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">{m.description}</p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-border/40">
                      <span className="text-[10px] font-mono text-muted-foreground">{t("models.freeCost")}</span>
                      {isAdded ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => removeModelFromExperiment(m.id)}
                          className="h-7 px-2.5 text-[11px] text-destructive hover:bg-destructive/10 border-destructive/30 rounded-lg"
                        >
                          {t("models.removeButton")}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => addModelToExperiment(m)}
                          className="h-7 px-2.5 text-[11px] font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg gap-1 shadow-sm"
                        >
                          <Plus className="w-3 h-3" />
                          <span>{t("models.addToExperiment")}</span>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {/* Save Connection Profile Dialog */}
      {/* SECTION 1: Active Models in this Experiment */}
      <Card className="neo-panel border-border shadow-spatial p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <h4 className="text-sm font-bold text-foreground font-display">
              {t("models.activeModelsTitle")}
            </h4>
          </div>
          <Badge
            variant={selectedModelIds.length > 0 ? "default" : "outline"}
            className={`text-xs font-mono px-2.5 py-0.5 ${
              selectedModelIds.length > 0
                ? "bg-primary text-primary-foreground font-bold shadow-sm"
                : "text-muted-foreground border-border/80"
            }`}
          >
            {selectedModelIds.length === 1
              ? t("models.activeModelsCountSingular")
              : t("models.activeModelsCountPlural", { count: selectedModelIds.length })}
          </Badge>
        </div>

        {/* Global Ollama Temperature Controls */}
        {(() => {
          const selectedOllamaModelCount = selectedModelIds.filter((id) => getModelDetails(id).provider === "ollama").length;
          if (selectedOllamaModelCount === 0) return null;

          return (
            <div className="p-4 rounded-xl border border-primary/20 bg-primary/5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Thermometer className="w-4 h-4 text-amber-500" />
                    <span className="text-xs font-bold text-foreground">
                      {t("models.ollamaTempConfigTitle")}
                    </span>
                    <TooltipProvider delayDuration={120}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="inline-flex items-center justify-center text-muted-foreground hover:text-primary transition-colors cursor-help focus:outline-none"
                            aria-label="Significado del valor de temperatura"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent
                          side="top"
                          align="start"
                          collisionPadding={12}
                          className="w-72 sm:w-80 max-w-[calc(100vw-24px)] p-3 bg-card text-foreground border border-border shadow-lg rounded-sm space-y-1.5 text-left font-sans normal-case whitespace-normal z-50"
                        >
                          <div className="text-xs font-serif font-bold text-foreground border-b border-border pb-1">
                            ¿Qué es la temperatura?
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-relaxed">
                            Controla el grado de aleatoriedad en la generación de respuestas del modelo:
                          </p>
                          <ul className="space-y-1 text-[10px] font-mono text-foreground/90">
                            <li>&bull; <strong>0.0 – 0.2:</strong> Respuestas deterministas, reproducibles y precisas (recomendado para evaluación y formato JSON estricto).</li>
                            <li>&bull; <strong>0.4 – 0.8:</strong> Equilibrio entre consistencia y variedad (0.8 es el valor por defecto en Ollama).</li>
                            <li>&bull; <strong>&gt; 1.0:</strong> Mayor creatividad y aleatoriedad, con más riesgo de variaciones o errores de formato.</li>
                          </ul>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                    <Badge variant="outline" className="text-[10px] font-mono border-primary/30 text-primary">
                      {selectedOllamaModelCount} {selectedOllamaModelCount === 1 ? "modelo Ollama" : "modelos Ollama"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("models.ollamaTempConfigDesc")}
                  </p>
                </div>

                <div className="flex items-center gap-2 bg-background/80 px-3 py-1.5 rounded-lg border border-border/60 shrink-0">
                  <Switch
                    id="toggle-same-temp"
                    checked={isSameOllamaTemp}
                    onCheckedChange={handleToggleSameTemp}
                  />
                  <Label htmlFor="toggle-same-temp" className="text-xs font-medium cursor-pointer">
                    {t("models.applySameTempToAll")}
                  </Label>
                </div>
              </div>

              {isSameOllamaTemp && (
                <div className="pt-2 border-t border-border/40 flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="flex items-center gap-2 min-w-0 sm:min-w-[220px]">
                    <span className="text-xs font-semibold text-foreground">
                      {t("models.globalTempLabel")}:
                    </span>
                    <span className="font-mono text-sm font-bold text-primary">
                      {commonOllamaTemp.toFixed(2)}
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 ${
                        commonOllamaTemp === 0.8
                          ? "bg-muted text-muted-foreground"
                          : "bg-amber-500/10 text-amber-500 border-amber-500/30 font-bold"
                      }`}
                    >
                      {commonOllamaTemp === 0.8
                        ? t("models.defaultTempBadge")
                        : t("models.customTempBadge")}
                    </Badge>
                  </div>

                  <div className="flex-1 flex items-center gap-3">
                    <Slider
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={[commonOllamaTemp]}
                      onValueChange={([val]) => handleCommonTempChange(val)}
                      className="flex-1"
                    />
                    <Input
                      type="number"
                      min={0}
                      max={2.0}
                      step={0.05}
                      value={commonOllamaTemp}
                      onChange={(e) => handleCommonTempChange(parseFloat(e.target.value) || 0.0)}
                      className="w-16 h-7 text-xs font-mono p-1 text-center bg-background border-border/80"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleCommonTempChange(0.8)}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 border border-border/40"
                      title={t("models.resetDefault")}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t("models.resetDefault")}</span>
                    </Button>
                  </div>
                </div>
              )}

              {/* Global Ollama repeat_penalty Controls */}
              <div className="pt-3 border-t border-primary/15 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Repeat2 className="w-4 h-4 text-blue-500" />
                      <span className="text-xs font-bold text-foreground">
                        {t("models.ollamaRepeatPenaltyTitle")}
                      </span>
                      <TooltipProvider delayDuration={120}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center text-muted-foreground hover:text-primary transition-colors cursor-help focus:outline-none"
                              aria-label={t("models.repeatPenaltyHelpTitle")}
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent
                            side="top"
                            align="start"
                            collisionPadding={12}
                            className="w-72 sm:w-80 max-w-[calc(100vw-24px)] p-3 bg-card text-foreground border border-border shadow-lg rounded-sm space-y-1.5 text-left font-sans normal-case whitespace-normal z-50"
                          >
                            <div className="text-xs font-serif font-bold text-foreground border-b border-border pb-1">
                              {t("models.repeatPenaltyHelpTitle")}
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-relaxed">
                              {t("models.repeatPenaltyHelpIntro")}
                            </p>
                            <ul className="space-y-1 text-[10px] font-mono text-foreground/90">
                              <li>&bull; {t("models.repeatPenaltyHelpLow")}</li>
                              <li>&bull; {t("models.repeatPenaltyHelpDefault")}</li>
                              <li>&bull; {t("models.repeatPenaltyHelpHigh")}</li>
                            </ul>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {t("models.ollamaRepeatPenaltyDesc")}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 bg-background/80 px-3 py-1.5 rounded-lg border border-border/60 shrink-0">
                    <Switch
                      id="toggle-same-repeat-penalty"
                      checked={isSameOllamaRepeatPenalty}
                      onCheckedChange={handleToggleSameRepeatPenalty}
                    />
                    <Label htmlFor="toggle-same-repeat-penalty" className="text-xs font-medium cursor-pointer">
                      {t("models.applySameRepeatPenaltyToAll")}
                    </Label>
                  </div>
                </div>

                {isSameOllamaRepeatPenalty && (
                  <div className="pt-2 border-t border-border/40 flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="flex items-center gap-2 min-w-0 sm:min-w-[220px]">
                      <span className="text-xs font-semibold text-foreground">
                        {t("models.globalRepeatPenaltyLabel")}:
                      </span>
                      <span className="font-mono text-sm font-bold text-primary">
                        {commonOllamaRepeatPenalty.toFixed(2)}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[9px] px-1.5 py-0 ${
                          commonOllamaRepeatPenalty === 1.1
                            ? "bg-muted text-muted-foreground"
                            : "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30 font-bold"
                        }`}
                      >
                        {commonOllamaRepeatPenalty === 1.1
                          ? t("models.defaultRepeatPenaltyBadge")
                          : t("models.customTempBadge")}
                      </Badge>
                    </div>

                    <div className="flex-1 flex items-center gap-3">
                      <Slider
                        min={0.5}
                        max={2.0}
                        step={0.05}
                        value={[commonOllamaRepeatPenalty]}
                        onValueChange={([val]) => handleCommonRepeatPenaltyChange(val)}
                        className="flex-1"
                      />
                      <Input
                        type="number"
                        min={0}
                        max={2.0}
                        step={0.05}
                        value={commonOllamaRepeatPenalty}
                        onChange={(e) => {
                          const parsed = parseFloat(e.target.value);
                          handleCommonRepeatPenaltyChange(Number.isFinite(parsed) ? parsed : 1.1);
                        }}
                        className="w-16 h-7 text-xs font-mono p-1 text-center bg-background border-border/80"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCommonRepeatPenaltyChange(1.1)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 border border-border/40"
                        title={t("models.resetDefaultRepeatPenalty")}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t("models.resetDefaultRepeatPenalty")}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {selectedModelIds.length === 0 ? (
          <div className="py-8 px-4 text-center border border-dashed border-border/70 rounded-2xl bg-muted/10 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
              <Cpu className="w-6 h-6 animate-pulse" />
            </div>
            <div className="space-y-1">
              <h5 className="text-sm font-bold text-foreground">
                {t("models.noModelsTitle")}
              </h5>
              <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">
                {t("models.noModelsDesc")}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {selectedModelIds.map((id, index) => {
              const details = getModelDetails(id);
              const isLocal = details.is_local || details.provider === "ollama";
              const vramReq = isLocal ? computeModelVramRequirement(details, requiredContextTokens) : null;
              const exceedsVram = Boolean(vramReq && !vramReq.fitsInVram);

              return (
                <div
                  key={id}
                  className={`p-3.5 rounded-xl border shadow-sm transition-all flex flex-col justify-between gap-3 group relative ${
                    exceedsVram
                      ? "border-destructive/50 bg-destructive/10"
                      : "border-primary/30 bg-primary/5 hover:bg-primary/10"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="w-5 h-5 rounded-full bg-primary/20 text-primary flex items-center justify-center text-[10px] font-bold font-mono">
                        {index + 1}
                      </span>
                      {getProviderBadge(details.provider, details.is_local)}
                      {vramReq && (
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-mono ${
                            vramReq.fitsInVram
                              ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                              : "bg-destructive/20 text-destructive border-destructive/40 font-bold"
                          }`}
                        >
                          ~{vramReq.totalVramGb} GB VRAM
                        </Badge>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => removeModelFromExperiment(id)}
                        className="w-7 h-7 ml-auto text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
                        title={t("models.removeModelTooltip")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>

                    <div className="font-bold text-sm text-foreground tracking-tight break-all">
                      {details.name}
                    </div>

                    {exceedsVram && vramReq && (
                      <div className="flex items-start gap-1.5 p-2 rounded-lg bg-destructive/20 border border-destructive/30 text-[11px] text-destructive font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          {t("models.exceedsVramWarning", { req: vramReq.totalVramGb, avail: systemVramGb ?? 0 })}
                        </span>
                      </div>
                    )}

                    <p className="text-[11px] text-muted-foreground leading-relaxed line-clamp-2">
                      {details.description}
                    </p>
                  </div>

                  {details.provider === "ollama" && (
                    <div className="pt-2 pb-1 border-t border-border/40 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-foreground flex items-center gap-1.5 text-[11px]">
                          <Thermometer className="w-3.5 h-3.5 text-amber-500" />
                          <span>{t("models.modelTempLabel")}</span>
                        </span>
                        {isSameOllamaTemp ? (
                          <Badge variant="outline" className="text-[10px] bg-muted/40 font-mono text-muted-foreground">
                            {t("models.syncedTemp", { temp: ((modelTemperatures && modelTemperatures[id]) ?? commonOllamaTemp).toFixed(2) })}
                          </Badge>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-mono ${
                                ((modelTemperatures && modelTemperatures[id]) ?? 0.8) === 0.8
                                  ? "bg-muted/40 text-muted-foreground"
                                  : "bg-amber-500/10 text-amber-500 border-amber-500/30"
                              }`}
                            >
                              {((modelTemperatures && modelTemperatures[id]) ?? 0.8) === 0.8
                                ? t("models.defaultTempBadge")
                                : t("models.customTempBadge")}
                            </Badge>
                            <span className="font-mono font-bold text-xs text-foreground">
                              {((modelTemperatures && modelTemperatures[id]) ?? 0.8).toFixed(2)}
                            </span>
                          </div>
                        )}
                      </div>

                      {!isSameOllamaTemp && (
                        <div className="flex items-center gap-2 pt-1">
                          <Slider
                            min={0}
                            max={1.5}
                            step={0.05}
                            value={[((modelTemperatures && modelTemperatures[id]) ?? 0.8)]}
                            onValueChange={([val]) => handleModelTempChange(id, val)}
                            className="flex-1"
                          />
                          <Input
                            type="number"
                            min={0}
                            max={2.0}
                            step={0.05}
                            value={((modelTemperatures && modelTemperatures[id]) ?? 0.8)}
                            onChange={(e) => handleModelTempChange(id, parseFloat(e.target.value) || 0.0)}
                            className="w-14 h-6 text-[11px] font-mono p-1 text-center bg-background border-border/80"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleModelTempChange(id, 0.8)}
                            className="w-6 h-6 text-muted-foreground hover:text-foreground border border-border/40 rounded shrink-0"
                            title={t("models.resetDefault")}
                          >
                            <RotateCcw className="w-3 h-3" />
                          </Button>
                        </div>
                      )}

                      {/* Individual Ollama repeat_penalty */}
                      <div className="pt-2 mt-1.5 border-t border-border/30 space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-foreground flex items-center gap-1.5 text-[11px]">
                            <Repeat2 className="w-3.5 h-3.5 text-blue-500" />
                            <span>{t("models.modelRepeatPenaltyLabel")}</span>
                            <TooltipProvider delayDuration={120}>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    className="inline-flex items-center justify-center text-muted-foreground hover:text-primary transition-colors cursor-help focus:outline-none"
                                    aria-label={t("models.repeatPenaltyHelpTitle")}
                                  >
                                    <Info className="w-3 h-3" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent
                                  side="top"
                                  align="start"
                                  collisionPadding={12}
                                  className="w-72 max-w-[calc(100vw-24px)] p-2.5 bg-card text-foreground border border-border shadow-lg rounded-sm space-y-1 text-left font-sans normal-case whitespace-normal z-50"
                                >
                                  <div className="text-[11px] font-serif font-bold text-foreground border-b border-border pb-1">
                                    {t("models.repeatPenaltyHelpTitle")}
                                  </div>
                                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                                    {t("models.repeatPenaltyHelpIntro")}
                                  </p>
                                  <ul className="space-y-0.5 text-[10px] font-mono text-foreground/90">
                                    <li>&bull; {t("models.repeatPenaltyHelpLow")}</li>
                                    <li>&bull; {t("models.repeatPenaltyHelpDefault")}</li>
                                    <li>&bull; {t("models.repeatPenaltyHelpHigh")}</li>
                                  </ul>
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </span>
                          {isSameOllamaRepeatPenalty ? (
                            <Badge variant="outline" className="text-[10px] bg-muted/40 font-mono text-muted-foreground">
                              {t("models.syncedRepeatPenalty", {
                                val: ((modelRepeatPenalties && modelRepeatPenalties[id]) ?? commonOllamaRepeatPenalty).toFixed(2),
                              })}
                            </Badge>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={`text-[10px] font-mono ${
                                  ((modelRepeatPenalties && modelRepeatPenalties[id]) ?? 1.1) === 1.1
                                    ? "bg-muted/40 text-muted-foreground"
                                    : "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30"
                                }`}
                              >
                                {((modelRepeatPenalties && modelRepeatPenalties[id]) ?? 1.1) === 1.1
                                  ? t("models.defaultRepeatPenaltyBadge")
                                  : t("models.customTempBadge")}
                              </Badge>
                              <span className="font-mono font-bold text-xs text-foreground">
                                {((modelRepeatPenalties && modelRepeatPenalties[id]) ?? 1.1).toFixed(2)}
                              </span>
                            </div>
                          )}
                        </div>

                        {!isSameOllamaRepeatPenalty && (
                          <div className="flex items-center gap-2 pt-1">
                            <Slider
                              min={0.5}
                              max={2.0}
                              step={0.05}
                              value={[((modelRepeatPenalties && modelRepeatPenalties[id]) ?? 1.1)]}
                              onValueChange={([val]) => handleModelRepeatPenaltyChange(id, val)}
                              className="flex-1"
                            />
                            <Input
                              type="number"
                              min={0}
                              max={2.0}
                              step={0.05}
                              value={((modelRepeatPenalties && modelRepeatPenalties[id]) ?? 1.1)}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                handleModelRepeatPenaltyChange(id, Number.isFinite(parsed) ? parsed : 1.1);
                              }}
                              className="w-14 h-6 text-[11px] font-mono p-1 text-center bg-background border-border/80"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleModelRepeatPenaltyChange(id, 1.1)}
                              className="w-6 h-6 text-muted-foreground hover:text-foreground border border-border/40 rounded shrink-0"
                              title={t("models.resetDefaultRepeatPenalty")}
                            >
                              <RotateCcw className="w-3 h-3" />
                            </Button>
                          </div>
                        )}
                      </div>

                      {/* Individual Ollama thinking level selector */}
                      {details.thinking_values && details.thinking_values.length > 0 && (() => {
                        const currentThink = disableThinkingAll
                          ? false
                          : modelThinking?.[id] ??
                            pendingThinking[id] ??
                            details.thinking_default ??
                            false;
                        return (
                          <div className="pt-2 mt-1.5 border-t border-border/30 flex items-center justify-between flex-wrap gap-1.5" title={t("models.thinkingTooltip")}>
                            <span className="font-semibold text-foreground flex items-center gap-1.5 text-[11px]">
                              <Brain className="w-3.5 h-3.5 text-purple-500" />
                              <span>{t("models.thinkingLabel")}:</span>
                            </span>
                            <div className="flex items-center flex-wrap gap-1">
                              {details.thinking_values.map((val) => {
                                const isSelected = String(currentThink) === String(val);
                                const label = formatThinkingLabel(val);
                                return (
                                  <button
                                    key={String(val)}
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => handleModelThinkingChange(id, val)}
                                    className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold transition-colors cursor-pointer ${
                                      isSelected
                                        ? "bg-purple-600 text-white border-purple-600"
                                        : "bg-background text-muted-foreground border-border hover:border-purple-500/50 hover:text-foreground"
                                    }`}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-border/40 text-[10px] font-mono text-muted-foreground">
                    <span>
                      {isLocal && vramReq
                        ? t("models.kvTokens", { kv: vramReq.kvCacheGb, tokens: requiredContextTokens })
                        : t("models.windowTokens", { tokens: Math.round(details.context_window / 1024) })}
                    </span>
                    <span>
                      {details.is_local
                        ? t("models.costLocal")
                        : t("models.costPerMillionIn", { cost: (details.cost_per_million_input ?? 0).toFixed(2) })}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* SECTION 3: Experiment Configuration */}
      <Card className="neo-panel border-border shadow-spatial p-5 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h4 className="text-sm font-bold text-foreground font-display flex items-center gap-2">
              <Cpu className="w-4 h-4 text-primary" />
              <span>Configuración del Experimento</span>
            </h4>
            <p className="text-xs text-muted-foreground">
              Define cuántas filas evaluar, el nivel de concurrencia y la política de reintentos ante fallos de conexión con los LLM.
            </p>
          </div>
        </div>

        <div className="pt-3 border-t border-border/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 w-full sm:w-auto">
            <Label className="text-xs font-semibold text-muted-foreground whitespace-nowrap">
              {t("models.sampleSizeLabel")}
            </Label>
            <div className="flex items-center gap-1.5 flex-wrap">
              <Button
                size="sm"
                type="button"
                variant={sampleSize === maxSamples ? "default" : "secondary"}
                onClick={() => setSampleSize(maxSamples)}
                className={`h-8 px-3 text-xs font-semibold transition-all ${
                  sampleSize === maxSamples ? "shadow-md shadow-primary/20 font-bold" : ""
                }`}
              >
                {t("models.totalDatasetRows", { count: maxSamples })}
              </Button>

              <span className="text-[10px] text-muted-foreground font-mono">{t("models.quickTest")}</span>

              {[10, 25, 50, 100].map((num) => (
                <Button
                  key={num}
                  size="sm"
                  type="button"
                  variant={sampleSize === num ? "default" : "outline"}
                  onClick={() => setSampleSize(Math.min(num, maxSamples))}
                  className={`h-8 px-2 text-xs font-mono font-semibold transition-all ${
                    sampleSize === num ? "shadow-md shadow-primary/20 bg-primary text-primary-foreground" : ""
                  }`}
                >
                  {num}
                </Button>
              ))}

              <div className="flex items-center gap-1 ml-1">
                <Input
                  type="number"
                  min={1}
                  max={maxSamples}
                  value={sampleSize}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (!isNaN(val)) {
                      setSampleSize(Math.max(1, Math.min(val, maxSamples)));
                    }
                  }}
                  className="w-20 h-8 text-xs font-mono font-bold bg-background/80"
                />
                <span className="text-[11px] text-muted-foreground font-mono">{t("common.rows")}</span>
              </div>
            </div>
          </div>
        </div>

        {/* BATCH CONCURRENCY & PARALLEL SLIDER */}
        <div className="pt-3 border-t border-border/50 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-bold text-foreground">
                {t("models.concurrencyBatchTitle")}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {batchSize === 1 ? (
                <Badge variant="outline" className="text-xs font-mono bg-muted/30 text-foreground border-border/80">
                  {t("models.modeSequential")}
                </Badge>
              ) : (
                <Badge variant="outline" className="text-xs font-mono bg-amber-500/15 text-amber-300 border-amber-500/30 font-bold gap-1">
                  <Zap className="w-3 h-3 text-amber-400" />
                  <span>{t("models.batchConcurrent", { size: batchSize })}</span>
                </Badge>
              )}
            </div>
          </div>

          <div className="space-y-1.5 px-0.5">
            <Slider
              min={1}
              max={maxBatchSize}
              step={1}
              value={[batchSize]}
              onValueChange={(val) => setBatchSize && setBatchSize(val[0])}
              disabled={maxBatchSize <= 1}
              className="py-1 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
              <span>1 ({t("models.strictSequential")})</span>
              {estimatedVramWithBatch && (
                <span className="text-emerald-400/90 font-semibold">
                  {t("models.vramWithBatch", { est: estimatedVramWithBatch, total: systemVramGb ?? "?" })}
                </span>
              )}
              <span>{t("models.maxSafeFlows", { count: maxBatchSize })}</span>
            </div>
          </div>

          {maxBatchSize > 1 ? (
            <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                {t("models.speedupBatch", { speedup: batchSize, rows: batchSize, vram: systemVramGb ?? "?" })}
              </span>
            </p>
          ) : (
            <p className="text-[11px] text-amber-400/90 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {bottleneckModelName
                  ? t("models.vramTightWarning", { model: bottleneckModelName })
                  : t("models.selectModelForBatch")}
              </span>
            </p>
          )}
        </div>


        {/* RETRY POLICY CONFIGURATION */}
        <div className="pt-4 border-t border-border/50 space-y-3">
          <div className="space-y-0.5">
            <h5 className="text-xs font-bold text-foreground">
              Configuración de Reintentos ante Errores de Conexión
            </h5>
            <p className="text-[11px] text-muted-foreground">
              Elige cómo actuar si un modelo sufre errores transitorios (503, 429, timeout) o fallos de conexión. Los errores permanentes (400/401/403/404) detienen ese modelo y lo excluyen en rojo.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {[
              {
                id: "auto" as const,
                title: "Automático (Auto)",
                desc: "Reintenta en round-robin durante una ventana configurable.",
              },
              {
                id: "manual" as const,
                title: "Manual",
                desc: "Muestra el informe de errores y botón para reintentar en el panel.",
              },
              {
                id: "omit" as const,
                title: "Sin reintentos (Omitir)",
                desc: "Si un modelo falla (total o parcialmente), se omite de los resultados sin borrarlo.",
              },
            ].map((opt) => {
              const active = retryConfig.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRetryConfig && setRetryConfig({ ...retryConfig, mode: opt.id })}
                  className={`text-left p-2.5 rounded-sm border transition-colors cursor-pointer space-y-0.5 ${
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-background/50 hover:bg-muted text-muted-foreground"
                  }`}
                >
                  <div className="text-xs font-bold text-foreground">{opt.title}</div>
                  <div className="text-[11px] leading-snug text-muted-foreground">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          {retryConfig.mode === "auto" && (
            <div className="p-3 rounded-sm border border-primary/30 bg-primary/5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-foreground">
                    Duración máxima de reintentos automáticos
                  </Label>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={0}
                        max={30}
                        value={retryConfig.duration_days}
                        onChange={(e) =>
                          setRetryConfig &&
                          setRetryConfig({
                            ...retryConfig,
                            duration_days: Math.max(0, parseInt(e.target.value || "0", 10) || 0),
                          })
                        }
                        className="w-16 h-8 text-xs font-mono bg-background"
                      />
                      <span className="text-[11px] text-muted-foreground">días</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={0}
                        max={23}
                        value={retryConfig.duration_hours}
                        onChange={(e) =>
                          setRetryConfig &&
                          setRetryConfig({
                            ...retryConfig,
                            duration_hours: Math.max(0, Math.min(23, parseInt(e.target.value || "0", 10) || 0)),
                          })
                        }
                        className="w-16 h-8 text-xs font-mono bg-background"
                      />
                      <span className="text-[11px] text-muted-foreground">horas</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-foreground">
                    Intervalo entre reintentos
                  </Label>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      type="button"
                      size="sm"
                      variant={retryConfig.interval_mode === "app" ? "default" : "outline"}
                      onClick={() =>
                        setRetryConfig && setRetryConfig({ ...retryConfig, interval_mode: "app" })
                      }
                      className="h-8 px-2.5 text-xs rounded-sm"
                    >
                      Decidido por la app
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={retryConfig.interval_mode === "custom" ? "default" : "outline"}
                      onClick={() =>
                        setRetryConfig && setRetryConfig({ ...retryConfig, interval_mode: "custom" })
                      }
                      className="h-8 px-2.5 text-xs rounded-sm"
                    >
                      Personalizado
                    </Button>
                    {retryConfig.interval_mode === "custom" && (
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          min={5}
                          max={3600}
                          value={retryConfig.interval_seconds}
                          onChange={(e) =>
                            setRetryConfig &&
                            setRetryConfig({
                              ...retryConfig,
                              interval_seconds: Math.max(5, parseInt(e.target.value || "60", 10) || 60),
                            })
                          }
                          className="w-20 h-8 text-xs font-mono bg-background"
                        />
                        <span className="text-[11px] text-muted-foreground">seg</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>

      <Dialog
        open={Boolean(saveProfileModal?.open)}
        onOpenChange={(open) => {
          if (!open) setSaveProfileModal(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Save className="w-4 h-4 text-primary" />
              <span>Guardar perfil de conexión</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {saveProfileModal?.provider === "ollama"
                ? "Guarda esta URL de servidor Ollama con un nombre para reutilizarla en cualquier experimento."
                : `Guarda esta API-Key de ${saveProfileModal?.provider.toUpperCase()} con un nombre para cargarla rápidamente.`}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmSaveProfile} className="space-y-3">
            {saveProfileModal?.existingProfile && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-md border border-border bg-muted/40">
                <button
                  type="button"
                  onClick={() => {
                    setSaveProfileMode("overwrite");
                    setProfileNameInput(saveProfileModal.existingProfile?.name || "");
                    setProfileError(null);
                  }}
                  className={`px-2 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                    saveProfileMode === "overwrite"
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Sobrescribir actual
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSaveProfileMode("new");
                    setProfileNameInput("");
                    setProfileError(null);
                  }}
                  className={`px-2 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                    saveProfileMode === "new"
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Guardar como nuevo
                </button>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="connection-profile-name" className="text-xs font-semibold">
                Nombre del perfil
              </Label>
              <Input
                id="connection-profile-name"
                value={profileNameInput}
                onChange={(e) => setProfileNameInput(e.target.value)}
                placeholder={
                  saveProfileModal?.provider === "ollama"
                    ? "Ej. Ollama Local / Servidor GPU Lab"
                    : `Ej. ${saveProfileModal?.provider.toUpperCase()} Trabajo`
                }
                autoFocus
                className="text-xs h-9"
              />
            </div>

            <div className="p-2.5 rounded-md bg-muted/40 border border-border/60 text-[11px] font-mono text-muted-foreground break-all space-y-1">
              {saveProfileModal?.provider === "ollama" ? (
                <>
                  <div>URL: {saveProfileModal?.value}</div>
                  <div>
                    VRAM del sistema:{" "}
                    {systemVramGb !== null ? (
                      <strong className="text-foreground">{systemVramGb} GB</strong>
                    ) : (
                      <strong className="text-destructive">Sin seleccionar</strong>
                    )}
                  </div>
                </>
              ) : (
                `API-Key (${saveProfileModal?.provider.toUpperCase()}): ${
                  saveProfileModal?.value && saveProfileModal.value.length > 8
                    ? `${saveProfileModal.value.slice(0, 4)}••••${saveProfileModal.value.slice(-4)}`
                    : "••••••••"
                }`
              )}
            </div>

            {saveProfileModal?.provider === "ollama" && (systemVramGb === null || systemVramGb <= 0) && (
              <div className="p-2.5 rounded-md bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  No has seleccionado la VRAM del sistema en <strong>2. Configuración de los Modelos</strong>. Selecciona la VRAM antes de guardar un perfil local.
                </span>
              </div>
            )}

            {profileError && (
              <p className="text-xs text-destructive font-medium">{profileError}</p>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSaveProfileModal(null)}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  isSavingProfile ||
                  (saveProfileModal?.provider === "ollama" && (systemVramGb === null || systemVramGb <= 0))
                }
                className="gap-1.5"
              >
                {isSavingProfile ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>Guardar perfil</span>
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Share Connection Profile Dialog */}
      <Dialog
        open={Boolean(shareProfileTarget)}
        onOpenChange={(open) => {
          if (!open) setShareProfileTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Share2 className="w-4 h-4 text-primary" />
              <span>Compartir perfil: {shareProfileTarget?.name}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              El destinatario podrá usar este perfil sin ver nunca la URL ni la API-Key.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmShareProfile} className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Usuario destinatario</span>
              </Label>
              <ShareUserPicker
                excludedUserIds={profileShares.map((s) => s.target_user_id)}
                selectedUserId={shareTargetUserId}
                onSelectUser={(u) => setShareTargetUserId(u.id)}
              />
            </div>

            {shareProfileTarget?.provider === "ollama" && (
              <div className="space-y-1.5">
                <Label htmlFor="share-profile-vram" className="text-xs font-semibold">
                  VRAM máxima a compartir (GB) — Máx. del perfil: {shareProfileTarget.vram_gb ?? 0} GB
                </Label>
                <Input
                  id="share-profile-vram"
                  type="number"
                  min={1}
                  max={shareProfileTarget.vram_gb || 512}
                  step={1}
                  value={shareMaxVramGb}
                  onChange={(e) => setShareMaxVramGb(e.target.value)}
                  className="text-xs font-mono h-9"
                />
              </div>
            )}

            {shareError && <p className="text-xs text-destructive font-medium">{shareError}</p>}

            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={isSharingProfile || !shareTargetUserId} className="gap-1.5">
                {isSharingProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
                <span>Compartir</span>
              </Button>
            </div>
          </form>

          {profileShares.length > 0 && (
            <div className="pt-3 border-t border-border space-y-2">
              <div className="text-[11px] font-semibold text-muted-foreground">
                Usuarios con acceso ({profileShares.length})
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {profileShares.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-muted/30 border border-border/50 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold truncate">@{s.target_username}</span>
                      {s.max_vram_gb != null && (
                        <Badge variant="outline" className="text-[10px] font-mono py-0 px-1.5">
                          Máx {s.max_vram_gb} GB
                        </Badge>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRevokeShare(s.id)}
                      className="h-6 px-2 text-[11px] text-destructive hover:bg-destructive/10"
                    >
                      Revocar
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Per-Model Individual Ollama Configuration Dialog */}
      <Dialog
        open={Boolean(configModelTarget)}
        onOpenChange={(open) => !open && setConfigModelTarget(null)}
      >
        <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-xl bg-card border-border overflow-hidden">
          <DialogHeader className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Settings2 className="w-4 h-4 text-primary shrink-0" />
              <span>Configuración individual</span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed whitespace-normal break-words">
              <span className="font-mono font-semibold text-foreground">{configModelTarget?.name}</span> · Los valores definidos aquí prevalecen sobre la configuración general.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveModelConfig} className="space-y-4 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
              <div className="space-y-1 min-w-0">
                <Label htmlFor="cfg-model-temp" className="text-[11px] font-medium">
                  temperature
                </Label>
                <Input
                  id="cfg-model-temp"
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  placeholder={`General (${commonOllamaTemp.toFixed(2)})`}
                  value={cfgTemp}
                  onChange={(e) => setCfgTemp(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <Label htmlFor="cfg-model-repeat" className="text-[11px] font-medium">
                  repeat_penalty
                </Label>
                <Input
                  id="cfg-model-repeat"
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  placeholder={`General (${commonOllamaRepeatPenalty.toFixed(2)})`}
                  value={cfgRepeat}
                  onChange={(e) => setCfgRepeat(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <Label htmlFor="cfg-model-num-predict" className="text-[11px] font-medium">
                  num_predict
                </Label>
                <Input
                  id="cfg-model-num-predict"
                  type="number"
                  step={1}
                  placeholder={ollamaOptions?.num_predict != null ? `General (${ollamaOptions.num_predict})` : "Por defecto"}
                  value={cfgNumPredict}
                  onChange={(e) => setCfgNumPredict(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <Label htmlFor="cfg-model-top-k" className="text-[11px] font-medium">
                  top_k
                </Label>
                <Input
                  id="cfg-model-top-k"
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  placeholder={ollamaOptions?.top_k != null ? `General (${ollamaOptions.top_k})` : "Auto"}
                  value={cfgTopK}
                  onChange={(e) => setCfgTopK(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
              <div className="space-y-1 min-w-0 sm:col-span-2">
                <Label htmlFor="cfg-model-top-p" className="text-[11px] font-medium">
                  top_p
                </Label>
                <Input
                  id="cfg-model-top-p"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  placeholder={ollamaOptions?.top_p != null ? `General (${ollamaOptions.top_p})` : "Auto"}
                  value={cfgTopP}
                  onChange={(e) => setCfgTopP(e.target.value)}
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <Label htmlFor="cfg-model-stop" className="text-[11px] font-medium">
                stop (separadas por coma)
              </Label>
              <Input
                id="cfg-model-stop"
                type="text"
                placeholder={
                  ollamaOptions?.stop && ollamaOptions.stop.length > 0
                    ? `General (${ollamaOptions.stop.join(", ")})`
                    : "ej: ###, </think>"
                }
                value={cfgStop}
                onChange={(e) => setCfgStop(e.target.value)}
                className="h-8 w-full text-xs font-mono"
              />
            </div>
            <DialogFooter className="flex flex-row flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetModelConfig}
                className="h-8 text-xs text-muted-foreground hover:text-foreground gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Usar general</span>
              </Button>
              <div className="flex items-center gap-2 ml-auto">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfigModelTarget(null)}
                  className="h-8 text-xs"
                >
                  Cancelar
                </Button>
                <Button type="submit" size="sm" className="h-8 text-xs">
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
