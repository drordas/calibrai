# Dosier de Investigación para Publicación JCR Q1/Q2 — CalibrAI

> **Fecha:** 28 de diciembre de 2026  
> **Proyecto:** CalibrAI (`https://github.com/drordas/calibrai`)  
> **Estado del sistema:** Desplegado y operativo (FastAPI + DuckDB + PostgreSQL 16 + React 19 / Nginx / Docker Compose)

---

## 1. Resumen Ejecutivo

**CalibrAI** es un banco de trabajo web reproducible para la **evaluación científica, calibración estadística y auditoría psicométrica** de Grandes Modelos de Lenguaje (LLMs) locales (Ollama) y en la nube (OpenAI, Gemini, Anthropic, APIs compatibles) frente a anotadores humanos expertos (*Ground Truth*).

A diferencia de las herramientas habituales de *evals* orientadas únicamente a *accuracy*, *F1* o *LLM-as-a-Judge*, CalibrAI integra un **motor polimórfico de validación en cuatro pilares psicométricos** (Consistencia Interna/Fidelidad Verbatim, Fiabilidad Inter-Anotador con Ratio respecto a Línea Base Humana, Recuento Cuantitativo ICC(2,1) y Validez Convergente Externa), **recálculo en caliente sin re-inferencia**, **auditoría forense fila a fila** (*cero caja negra*), **dimensionamiento exacto de KV cache/VRAM** mediante `POST /api/show`, **salidas estructuradas forzadas por esquema JSON** (*constrained decoding*) y **normalización condicional de bloques `<think>`**.

El estudio de caso real ya ejecutado (codificación multidimensional de **297 reseñas reales de Trustpilot** bajo el marco **CBBE / Brand Equity de Aaker** con **2 anotadores humanos expertos**, **$\kappa_{\text{humano}} = 0.9816$**, y **17 LLMs locales de pesos abiertos entre 8B y 27B**) aporta evidencia empírica sólida directamente publicable.

---

## 2. Análisis de Puntos Fuertes y Débiles de cara a JCR Q1/Q2

### 2.1. Puntos fuertes (fortalezas diferenciadoras)

1. **Rigor metodológico psicométrico (no solo métricas de ML):**
   - Implementa 4 pilares independientes alineados con estándares de ciencias sociales y evaluación de IA:
     - **Pilar I:** Consistencia interna ($\text{Pos} \cap \text{Neg} = \emptyset$) y fidelidad *verbatim* en 3 niveles (detectando correcciones ortográficas y paráfrasis).
     - **Pilar II:** Acuerdo inter-anotador con selección automática de métrica (Cohen's $\kappa$, Krippendorff's $\alpha_{\text{ord}} / \alpha_{\text{nom}}$) y **Human Baseline Ratio** ($\text{HBR} = X / Y$), marcando experimentos como *inconclusos* si el acuerdo humano es $< 0.67$.
     - **Pilar III:** Concordancia cuantitativa de recuento de evidencias mediante **ICC(2,1) / ICC(A,1)** con $IC_{95\%}$ y umbral $n \ge 10$.
     - **Pilar IV:** Validez convergente externa frente a calificaciones reales de usuario (Spearman $\rho$ y regresión logística ordinal sobre *Net Sentiment Score*, NSS).
2. **Transparencia y auditabilidad ("cero caja negra"):**
   - Toda métrica agregada se traza hasta la fila exacta del corpus, el fragmento literal citado y la fórmula matemática renderizada en KaTeX.
   - Modal interactivo de concordancias/discrepancias con filtrado por variable.
3. **Reproducibilidad y eficiencia computacional real:**
   - Orquestación completa con Docker Compose (3 contenedores: `calibrai_db`, `calibrai_backend`, `calibrai_frontend`).
   - Recálculo en caliente de pilares y criterios sin volver a ejecutar inferencias costosas.
   - Soporte de Ollama local (privacidad de datos, coste 0 \$ en API) con autenticación opcional Bearer (RFC 6750), estimación exacta de VRAM/KV cache desde `POST /api/show` y *constrained decoding* opcional (`Forzar JSON`) excluyendo campos derivados (`computed_specs`).
4. **Evidencia empírica real a gran escala ya disponible:**
   - Benchmark completo sobre **17 LLMs locales (8B–27B)** en **297 reseñas** (5.049 inferencias por tanda completa, **0 errores de API**) y comparación entre prompt extenso y prompt compacto (~70% menos tokens).
   - Hallazgo metodológico claro y contra-intuitivo: **la brecha de acuerdo se concentra en `brand_associations` ($\kappa \le 0.573$)** y **no** se resuelve únicamente escalando de 12B a 27B (`gemma4:12b`: 0.746 vs `gemma4:26b`: 0.759), mientras `brand_loyalty` (0.812) y `perceived_quality` (0.810) alcanzan acuerdo sustancial/casi perfecto.
5. **Ingeniería de software cuidada:**
   - Interfaz web multi-idioma (`es`, `uk`, `usa`), editor JSON con resaltado de múltiples líneas de error en tiempo real, colas de inferencia con telemetría SSE y *hardening* de seguridad aplicado (autenticación en `/api/datasets`, mitigación SSRF, `Permissions-Policy`, CSP, cifrado opcional de API keys).

### 2.2. Puntos débiles y riesgos de rechazo (vista de revisor Q1/Q2)

| Debilidad / Riesgo | Severidad | Por qué le importa a un revisor Q1/Q2 | Mitigación recomendada |
| :--- | :---: | :--- | :--- |
| **Falta de baseline cloud / frontera** | **Alta** | Los 17 modelos evaluados son locales (8B–27B). Un revisor preguntará si el techo de `brand_associations` ($\kappa = 0.573$) es limitación del tamaño local o ambigüedad del constructo. | Ejecutar al menos **1 modelo cloud fuerte** (ej. `Gemini 3 Flash` / `Gemini 4 Hydrogen` o `GPT-4o`) sobre el mismo subconjunto o las 297 reseñas. |
| **Ausencia de intervalos de confianza (bootstrap) y tests de significación pareada** | **Alta** | Publicar diferencias como `0.746 vs 0.759` sin $IC_{95\%}$ ni test de McNemar/Bowker/permutación no permite afirmar si una mejora es estadísticamente significativa. | Añadir **bootstrap CI 95%** (1.000 réplicas) para Cohen's $\kappa$ y Krippendorff's $\alpha$, más test de comparación pareada entre modelos/prompts. |
| **Un solo dominio empírico (Marketing / Trustpilot)** | **Media-Alta** | Aunque el motor es polimórfico, el manuscrito solo demuestra un caso de estudio (reseñas *Agriculture & Produce*). Un revisor de CS/AI pedirá evidencia de generalidad. | Añadir un **segundo mini-benchmark** (ej. 100–200 ejemplos de un dataset público clásico de clasificación o extracción clínica/educativa/NLP) para demostrar agnosis de dominio. |
| **Licencia abierta, `CITATION.cff` y archivo permanente (Zenodo)** | **Media** | Revistas Q1/Q2 de software/metodología exigen DOI del repositorio, licencia explícita (MIT/Apache-2.0) y reproducibilidad "one-click". | Añadir `LICENSE`, `CITATION.cff`, release v1.0.0 en GitHub y archivar en Zenodo para obtener un DOI citable. |
| **Comparativa formal frente a herramientas existentes** | **Media** | Falta una tabla comparativa sistemática frente a *Promptfoo*, *DeepEval*, *Ragas*, *Inspect AI*, *lm-evaluation-harness*, *Argilla* y *Label Studio*. | Incluir tabla de capacidades en la sección *Related Work* del paper (ya redactada en el borrador). |
| **Falta de estudio de usabilidad o tiempos de ahorro frente a scripts ad-hoc** | **Baja-Media** | En *Decision Support Systems* o *Behavior Research Methods* valoran métricas centradas en el investigador (tiempo de configuración, tasa de error humano, SUS). | Opcional pero muy potente: piloto rápido con 5–8 investigadores codificando/auditando un experimento con CalibrAI (cuestionario SUS). |
| **Cobertura de tests automatizados visible en CI** | **Baja-Media** | Un revisor técnico revisa `.github/workflows` y suite `pytest` pública para validar robustez de las fórmulas estadísticas. | Mantener badge de CI verde y tests unitarios de `metrics/engine.py` (comparando contra `scikit-learn` / `statsmodels` / `krippendorff` / `pingouin`). |

---

## 3. Revistas Candidatas JCR Q1/Q2

> *Nota:* Los JIF y cuartiles mostrados reflejan las ediciones JCR 2024–2025 (Clarivate) consultadas. Conviene verificar la edición vigente en WoS justo antes del envío.

| Revista | Editorial | Cuartil JCR (WoS) | JIF aprox. | Categorías principales | Encaje con CalibrAI | Estrategia |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| ***Information Processing & Management*** | Elsevier | **Q1** | ~8.1 | CS Information Systems; Information Science | **Muy alto.** Publica herramientas reproducibles de NLP/LLM, análisis de reseñas, fiabilidad inter-anotador y sistemas centrados en usuario. | **Opción principal #1** (si se añade baseline cloud + IC bootstrap + 2º dataset). |
| ***Expert Systems with Applications*** | Elsevier | **Q1** | ~7.5–9.4 | CS Artificial Intelligence; Engineering E&E; OR & MS | **Muy alto.** Muy receptiva a sistemas aplicados completos (arquitectura + dashboard + estudio empírico extenso con 17 LLMs). | **Opción principal #2** (perfil más ingenieril y de benchmark comparativo). |
| ***Knowledge-Based Systems*** | Elsevier | **Q1** | ~8.0 | CS Artificial Intelligence | **Alto.** Encaja si se enfatiza el motor formal de reglas (`computed_specs`), *constrained decoding* y verificación de fidelidad *verbatim*. | Alternativa Q1 sólida. |
| ***Decision Support Systems*** | Elsevier | **Q1** | ~7.5 | OR & MS; CS Information Systems; CS AI | **Alto.** Ideal si el foco es apoyo a la decisión en investigación de mercados/Brand Equity con auditoría humana en el bucle (*human-in-the-loop*). | Muy buena si se enfatiza el valor para marketing/decisión. |
| ***Applied Soft Computing*** | Elsevier | **Q1** | ~7.8 | CS AI; CS Interdisciplinary Applications | **Medio-Alto.** Adecuada para benchmarks comparativos de modelos abiertos y optimización de contexto/VRAM. | Alternativa Q1 de respaldo. |
| ***Behavior Research Methods*** | Springer | **Q1** | ~5.0 | Psychology, Experimental; Psychology, Mathematical | **Muy alto** si el ángulo es **psicométrico / metodología de anotación cualitativa** (ICC, Krippendorff, HBR). | **Excelente opción Q1** si se incluye un pequeño piloto de usabilidad o 2º caso cualitativo. |
| ***Computer Standards & Interfaces*** | Elsevier | **Q1** | ~4.6 | CS Hardware & Architecture; CS Software Engineering | **Alto.** Encaja bien por la estandarización del esquema JSON (`evaluation-spec`), reproducibilidad, seguridad y protocolo formal de validación. | Muy buena Q1 con menor competencia temática en IA pura. |
| ***Software: Practice and Experience*** | Wiley | **Q2** | ~3.5 | CS Software Engineering | **Alto.** Orientada a arquitectura real de software, rendimiento (DuckDB, SSE, estimación exacta de VRAM/KV cache) y lecciones de ingeniería. | **Mejor opción Q2** si se prioriza el enfoque de ingeniería de software. |
| ***Natural Language Engineering*** | Cambridge Univ. Press | **Q1/Q2** | ~2.5–3.0+ | CS AI; Linguistics | **Alto** para evaluación reproducible de NLP/ABSA y fidelidad *verbatim*. | Buena Q2/Q1 de nicho NLP. |

### Qué **descartar** si el requisito es estrictamente JCR Q1/Q2
- ***SoftwareX* (Elsevier):** suele figurar en **Q3 JCR** (aunque es Q2 en Scopus/SJR) y JIF ~1.9. Útil solo como artículo de software secundario, no para cumplir Q1/Q2 JCR.
- ***Journal of Open Source Software (JOSS)*:** gran prestigio en software abierto, pero **no** tiene cuartil JCR estándar de Clarivate.

### Estrategia de envío escalonada recomendada
1. **Plan A (Q1 — enfoque sistema + estudio empírico):** *Information Processing & Management* o *Expert Systems with Applications*.
2. **Plan B (Q1 — enfoque metodológico/psicométrico):** *Behavior Research Methods* o *Computer Standards & Interfaces*.
3. **Plan C (Q2 — enfoque ingeniería de software):** *Software: Practice and Experience*.

---

## 4. Hoja de Ruta de Desarrollo Recomendada antes del Envío

### Prioridad P0 (Implementado)
1. ✅ **Intervalos de confianza Bootstrap (95%)** en `backend/app/metrics/engine.py` (`cohens_kappa_ci_low`, `cohens_kappa_ci_high`, semilla fija `42`, 500 réplicas) mostrados en `PairwiseMatrix.tsx`.
2. ✅ **Test de significación de simetría pareada** (`McNemar exact` para 2 clases / `Bowker symmetry` para $k > 2$ clases) en `backend/app/metrics/engine.py`, mostrado en `PairwiseMatrix.tsx`.
3. ✅ **Exportación directa a tabla LaTeX (`.tex`)** desde *Leaderboard & métricas* (`frontend/src/utils/latexExport.ts` + botón **Exportar LaTeX** en `App.tsx`).
4. ⏳ **Dataset público abierto para Artículo 1 (CalibrAI)** + separación editorial limpia respecto al Artículo 2 (Brand Equity / Trustpilot).

### Estrategia editorial de 2 artículos (recomendada)
- **Artículo 1 (Sistema + benchmark abierto — *IP&M* / *ESWA*, Q1):** presenta **CalibrAI** evaluado sobre un dataset **100% público y con licencia abierta** (eliminando cualquier objeción de *Data Availability*).
- **Artículo 2 (Estudio aplicado de Brand Equity):** utiliza **CalibrAI** para seleccionar y auditar el mejor LLM sobre el corpus propietario de Trustpilot.

### Prioridad P1 (Blindaje de reproducibilidad)
5. **`LICENSE`** (MIT o Apache-2.0) + **`CITATION.cff`** + release `v1.0.0` archivada en **Zenodo** (DOI).
6. **Validación cruzada de métricas** en `pytest` (verificar que $\kappa$, $\alpha$, ICC(2,1) y Spearman $\rho$ coinciden al decimal con `scikit-learn`, `krippendorff`, `pingouin` y `scipy.stats`).
7. **Muestra anonimizada / script de reproducción** (`scripts/reproduce_paper.py`) que regenere exactamente la tabla del manuscrito desde los JSONs exportados.

### Prioridad P2 (Diferencial extra para *top* Q1)
8. **Segundo mini-dataset** de otro dominio (ej. 100–150 muestras de clasificación educativa o extracción clínica pública) para demostrar que el motor es genuinamente agnóstico al dominio.
9. **Test rápido de usabilidad (SUS)** con 5–8 investigadores si se envía a *Behavior Research Methods* o *Decision Support Systems*.

---

## 5. Preguntas Abiertas para el Autor

Antes de preparar la versión final lista para envío (LaTeX + portada + material suplementario), confirma por favor:

1. **Revista objetivo prioritaria:** ¿prefieres orientarlo hacia **IP&M / ESWA** (enfoque sistema + benchmark LLM) o hacia **BRM / CSI** (enfoque psicométrico / estándar de validación)?
2. **Licencia y disponibilidad pública:** ¿se publicará el código fuente en abierto (MIT / Apache-2.0) con release en Zenodo, y se puede liberar el corpus anotado por los dos expertos (o solo IDs/métricas agregadas)?
3. **Autoría y afiliación:** nombres, ORCID, afiliaciones y financiación/proyectos a incluir en *Acknowledgments*.
4. **Segundo dominio / baseline cloud:** ¿tienes previsto ejecutar al menos un modelo cloud en el Free Tier de Gemini (ej. `Gemini 3 Flash Preview` / `Gemini 4 Hydrogen`) y/o un segundo mini-dataset antes del envío?
5. **Implementación de mejoras P0:** ¿quieres que implemente ahora en CalibrAI los **IC bootstrap 95%**, el **test de McNemar/Bowker** y la **exportación de tablas a LaTeX**?
