# CLI de CalibrAI (`calibrai`)

CalibrAI incluye una interfaz de línea de comandos (CLI) ligera en el mismo repositorio (`backend/app/cli.py`), sin dependencias externas obligatorias, pensada para **automatizar evaluaciones en pipelines CI/CD** y **exportar artefactos reproducibles**.

## Instalación local

Desde la raíz del repositorio:

```bash
pip install -e .
```

También puedes ejecutarla directamente sin instalar:

```bash
python3 -m backend.app.cli --help
```

## Variables de entorno

| Variable | Descripción | Valor por defecto |
| :--- | :--- | :--- |
| `CALIBRAI_API_URL` | URL base del backend FastAPI | `http://localhost:8001` |
| `CALIBRAI_TOKEN` | Token Bearer JWT de autenticación | *(opcional según endpoint)* |

También se pueden pasar como flags `--api-url` y `--token`.

## Comandos disponibles

### 1. Validar una configuración (`validate`)

Comprueba que un archivo JSON/YAML contiene los campos obligatorios (`name`, `dataset_id`, `model_ids`, `template`):

```bash
calibrai validate --config eval_config.json
```

Ejemplo mínimo de `eval_config.json`:

```json
{
  "name": "CI Regression — Sentiment v1",
  "dataset_id": "ds_demo_reviews",
  "model_ids": ["ollama/phi4:14b", "ollama/qwen3:8b"],
  "template": "Classify sentiment as positive, neutral, or negative.\n\nTEXT: {text}",
  "sample_size": 50,
  "task_type": "aspect_polarity"
}
```

### 2. Lanzar un experimento (`eval`)

```bash
calibrai --token "$CALIBRAI_TOKEN" eval --config eval_config.json --output exp_created.json
```

### 3. Descargar el manifiesto reproducible (`manifest`)

```bash
calibrai --token "$CALIBRAI_TOKEN" manifest exp_0a6db3aa --output manifest.json
```

### 4. Comparar N experimentos (`compare`)

Compara 2 o más experimentos completados sobre el mismo dataset (incluyendo métricas dinámicas, Pilares I–IV y matriz global):

```bash
calibrai --token "$CALIBRAI_TOKEN" compare exp_1 exp_2 exp_3 --output compare.json
```

### 5. Consultar estadísticas de caché (`cache-stats`)

```bash
calibrai --token "$CALIBRAI_TOKEN" cache-stats
```
