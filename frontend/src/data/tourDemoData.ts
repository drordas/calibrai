import {
  DatasetSummary,
  ExperimentSummary,
  ModelBenchmarkSummary,
  ModelCatalogItem,
  PaginatedRowsResponse,
  PairwiseComparison,
} from "../types";
import type { CompatibleGroundTruth } from "../services/api";

export const TOUR_DEMO_DATASET_ID = "__tour_demo_dataset__";
export const TOUR_DEMO_GT_ID = "__tour_demo_gt__";

export const TOUR_DEMO_DATASET: DatasetSummary = {
  id: TOUR_DEMO_DATASET_ID,
  name: "demo_evaluacion_clinica.csv",
  filename: "demo_evaluacion_clinica.csv",
  format: "csv",
  total_rows: 120,
  size_bytes: 28400,
  is_sample: false,
  is_ground_truth: false,
  detected_id_column: "caso_id",
  columns: [
    {
      name: "caso_id",
      data_type: "string",
      sample_values: ["CASO-001", "CASO-002"],
      null_count: 0,
      unique_count: 120,
      is_unique: true,
      is_id_candidate: true,
    },
    {
      name: "informe_clinico",
      data_type: "string",
      sample_values: ["Fiebre moderada y tos seca...", "Dolor torácico opresivo..."],
      null_count: 0,
      is_unique: false,
      is_id_candidate: false,
    },
    {
      name: "contexto_paciente",
      data_type: "string",
      sample_values: ["Varón, 42 años", "Mujer, 67 años"],
      null_count: 0,
      is_unique: false,
      is_id_candidate: false,
    },
    {
      name: "umbral_riesgo",
      data_type: "float64",
      sample_values: ["5.0", "7.5"],
      null_count: 0,
      is_unique: false,
      is_id_candidate: false,
    },
  ],
};

export const TOUR_DEMO_GT_DATASET: DatasetSummary = {
  id: TOUR_DEMO_GT_ID,
  name: "demo_ground_truth_experto.csv",
  filename: "demo_ground_truth_experto.csv",
  format: "csv",
  total_rows: 120,
  size_bytes: 14200,
  is_sample: false,
  is_ground_truth: true,
  detected_id_column: "caso_id",
  columns: [
    {
      name: "caso_id",
      data_type: "string",
      sample_values: ["CASO-001", "CASO-002"],
      null_count: 0,
      unique_count: 120,
      is_unique: true,
      is_id_candidate: true,
    },
    {
      name: "ground_truth.nota_clinica",
      data_type: "float64",
      sample_values: ["7.5", "9.0"],
      null_count: 0,
    },
    {
      name: "ground_truth.nota_riesgo",
      data_type: "float64",
      sample_values: ["6.0", "8.5"],
      null_count: 0,
    },
    {
      name: "ground_truth.categoria",
      data_type: "string",
      sample_values: ["MEDIO", "ALTO"],
      null_count: 0,
    },
  ],
};

export const TOUR_DEMO_COMPAT_GT: CompatibleGroundTruth[] = [
  {
    dataset_id: TOUR_DEMO_GT_ID,
    dataset_name: "demo_ground_truth_experto.csv",
    filename: "demo_ground_truth_experto.csv",
    common_ids_count: 120,
    total_ground_truth_ids: 120,
    overlap_percentage: 100,
    dimensions_count: 3,
    schema: {
      dimensions: [
        { name: "nota_clinica", type: "number" },
        { name: "nota_riesgo", type: "number" },
        { name: "categoria", type: "string" },
      ],
    },
  },
];

export const TOUR_DEMO_ROWS: PaginatedRowsResponse = {
  dataset_id: TOUR_DEMO_DATASET_ID,
  total_rows: 120,
  offset: 0,
  limit: 25,
  columns: ["caso_id", "informe_clinico", "contexto_paciente", "umbral_riesgo"],
  rows: [
    {
      caso_id: "CASO-001",
      informe_clinico: "Paciente con fiebre moderada (38.2°C) y tos seca de 48h de evolución. Saturación 97%.",
      contexto_paciente: "Varón, 42 años, sin antecedentes respiratorios crónicos.",
      umbral_riesgo: 5.0,
    },
    {
      caso_id: "CASO-002",
      informe_clinico: "Dolor torácico opresivo irradiado a brazo izquierdo con sudoración fría.",
      contexto_paciente: "Mujer, 67 años, hipertensión arterial controlada.",
      umbral_riesgo: 7.5,
    },
    {
      caso_id: "CASO-003",
      informe_clinico: "Control rutinario post-operatorio sin signos de infección ni dolor agudo.",
      contexto_paciente: "Varón, 29 años, apendicectomía hace 10 días.",
      umbral_riesgo: 3.0,
    },
    {
      caso_id: "CASO-004",
      informe_clinico: "Cefalea tensional leve tras jornada laboral prolongada, sin focalidad neurológica.",
      contexto_paciente: "Mujer, 35 años, sin alergias conocidas.",
      umbral_riesgo: 4.0,
    },
  ],
};

export const TOUR_DEMO_SYSTEM_PROMPT =
  "Eres un evaluador clínico experto. Analiza el informe con rigor, objetividad y siguiendo estrictamente la escala solicitada.";

export const TOUR_DEMO_TEMPLATE = `Evalúa el siguiente informe clínico teniendo en cuenta el contexto del paciente.

Informe clínico:
{informe_clinico}

Contexto del paciente:
{contexto_paciente}

Ejemplo de evaluación esperada:
NOTA_CLINICA: 7.5
NOTA_RIESGO: 6.0
CATEGORIA: MEDIO

Responde exactamente con los siguientes campos:
NOTA_CLINICA: <valor numérico 0-10>
NOTA_RIESGO: <valor numérico 0-10>
CATEGORIA: <BAJO | MEDIO | ALTO>

\`\`\`json
{
  "nota_clinica": "number",
  "nota_riesgo": "number",
  "categoria": ["BAJO", "MEDIO", "ALTO"]
}
\`\`\`

\`\`\`evaluation-spec
task_type: custom
ground_truth_col: ""
output_schema:
  nota_clinica: "number"
  nota_riesgo: "number"
  categoria: ["BAJO", "MEDIO", "ALTO"]
computed_specs:
  - name: media_final
    function: promedio
    arguments: ["nota_clinica", "nota_riesgo"]
    description: "Promedio entre puntuación clínica y de riesgo"
\`\`\`
`;

export const TOUR_DEMO_MODELS: ModelCatalogItem[] = [
  {
    id: "demo/gpt-4o-mini",
    name: "GPT-4o Mini (Demo)",
    provider: "openai",
    is_local: false,
    context_window: 128000,
    cost_per_million_input: 0.15,
    cost_per_million_output: 0.6,
    is_available: true,
    description: "Modelo rápido para evaluación estructurada",
  },
  {
    id: "demo/llama-3.3-70b",
    name: "Llama 3.3 70B (Demo)",
    provider: "ollama",
    is_local: true,
    context_window: 131072,
    cost_per_million_input: 0,
    cost_per_million_output: 0,
    is_available: true,
    description: "Modelo local de referencia",
  },
];

export const TOUR_DEMO_EXPERIMENTS: ExperimentSummary[] = [
  {
    id: "__tour_demo_exp_1__",
    name: "Demo · Triaje Clínico Multi-Modelo",
    dataset_id: TOUR_DEMO_DATASET_ID,
    dataset_name: "demo_evaluacion_clinica.csv",
    model_ids: ["demo/gpt-4o-mini", "demo/llama-3.3-70b"],
    task_type: "custom",
    sample_size: 120,
    execution_mode: "parallel",
    status: "completed",
    current_model_index: 2,
    current_sample_index: 120,
    total_samples: 120,
    progress_pct: 100,
    created_at: new Date().toISOString(),
  },
  {
    id: "__tour_demo_tpl_1__",
    name: "Demo · Plantilla Evaluación Clínica",
    dataset_id: TOUR_DEMO_DATASET_ID,
    dataset_name: "demo_evaluacion_clinica.csv",
    model_ids: ["demo/gpt-4o-mini"],
    task_type: "custom",
    sample_size: 120,
    execution_mode: "sequential",
    status: "draft",
    current_model_index: 0,
    current_sample_index: 0,
    total_samples: 120,
    progress_pct: 0,
    created_at: new Date().toISOString(),
  },
];

export const TOUR_DEMO_SUMMARIES: Record<string, ModelBenchmarkSummary> = {
  "demo/gpt-4o-mini": {
    model_id: "demo/gpt-4o-mini",
    model_name: "GPT-4o Mini (Demo)",
    total_samples: 120,
    mean_latency_ms: 640,
    throughput_tokens_sec: 82.4,
    total_cost_usd: 0.042,
    json_validity_rate: 0.983,
    success_rate: 0.983,
    internal_consistency_score: 0.91,
    metric_cards: [
      {
        id: "accuracy",
        label: "Exactitud",
        value: 0.91,
        formatted: "91.0%",
        unit: "%",
        higher_is_better: true,
        description: "Acierto frente al Ground Truth clínico",
      },
      {
        id: "kappa",
        label: "Cohen's Kappa",
        value: 0.86,
        formatted: "0.86",
        unit: "",
        higher_is_better: true,
        description: "Concordancia corregida por azar",
      },
    ],
  },
  "demo/llama-3.3-70b": {
    model_id: "demo/llama-3.3-70b",
    model_name: "Llama 3.3 70B (Demo)",
    total_samples: 120,
    mean_latency_ms: 1420,
    throughput_tokens_sec: 44.1,
    total_cost_usd: 0.0,
    json_validity_rate: 0.958,
    success_rate: 0.958,
    internal_consistency_score: 0.87,
    metric_cards: [
      {
        id: "accuracy",
        label: "Exactitud",
        value: 0.87,
        formatted: "87.0%",
        unit: "%",
        higher_is_better: true,
        description: "Acierto frente al Ground Truth clínico",
      },
      {
        id: "kappa",
        label: "Cohen's Kappa",
        value: 0.81,
        formatted: "0.81",
        unit: "",
        higher_is_better: true,
        description: "Concordancia corregida por azar",
      },
    ],
  },
};

export const TOUR_DEMO_PAIRWISE: PairwiseComparison[] = [
  {
    model_a: "demo/gpt-4o-mini",
    model_b: "demo/llama-3.3-70b",
    cohens_kappa: 0.84,
    polarity_count_agreement: 0.89,
    raw_agreement_rate: 0.89,
    samples_compared: 115,
  },
];
