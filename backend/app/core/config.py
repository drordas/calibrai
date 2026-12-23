import os
from pathlib import Path
from dotenv import load_dotenv
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR.parent / ".env", override=False)
UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", str(BASE_DIR / "uploads")))
SAMPLE_DIR = Path(os.getenv("SAMPLE_DIR", str(BASE_DIR.parent / "dataset")))
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

class Settings(BaseModel):
    app_name: str = "CalibrAI"
    version: str = "1.0.0"
    upload_dir: Path = UPLOAD_DIR
    sample_dir: Path = SAMPLE_DIR
    default_ollama_url: str = os.getenv("OLLAMA_BASE_URL", "http://host.docker.internal:11434")
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "")
    app_public_url: str = os.getenv("APP_PUBLIC_URL", "http://localhost:5174")
    smtp_host: str = os.getenv("SMTP_HOST", "")
    smtp_port: int = int(os.getenv("SMTP_PORT", "587") or 587)
    smtp_user: str = os.getenv("SMTP_USER", "")
    smtp_password: str = os.getenv("SMTP_PASSWORD", "")
    smtp_from_email: str = os.getenv("SMTP_FROM_EMAIL", "")
    smtp_from_name: str = os.getenv("SMTP_FROM_NAME", "CalibrAI")
    smtp_use_tls: bool = os.getenv("SMTP_USE_TLS", "true").strip().lower() in ("1", "true", "yes", "on")
    smtp_use_ssl: bool = os.getenv("SMTP_USE_SSL", "false").strip().lower() in ("1", "true", "yes", "on")

settings = Settings()
