import React, { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "../i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ChevronLeft,
  ChevronRight,
  X,
  Sparkles,
  RotateCcw,
  SkipForward,
  PlayCircle,
  Film,
  Download,
  Captions,
} from "lucide-react";

export const APP_TOUR_STORAGE_KEY = "calibrai_app_tour_v1_completed";

export interface TutorialVideoItem {
  id: string;
  title: string;
  shortTitle: string;
  description: string;
  src: string;
  subtitlesSrc?: string;
  subtitlesLang?: string;
  subtitlesLabel?: string;
}

export const CALIBRAI_TUTORIAL_VIDEOS: TutorialVideoItem[] = [
  {
    id: "video-paso0-panel",
    title: "1. Panel Principal: Experimentos, Plantillas y Paginación",
    shortTitle: "1. Panel Principal",
    description:
      "Recorrido actualizado por el panel principal: KPIs (I–IV), Crear Experimento/Plantilla, Datasets, Conexiones, Comparar / Estabilidad, árbol GitMerge y paginación.",
    src: "/tutorials/es/video0_panel_principal.mp4",
  },
  {
    id: "video-paso0b-datasets-conexiones",
    title: "2. Datasets, Prompts, Conexiones y Compartir",
    shortTitle: "2. Datasets y Conexiones",
    description:
      "Gestiona corpus y prompts guardados, configura servidores Ollama/Cloud y comparte experimentos con otros usuarios.",
    src: "/tutorials/es/video10_datasets_conexiones.mp4",
  },
  {
    id: "video-paso1-dataset",
    title: "3. Crear Experimento, Dataset, Ground Truth y Roles",
    shortTitle: "3. Dataset y Roles",
    description:
      "Sube demo_dataset.csv y demo_ground.csv, y asigna los roles ID, MUESTRA, CONTEXTO y SPEC.",
    src: "/tutorials/es/video1_dataset_gt_roles.mp4",
  },
  {
    id: "video-paso2-prompt",
    title: "4. Prompt, Modo JSON, Prompt de Salida y JSON Schema",
    shortTitle: "4. Prompt y JSON",
    description:
      "Configura Sistema, Instrucciones con variables, Ejemplos (opcional), interruptor JSON directo, Prompt de Salida y JSON Schema.",
    src: "/tutorials/es/video2_prompt_y_json.mp4",
  },
  {
    id: "video-paso2-spec",
    title: "5. Creación completa de una Evaluation SPEC desde 0",
    shortTitle: "5. SPEC desde 0",
    description:
      "Flujo completo en el Constructor de SPEC: nombra la variable, elige función (Promedio), asigna todas las variables en los huecos, añade descripción y guárdala.",
    src: "/tutorials/es/video3_spec_desde_cero.mp4",
  },
  {
    id: "video-paso3-modelos",
    title: "6. Selección de Modelos LLM (Ollama y Cloud)",
    shortTitle: "6. Modelos LLM",
    description:
      "Añade y selecciona modelos Ollama o cloud (Gemini con temperatura configurable), revisa VRAM/KV cache, batch, política de reintentos y caché persistente.",
    src: "/tutorials/es/video4_modelos_llm.mp4",
  },
  {
    id: "video-paso4-lanzar",
    title: "7. Configuración, Batería Metodológica y Lanzamiento",
    shortTitle: "7. Lanzar Estudio",
    description:
      "Configura nombre y estrategia, Ground Truth Baseline, las Baterías Metodológicas de Validación y el resumen antes de lanzar.",
    src: "/tutorials/es/video5_lanzar_experimento.mp4",
  },
  {
    id: "video-paso5-ejecucion",
    title: "8. Experimento en Ejecución: Pausar, Reiniciar y Fallos",
    shortTitle: "8. Ejecución y Fallos",
    description:
      "Supervisa un experimento en curso con métricas parciales en vivo (Parcial X/Y), bloque desplegable de reintento automático, pausa/reanudación y reintentos.",
    src: "/tutorials/es/video6_experimento_ejecucion.mp4",
  },
  {
    id: "video-paso6-subexperimentos",
    title: "9. Subexperimentos, Árbol de Versiones y Reordenación",
    shortTitle: "9. Subexperimentos",
    description:
      "Gestiona variaciones dentro de un mismo experimento (árbol GitMerge (1)───(2)───(3)), dataset bloqueado, reordenación ↑/↓ y vincular/desvincular.",
    src: "/tutorials/es/video7_subexperimentos_arbol.mp4",
  },
  {
    id: "video-paso7-resultados",
    title: "10. Resultados, Configuración de Modelos, Exportar y Aserciones",
    shortTitle: "10. Resultados y Exportar",
    description:
      "Panel unificado Configuración de Modelos (Ollama + Cloud), edición en línea, menú Exportar (.json, .tex LaTeX, Manifiesto reproducible) y Reglas / Aserciones.",
    src: "/tutorials/es/video8_resultados_config_exportar.mp4",
  },
  {
    id: "video-paso7b-pilares-matriz",
    title: "11. Validación Metodológica (Pilares I–IV), Ajuste y Matriz",
    shortTitle: "11. Pilares y Matriz",
    description:
      "Explora los 4 pilares psicométricos, ajusta el marco metodológico para recalcular en caliente y revisa la matriz de concordancia.",
    src: "/tutorials/es/video11_pilares_matriz_auditoria.mp4",
  },
  {
    id: "video-paso8-comparar",
    title: "12. Comparar N-way, Pilares (I–IV), Matriz Global y Estabilidad",
    shortTitle: "12. Comparar y Estabilidad",
    description:
      "Compara 2 o más experimentos/versiones del mismo dataset en Métricas, Pilares (I–IV), Matriz global (κ, IC 95%, McNemar/Bowker) y Estabilidad (k ejecuciones).",
    src: "/tutorials/es/video9_comparar_estabilidad.mp4",
  },
  {
    id: "video-paso9-perfil-tema",
    title: "13. Notificaciones, Perfil, Idiomas (ES/UK/USA) y Modo Oscuro",
    shortTitle: "13. Perfil y Tema",
    description:
      "Revisa notificaciones, configura tu perfil de usuario, cambia de idioma y alterna entre modo claro y oscuro.",
    src: "/tutorials/es/video12_perfil_idioma_tema.mp4",
  },
];

const useTutorialVideos = (): TutorialVideoItem[] => {
  const { language, t } = useTranslation();
  const langDir = language === "es" ? "es" : "en";
  const subtitlesLang = language === "es" ? "es" : language === "uk" ? "en-GB" : "en-US";
  const subtitlesLabel = language === "es" ? "Español" : "English";
  const withSubs = (
    id: string,
    title: string,
    shortTitle: string,
    description: string,
    fileBase: string
  ): TutorialVideoItem => ({
    id,
    title,
    shortTitle,
    description,
    src: `/tutorials/${langDir}/${fileBase}.mp4?v=20261229d`,
    subtitlesSrc: `/tutorials/${langDir}/${fileBase}.vtt?v=20261229d`,
    subtitlesLang,
    subtitlesLabel,
  });
  return [
    withSubs("video-paso0-panel", t("tutorials.v0Title"), t("tutorials.v0Short"), t("tutorials.v0Desc"), "video0_panel_principal"),
    withSubs("video-paso0b-datasets-conexiones", t("tutorials.v10Title"), t("tutorials.v10Short"), t("tutorials.v10Desc"), "video10_datasets_conexiones"),
    withSubs("video-paso1-dataset", t("tutorials.v1Title"), t("tutorials.v1Short"), t("tutorials.v1Desc"), "video1_dataset_gt_roles"),
    withSubs("video-paso2-prompt", t("tutorials.v2Title"), t("tutorials.v2Short"), t("tutorials.v2Desc"), "video2_prompt_y_json"),
    withSubs("video-paso2-spec", t("tutorials.v3Title"), t("tutorials.v3Short"), t("tutorials.v3Desc"), "video3_spec_desde_cero"),
    withSubs("video-paso3-modelos", t("tutorials.v4Title"), t("tutorials.v4Short"), t("tutorials.v4Desc"), "video4_modelos_llm"),
    withSubs("video-paso4-lanzar", t("tutorials.v5Title"), t("tutorials.v5Short"), t("tutorials.v5Desc"), "video5_lanzar_experimento"),
    withSubs("video-paso5-ejecucion", t("tutorials.v6Title"), t("tutorials.v6Short"), t("tutorials.v6Desc"), "video6_experimento_ejecucion"),
    withSubs("video-paso6-subexperimentos", t("tutorials.v7Title"), t("tutorials.v7Short"), t("tutorials.v7Desc"), "video7_subexperimentos_arbol"),
    withSubs("video-paso7-resultados", t("tutorials.v8Title"), t("tutorials.v8Short"), t("tutorials.v8Desc"), "video8_resultados_config_exportar"),
    withSubs("video-paso7b-pilares-matriz", t("tutorials.v11Title"), t("tutorials.v11Short"), t("tutorials.v11Desc"), "video11_pilares_matriz_auditoria"),
    withSubs("video-paso8-comparar", t("tutorials.v9Title"), t("tutorials.v9Short"), t("tutorials.v9Desc"), "video9_comparar_estabilidad"),
    withSubs("video-paso9-perfil-tema", t("tutorials.v12Title"), t("tutorials.v12Short"), t("tutorials.v12Desc"), "video12_perfil_idioma_tema"),
  ];
};

export type AdvanceTrigger =
  | { type: "next" }
  | { type: "click"; selector?: string }
  | { type: "input"; minLength?: number }
  | { type: "route-change"; to: string };

export interface TourStep {
  id: string;
  route: string;
  target: string;
  title: string;
  content: string;
  videoId?: string;
  placement?: "top" | "bottom" | "left" | "right" | "auto";
  preAction?: {
    clickTarget?: string;
    run?: () => void;
    waitMs?: number;
  };
  advanceOn: AdvanceTrigger;
}

export interface InteractiveTour {
  id: string;
  title: string;
  description: string;
  estimatedMinutes: number;
  steps: TourStep[];
}

export const CALIBRAI_TOURS: InteractiveTour[] = [
  {
    id: "dashboard-overview",
    title: "Recorrido por el Panel Principal",
    description:
      "Conoce las áreas clave del tablero: KPIs, datasets, conexiones LLM, plantillas y catálogo.",
    estimatedMinutes: 2,
    steps: [
      {
        id: "dash-kpis",
        route: "#dashboard",
        target: "tour-kpis",
        title: "Resumen de Experimentos",
        content:
          "Aquí visualizas de un vistazo el total de experimentos, los que están en ejecución, en cola o pausados y los completados.",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "dash-datasets",
        route: "#dashboard",
        target: "tour-datasets",
        title: "Datasets y Prompts",
        content:
          "Sube tus archivos CSV/Excel de evaluación y Ground Truth, o gestiona tus prompts guardados y compartidos.",
        placement: "right",
        advanceOn: { type: "next" },
      },
      {
        id: "dash-connections",
        route: "#dashboard",
        target: "tour-connections",
        title: "Conexiones LLM Seguras",
        content:
          "Configura tus proveedores en la nube (OpenAI, Gemini, Anthropic, Groq) con claves cifradas o tus instancias locales de Ollama.",
        placement: "right",
        advanceOn: { type: "next" },
      },
      {
        id: "dash-templates",
        route: "#dashboard",
        target: "tour-new-template",
        title: "Plantillas Reutilizables",
        content:
          "Crea plantillas con dataset, prompt, esquema JSON y métricas listas para reutilizar en nuevos experimentos.",
        placement: "right",
        advanceOn: { type: "next" },
      },
      {
        id: "dash-catalog",
        route: "#dashboard",
        target: "tour-catalog",
        title: "Catálogo y Filtros",
        content:
          "Alterna entre Registro I (Experimentos) y Registro II (Plantillas), filtra por estado y consulta la fecha de creación de cada elemento.",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
    ],
  },
  {
    id: "create-experiment",
    title: "Crear y Lanzar un Experimento (4 Pasos)",
    description:
      "Recorre el asistente completo: dataset, diseño detallado del prompt, JSON Schema, Evaluation SPECS, modelos y lanzamiento.",
    estimatedMinutes: 5,
    steps: [
      {
        id: "exp-start",
        route: "#dashboard",
        target: "tour-new-experiment",
        title: "Iniciar Nuevo Experimento",
        content:
          "Pulsa en 'Crear Experimento' para iniciar un experimento desde cero o a partir de una plantilla guardada.",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step1-upload",
        route: "#wizard/step-1",
        target: "tour-ds-upload",
        title: "Paso 1 · Subir un Dataset (Corpus)",
        content:
          "Al subir un archivo (CSV, Excel, JSON o JSONL), CalibrAI lo procesa automáticamente, detecta sus columnas, tipos y posibles claves ID, y lo deja listo para previsualizar.",
        videoId: "video-paso1-dataset",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step1-corpus",
        route: "#wizard/step-1",
        target: "tour-ds-corpus",
        title: "Paso 1 · Selección y Vista Previa del Corpus",
        content:
          "Aquí eliges el dataset de trabajo (en este tutorial usamos el dataset ficticio 'demo_evaluacion_clinica.csv'). Al seleccionarlo se cargan sus métricas de filas/columnas y puedes inspeccionar o buscar registros.",
        videoId: "video-paso1-dataset",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step1-gt",
        route: "#wizard/step-1",
        target: "tour-ds-gt",
        title: "Paso 1 · Carga de Dataset Ground Truth",
        content:
          "Pulsa 'Subir Ground Truth' para cargar la referencia humana (opcional). CalibrAI cruza automáticamente los ID con el corpus y muestra los Ground Truth compatibles junto con sus dimensiones evaluables.",
        videoId: "video-paso1-dataset",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step1-columns",
        route: "#wizard/step-1",
        target: "tour-ds-columns",
        title: "Paso 1 · Elección de Columnas y Roles",
        content:
          "Asigna un rol a cada columna: ID (empareja con Ground Truth), MUESTRA (dato principal evaluado por el modelo, obligatorio), CONTEXTO (variables auxiliares para el prompt) y SPEC (variables de entrada para fórmulas o reglas).",
        videoId: "video-paso1-dataset",
        placement: "top",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step1-continue",
        route: "#wizard/step-1",
        target: "tour-step1-continue",
        title: "Avanzar al Editor de Prompt",
        content:
          "Cuando hayas asignado al menos la columna MUESTRA (e ID si usas Ground Truth), este botón habilita el paso al editor de prompts y SPEC.",
        placement: "top",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-system",
        route: "#wizard/step-2",
        target: "tour-prompt-system",
        title: "Paso 2 · 1. Prompt (i) Sistema",
        content:
          "Define el rol, tono y reglas globales del modelo (System Prompt) que se enviarán al inicio de cada evaluación.",
        videoId: "video-paso2-prompt",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-instructions",
        route: "#wizard/step-2",
        target: "tour-prompt-instructions",
        title: "Paso 2 · 1. Prompt (ii) Instrucciones",
        content:
          "Redacta las instrucciones principales de la tarea. Escribe '{' para insertar dinámicamente columnas MUESTRA o CONTEXTO del dataset.",
        videoId: "video-paso2-prompt",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-examples",
        route: "#wizard/step-2",
        target: "tour-prompt-examples",
        title: "Paso 2 · 1. Prompt (iii) Ejemplos",
        content:
          "Sección opcional para incluir ejemplos few-shot (también admite variables '{...}') que orienten el criterio y estilo del modelo.",
        videoId: "video-paso2-prompt",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-json-switch",
        route: "#wizard/step-2",
        target: "tour-prompt-json-switch",
        title: "Paso 2 · Salida en JSON directamente",
        content:
          "Activa este interruptor si quieres que el modelo responda directamente en JSON siguiendo '2. Estructura de Salida'. Si lo activas, se ocultará '(iv) Prompt de Salida'.",
        videoId: "video-paso2-prompt",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-output",
        route: "#wizard/step-2",
        target: "tour-prompt-output",
        title: "Paso 2 · 1. Prompt (iv) Prompt de Salida",
        content:
          "Con el modo JSON directo desactivado, define aquí la plantilla de bloques o claves ('CLAVE: <valor>') que estructurará la respuesta del modelo.",
        videoId: "video-paso2-prompt",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-schema",
        route: "#wizard/step-2",
        target: "tour-prompt-schema",
        title: "Paso 2 · 2. Estructura de Salida (JSON Schema)",
        content:
          "Muestra el JSON Schema asignado para extraer y validar campos. Pulsa 'Generar JSON' (Desde Ground Truth, Constructor Visual, Detectar desde Prompt de Salida o Manualmente) y usa 'Auto-reparar' si hay desajustes.",
        videoId: "video-paso2-prompt",
        placement: "top",
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-specs",
        route: "#wizard/step-2",
        target: "tour-prompt-add-spec",
        title: "Paso 2 · 3. Evaluation SPECS (Añadir SPEC)",
        content:
          "Pulsa este botón para abrir el Constructor de SPEC visual: podrás crear fórmulas matemáticas o reglas condicionales IF/ELSE sin escribir código.",
        videoId: "video-paso2-spec",
        placement: "top",
        preAction: {
          run: () => {
            window.dispatchEvent(
              new CustomEvent("calibrai:tour-spec-modal", { detail: { open: false } })
            );
          },
          waitMs: 80,
        },
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step2-specs-example",
        route: "#wizard/step-2",
        target: "tour-spec-modal-content",
        title: "Paso 2 · Ejemplo real: Crear una SPEC",
        content:
          "Así se crea una SPEC en el Constructor visual: 1) Escribe un nombre (ej. 'media_final'), 2) Elige una función (aquí 'Promedio') o regla IF/ELSE y selecciona las variables de salida (ej. 'nota_a', 'nota_b'), y 3) Pulsa 'Añadir SPEC' para que CalibrAI la calcule automáticamente.",
        videoId: "video-paso2-spec",
        placement: "bottom",
        preAction: {
          run: () => {
            window.dispatchEvent(
              new CustomEvent("calibrai:tour-spec-modal", { detail: { open: true } })
            );
          },
          waitMs: 180,
        },
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step3-models",
        route: "#wizard/step-3",
        target: "tour-step3-models",
        title: "Paso 3: Selección de Modelos",
        content:
          "Elige uno o varios modelos LLM (en la nube o locales) para comparar sus respuestas y métricas en paralelo o secuencial.",
        placement: "bottom",
        preAction: {
          run: () => {
            window.dispatchEvent(
              new CustomEvent("calibrai:tour-spec-modal", { detail: { open: false } })
            );
          },
          waitMs: 80,
        },
        advanceOn: { type: "next" },
      },
      {
        id: "exp-step4-launch",
        route: "#wizard/step-4",
        target: "tour-step4-launch",
        title: "Paso 4: Metodología y Lanzamiento",
        content:
          "Ajusta las baterías metodológicas (Pilares 1–4), el tamaño de muestra y pulsa 'Lanzar Experimento' para iniciar la evaluación.",
        placement: "top",
        advanceOn: { type: "next" },
      },
    ],
  },
  {
    id: "results-audit",
    title: "Analizar Resultados y Auditoría",
    description:
      "Aprende a interpretar el ranking, las especificaciones computadas, la Matriz 1vs1 y los modales de auditoría.",
    estimatedMinutes: 2,
    steps: [
      {
        id: "res-tabs",
        route: "#results/leaderboard",
        target: "tour-results-tabs",
        title: "Vistas de Resultados",
        content:
          "Cambia entre el Tablero Comparativo, la Matriz 1vs1 entre pares de modelos y la Validación Metodológica.",
        placement: "bottom",
        advanceOn: { type: "next" },
      },
    ],
  },
];

interface AppTutorialProps {
  activeTour: InteractiveTour | null;
  currentRoute: string;
  onNavigateRoute: (route: string) => void;
  onCloseTour: (tourId: string, reason: "completed" | "dismissed") => void;
  onOpenVideo?: (videoId: string) => void;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const TOUR_THEME_STYLE: React.CSSProperties = {
  ["--tour-bg" as any]: "hsl(var(--card))",
  ["--tour-fg" as any]: "hsl(var(--card-foreground))",
  ["--tour-accent" as any]: "hsl(var(--primary))",
  ["--tour-border" as any]: "hsl(var(--border))",
  ["--tour-muted" as any]: "hsl(var(--muted-foreground))",
};

export const AppTutorial: React.FC<AppTutorialProps> = ({
  activeTour,
  currentRoute,
  onNavigateRoute,
  onCloseTour,
  onOpenVideo,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [targetTimedOut, setTargetTimedOut] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const preActionRanRef = useRef<string | null>(null);

  const steps = activeTour?.steps || [];
  const currentStep = steps[stepIdx] || null;

  useEffect(() => {
    setStepIdx(0);
    setRect(null);
    setTargetTimedOut(false);
    preActionRanRef.current = null;
  }, [activeTour?.id]);

  // Navigate automatically when step requires another route
  useEffect(() => {
    if (!activeTour || !currentStep) return;
    const reqBase = currentStep.route.replace(/^#/, "");
    const curBase = currentRoute.replace(/^#/, "");
    if (reqBase && !curBase.startsWith(reqBase)) {
      onNavigateRoute(currentStep.route);
    }
  }, [activeTour, currentStep, currentRoute, onNavigateRoute]);

  const handleNext = useCallback(() => {
    if (!activeTour) return;
    if (stepIdx >= steps.length - 1) {
      onCloseTour(activeTour.id, "completed");
    } else {
      setTargetTimedOut(false);
      preActionRanRef.current = null;
      setStepIdx((prev) => prev + 1);
    }
  }, [activeTour, stepIdx, steps.length, onCloseTour]);

  const handlePrev = useCallback(() => {
    setTargetTimedOut(false);
    preActionRanRef.current = null;
    setStepIdx((prev) => Math.max(0, prev - 1));
  }, []);

  // Locate target element (with preAction + 5000ms timeout recovery + ResizeObserver/scroll/resize)
  useEffect(() => {
    if (!activeTour || !currentStep) return;
    setTargetTimedOut(false);
    setRect(null);

    let observer: ResizeObserver | null = null;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;
    let preActionTimer: number | null = null;
    let cleanupTrigger: (() => void) | null = null;
    let cancelled = false;

    const updateRectFromEl = (el: HTMLElement) => {
      if (cancelled) return;
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };

    const bindListenersToEl = (el: HTMLElement) => {
      updateRectFromEl(el);
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      window.setTimeout(() => updateRectFromEl(el), 220);

      observer = new ResizeObserver(() => updateRectFromEl(el));
      observer.observe(el);

      const onWinChange = () => updateRectFromEl(el);
      window.addEventListener("resize", onWinChange);
      window.addEventListener("scroll", onWinChange, true);

      // AdvanceTrigger listeners with clean teardown
      const adv = currentStep.advanceOn;
      if (adv.type === "click") {
        const triggerEl = adv.selector
          ? (document.querySelector(adv.selector) as HTMLElement | null) || el
          : el;
        const onClick = () => handleNext();
        triggerEl.addEventListener("click", onClick, { once: true });
        cleanupTrigger = () => {
          triggerEl.removeEventListener("click", onClick);
          window.removeEventListener("resize", onWinChange);
          window.removeEventListener("scroll", onWinChange, true);
        };
      } else if (adv.type === "input") {
        const minLen = adv.minLength ?? 1;
        const onInput = (e: Event) => {
          const val = ((e.target as HTMLInputElement | HTMLTextAreaElement)?.value || "").trim();
          if (val.length >= minLen) handleNext();
        };
        el.addEventListener("input", onInput);
        cleanupTrigger = () => {
          el.removeEventListener("input", onInput);
          window.removeEventListener("resize", onWinChange);
          window.removeEventListener("scroll", onWinChange, true);
        };
      } else {
        cleanupTrigger = () => {
          window.removeEventListener("resize", onWinChange);
          window.removeEventListener("scroll", onWinChange, true);
        };
      }
    };

    const tryFindTarget = () => {
      if (cancelled) return false;
      const el = document.querySelector(`[data-tour="${currentStep.target}"]`) as HTMLElement | null;
      if (el) {
        if (timeoutTimer) window.clearTimeout(timeoutTimer);
        if (pollTimer) window.clearInterval(pollTimer);
        bindListenersToEl(el);
        return true;
      }
      return false;
    };

    const startPolling = () => {
      if (tryFindTarget()) return;
      pollTimer = window.setInterval(() => {
        tryFindTarget();
      }, 150);
      timeoutTimer = window.setTimeout(() => {
        if (pollTimer) window.clearInterval(pollTimer);
        if (!cancelled) setTargetTimedOut(true);
      }, 5000);
    };

    if (currentStep.preAction && preActionRanRef.current !== currentStep.id) {
      preActionRanRef.current = currentStep.id;
      if (currentStep.preAction.run) {
        currentStep.preAction.run();
        preActionTimer = window.setTimeout(startPolling, currentStep.preAction.waitMs ?? 150);
      } else if (currentStep.preAction.clickTarget) {
        const preEl = document.querySelector(
          `[data-tour="${currentStep.preAction.clickTarget}"]`
        ) as HTMLElement | null;
        if (preEl) {
          preEl.click();
          preActionTimer = window.setTimeout(startPolling, currentStep.preAction.waitMs ?? 150);
        } else {
          startPolling();
        }
      } else {
        startPolling();
      }
    } else {
      startPolling();
    }

    return () => {
      cancelled = true;
      if (preActionTimer) window.clearTimeout(preActionTimer);
      if (pollTimer) window.clearInterval(pollTimer);
      if (timeoutTimer) window.clearTimeout(timeoutTimer);
      if (observer) observer.disconnect();
      if (cleanupTrigger) cleanupTrigger();
    };
  }, [activeTour, currentStep, retryToken, handleNext]);

  // Route-change auto-advance trigger
  useEffect(() => {
    if (!activeTour || !currentStep) return;
    if (currentStep.advanceOn.type === "route-change") {
      const targetRoute = currentStep.advanceOn.to.replace(/^#/, "");
      if (currentRoute.replace(/^#/, "").startsWith(targetRoute)) {
        handleNext();
      }
    }
  }, [activeTour, currentStep, currentRoute, handleNext]);

  useEffect(() => {
    if (!activeTour) {
      window.dispatchEvent(
        new CustomEvent("calibrai:tour-spec-modal", { detail: { open: false } })
      );
    }
  }, [activeTour]);

  const handleCloseAndCleanup = React.useCallback(
    (tourId: string, reason: "completed" | "dismissed") => {
      window.dispatchEvent(
        new CustomEvent("calibrai:tour-spec-modal", { detail: { open: false } })
      );
      onCloseTour(tourId, reason);
    },
    [onCloseTour]
  );

  // Keyboard navigation
  useEffect(() => {
    if (!activeTour) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleCloseAndCleanup(activeTour.id, "dismissed");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTour, handleCloseAndCleanup, handleNext, handlePrev]);

  if (!activeTour || !currentStep) return null;

  const pad = 6;
  const popWidth = Math.min(360, viewport.w - 24);
  const popEstimatedH = 225;

  let popLeft = Math.max(12, Math.round((viewport.w - popWidth) / 2));
  let popTop = Math.max(12, Math.round((viewport.h - popEstimatedH) / 2));

  if (rect) {
    const pref = currentStep.placement || "auto";
    const spaceBelow = viewport.h - (rect.top + rect.height + pad);
    const spaceAbove = rect.top - pad;
    const spaceRight = viewport.w - (rect.left + rect.width + pad);
    const spaceLeft = rect.left - pad;

    if (pref === "right" && spaceRight >= popWidth + 20 && viewport.w >= 640) {
      popLeft = rect.left + rect.width + pad + 12;
      popTop = Math.max(12, Math.min(viewport.h - popEstimatedH - 12, rect.top));
    } else if (pref === "left" && spaceLeft >= popWidth + 20 && viewport.w >= 640) {
      popLeft = Math.max(12, rect.left - pad - popWidth - 12);
      popTop = Math.max(12, Math.min(viewport.h - popEstimatedH - 12, rect.top));
    } else if ((pref === "top" || spaceBelow < popEstimatedH + 16) && spaceAbove >= popEstimatedH + 16) {
      popTop = Math.max(12, rect.top - pad - popEstimatedH - 12);
      popLeft = Math.max(12, Math.min(viewport.w - popWidth - 12, rect.left + rect.width / 2 - popWidth / 2));
    } else {
      popTop = Math.max(12, Math.min(viewport.h - popEstimatedH - 12, rect.top + rect.height + pad + 12));
      popLeft = Math.max(12, Math.min(viewport.w - popWidth - 12, rect.left + rect.width / 2 - popWidth / 2));
    }
  }

  return createPortal(
    <div
      data-tour-overlay="true"
      className="fixed inset-0 z-[120]"
      style={{ ...TOUR_THEME_STYLE, pointerEvents: "auto" }}
      role="dialog"
      aria-modal="true"
      aria-label={`Tutorial: ${currentStep.title}`}
    >
      {!rect && (
        <div
          className="fixed inset-0 bg-black/65"
          onClick={() => handleCloseAndCleanup(activeTour.id, "dismissed")}
        />
      )}

      {/* Spotlight Cutout with theme --tour-accent ring */}
      {rect && (
        <div
          className="fixed rounded-md pointer-events-none transition-all duration-200"
          style={{
            top: Math.max(4, rect.top - pad),
            left: Math.max(4, rect.left - pad),
            width: Math.min(viewport.w - 8, rect.width + pad * 2),
            height: rect.height + pad * 2,
            border: "2px solid var(--tour-accent)",
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.58), 0 0 0 4px hsl(var(--primary) / 0.25)",
          }}
        />
      )}

      {/* Host-themed Popover Card */}
      <Card
        className="fixed z-[121] p-4 space-y-3 shadow-none transition-all duration-200"
        style={{
          width: popWidth,
          top: popTop,
          left: popLeft,
          backgroundColor: "var(--tour-bg)",
          color: "var(--tour-fg)",
          borderColor: "var(--tour-border)",
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-sm bg-primary/15 text-primary shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <span className="block text-[10px] font-mono uppercase tracking-wider text-muted-foreground truncate">
                {activeTour.title}
              </span>
              <h3 className="text-sm font-serif font-bold text-foreground leading-tight">
                {currentStep.title}
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              {stepIdx + 1}/{steps.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onCloseTour(activeTour.id, "dismissed")}
              aria-label="Cerrar tutorial"
              className="h-8 w-8 sm:h-6 sm:w-6 rounded-sm text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {targetTimedOut ? (
          <div className="p-2.5 rounded-sm border border-amber-500/40 bg-amber-500/10 text-xs space-y-2">
            <p className="text-foreground font-medium">
              No se encontró el elemento destacado en esta vista tras esperar 5 segundos.
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setTargetTimedOut(false);
                  setRetryToken((t) => t + 1);
                }}
                className="h-7 px-2.5 text-xs gap-1 rounded-sm"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reintentar</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleNext}
                className="h-7 px-2.5 text-xs gap-1 rounded-sm"
              >
                <SkipForward className="w-3 h-3" />
                <span>Saltar este paso</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs leading-relaxed" style={{ color: "var(--tour-muted)" }}>
              {currentStep.content}
            </p>
            {currentStep.videoId && onOpenVideo && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenVideo(currentStep.videoId!)}
                className="w-full h-8 text-xs gap-1.5 justify-center border-primary/40 text-primary hover:bg-primary/10 rounded-sm"
              >
                <PlayCircle className="w-3.5 h-3.5" />
                <span>Ver vídeo paso a paso de esta sección</span>
              </Button>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => onCloseTour(activeTour.id, "dismissed")}
            className="h-auto p-0 text-[11px] text-muted-foreground hover:text-foreground"
          >
            Saltar tutorial
          </Button>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={stepIdx === 0}
              onClick={handlePrev}
              className="h-7 px-2.5 text-xs gap-1 rounded-sm"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Anterior</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleNext}
              className="h-7 px-3 text-xs gap-1 rounded-sm"
            >
              <span>{stepIdx === steps.length - 1 ? "Finalizar" : "Siguiente"}</span>
              {stepIdx < steps.length - 1 && <ChevronRight className="w-3.5 h-3.5" />}
            </Button>
          </div>
        </div>
      </Card>
    </div>,
    document.body
  );
};

interface TourLauncherMenuProps {
  completedTourIds: string[];
  hasActiveExperimentResults: boolean;
  onSelectTour: (tour: InteractiveTour) => void;
  onSelectVideo?: (videoId: string) => void;
}

export const TourLauncherMenuContent: React.FC<TourLauncherMenuProps> = ({
  onSelectVideo,
}) => {
  const { t } = useTranslation();
  const videos = useTutorialVideos();
  return (
    <div className="space-y-1 p-1">
      <div className="px-2 py-1.5 flex items-center gap-1.5 border-b border-border/60 mb-1">
        <Film className="w-3.5 h-3.5 text-primary shrink-0" />
        <span className="text-[11px] font-semibold text-foreground">
          {t("tutorials.menuTitle")}
        </span>
      </div>
      {videos.map((vid) => (
        <button
          key={vid.id}
          type="button"
          onClick={() => onSelectVideo?.(vid.id)}
          className="w-full text-left px-2.5 py-2 rounded-sm transition-colors space-y-0.5 hover:bg-muted cursor-pointer"
          title={vid.description}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <PlayCircle className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>{vid.title}</span>
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug">{vid.description}</p>
        </button>
      ))}
    </div>
  );
};

interface VideoTutorialModalProps {
  activeVideoId: string | null;
  onSelectVideo: (videoId: string) => void;
  onClose: () => void;
}

export const VideoTutorialModal: React.FC<VideoTutorialModalProps> = ({
  activeVideoId,
  onSelectVideo,
  onClose,
}) => {
  const { language, t } = useTranslation();
  const videos = useTutorialVideos();
  const activeVideo =
    videos.find((v) => v.id === activeVideoId) ||
    videos[0];
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !el.textTracks || el.textTracks.length === 0) return;
    for (let i = 0; i < el.textTracks.length; i++) {
      el.textTracks[i].mode = captionsEnabled ? "showing" : "hidden";
    }
  }, [captionsEnabled, activeVideo.src]);

  return (
    <Dialog open={Boolean(activeVideoId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] flex flex-col bg-card border-border rounded-sm shadow-none">
        <DialogHeader className="border-b border-border pb-3">
          <DialogTitle className="font-serif text-base font-bold text-foreground flex items-center gap-2">
            <Film className="w-4 h-4 text-primary" />
            <span>{t("tutorials.modalTitle")}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {activeVideo.description}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5 pt-1">
          {videos.map((vid) => {
            const isActive = vid.id === activeVideo.id;
            return (
              <Button
                key={vid.id}
                type="button"
                variant={isActive ? "default" : "outline"}
                size="sm"
                onClick={() => onSelectVideo(vid.id)}
                className="h-7 px-2.5 text-xs gap-1.5 rounded-sm"
              >
                <PlayCircle className="w-3.5 h-3.5" />
                <span>{vid.shortTitle}</span>
              </Button>
            );
          })}
        </div>

        <div className="flex-1 overflow-hidden rounded-sm border border-border bg-black">
          <video
            ref={videoRef}
            key={`${activeVideo.src}-${language}`}
            src={activeVideo.src}
            controls
            autoPlay
            playsInline
            onLoadedMetadata={() => {
              const el = videoRef.current;
              if (!el || !el.textTracks) return;
              for (let i = 0; i < el.textTracks.length; i++) {
                el.textTracks[i].mode = captionsEnabled ? "showing" : "hidden";
              }
            }}
            className="w-full h-full max-h-[60vh] object-contain"
          >
            {activeVideo.subtitlesSrc && (
              <track
                kind="subtitles"
                src={activeVideo.subtitlesSrc}
                srcLang={activeVideo.subtitlesLang || "es"}
                label={activeVideo.subtitlesLabel || "Español"}
                default={captionsEnabled}
              />
            )}
          </video>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-3 flex-wrap">
            <span>{t("tutorials.sampleFilesLabel")}</span>
            <a
              href="/tutorials/demo_dataset.csv"
              download="demo_dataset.csv"
              className="inline-flex items-center gap-1 text-primary hover:underline font-mono"
            >
              <Download className="w-3 h-3" />
              demo_dataset.csv
            </a>
            <a
              href="/tutorials/demo_ground.csv"
              download="demo_ground.csv"
              className="inline-flex items-center gap-1 text-primary hover:underline font-mono"
            >
              <Download className="w-3 h-3" />
              demo_ground.csv
            </a>
          </div>
          <div className="flex items-center gap-2">
            {activeVideo.subtitlesSrc && (
              <Button
                type="button"
                variant={captionsEnabled ? "default" : "outline"}
                size="sm"
                aria-pressed={captionsEnabled}
                onClick={() => setCaptionsEnabled((prev) => !prev)}
                className="h-7 px-2.5 text-xs gap-1.5 rounded-sm cursor-pointer"
                title={
                  language === "es"
                    ? "Mostrar u ocultar subtítulos"
                    : "Show or hide subtitles"
                }
              >
                <Captions className="w-3.5 h-3.5" />
                <span>
                  {captionsEnabled
                    ? `CC: ${language === "es" ? "ES" : "EN"}`
                    : "CC: OFF"}
                </span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="h-7 px-3 text-xs rounded-sm"
            >
              {t("common.close")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
