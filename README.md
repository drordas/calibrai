# CalibrAI

Reproducible scientific evaluation, statistical calibration, and psychometric auditing workbench for local (Ollama) and cloud (OpenAI, Gemini, Anthropic) Large Language Models (LLMs), built for qualitative coding, classification, and numeric benchmarks against human Ground Truth annotators.

---

## Docker Compose Deployment

The application is orchestrated with **Docker Compose** across 3 containers:
1. **Database:** PostgreSQL 16 (`calibrai_db`)
2. **Backend API:** FastAPI + DuckDB Engine (`calibrai_backend`)
3. **Frontend Web UI:** React 19 + Tailwind CSS + shadcn/ui served via Nginx (`calibrai_frontend`)

### Quick Start
```bash
cp .env.example .env   # optional: customize ports, secrets, or provider keys
docker compose up -d
```

### Rebuild After Changes
```bash
docker compose up -d --build
```

### Stop Services
```bash
docker compose down
```

---

## Configuration (`.env`)

All ports, database settings, authentication options, and LLM provider keys can be configured in a `.env` file at the project root (see [`.env.example`](.env.example)).

### Ports & Access URLs

| Service | Env Variable | Default Port | Default URL | Description |
| :--- | :--- | :--- | :--- | :--- |
| **Frontend Web UI** | `FRONTEND_PORT` | `5174` | [http://localhost:5174](http://localhost:5174) | Full web interface (Dashboard, 4-step Wizard, Results & Audit) |
| **Backend API (Swagger Docs)** | `BACKEND_PORT` | `8001` | [http://localhost:8001/docs](http://localhost:8001/docs) | Interactive OpenAPI documentation for FastAPI |
| **PostgreSQL 16** | `DB_PORT` | `5434` | `localhost:5434` | Relational database (`POSTGRES_DB`, `POSTGRES_USER`) |

> **Note:** In Docker mode, the Nginx frontend proxies `/api/` requests directly to `backend:8000` over the internal Docker network, so changing `FRONTEND_PORT` or `BACKEND_PORT` in `.env` requires no extra frontend rebuild.

---

## Authentication

- Create an account directly from the registration screen in the web UI, **or**
- Set `DEFAULT_ADMIN_USER` and `DEFAULT_ADMIN_PASSWORD` in `.env` to automatically seed an initial user on startup.
- Set `JWT_SECRET_KEY` in `.env` before deploying to shared or production environments.

---

## Architecture & Volumes

- **PostgreSQL Persistence:** `postgres_data` volume mounted at `/var/lib/postgresql/data` (configured in `docker-compose.yml`).
- **Uploaded Datasets Persistence:** `backend_uploads` volume mounted at `/app/uploads`.
- **Sample Datasets:** `./dataset` mounted read-only at `/app/dataset` (includes `extracted_target_reviews.csv` and human-annotated Ground Truth files).
- **Local Ollama on Host:** The backend connects to `OLLAMA_BASE_URL` (default `http://host.docker.internal:11434`) to reach an Ollama instance running on the host machine.

---

## Key Capabilities & Metrics

- **4-Step Experiment Wizard:** Dataset & Ground Truth selection, structured Prompt Editor & Linter, Model Selection & VRAM/Hardware sizing, and Execution with live SSE telemetry.
- **Hot Recalculation:** Toggle validation pillars, verbatim strictness, or evaluated fields and recalculate metrics over persisted inferences without re-running models.
- **Row-by-Row Forensic Audit:** Every aggregate score links down to exact dataset rows, model outputs, and verbatim quotes.
- **4 Psychometric & Statistical Validation Pillars:**
  - **Pillar I — Internal Consistency:** 3-level Verbatim Fidelity (with spelling-correction detection) and Polarity Disjunction ($\text{Pos} \cap \text{Neg} = \emptyset$).
  - **Pillar II — Inter-Rater Reliability:** Pairwise Cohen's $\kappa$, Krippendorff's $\alpha$, and Human Baseline Ratio, plus an interactive $N \times N$ consensus heatmap.
  - **Pillar III — Quantitative Evidence Count:** Intraclass Correlation Coefficient $\text{ICC}(2,1)$ and Polarity Count Agreement (PCA) across dimensions.
  - **Pillar IV — External Convergent Validity:** Spearman rank correlation ($\rho$) against external ground truth scores.
- **Operational Telemetry:** Mean latency ($\text{ms}$), throughput ($\text{tok/s}$), estimated cumulative cost ($\$$), and JSON schema compliance rate ($\%$).
- **Reproducibility & Comparative Analysis:**
  - **Subexperiment Version Tree:** Group prompt, model, or parameter variations under a parent experiment (`GitMerge` tree `(1)───(2)───(3)`), with locked dataset inheritance, reordering, detach/attach, and draft-last sorting.
  - **N-way Compare & Stability:** Compare ≥2 experiments or versions across dynamically discovered metrics (including custom metrics), **Pillars (I–IV)**, a sample-aligned **Global Matrix** ($\kappa$, 95% bootstrap CI, McNemar/Bowker $p$-value), and intra-model **Stability ($k$ runs)**.
  - **Persistent PostgreSQL Inference Cache:** SHA-256 keyed caching (`InferenceCache`) that reuses identical valid inference rows across re-runs and subexperiments (configurable via `disable_cache`).
  - **Unified `Exportar` & Assertions:** One-click export of results (`.json`), publication-ready **LaTeX tables (`.tex`)**, and **Reproducible Manifests (`.json`)**, plus deterministic row-level **Rules / Assertions**.
  - **Pre-Launch Estimator (Local vs. Cloud):** Estimates runtime ranges from historical latency/heuristics for local Ollama models, and reports net API calls and daily quota warnings for cloud providers (RPM/RPD).
  - **In-Situ Human Adjudication:** Directly inside the discrepancy viewer, **Ground Truth** is marked `Correcto` by default; researchers can override disputed rows and either **create a new versioned Ground Truth** or **overwrite the current one**, with full audit logging in `eval_spec._adjudications`.
  - **Unified Model Configuration & Live Partial Metrics:** Edit Ollama or cloud model parameters (including configurable Gemini temperature) inline, stage duplicate runs with distinct parameters, and inspect live partial metrics (`Parcial X/Y`) while benchmarks are still running.
- **Command-Line Interface (CLI):** Lightweight CI/CD CLI (`backend/app/cli.py`, registered in `pyproject.toml` as `calibrai`) supporting `validate`, `eval`, `manifest`, `compare`, and `cache-stats`. See [docs/CLI.md](docs/CLI.md).
- **Interactive Tour & Multilingual Video Guides:** 13 ordered step-by-step tutorial videos (`es` / `en`) using synthetic demo data with native WebVTT subtitles (`CC` toggle).
- **Open-Source Licensing & Citation:** MIT [`LICENSE`](LICENSE) and [`CITATION.cff`](CITATION.cff) metadata, plus automated cross-validation tests in CI (`backend/tests/test_metrics_crossval.py`).

---

## Citation

If you use **CalibrAI** in academic research, please cite it using [`CITATION.cff`](CITATION.cff):

- **Author:** David Ruano-Ordás — *SING Research Group, University of Vigo*
- **Repository:** [https://github.com/drordas/calibrai](https://github.com/drordas/calibrai)
