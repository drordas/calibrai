import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "../i18n";
import {
  ConnectionProfileItem,
  ConnectionProfileShareItem,
  deleteConnectionProfile,
  discoverLocalModels,
  discoverRemoteModels,
  fetchConnectionProfiles,
  fetchProfileShares,
  revokeProfileShare,
  saveConnectionProfile,
  shareConnectionProfile,
  updateConnectionProfile,
} from "../services/api";
import { ShareUserPicker } from "./ShareUserPicker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertCircle,
  CircleCheckBig,
  Cloud,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Pencil,
  Plug,
  Plus,
  Save,
  Server,
  Share2,
  Trash2,
  Users,
} from "lucide-react";
import { SharedAccessModal } from "./SharedAccessModal";

interface DashboardConnectionsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DashboardConnectionsModal: React.FC<DashboardConnectionsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState<ConnectionProfileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<ConnectionProfileItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [editTarget, setEditTarget] = useState<ConnectionProfileItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editUrl, setEditUrl] = useState("");
  const [editApiKey, setEditApiKey] = useState("");
  const [editVramGb, setEditVramGb] = useState("");
  const [editOrgId, setEditOrgId] = useState("");
  const [editProjectId, setEditProjectId] = useState("");
  const [editTimeout, setEditTimeout] = useState("90");
  const [editTemperature, setEditTemperature] = useState("0.1");
  const [editTopP, setEditTopP] = useState("1.0");
  const [editRepeatPenalty, setEditRepeatPenalty] = useState("1.1");
  const [editDisableThinking, setEditDisableThinking] = useState(true);
  const [editSeed, setEditSeed] = useState("");
  const [editNumPredict, setEditNumPredict] = useState("");
  const [editTopK, setEditTopK] = useState("");
  const [editStop, setEditStop] = useState("");
  const [editExtraHeaders, setEditExtraHeaders] = useState("");
  const [editExtraBody, setEditExtraBody] = useState("");
  const [showEditKey, setShowEditKey] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [shareTarget, setShareTarget] = useState<ConnectionProfileItem | null>(null);
  const [profileShares, setProfileShares] = useState<ConnectionProfileShareItem[]>([]);
  const [shareTargetUserId, setShareTargetUserId] = useState<number | "">("");
  const [shareMaxVramGb, setShareMaxVramGb] = useState<string>("");
  const [isSharing, setIsSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [sharedAccessTarget, setSharedAccessTarget] = useState<ConnectionProfileItem | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newProvider, setNewProvider] = useState("ollama");
  const [newUrl, setNewUrl] = useState("http://localhost:11434");
  const [newApiKey, setNewApiKey] = useState("");
  const [newVramGb, setNewVramGb] = useState("");
  const [newOrgId, setNewOrgId] = useState("");
  const [newProjectId, setNewProjectId] = useState("");
  const [newTimeout, setNewTimeout] = useState("90");
  const [newTemperature, setNewTemperature] = useState("0.1");
  const [newTopP, setNewTopP] = useState("1.0");
  const [newExtraHeaders, setNewExtraHeaders] = useState("");
  const [newExtraBody, setNewExtraBody] = useState("");
  const [showNewKey, setShowNewKey] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isTestingCreate, setIsTestingCreate] = useState(false);
  const [testCreateResult, setTestCreateResult] = useState<{ ok: boolean; text: string } | null>(null);

  const handleOpenCreate = () => {
    setNewName("");
    setNewProvider("ollama");
    setNewUrl("http://localhost:11434");
    setNewApiKey("");
    setNewVramGb("");
    setNewOrgId("");
    setNewProjectId("");
    setNewTimeout("90");
    setNewTemperature("0.1");
    setNewTopP("1.0");
    setNewExtraHeaders("");
    setNewExtraBody("");
    setShowNewKey(false);
    setCreateError(null);
    setTestCreateResult(null);
    setShowCreateModal(true);
  };

  const handleTestNewConnection = async () => {
    setCreateError(null);
    setTestCreateResult(null);
    setIsTestingCreate(true);
    try {
      if (newProvider === "ollama") {
        const res = await discoverLocalModels(newUrl.trim() || "http://localhost:11434", undefined, newApiKey.trim());
        if (res.is_online) {
          setTestCreateResult({
            ok: true,
            text: `Conexión correcta · ${res.models?.length ?? 0} modelo(s) local(es) detectado(s).`,
          });
        } else {
          setTestCreateResult({
            ok: false,
            text: (res as any).error || (res as any).message || "El servidor Ollama no respondió.",
          });
        }
      } else {
        const key = newApiKey.trim();
        if (!key) {
          setTestCreateResult({ ok: false, text: "Introduce una API Key antes de probar la conexión." });
          return;
        }
        let configJson: Record<string, any> | null = null;
        if (newProvider === "openai_compatible" || newProvider === "openai-compatible") {
          const extra: Record<string, any> = {};
          if (newExtraHeaders.trim()) extra.extra_headers = JSON.parse(newExtraHeaders);
          if (newExtraBody.trim()) extra.extra_body = JSON.parse(newExtraBody);
          if (Object.keys(extra).length > 0) configJson = extra;
        }
        const res = await discoverRemoteModels(
          newProvider,
          key,
          undefined,
          newUrl.trim() || undefined,
          configJson
        );
        if (res.is_valid) {
          setTestCreateResult({
            ok: true,
            text: `Conexión correcta · ${res.models?.length ?? 0} modelo(s) disponible(s).`,
          });
        } else {
          setTestCreateResult({
            ok: false,
            text: (res as any).error || (res as any).message || "No se pudo validar la clave con el proveedor.",
          });
        }
      }
    } catch (err: any) {
      setTestCreateResult({
        ok: false,
        text: err?.message || "Error al probar la conexión.",
      });
    } finally {
      setIsTestingCreate(false);
    }
  };

  const handleConfirmCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    const cleanName = newName.trim();
    if (!cleanName) {
      setCreateError("El nombre del perfil no puede estar vacío.");
      return;
    }

    let payloadUrl = "";
    let payloadKey = "";
    let payloadVram: number | null = null;
    let payloadConfig: Record<string, any> | null = null;

    if (newProvider === "ollama") {
      payloadUrl = newUrl.trim();
      payloadKey = newApiKey.trim();
      if (!payloadUrl) {
        setCreateError("La URL de Ollama es obligatoria.");
        return;
      }
      if (newVramGb.trim()) {
        const parsed = parseFloat(newVramGb);
        if (isNaN(parsed) || parsed <= 0) {
          setCreateError("La VRAM debe ser un número positivo.");
          return;
        }
        payloadVram = parsed;
      }
    } else if (newProvider === "openai_compatible") {
      payloadUrl = newUrl.trim().replace(/\/+$/, "");
      if (!payloadUrl) {
        setCreateError("La Base URL es obligatoria para OpenAI-compatible (ej. https://integrate.api.nvidia.com/v1).");
        return;
      }
      payloadKey = newApiKey.trim();

      let parsedHeaders: Record<string, string> | undefined;
      if (newExtraHeaders.trim()) {
        try {
          const obj = JSON.parse(newExtraHeaders);
          if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
            setCreateError("Cabeceras HTTP extra debe ser un objeto JSON válido.");
            return;
          }
          parsedHeaders = obj;
        } catch {
          setCreateError("Cabeceras HTTP extra no tiene formato JSON válido.");
          return;
        }
      }

      let parsedBody: Record<string, any> | undefined;
      if (newExtraBody.trim()) {
        try {
          const obj = JSON.parse(newExtraBody);
          if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
            setCreateError("Parámetros extra body debe ser un objeto JSON válido.");
            return;
          }
          parsedBody = obj;
        } catch {
          setCreateError("Parámetros extra body no tiene formato JSON válido.");
          return;
        }
      }

      payloadConfig = {
        ...(newOrgId.trim() ? { organization: newOrgId.trim() } : {}),
        ...(newProjectId.trim() ? { project: newProjectId.trim() } : {}),
        ...(newTimeout.trim() && !isNaN(Number(newTimeout)) ? { timeout_seconds: Number(newTimeout) } : {}),
        ...(newTemperature.trim() && !isNaN(Number(newTemperature)) ? { temperature: Number(newTemperature) } : {}),
        ...(newTopP.trim() && !isNaN(Number(newTopP)) ? { top_p: Number(newTopP) } : {}),
        ...(parsedHeaders ? { extra_headers: parsedHeaders } : {}),
        ...(parsedBody ? { extra_body: parsedBody } : {}),
      };
    } else {
      payloadKey = newApiKey.trim();
      if (!payloadKey) {
        setCreateError("La API Key es obligatoria para este proveedor.");
        return;
      }
    }

    setIsCreating(true);
    try {
      await saveConnectionProfile({
        name: cleanName,
        provider: newProvider,
        ollama_url: payloadUrl,
        api_key: payloadKey,
        vram_gb: payloadVram,
        config_json: payloadConfig,
      });
      setShowCreateModal(false);
      await loadProfiles();
    } catch (err: any) {
      setCreateError(err?.message || "Error al guardar el nuevo perfil de conexión.");
    } finally {
      setIsCreating(false);
    }
  };

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const rows = await fetchConnectionProfiles();
      setProfiles(rows);
    } catch (err: any) {
      setErrorMsg(err.message || "Error al cargar los perfiles de conexión.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadProfiles();
    }
  }, [isOpen, loadProfiles]);

  const ownedProfiles = profiles.filter((p) => !p.is_shared);
  const sharedWithMe = profiles.filter((p) => p.is_shared);

  const handleOpenShare = async (profile: ConnectionProfileItem) => {
    setShareTarget(profile);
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

  const handleConfirmShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareTarget || !shareTargetUserId) return;
    setShareError(null);
    let maxVram: number | null = null;
    if (shareTarget.provider === "ollama") {
      const parsed = parseFloat(shareMaxVramGb);
      const ownerVram = shareTarget.vram_gb || 0;
      if (isNaN(parsed) || parsed <= 0 || parsed > ownerVram) {
        setShareError(`La VRAM compartida debe estar entre 1 y ${ownerVram} GB.`);
        return;
      }
      maxVram = parsed;
    }
    setIsSharing(true);
    try {
      const created = await shareConnectionProfile(shareTarget.id, {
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
      setIsSharing(false);
    }
  };

  const handleRevokeShare = async (shareId: number) => {
    if (!shareTarget) return;
    try {
      await revokeProfileShare(shareTarget.id, shareId);
      setProfileShares((prev) => prev.filter((s) => s.id !== shareId));
    } catch (err: any) {
      setShareError(err.message || "Error al revocar el acceso.");
    }
  };

  const handleOpenEdit = (profile: ConnectionProfileItem) => {
    if (profile.is_shared) return;
    setEditTarget(profile);
    setEditName(profile.name);
    setEditUrl(profile.ollama_url || "");
    setEditApiKey(profile.api_key || "");
    setEditVramGb(profile.vram_gb != null ? String(profile.vram_gb) : "");
    const cfg = profile.config_json && typeof profile.config_json === "object" ? profile.config_json : {};
    setEditOrgId(cfg.organization ? String(cfg.organization) : "");
    setEditProjectId(cfg.project ? String(cfg.project) : "");
    setEditTimeout(cfg.timeout_seconds != null ? String(cfg.timeout_seconds) : "90");
    setEditTemperature(cfg.temperature != null ? String(cfg.temperature) : (profile.provider === "ollama" ? "0.8" : "0.1"));
    setEditTopP(cfg.top_p != null ? String(cfg.top_p) : (profile.provider === "ollama" ? "" : "1.0"));
    setEditRepeatPenalty(cfg.repeat_penalty != null ? String(cfg.repeat_penalty) : "1.1");
    setEditDisableThinking(typeof cfg.disable_thinking_all === "boolean" ? cfg.disable_thinking_all : true);
    setEditSeed(cfg.seed != null ? String(cfg.seed) : "");
    setEditNumPredict(cfg.num_predict != null ? String(cfg.num_predict) : "");
    setEditTopK(cfg.top_k != null ? String(cfg.top_k) : "");
    setEditStop(Array.isArray(cfg.stop) ? cfg.stop.join(", ") : "");
    setEditExtraHeaders(cfg.extra_headers ? JSON.stringify(cfg.extra_headers, null, 2) : "");
    setEditExtraBody(cfg.extra_body ? JSON.stringify(cfg.extra_body, null, 2) : "");
    setShowEditKey(false);
    setEditError(null);
  };

  const handleConfirmEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || editTarget.is_shared) return;
    setEditError(null);

    const cleanName = editName.trim();
    if (!cleanName) {
      setEditError("El nombre del perfil no puede estar vacío.");
      return;
    }

    let parsedVram: number | null = null;
    let payloadUrl = "";
    let payloadKey = "";
    let payloadConfig: Record<string, any> | null = null;

    if (editTarget.provider === "ollama") {
      if (!editUrl.trim()) {
        setEditError("La URL de Ollama es obligatoria.");
        return;
      }
      const v = parseFloat(editVramGb);
      if (isNaN(v) || v <= 0) {
        setEditError("Debes indicar una VRAM válida (mayor que 0 GB).");
        return;
      }
      parsedVram = v;
      payloadUrl = editUrl.trim();
      payloadKey = editApiKey.trim();
      const prevCfg =
        editTarget.config_json && typeof editTarget.config_json === "object"
          ? { ...editTarget.config_json }
          : {};
      const parsedStop = editStop
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      payloadConfig = {
        ...prevCfg,
        temperature: editTemperature.trim() !== "" && !isNaN(Number(editTemperature)) ? Number(editTemperature) : 0.8,
        repeat_penalty: editRepeatPenalty.trim() !== "" && !isNaN(Number(editRepeatPenalty)) ? Number(editRepeatPenalty) : 1.1,
        disable_thinking_all: editDisableThinking,
        seed: editSeed.trim() !== "" && !isNaN(Number(editSeed)) ? parseInt(editSeed, 10) : null,
        num_predict: editNumPredict.trim() !== "" && !isNaN(Number(editNumPredict)) ? parseInt(editNumPredict, 10) : null,
        top_k: editTopK.trim() !== "" && !isNaN(Number(editTopK)) ? parseInt(editTopK, 10) : null,
        top_p: editTopP.trim() !== "" && !isNaN(Number(editTopP)) ? Number(editTopP) : null,
        stop: parsedStop.length > 0 ? parsedStop : null,
      };
    } else if (editTarget.provider === "openai_compatible") {
      payloadUrl = editUrl.trim().replace(/\/+$/, "");
      if (!payloadUrl) {
        setEditError("La Base URL es obligatoria para OpenAI-compatible.");
        return;
      }
      payloadKey = editApiKey.trim();

      let parsedHeaders: Record<string, string> | undefined;
      if (editExtraHeaders.trim()) {
        try {
          const obj = JSON.parse(editExtraHeaders);
          if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
            setEditError("Cabeceras HTTP extra debe ser un objeto JSON válido.");
            return;
          }
          parsedHeaders = obj;
        } catch {
          setEditError("Cabeceras HTTP extra no tiene formato JSON válido.");
          return;
        }
      }

      let parsedBody: Record<string, any> | undefined;
      if (editExtraBody.trim()) {
        try {
          const obj = JSON.parse(editExtraBody);
          if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
            setEditError("Parámetros extra body debe ser un objeto JSON válido.");
            return;
          }
          parsedBody = obj;
        } catch {
          setEditError("Parámetros extra body no tiene formato JSON válido.");
          return;
        }
      }

      payloadConfig = {
        ...(editOrgId.trim() ? { organization: editOrgId.trim() } : {}),
        ...(editProjectId.trim() ? { project: editProjectId.trim() } : {}),
        ...(editTimeout.trim() && !isNaN(Number(editTimeout)) ? { timeout_seconds: Number(editTimeout) } : {}),
        ...(editTemperature.trim() && !isNaN(Number(editTemperature)) ? { temperature: Number(editTemperature) } : {}),
        ...(editTopP.trim() && !isNaN(Number(editTopP)) ? { top_p: Number(editTopP) } : {}),
        ...(parsedHeaders ? { extra_headers: parsedHeaders } : {}),
        ...(parsedBody ? { extra_body: parsedBody } : {}),
      };
    } else {
      payloadKey = editApiKey.trim();
    }

    setIsSavingEdit(true);
    try {
      const updated = await updateConnectionProfile(editTarget.id, {
        name: cleanName,
        provider: editTarget.provider,
        ollama_url: payloadUrl,
        api_key: payloadKey,
        vram_gb: parsedVram,
        config_json: payloadConfig,
      });
      setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setEditTarget(null);
    } catch (err: any) {
      setEditError(err.message || "Error al actualizar el perfil.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteConnectionProfile(deleteTarget.id);
      setProfiles((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err: any) {
      setErrorMsg(err.message || "Error al eliminar el perfil.");
    } finally {
      setDeleting(false);
    }
  };

  const renderProviderBadge = (provider: string) => {
    const isOllama = provider.toLowerCase() === "ollama";
    return (
      <Badge
        variant="outline"
        className={`text-[10px] font-mono gap-1 ${
          isOllama
            ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/30"
            : "bg-sky-500/10 text-sky-400 border-sky-500/30"
        }`}
      >
        {isOllama ? <Server className="w-3 h-3" /> : <Cloud className="w-3 h-3" />}
        <span>{isOllama ? "Ollama" : provider === "openai_compatible" ? "OPENAI-COMPAT" : provider.toUpperCase()}</span>
      </Badge>
    );
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-4xl min-w-0 max-h-[85vh] overflow-y-auto overflow-x-hidden bg-card border-border">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-serif font-bold">
              <Plug className="w-4 h-4 text-primary" />
              <span>Gestionar Conexiones</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Consulta tus perfiles de conexión guardados, gestiona los que has compartido y revisa los compartidos contigo.
            </DialogDescription>
          </DialogHeader>

          {errorMsg && (
            <div className="p-2.5 rounded-sm border border-destructive/40 bg-destructive/10 text-destructive text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cargando perfiles de conexión...</span>
            </div>
          ) : (
            <Tabs defaultValue="owned" className="w-full min-w-0">
              <TabsList className="grid w-full grid-cols-2 h-auto min-h-9">
                <TabsTrigger value="owned" className="text-xs whitespace-normal leading-tight py-1.5 px-2">
                  Mis Perfiles ({ownedProfiles.length})
                </TabsTrigger>
                <TabsTrigger value="shared" className="text-xs whitespace-normal leading-tight py-1.5 px-2">
                  Compartidos Conmigo ({sharedWithMe.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="owned" className="pt-3 min-w-0">
                {ownedProfiles.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground border border-dashed border-border rounded-sm">
                    No tienes perfiles de conexión guardados todavía. Puedes guardarlos desde el selector de modelos al crear un experimento.
                  </div>
                ) : (
                  <div className="border border-border rounded-sm overflow-x-auto">
                    <Table className="min-w-[560px]">
                      <TableHeader className="bg-muted/30">
                        <TableRow>
                          <TableHead className="text-xs whitespace-nowrap">Nombre del Perfil</TableHead>
                          <TableHead className="text-xs whitespace-nowrap">Proveedor</TableHead>
                          <TableHead className="text-xs whitespace-nowrap">URL / API-Key</TableHead>
                          <TableHead className="text-xs text-right whitespace-nowrap">VRAM</TableHead>
                          <TableHead className="text-xs text-right whitespace-nowrap">Acciones</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ownedProfiles.map((p) => (
                          <TableRow key={p.id}>
                            <TableCell className="text-xs font-semibold">
                              <div className="flex items-center gap-1.5">
                                {p.is_shared_by_owner && (
                                  <button
                                    type="button"
                                    onClick={() => setSharedAccessTarget(p)}
                                    title="Ver usuarios con acceso"
                                    className="text-primary hover:text-primary/80 transition-colors shrink-0"
                                  >
                                    <Users className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <span>{p.name}</span>
                              </div>
                            </TableCell>
                            <TableCell>{renderProviderBadge(p.provider)}</TableCell>
                            <TableCell className="text-[11px] font-mono text-muted-foreground max-w-[240px] truncate">
                              {p.provider === "ollama" || p.provider === "openai_compatible"
                                ? p.ollama_url
                                : p.api_key.includes("••••")
                                ? p.api_key
                                : p.api_key.length > 8
                                ? `${p.api_key.slice(0, 4)}••••${p.api_key.slice(-4)}`
                                : "••••••••"}
                            </TableCell>
                            <TableCell className="text-xs font-mono text-right">
                              {p.provider === "ollama" && p.vram_gb ? `${p.vram_gb} GB` : "—"}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon" aria-label="Editar"
                                  onClick={() => handleOpenEdit(p)}
                                  title="Editar perfil"
                                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-sm text-muted-foreground hover:text-foreground hover:bg-muted"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon" aria-label="Compartir"
                                  onClick={() => handleOpenShare(p)}
                                  title="Compartir y gestionar accesos"
                                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-sm text-muted-foreground hover:text-primary hover:bg-primary/10"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon" aria-label="Eliminar"
                                  onClick={() => setDeleteTarget(p)}
                                  title="Eliminar perfil"
                                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-sm text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="shared" className="pt-3 min-w-0">
                {sharedWithMe.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground border border-dashed border-border rounded-sm">
                    Ningún usuario ha compartido perfiles de conexión contigo todavía.
                  </div>
                ) : (
                  <div className="border border-border rounded-sm overflow-x-auto">
                    <Table className="min-w-[540px]">
                      <TableHeader className="bg-muted/30">
                        <TableRow>
                          <TableHead className="text-xs whitespace-nowrap">Nombre del Perfil</TableHead>
                          <TableHead className="text-xs whitespace-nowrap">Proveedor</TableHead>
                          <TableHead className="text-xs whitespace-nowrap">Propietario</TableHead>
                          <TableHead className="text-xs whitespace-nowrap">Credenciales</TableHead>
                          <TableHead className="text-xs text-right whitespace-nowrap">VRAM Máx.</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {sharedWithMe.map((p) => (
                          <TableRow key={p.id}>
                            <TableCell className="text-xs font-semibold">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSharedAccessTarget(p)}
                                  title="Ver detalles de compartición"
                                  className="text-primary hover:text-primary/80 transition-colors shrink-0"
                                >
                                  <Users className="w-3.5 h-3.5" />
                                </button>
                                <span>{p.name}</span>
                              </div>
                            </TableCell>
                            <TableCell>{renderProviderBadge(p.provider)}</TableCell>
                            <TableCell className="text-xs font-mono text-primary">
                              @{p.owner_username}
                            </TableCell>
                            <TableCell className="text-[11px] text-muted-foreground">
                              <span className="inline-flex items-center gap-1">
                                <Lock className="w-3 h-3 text-primary" />
                                <span>{p.provider === "ollama" ? "URL oculta" : "API-Key oculta"}</span>
                              </span>
                            </TableCell>
                            <TableCell className="text-xs font-mono text-right">
                              {p.provider === "ollama" && p.max_vram_gb != null
                                ? `${p.max_vram_gb} GB`
                                : "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </TabsContent>
            </Tabs>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              size="sm"
              onClick={handleOpenCreate}
              className="h-9 sm:h-8 text-xs rounded-sm bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva Conexión</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="h-9 sm:h-8 text-xs rounded-sm border-border"
            >
              Cerrar
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Create New Connection Sub-Modal */}
      <Dialog
        open={showCreateModal}
        onOpenChange={(open) => {
          if (!open && !isCreating) setShowCreateModal(false);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[88vh] overflow-y-auto bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-sm font-serif font-bold flex items-center gap-2">
              <Plus className="w-4 h-4 text-primary" />
              <span>Nueva Conexión</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Añade un perfil local (Ollama), en la nube (OpenAI, Gemini, Anthropic) o cualquier endpoint OpenAI-compatible (NVIDIA NIM, OpenRouter, vLLM, Groq, etc.).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmCreate} className="space-y-3">
            {createError && (
              <div className="p-2 rounded-sm border border-destructive/40 bg-destructive/10 text-destructive text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{createError}</span>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="new-conn-name" className="text-xs">
                Nombre del perfil
              </Label>
              <Input
                id="new-conn-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ej. Mi Ollama Local / OpenAI Equipo"
                className="h-9 sm:h-8 text-xs"
                disabled={isCreating}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="new-conn-provider" className="text-xs">
                Proveedor
              </Label>
              <select
                id="new-conn-provider"
                value={newProvider}
                onChange={(e) => {
                  const nextProv = e.target.value;
                  setNewProvider(nextProv);
                  setCreateError(null);
                  if (nextProv === "ollama") {
                    setNewUrl("http://localhost:11434");
                  } else if (nextProv === "openai_compatible") {
                    setNewUrl("");
                  }
                }}
                disabled={isCreating}
                className="flex h-9 sm:h-8 w-full rounded-sm border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="ollama">Ollama (local)</option>
                <option value="openai">OpenAI</option>
                <option value="gemini">Google Gemini</option>
                <option value="anthropic">Anthropic (Claude)</option>
                <option value="openai_compatible">OpenAI-compatible (NVIDIA NIM, OpenRouter, vLLM, Groq...)</option>
              </select>
            </div>

            {newProvider === "ollama" ? (
              <>
                <div className="space-y-1">
                  <Label htmlFor="new-conn-url" className="text-xs">
                    URL de Ollama
                  </Label>
                  <Input
                    id="new-conn-url"
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="http://localhost:11434"
                    className="h-9 sm:h-8 text-xs font-mono"
                    disabled={isCreating}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-conn-ollama-key" className="text-xs">
                    API Key / Bearer Token (opcional)
                  </Label>
                  <Input
                    id="new-conn-ollama-key"
                    type="password"
                    autoComplete="off"
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    placeholder="Token Bearer (RFC 6750)"
                    className="h-9 sm:h-8 text-xs font-mono"
                    disabled={isCreating}
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Si se indica, se enviará en la cabecera <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>. Si se deja vacío, no se envía cabecera.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-conn-vram" className="text-xs">
                    VRAM disponible (GB, opcional)
                  </Label>
                  <Input
                    id="new-conn-vram"
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={newVramGb}
                    onChange={(e) => setNewVramGb(e.target.value)}
                    placeholder="Ej. 24"
                    className="h-9 sm:h-8 text-xs font-mono"
                    disabled={isCreating}
                  />
                </div>
              </>
            ) : newProvider === "openai_compatible" ? (
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <Label htmlFor="new-conn-base-url" className="text-xs">
                    Base URL
                  </Label>
                  <Input
                    id="new-conn-base-url"
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="https://integrate.api.nvidia.com/v1"
                    className="h-9 sm:h-8 text-xs font-mono"
                    disabled={isCreating}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="new-conn-compat-key" className="text-xs">
                    API Key (opcional para servidores locales)
                  </Label>
                  <div className="relative">
                    <Input
                      id="new-conn-compat-key"
                      type={showNewKey ? "text" : "password"}
                      value={newApiKey}
                      onChange={(e) => setNewApiKey(e.target.value)}
                      placeholder="nvapi-... / sk-..."
                      className="h-9 sm:h-8 text-xs font-mono pr-9"
                      disabled={isCreating}
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewKey((prev) => !prev)}
                      aria-label={showNewKey ? "Ocultar API Key" : "Mostrar API Key"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showNewKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="new-conn-org" className="text-xs">
                      Organization ID (opcional)
                    </Label>
                    <Input
                      id="new-conn-org"
                      value={newOrgId}
                      onChange={(e) => setNewOrgId(e.target.value)}
                      placeholder="org-..."
                      className="h-9 sm:h-8 text-xs font-mono"
                      disabled={isCreating}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="new-conn-project" className="text-xs">
                      Project ID (opcional)
                    </Label>
                    <Input
                      id="new-conn-project"
                      value={newProjectId}
                      onChange={(e) => setNewProjectId(e.target.value)}
                      placeholder="proj_..."
                      className="h-9 sm:h-8 text-xs font-mono"
                      disabled={isCreating}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="new-conn-timeout" className="text-xs">
                      Timeout (s)
                    </Label>
                    <Input
                      id="new-conn-timeout"
                      type="number"
                      min="5"
                      value={newTimeout}
                      onChange={(e) => setNewTimeout(e.target.value)}
                      className="h-9 sm:h-8 text-xs font-mono"
                      disabled={isCreating}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="new-conn-temp" className="text-xs">
                      Temperature
                    </Label>
                    <Input
                      id="new-conn-temp"
                      type="number"
                      step="0.05"
                      min="0"
                      max="2"
                      value={newTemperature}
                      onChange={(e) => setNewTemperature(e.target.value)}
                      className="h-9 sm:h-8 text-xs font-mono"
                      disabled={isCreating}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="new-conn-top-p" className="text-xs">
                      Top P
                    </Label>
                    <Input
                      id="new-conn-top-p"
                      type="number"
                      step="0.05"
                      min="0"
                      max="1"
                      value={newTopP}
                      onChange={(e) => setNewTopP(e.target.value)}
                      className="h-9 sm:h-8 text-xs font-mono"
                      disabled={isCreating}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="new-conn-headers" className="text-xs">
                    Cabeceras HTTP extra (JSON, opcional)
                  </Label>
                  <textarea
                    id="new-conn-headers"
                    rows={2}
                    value={newExtraHeaders}
                    onChange={(e) => setNewExtraHeaders(e.target.value)}
                    placeholder='{"HTTP-Referer": "https://tu-app.com", "X-Title": "CalibrAI"}'
                    disabled={isCreating}
                    className="flex w-full rounded-sm border border-input bg-background px-2.5 py-1.5 text-xs font-mono text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="new-conn-extra-body" className="text-xs">
                    Parámetros extra body (JSON, opcional)
                  </Label>
                  <textarea
                    id="new-conn-extra-body"
                    rows={2}
                    value={newExtraBody}
                    onChange={(e) => setNewExtraBody(e.target.value)}
                    placeholder='{"chat_template_kwargs": {"enable_thinking": false}}'
                    disabled={isCreating}
                    className="flex w-full rounded-sm border border-input bg-background px-2.5 py-1.5 text-xs font-mono text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="new-conn-key" className="text-xs">
                  API Key
                </Label>
                <div className="relative">
                  <Input
                    id="new-conn-key"
                    type={showNewKey ? "text" : "password"}
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    placeholder="Pega tu API Key"
                    className="h-9 sm:h-8 text-xs font-mono pr-9"
                    disabled={isCreating}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewKey((prev) => !prev)}
                    aria-label={showNewKey ? "Ocultar API Key" : "Mostrar API Key"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showNewKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}

            {testCreateResult && (
              <div
                className={`p-2 rounded-sm border text-xs flex items-center gap-2 ${
                  testCreateResult.ok
                    ? "bg-emerald-500/10 border-emerald-600/30 text-emerald-700 dark:text-emerald-300"
                    : "bg-destructive/10 border-destructive/30 text-destructive"
                }`}
              >
                {testCreateResult.ok ? (
                  <CircleCheckBig className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{testCreateResult.text}</span>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isCreating || isTestingCreate}
                onClick={() => setShowCreateModal(false)}
                className="h-9 sm:h-8 text-xs"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isCreating || isTestingCreate}
                onClick={handleTestNewConnection}
                className="h-9 sm:h-8 text-xs gap-1.5"
              >
                {isTestingCreate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CircleCheckBig className="w-3.5 h-3.5 text-primary" />
                )}
                <span>{isTestingCreate ? "Probando..." : "Probar conexión"}</span>
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isCreating || isTestingCreate}
                className="h-9 sm:h-8 text-xs gap-1.5"
              >
                {isCreating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>{isCreating ? "Guardando..." : "Guardar conexión"}</span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Share Profile Sub-Modal */}
      <Dialog open={Boolean(shareTarget)} onOpenChange={(open) => !open && setShareTarget(null)}>
        <DialogContent className="sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Share2 className="w-4 h-4 text-primary" />
              <span>Compartir perfil: {shareTarget?.name}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              El usuario receptor podrá usar este perfil sin ver nunca la URL ni la API-Key.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmShare} className="space-y-3">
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

            {shareTarget?.provider === "ollama" && (
              <div className="space-y-1.5">
                <Label htmlFor="conn-modal-share-vram" className="text-xs font-semibold">
                  VRAM máxima a compartir (GB) — Máx. del perfil: {shareTarget.vram_gb ?? 0} GB
                </Label>
                <Input
                  id="conn-modal-share-vram"
                  type="number"
                  min={1}
                  max={shareTarget.vram_gb || 512}
                  step={1}
                  value={shareMaxVramGb}
                  onChange={(e) => setShareMaxVramGb(e.target.value)}
                  className="text-xs font-mono h-9"
                />
              </div>
            )}

            {shareError && <p className="text-xs text-destructive font-medium">{shareError}</p>}

            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={isSharing || !shareTargetUserId} className="gap-1.5">
                {isSharing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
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

      {/* Edit Connection Profile Dialog (Owner Only) */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="sm:max-w-lg max-h-[88vh] overflow-y-auto bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Pencil className="w-4 h-4 text-primary" />
              <span>Editar perfil de conexión</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Actualiza todos los datos de tu perfil{" "}
              {editTarget?.provider === "ollama"
                ? "Ollama"
                : editTarget?.provider === "openai_compatible"
                ? "OpenAI-compatible"
                : editTarget?.provider.toUpperCase()}
              .
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmEdit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-conn-name" className="text-xs font-semibold">
                Nombre del perfil
              </Label>
              <Input
                id="edit-conn-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="text-xs h-9"
              />
            </div>

            {editTarget?.provider === "ollama" ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-conn-url" className="text-xs font-semibold">
                    URL del servidor Ollama
                  </Label>
                  <Input
                    id="edit-conn-url"
                    value={editUrl}
                    onChange={(e) => setEditUrl(e.target.value)}
                    placeholder="http://localhost:11434"
                    className="text-xs font-mono h-9"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-conn-ollama-key" className="text-xs font-semibold">
                    API Key / Bearer Token (opcional)
                  </Label>
                  <Input
                    id="edit-conn-ollama-key"
                    type="password"
                    autoComplete="off"
                    value={editApiKey}
                    onChange={(e) => setEditApiKey(e.target.value)}
                    placeholder="Token Bearer (RFC 6750)"
                    className="text-xs font-mono h-9"
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Opcional. Si se indica, se enviará como cabecera <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>. Déjalo vacío o sin cambios si no requiere autenticación.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-conn-vram" className="text-xs font-semibold">
                    VRAM del sistema (GB)
                  </Label>
                  <Input
                    id="edit-conn-vram"
                    type="number"
                    min={1}
                    max={512}
                    step={1}
                    value={editVramGb}
                    onChange={(e) => setEditVramGb(e.target.value)}
                    placeholder="Ej. 24"
                    className="text-xs font-mono h-9"
                  />
                </div>
                <div className="pt-2 border-t border-border/50 space-y-2.5">
                  <div className="text-[11px] font-semibold text-foreground">
                    Parámetros del modelo (Ollama)
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="edit-ollama-temp" className="text-[11px]">
                        temperature
                      </Label>
                      <Input
                        id="edit-ollama-temp"
                        type="number"
                        min={0}
                        max={2}
                        step={0.05}
                        value={editTemperature}
                        onChange={(e) => setEditTemperature(e.target.value)}
                        className="text-xs font-mono h-8"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-ollama-repeat" className="text-[11px]">
                        repeat_penalty
                      </Label>
                      <Input
                        id="edit-ollama-repeat"
                        type="number"
                        min={0}
                        max={2}
                        step={0.05}
                        value={editRepeatPenalty}
                        onChange={(e) => setEditRepeatPenalty(e.target.value)}
                        className="text-xs font-mono h-8"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-ollama-seed" className="text-[11px]">
                        {t("models.seedLabel")}
                      </Label>
                      <Input
                        id="edit-ollama-seed"
                        type="number"
                        step={1}
                        placeholder="Auto"
                        value={editSeed}
                        onChange={(e) => setEditSeed(e.target.value)}
                        className="text-xs font-mono h-8"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-ollama-num-predict" className="text-[11px]">
                        num_predict
                      </Label>
                      <Input
                        id="edit-ollama-num-predict"
                        type="number"
                        step={1}
                        placeholder="Por defecto"
                        value={editNumPredict}
                        onChange={(e) => setEditNumPredict(e.target.value)}
                        className="text-xs font-mono h-8"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-ollama-top-k" className="text-[11px]">
                        top_k
                      </Label>
                      <Input
                        id="edit-ollama-top-k"
                        type="number"
                        min={1}
                        max={200}
                        step={1}
                        placeholder="Auto"
                        value={editTopK}
                        onChange={(e) => setEditTopK(e.target.value)}
                        className="text-xs font-mono h-8"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-ollama-top-p" className="text-[11px]">
                        top_p
                      </Label>
                      <Input
                        id="edit-ollama-top-p"
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        placeholder="Auto"
                        value={editTopP}
                        onChange={(e) => setEditTopP(e.target.value)}
                        className="text-xs font-mono h-8"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="edit-ollama-stop" className="text-[11px]">
                      stop (separadas por coma)
                    </Label>
                    <Input
                      id="edit-ollama-stop"
                      type="text"
                      placeholder="ej: ###, </think>"
                      value={editStop}
                      onChange={(e) => setEditStop(e.target.value)}
                      className="text-xs font-mono h-8"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={editDisableThinking}
                      onChange={(e) => setEditDisableThinking(e.target.checked)}
                      className="rounded border-border"
                    />
                    <span>Deshabilitar thinking en todos los modelos</span>
                  </label>
                </div>
              </>
            ) : editTarget?.provider === "openai_compatible" ? (
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="edit-conn-base-url" className="text-xs font-semibold">
                    Base URL
                  </Label>
                  <Input
                    id="edit-conn-base-url"
                    value={editUrl}
                    onChange={(e) => setEditUrl(e.target.value)}
                    placeholder="https://integrate.api.nvidia.com/v1"
                    className="text-xs font-mono h-9 sm:h-8"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-conn-compat-key" className="text-xs font-semibold">
                    API-Key (opcional para servidores locales)
                  </Label>
                  <div className="relative">
                    <Input
                      id="edit-conn-compat-key"
                      type={showEditKey ? "text" : "password"}
                      value={editApiKey}
                      onChange={(e) => setEditApiKey(e.target.value)}
                      className="text-xs font-mono h-9 sm:h-8 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditKey((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showEditKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="edit-conn-org" className="text-xs">
                      Organization ID (opcional)
                    </Label>
                    <Input
                      id="edit-conn-org"
                      value={editOrgId}
                      onChange={(e) => setEditOrgId(e.target.value)}
                      placeholder="org-..."
                      className="text-xs font-mono h-9 sm:h-8"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="edit-conn-project" className="text-xs">
                      Project ID (opcional)
                    </Label>
                    <Input
                      id="edit-conn-project"
                      value={editProjectId}
                      onChange={(e) => setEditProjectId(e.target.value)}
                      placeholder="proj_..."
                      className="text-xs font-mono h-9 sm:h-8"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="edit-conn-timeout" className="text-xs">
                      Timeout (s)
                    </Label>
                    <Input
                      id="edit-conn-timeout"
                      type="number"
                      min="5"
                      value={editTimeout}
                      onChange={(e) => setEditTimeout(e.target.value)}
                      className="text-xs font-mono h-9 sm:h-8"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="edit-conn-temp" className="text-xs">
                      Temperature
                    </Label>
                    <Input
                      id="edit-conn-temp"
                      type="number"
                      step="0.05"
                      min="0"
                      max="2"
                      value={editTemperature}
                      onChange={(e) => setEditTemperature(e.target.value)}
                      className="text-xs font-mono h-9 sm:h-8"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="edit-conn-top-p" className="text-xs">
                      Top P
                    </Label>
                    <Input
                      id="edit-conn-top-p"
                      type="number"
                      step="0.05"
                      min="0"
                      max="1"
                      value={editTopP}
                      onChange={(e) => setEditTopP(e.target.value)}
                      className="text-xs font-mono h-9 sm:h-8"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-conn-headers" className="text-xs">
                    Cabeceras HTTP extra (JSON, opcional)
                  </Label>
                  <textarea
                    id="edit-conn-headers"
                    rows={2}
                    value={editExtraHeaders}
                    onChange={(e) => setEditExtraHeaders(e.target.value)}
                    placeholder='{"HTTP-Referer": "https://tu-app.com", "X-Title": "CalibrAI"}'
                    className="flex w-full rounded-sm border border-input bg-background px-2.5 py-1.5 text-xs font-mono text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-conn-extra-body" className="text-xs">
                    Parámetros extra body (JSON, opcional)
                  </Label>
                  <textarea
                    id="edit-conn-extra-body"
                    rows={2}
                    value={editExtraBody}
                    onChange={(e) => setEditExtraBody(e.target.value)}
                    placeholder='{"chat_template_kwargs": {"enable_thinking": false}}'
                    className="flex w-full rounded-sm border border-input bg-background px-2.5 py-1.5 text-xs font-mono text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="edit-conn-key" className="text-xs font-semibold">
                  API-Key ({editTarget?.provider.toUpperCase()})
                </Label>
                <div className="relative">
                  <Input
                    id="edit-conn-key"
                    type={showEditKey ? "text" : "password"}
                    value={editApiKey}
                    onChange={(e) => setEditApiKey(e.target.value)}
                    placeholder="Pega una nueva API-Key para reemplazar la actual"
                    className="text-xs font-mono h-9 pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditKey((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showEditKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Pega una nueva clave para sustituirla o déjala como está para conservar la actual.
                </p>
              </div>
            )}

            {editError && <p className="text-xs text-destructive font-medium">{editError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditTarget(null)}>
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={isSavingEdit} className="gap-1.5">
                {isSavingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Pencil className="w-3.5 h-3.5" />}
                <span>Guardar cambios</span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-sm bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold text-destructive flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              <span>Eliminar perfil de conexión</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              ¿Seguro que quieres eliminar el perfil <strong>{deleteTarget?.name}</strong>? Los usuarios con los que lo hayas compartido perderán el acceso.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="gap-1.5"
            >
              {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              <span>Eliminar</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <SharedAccessModal
        isOpen={Boolean(sharedAccessTarget)}
        onClose={() => setSharedAccessTarget(null)}
        resourceTypeLabel="Perfil de Conexión"
        resourceName={sharedAccessTarget?.name || ""}
        isOwner={!sharedAccessTarget?.is_shared}
        sharedBy={sharedAccessTarget?.owner_username}
        recipientShareMode="shared"
        hideModeSelect={true}
        loadShares={async () => {
          if (!sharedAccessTarget) return [];
          const rows = await fetchProfileShares(sharedAccessTarget.id);
          return rows.map((r) => ({
            id: r.id,
            target_user_id: r.target_user_id,
            target_username: r.target_username,
            share_mode: "shared",
            status: "accepted",
            extraInfo: r.max_vram_gb != null ? `VRAM máx: ${r.max_vram_gb} GB` : null,
          }));
        }}
        onRevokeShare={async (shareId) => {
          if (!sharedAccessTarget) return;
          await revokeProfileShare(sharedAccessTarget.id, shareId);
        }}
        onChanged={loadProfiles}
      />
    </>
  );
};
