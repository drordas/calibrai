# CalibrAI: An Auditable Psychometric Workbench for Reproducible Evaluation and Calibration of Local and Cloud Large Language Models

> **Draft Status:** Full manuscript draft (ready for LaTeX conversion and target-journal formatting).  
> **Authors:** `[Author Names — TBD]`  
> **Affiliations:** `[Department, Institution, Country — TBD]`  
> **Code Repository:** `https://github.com/drordas/calibrai`  
> **Target Venues (JCR Q1/Q2):** *Information Processing & Management* (Q1) · *Expert Systems with Applications* (Q1) · *Behavior Research Methods* (Q1) · *Computer Standards & Interfaces* (Q1) · *Software: Practice and Experience* (Q2)

---

## Abstract

Large Language Models (LLMs) are increasingly deployed as automated annotators for qualitative coding, aspect-based sentiment analysis, and multidimensional construct extraction. Yet prevailing evaluation toolkits emphasize aggregate task accuracy or *LLM-as-a-Judge* scores while overlooking psychometric reliability, verbatim grounding, internal logical consistency, and reproducible hardware sizing for open-weight local deployments. We present **CalibrAI**, an open-architecture web workbench for reproducible scientific evaluation, statistical calibration, and row-level forensic auditing of local (Ollama) and cloud (OpenAI, Gemini, Anthropic) LLMs against human expert ground truth. CalibrAI implements a polymorphic **four-pillar validation engine**: (I) internal consistency via polarity disjunction ($\text{Pos} \cap \text{Neg} = \emptyset$) and multi-level verbatim fidelity; (II) chance-corrected inter-rater reliability with automatic scale-aware metric selection (Cohen's $\kappa$, ordinal/nominal Krippendorff's $\alpha$) and a *Human Baseline Ratio* ($\text{HBR}$); (III) quantitative evidence-count agreement via $\text{ICC}(2,1)$; and (IV) external convergent validity against objective outcome ratings (Spearman's $\rho$ and ordinal logistic regression over Net Sentiment Score). From an engineering perspective, CalibrAI contributes live **hot recalculation** over persisted inferences, **schema-driven constrained decoding** excluding derived computed fields, **conditional `<think>` block stripping** that preserves reasoning fields only when declared in the output schema, and **exact KV-cache VRAM estimation** derived from Ollama's `/api/show` architectural metadata. We demonstrate CalibrAI on a real-world Consumer-Based Brand Equity (CBBE) annotation benchmark comprising 297 Trustpilot reviews annotated by two domain experts ($\kappa = 0.9816$, $P_o = 0.9874$) across four Aaker dimensions and evaluated over **17 open-weight local LLMs (8B–27B parameters; 5,049 zero-error inference calls)**. Our results show that `gemma4:26b` achieves the highest agreement ($\kappa = 0.7588$, $\text{HBR} = 0.773$, verbatim fidelity $= 99.7\%$, disjunction $= 100.0\%$ at $2.14\text{ s/review}$), that compacting the prompt by $\sim 70\%$ enables larger 20B–27B models within a single 24 GB GPU while improving `phi4:14b` ($\kappa: 0.623 \to 0.644$), and that `brand_associations` ($\kappa \le 0.573$)—rather than model scale alone—constitutes the primary bottleneck across all 17 models.

**Keywords:** Large Language Models; Inter-Rater Reliability; Psychometric Validation; Constrained Decoding; Verbatim Faithfulness; Reproducible Benchmarking; Brand Equity; Open-Weight Models.

---

## 1. Introduction

Qualitative coding and multidimensional content analysis underpin empirical research across marketing, psychology, health informatics, education, and computational social science. The rapid adoption of Large Language Models (LLMs) as scalable coding assistants and evaluators—often termed *LLM-as-a-Judge* (Zheng et al., 2023)—offers substantial throughput gains over manual annotation. However, replacing or augmenting human raters introduces severe methodological risks: hallucinated textual citations, self-contradictory labels within the same document, sensitivity to prompt ordering and decoding constraints, and silent degradation when smaller open-weight models are run locally for privacy-sensitive corpora.

Despite the proliferation of LLM evaluation frameworks, three critical gaps remain for rigorous peer-reviewed research:

1. **Insufficient psychometric depth.** Most engineering-oriented evaluation harnesses report accuracy, F1, or correlation metrics that ignore chance-corrected agreement, scale properties (nominal vs. ordinal vs. count), internal logical contradiction, and the *human inter-rater ceiling*. As recent work highlights, evaluating LLMs without benchmarking against multi-human reliability makes it impossible to distinguish model failure from rubric ambiguity (Rao & Callison-Burch, 2026; Toliyat et al., 2025).
2. **Lack of auditable traceability ("black-box metrics").** Aggregate leaderboard numbers rarely allow investigators to drill down from a headline $\kappa$ or F1 score to the exact dataset rows, literal source quotes, model raw responses, and mathematical formulas producing that score.
3. **Operational friction in reproducible local benchmarking.** Researchers deploying open-weight models on single-GPU workstations (e.g., 24 GB VRAM) frequently encounter context-window misestimation, out-of-memory (OOM) failures, malformed JSON outputs, or inline reasoning artifacts (`<think>...</think>`) that corrupt downstream parsers.

To address these gaps, we design, implement, and empirically validate **CalibrAI**, an end-to-end scientific workbench built on FastAPI, DuckDB, PostgreSQL 16, and React 19. Its core contributions are:

- **A polymorphic four-pillar psychometric validation engine** that operationalizes internal consistency, inter-rater reliability with automatic metric selection and *Human Baseline Ratio* ($\text{HBR}$), quantitative evidence-count concordance ($\text{ICC}(2,1)$), and external convergent validity within a single auditable interface.
- **Reproducible systems engineering for structured local/cloud benchmarking**, including: (i) hot recalculation of validation pillars without re-running model inference; (ii) automated JSON Schema *constrained decoding* that excludes backend-computed fields (`computed_specs`); (iii) schema-aware conditional stripping of `<think>...</think>` reasoning blocks; and (iv) exact architecture-based KV-cache VRAM estimation via Ollama's `POST /api/show` endpoint.
- **A transparent forensic audit workflow**, linking every aggregate metric directly to KaTeX-rendered formulas, pairwise $N \times N$ consensus heatmaps, and row-level concordance/discrepancy inspection.
- **An extensive empirical evaluation of 17 open-weight LLMs (8B–27B)** against dual human expert ground truth ($\kappa = 0.9816$) on Consumer-Based Brand Equity (Aaker, 1991; Keller, 1993) coding, surfacing actionable findings on prompt compression, verbatim extraction, and construct-level bottlenecks.

---

## 2. Related Work

### 2.1. Reliability and Agreement in LLM Evaluation

Foundational reliability theory establishes that raw percentage agreement ($P_o$) overstates consensus when class distributions are imbalanced—precisely the regime encountered in sparse qualitative coding. **Cohen's $\kappa$** (Cohen, 1960) corrects pairwise nominal agreement for chance, **Fleiss' $\kappa$** (Fleiss, 1971) generalizes to fixed multi-rater panels, and **Krippendorff's $\alpha$** (Krippendorff, 2004, 2011) supports arbitrary numbers of raters, missing data, and nominal, ordinal, interval, or ratio distance metrics. Interpretation conventions follow Landis and Koch (1977) for categorical agreement and Koo and Li (2016) for Intraclass Correlation Coefficients ($\text{ICC}(2,1)$ / $\text{ICC}(A,1)$; Shrout & Fleiss, 1979; McGraw & Wong, 1996).

Recent NLP research adapts these constructs to LLM evaluation: Zheng et al. (2023) popularized *LLM-as-a-Judge* benchmarks, Lee et al. (2025) examined self-consistency and inter-scale consistency of LLM evaluators, Toliyat et al. (2025) linked human inter-annotator disagreement to responsible LLM evaluation on subjective tasks, and Rao and Callison-Burch (2026) analyzed when chance-corrected agreement metrics should be reported for rubric-based LLM judging. CalibrAI operationalizes these recommendations directly inside an interactive software workbench rather than ad-hoc evaluation scripts.

### 2.2. Structured Output Generation and Qualitative Construct Extraction

Extracting multidimensional theoretical frameworks such as **Aaker's Brand Equity model** (Aaker, 1991) and **Keller's CBBE framework** (Keller, 1993) from spontaneous consumer reviews requires strict syntactic compliance alongside semantic fidelity. Constrained decoding methods enforce JSON Schema or context-free grammars during token generation, substantially reducing parse failures and schema drift in automated pipelines. CalibrAI integrates schema-derived constrained decoding natively for Ollama (`/api/chat` `format` parameter) while automatically excluding derived fields that should be deterministically computed on the backend (e.g., deriving overall dimension `sentiment` from extracted polarity marker lists via `conditional_rule` specifications).

### 2.3. Positioning Relative to Existing Evaluation Toolkits

Table 1 contrasts CalibrAI with widely used LLM evaluation and annotation platforms.

| Capability | Promptfoo / DeepEval | Ragas | lm-eval-harness | Label Studio / Argilla | **CalibrAI** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Local (Ollama) + Cloud providers | Yes | Partial | Partial | Annotation-focused | **Yes (unified + Bearer RFC 6750)** |
| Scale-aware IAA ($\kappa$, $\alpha_{\text{ord}}$, $\alpha_{\text{nom}}$) | No / Basic | No | No | Basic | **Yes (auto-selected)** |
| Human Baseline Ratio ($\text{HBR}$) & Inconclusive flag | No | No | No | No | **Yes** |
| Verbatim fidelity + Polarity disjunction | No | Partial | No | No | **Yes (3-level)** |
| Evidence count concordance ($\text{ICC}(2,1)$) | No | No | No | No | **Yes ($IC_{95\%}$)** |
| External convergent validity ($\rho$ / ordinal logit) | No | No | No | No | **Yes** |
| Schema-aware `<think>` stripping & `computed_specs` | No | No | No | No | **Yes** |
| Exact `/api/show` KV-cache VRAM sizing | No | No | No | No | **Yes** |
| Hot recalculation without re-inference | Partial | No | No | N/A | **Yes** |
| Row-level forensic audit + KaTeX formulas | Partial | No | No | Partial | **Yes** |

---

## 3. System Architecture

CalibrAI follows a modular three-container architecture orchestrated via Docker Compose for deterministic deployment and isolation:

1. **Data & Persistence Layer (`calibrai_db`):** PostgreSQL 16 stores users, encrypted connection profiles, reusable prompt templates, dataset metadata, experiment definitions (`eval_spec`), raw per-sample inference logs (`raw_results`), parsed structured outputs, and aggregate summaries. Tabular datasets (CSV, Parquet, JSONL) are queried via an embedded **DuckDB** analytical engine for fast profiling and validation.
2. **Backend API & Evaluation Engine (`calibrai_backend`):** Built with **FastAPI** (Python 3.12), exposing REST endpoints and **Server-Sent Events (SSE)** for real-time execution telemetry. Core modules include:
   - `core/prompt_engine.py`: Structured prompt decomposition (System, Instructions, Examples, Output Format) and YAML `evaluation-spec` extraction.
   - `llm/manager.py`: Unified connector pool for Ollama and cloud APIs with optional RFC 6750 Bearer authentication, concurrency/VRAM clamping, automatic retries, and per-model parameter overrides (`temperature`, `repeat_penalty`, `seed`, `top_k`, `top_p`, `num_predict`, `stop`, `thinking`).
   - `llm/base.py`: Agnostic response parser, `build_json_schema_from_output_schema` (excluding `inject_into_output=True` computed fields), and schema-aware conditional `<think>` stripping.
   - `metrics/engine.py`: Four-pillar psychometric validation engine supporting hot recalculation on persisted `raw_results`.
3. **Frontend Scientific Workbench (`calibrai_frontend`):** Built with **React 19**, TypeScript, Vite, Tailwind CSS, CodeMirror 6, and KaTeX, served via Nginx. Key interface capabilities include a 4-step Experiment Wizard, a multi-language UI (`es`, `uk`, `usa`), real-time multi-error JSON Schema diagnostics with clickable line jumping, an interactive $N \times N$ pairwise matrix, and a dual-pane forensic inspection modal filtering concordances and/or discrepancies by dimension.

### 3.1. Security and Production Hardening

CalibrAI incorporates authenticated dataset endpoints, DNS-resolved SSRF mitigation for user-supplied local/OpenAI-compatible URLs, loopback port bindings for database and API services, optional Fernet encryption for stored provider API keys, and hardened HTTP headers (`Content-Security-Policy`, `Permissions-Policy`).

### 3.2. Engineering Mechanisms for Reproducible Local Benchmarking

#### Exact Architecture-Based KV-Cache VRAM Sizing
Rather than relying solely on parameter-count heuristics that overestimate memory for Grouped-Query Attention (GQA) models, CalibrAI extracts `block_count`, `attention.head_count_kv` (scalar or per-layer list), `attention.key_length`, and `attention.value_length` from Ollama's `POST /api/show` metadata (already fetched during discovery to detect `thinking` capability):

$$\text{KV}_{\text{bytes/token}} = n_{\text{layers}} \cdot \bar{n}_{\text{kv\_heads}} \cdot (d_{\text{key}} + d_{\text{val}}) \cdot 2$$

$$\text{VRAM}_{\text{est}} (\text{GiB}) = \frac{\text{size}_{\text{bytes}} + n_{\text{ctx}} \cdot \text{KV}_{\text{bytes/token}}}{2^{30}} + \left(0.6 + \min\!\left(1.5,\; 0.05 \cdot W_{\text{GiB}}\right)\right)$$

For example, on `phi4:14b` ($9.1\text{ GiB}$ weights, 40 layers, 10 KV heads, $d_{\text{key}}=d_{\text{val}}=128$, $\text{KV} = 200.0\text{ KB/token}$), at $n_{\text{ctx}} = 8192$ tokens the exact estimate is **$11.7\text{ GiB}$** versus **$14.2\text{ GiB}$** under a naive $35\text{ KB/token/B}$ heuristic—saving $2.5\text{ GiB}$ of over-reservation on 24 GB GPUs. Unrounded intermediate values are used for batch-size clamping to prevent small-model concurrency overestimation.

#### Schema-Aware Conditional `<think>` Stripping
When evaluating reasoning-capable models that emit inline `<think>...</think>` blocks inside `message.content`, CalibrAI inspects `output_schema` recursively for explicit reasoning keys (`think`, `thinking`, `reasoning`, `reasoning_content`, `thought`, `thoughts`, `chain_of_thought`, `cot`). Only when no reasoning field is requested are `<think>...</think>` blocks stripped *from the parser input*, while preserving the full unmodified `raw_response` in PostgreSQL for auditability.

#### Deterministic Derived Fields (`computed_specs`)
To prevent LLMs from generating self-contradictory aggregate labels (e.g., returning `Positive` sentiment alongside non-empty negative markers), CalibrAI excludes `computed_specs` fields marked `inject_into_output: true` from the Ollama JSON Schema sent via `format` and deterministically computes them server-side from the extracted evidence lists.

---

## 4. Four-Pillar Psychometric Validation Methodology

CalibrAI structures validation into four independent pillars computed symmetrically across model-vs-human, human-vs-human, and model-vs-model pairs.

### 4.1. Pillar I — Internal Consistency and Verbatim Fidelity

1. **Polarity Disjunction:** For every active dimension in a sample, extracted evidence sets must be mutually disjoint:
   $$M_{\text{pos}} \cap M_{\text{neg}} = \emptyset, \quad M_{\text{pos}} \cap M_{\text{neu}} = \emptyset, \quad M_{\text{neg}} \cap M_{\text{neu}} = \emptyset$$
   The consistency rate is $100\% \times (1 - n_{\text{overlap}} / n_{\text{active}})$.
2. **Verbatim Fidelity:** Extracted quote spans are verified as exact (or whitespace/punctuation-normalized) substrings of the source review, flagging paraphrasing, spelling edits, or cross-example hallucinations.

### 4.2. Pillar II — Inter-Rater Reliability and Human Baseline Ratio

CalibrAI evaluates both dimension activation (binary presence/absence via Precision, Recall, and F1) and polarity classification using automatic scale-aware metric selection:
- **2 observed categories:** Cohen's $\kappa = \frac{P_o - P_e}{1 - P_e}$ (Cohen, 1960).
- **3 ordered categories** ($\{\text{Positive}, \text{Neutral}, \text{Negative}\}$): Ordinal Krippendorff's $\alpha_{\text{ord}}$ (Krippendorff, 2011).
- **Presence of `Mixed` or $>3$ nominal categories:** Nominal Krippendorff's $\alpha_{\text{nom}}$.

When $\ge 2$ human experts are provided, CalibrAI computes the mean inter-human ceiling $Y$ and derives the **Human Baseline Ratio**:

$$\text{HBR} = \frac{X_{\text{LLM vs. Human}}}{Y_{\text{Human vs. Human}}}$$

Experiments with $Y < 0.67$ are automatically flagged as **Inconclusive** to prevent misattributing rubric ambiguity to model errors.

### 4.3. Pillar III — Quantitative Evidence-Count Agreement

To capture discrepancies masked by identical aggregate labels (e.g., both annotators labeling a review `Mixed` while citing 1 vs. 4 negative quotes), Pillar III computes the two-way random, absolute-agreement, single-measurement Intraclass Correlation Coefficient **$\text{ICC}(2,1)$ / $\text{ICC}(A,1)$** (Shrout & Fleiss, 1979; McGraw & Wong, 1996) with 95% confidence intervals (requiring $n \ge 10$ eligible samples), interpreted using Koo and Li (2016) thresholds.

### 4.4. Pillar IV — External Convergent Validity

Qualitative annotations are validated against objective user-assigned star ratings ($1\text{–}5$) via Spearman's rank correlation ($\rho$) and ordinal logistic regression over each dimension's **Net Sentiment Score (NSS)**:

$$\text{NSS}_d = \begin{cases} \dfrac{n_{\text{pos}, d} - n_{\text{neg}, d}}{n_{\text{pos}, d} + n_{\text{neg}, d}}, & \text{if } n_{\text{pos}, d} + n_{\text{neg}, d} > 0 \\ 0, & \text{otherwise} \end{cases}$$

---

## 5. Empirical Case Study: Multidimensional Brand Equity Annotation

### 5.1. Corpus, Ground Truth, and Experimental Setup

We evaluate **17 open-weight local LLMs** spanning 8B to 27B parameters on a real-world corpus of **297 English-language Trustpilot consumer reviews** (*Agriculture & Produce* sector, UK and USA). Reviews are coded under the four dimensions of Aaker's Brand Equity model (Aaker, 1991): `brand_awareness`, `brand_associations`, `perceived_quality`, and `brand_loyalty`, with polarity derived deterministically via `computed_specs` into `Positive`, `Negative`, `Neutral`, `Mixed`, or `blank`.

Two domain experts blindly annotated the overlapping validation set ($n = 298$ reviews, $1{,}192$ dimension-level decisions). Inter-human agreement is extraordinarily high, establishing a reliable benchmark ceiling:

| Dimension | Human $P_o$ | Human $\kappa$ | `% blank` (Human) |
| :--- | :---: | :---: | :---: |
| `brand_awareness` | 0.980 | **0.960** | 67.4% (201/298) |
| `brand_associations` | 0.993 | **0.988** | 55.7% (166/298) |
| `perceived_quality` | 0.990 | **0.985** | 3.4% (10/298) |
| `brand_loyalty` | 0.987 | **0.979** | 48.7% (145/298) |
| **Pooled ($1{,}192$ decisions)** | **0.9874** | **0.9816** | **43.8%** |

All models were executed locally via Ollama on a single **24 GB VRAM GPU** using `temperature = 0.0`, schema-enforced JSON decoding (`Forzar JSON` enabled), and `thinking` disabled unless explicitly tested. Across all 17 models in the primary benchmark, **5,049 / 5,049 inference calls succeeded with zero API errors**.

### 5.2. Main Results Across 17 Open-Weight LLMs

Table 2 reports pooled agreement ($P_o$, Cohen's $\kappa$, $\text{HBR}$), per-dimension $\kappa$, verbatim fidelity, polarity disjunction, and mean per-review latency against the expert ground truth.

| Model | Prompt | $P_o$ | $\kappa$ | HBR | `Awar` | `Assoc` | `Qual` | `Loy` | Verbatim % | Disj. % | Latency (ms) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ollama/gemma4:26b` | Compact v2 | **0.8342** | **0.7588** | **0.773** | **0.687** | **0.573** | 0.788 | 0.783 | **99.7%** | **100.0%** | 2,142 |
| `ollama/gemma4:12b` | Full | 0.8258 | 0.7461 | 0.760 | 0.617 | 0.535 | **0.806** | 0.805 | 91.6% | **100.0%** | 2,188 |
| `ollama/qwen3.8:27b` | Compact v2 | 0.7997 | 0.7150 | 0.728 | 0.686 | 0.443 | 0.760 | **0.812** | 99.2% | **100.0%** | 3,298 |
| `ollama/ministral-3:14b` | Full | 0.8022 | 0.7119 | 0.725 | 0.618 | 0.538 | 0.738 | 0.755 | 93.6% | **100.0%** | 4,222 |
| `ollama/qwen3.5:latest` | Full | 0.7795 | 0.6700 | 0.683 | 0.546 | 0.401 | 0.726 | 0.716 | 92.0% | **100.0%** | 2,581 |
| `ollama/qwen3.5:9b` | Full | 0.7795 | 0.6675 | 0.680 | 0.535 | 0.395 | 0.731 | 0.708 | 91.1% | **100.0%** | 2,586 |
| `ollama/mistral-small3.2:24b` | Compact v2 | 0.7668 | 0.6626 | 0.675 | 0.551 | 0.489 | 0.738 | 0.658 | 99.2% | **100.0%** | 5,457 |
| `ollama/gpt-oss:20b` | Compact v2 | 0.7677 | 0.6560 | 0.668 | 0.510 | 0.525 | 0.648 | 0.717 | 96.8% | **100.0%** | 4,159 |
| `ollama/qwen2.5:14b` | Full | 0.7433 | 0.6336 | 0.645 | 0.403 | 0.511 | 0.659 | 0.735 | 89.6% | 99.9% | 3,912 |
| `ollama/qwen3:8b` | Full | 0.7576 | 0.6298 | 0.642 | 0.409 | 0.416 | 0.663 | 0.661 | 94.0% | **100.0%** | 2,286 |
| `ollama/qwen3:14b` | Full | 0.7458 | 0.6296 | 0.641 | 0.457 | 0.445 | 0.684 | 0.668 | 93.5% | 99.8% | 3,617 |
| `ollama/phi4:14b` | Full | 0.7407 | 0.6227 | 0.634 | 0.472 | 0.347 | 0.669 | 0.757 | 92.9% | 99.4% | 3,583 |
| `ollama/lfm2.5:24b` | Compact v2 | 0.7003 | 0.5850 | 0.596 | 0.351 | 0.333 | 0.711 | 0.730 | 96.7% | 99.3% | 27,815 |
| `ollama/granite3.3:8b` | Full | 0.5034 | 0.3449 | 0.351 | 0.083 | 0.067 | 0.507 | 0.619 | 88.6% | 99.6% | 2,744 |
| `ollama/llama3.1:8b` | Full | 0.4663 | 0.2560 | 0.261 | 0.075 | 0.067 | 0.478 | 0.490 | 76.3% | 98.9% | 2,291 |
| `ollama/llama3:latest` | Full | 0.3165 | 0.1190 | 0.121 | -0.008 | 0.041 | 0.408 | 0.086 | 48.9% | 99.2% | 1,927 |
| `ollama/aya-expanse:8b` | Full | 0.3333 | 0.1151 | 0.117 | 0.014 | 0.048 | 0.348 | 0.081 | 52.6% | 99.1% | 3,282 |

### 5.3. Controlled Prompt Compression Analysis (Full vs. Compact v1 vs. Compact v2)

Using CalibrAI's iterative forensic audit workflow, we compressed the verbose codebook prompt by approximately **70% in token count** (eliminating duplicated target-attribution paragraphs and converting prose into structured rules) to fit larger 20B–27B models within 24 GB VRAM. Table 3 isolates the effect on the five models evaluated across all three prompt versions.

| Model | Full $\kappa$ | Compact v1 $\kappa$ | Compact v2 $\kappa$ | $\Delta$ (v2 vs. Full) | Key Diagnostic Shift |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `ollama/gemma4:12b` | 0.746 | 0.677 | 0.736 | -0.010 | `assoc` `blank%`: 71.0% → 20.2% → **53.9%** (true 55.9%) |
| `ollama/ministral-3:14b` | 0.712 | 0.643 | 0.695 | -0.017 | `qual` improved to 0.739 |
| `ollama/phi4:14b` | 0.623 | 0.587 | **0.644** | **+0.021** | `awar` +0.068; `assoc` +0.089 |
| `ollama/qwen3.5:latest` | 0.670 | 0.636 | 0.630 | -0.040 | `awar` reached 0.623; `qual` reached 0.740 |
| `ollama/qwen3:8b` | 0.630 | 0.604 | 0.598 | -0.032 | `loy` improved to 0.678 |

---

## 6. Discussion

CalibrAI's row-level forensic diagnostics surface four findings that aggregate accuracy metrics would have concealed:

1. **Failure to abstain (`blank` calibration) dominates errors in legacy 8B models.** Models such as `llama3:latest` ($\kappa = 0.119$) and `aya-expanse:8b` ($\kappa = 0.115$) emitted near-zero `blank` labels ($0.0\text{–}0.3\%$) on `brand_awareness` and `brand_associations` where human annotators left $55.9\text{–}67.7\%$ of dimensions empty.
2. **Constrained decoding and prompt compression dramatically raise verbatim fidelity.** The Compact v2 configuration achieved **$96.7\text{–}99.7\%$** exact verbatim citation fidelity across all 20B–27B models, compared to $48.9\text{–}52.6\%$ for unoptimized legacy 8B baselines.
3. **Construct-level bottleneck in `brand_associations`.** While `brand_loyalty` ($\kappa = 0.812$), `perceived_quality` ($\kappa = 0.810$), and `brand_awareness` ($\kappa = 0.687$, jumping $+0.07$ when scaling from 12B to 26B–27B) reach substantial to near-perfect agreement, `brand_associations` plateaus at $\kappa \le 0.573$ across all 17 models. Discrepancy inspection reveals systematic cross-model divergence in *how strictly* models separate general company characterizations from isolated product/service evaluations (`gemma4:26b`: $69.7\%$ blank vs. `qwen3.8:27b`: $28.6\%$ blank).
4. **Actionable error localization via audit inspection.** Inspecting the top 30 errors of `gemma4:26b` on `brand_awareness` exposed two crisp annotation patterns—positive-framed longevity/referral clauses downgraded to `Neutral` (13 cases) and trivial repeat-order/account mentions falsely activated as `Neutral` (17 cases)—demonstrating the value of CalibrAI's human-in-the-loop calibration cycle.

### 6.1. Limitations and Threats to Validity

- **Single primary domain:** Although CalibrAI's evaluation engine is task-agnostic, the empirical evaluation focuses on English consumer reviews in one industry vertical. Cross-domain validation (e.g., clinical notes, educational rubrics, multilingual corpora) is planned as follow-up work.
- **Absence of a frontier cloud ceiling:** Due to API cost and free-tier rate limits, the benchmark evaluates 17 local open-weight models without a frontier closed-weight reference (e.g., GPT-4o / Gemini Pro / Claude). Adding a cloud baseline is prioritized prior to journal submission.
- **Statistical uncertainty intervals:** Point estimates of $\kappa$ and $\text{HBR}$ are reported here; adding bootstrap 95% confidence intervals and pairwise significance tests (McNemar/Bowker) directly inside the workbench is scheduled as an immediate enhancement.
- **KV-cache quantization awareness:** CalibrAI's exact `/api/show` VRAM calculation assumes `fp16` KV cache bytes per token, acting as a conservative upper bound when Ollama is deployed with `OLLAMA_KV_CACHE_TYPE=q8_0` or `q4_0`.

---

## 7. Reproducibility and Data Availability

CalibrAI is deployed via Docker Compose (`docker compose up -d`). All database schemas, prompt templates, `evaluation-spec` definitions, raw model outputs (`raw_results`), and metric calculation logic are version-controlled at `https://github.com/drordas/calibrai`. Sample datasets and dual-expert annotation files are mounted read-only at `/app/dataset` inside the backend container.

---

## 8. Conclusion

We presented **CalibrAI**, an auditable scientific workbench that bridges psychometric reliability theory and practical LLM systems engineering. Through its four-pillar validation engine, deterministic derived-field evaluation, exact `/api/show` KV-cache sizing, schema-aware `<think>` normalization, hot recalculation, and row-level forensic inspection, CalibrAI enables researchers to move beyond opaque leaderboard scores toward defensible, publication-ready evaluations of both local and cloud LLMs. Our 17-model empirical study illustrates how fine-grained agreement diagnostics isolate construct-level bottlenecks and guide targeted prompt and model-sizing decisions on commodity 24 GB hardware.

---

## References

- Aaker, D. A. (1991). *Managing Brand Equity: Capitalizing on the Value of a Brand Name*. New York: Free Press. ISBN: 978-0029001011.
- Aaker, D. A., & Keller, K. L. (1990). Consumer evaluations of brand extensions. *Journal of Marketing*, 54(1), 27–41. https://doi.org/10.1177/002224299005400102
- Cohen, J. (1960). A coefficient of agreement for nominal scales. *Educational and Psychological Measurement*, 20(1), 37–46. https://doi.org/10.1177/001316446002000104
- Fleiss, J. L. (1971). Measuring nominal scale agreement among many raters. *Psychological Bulletin*, 76(5), 378–382. https://doi.org/10.1037/h0031619
- Keller, K. L. (1993). Conceptualizing, measuring, and managing customer-based brand equity. *Journal of Marketing*, 57(1), 1–22. https://doi.org/10.1177/002224299305700101
- Koo, T. K., & Li, M. Y. (2016). A guideline of selecting and reporting intraclass correlation coefficients for reliability research. *Journal of Chiropractic Medicine*, 15(2), 155–163. https://doi.org/10.1016/j.jcm.2016.02.012
- Krippendorff, K. (2004). *Content Analysis: An Introduction to Its Methodology* (2nd ed.). Thousand Oaks, CA: Sage.
- Krippendorff, K. (2011). Agreement and information in the reliability of coding. *Communication Methods and Measures*, 5(2), 93–112. https://doi.org/10.1080/19312458.2011.568376
- Landis, J. R., & Koch, G. G. (1977). The measurement of observer agreement for categorical data. *Biometrics*, 33(1), 159–174. https://doi.org/10.2307/2529310
- Lee, N., Hong, J., & Thorne, J. (2025). Evaluating the consistency of LLM evaluators. *Proceedings of the 31st International Conference on Computational Linguistics (COLING 2025)*. ACL Anthology: `2025.coling-main.710`.
- McGraw, K. O., & Wong, S. P. (1996). Forming inferences about some intraclass correlation coefficients. *Psychological Methods*, 1(1), 30–46. https://doi.org/10.1037/1082-989X.1.1.30
- Rao, D., & Callison-Burch, C. (2026). Agreement metrics for LLM-as-judge evaluation: What to report and why. *arXiv preprint arXiv:2606.00093*.
- Shrout, P. E., & Fleiss, J. L. (1979). Intraclass correlations: Uses in assessing rater reliability. *Psychological Bulletin*, 86(2), 420–428. https://doi.org/10.1037/0033-2909.86.2.420
- Toliyat, A., Filatova, E., & Etemadpour, R. (2025). Inter-annotator agreement and its reflection in LLMs and responsible AI. *Proceedings of the Thirty-Eighth International FLAIRS Conference (FLAIRS-38)*. https://doi.org/10.32473/flairs.38.1.139049
- Zheng, L., Chiang, W.-L., Sheng, Y., Zhuang, S., Wu, Z., Zhuang, Y., Lin, Z., Li, Z., Li, D., Xing, E. P., Zhang, H., Gonzalez, J. E., & Stoica, I. (2023). Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena. *Advances in Neural Information Processing Systems (NeurIPS 2023)*. https://doi.org/10.48550/arXiv.2306.05685
