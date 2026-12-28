import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from backend.app.core.config import settings
from backend.app.db.session import init_db
from backend.app.api.datasets import router as datasets_router
from backend.app.api.prompts import router as prompts_router
from backend.app.api.models import router as models_router
from backend.app.api.benchmark import router as benchmark_router
from backend.app.api.auth import router as auth_router
from backend.app.api.saved_benchmarks import router as saved_benchmarks_router
from backend.app.api.experiments import router as experiments_router
from backend.app.core.experiment_queue import experiment_queue

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize PostgreSQL tables and schema migrations
    init_db()
    await experiment_queue.recover_orphaned_experiments()
    yield

app = FastAPI(
    title=settings.app_name,
    version=settings.version,
    description="CalibrAI Platform with PostgreSQL Persistence & Authentication",
    lifespan=lifespan
)

# Enable CORS for React frontend (configurable via CORS_ALLOW_ORIGINS env var, comma-separated)
_raw_cors = os.getenv("CORS_ALLOW_ORIGINS", "*").strip()
_allow_origins = [o.strip() for o in _raw_cors.split(",") if o.strip()] if _raw_cors else ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allow_origins,
    allow_credentials=_allow_origins != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_privacy_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/auth"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response

app.include_router(auth_router)
app.include_router(saved_benchmarks_router)
app.include_router(experiments_router)
app.include_router(datasets_router)
app.include_router(prompts_router)
app.include_router(models_router)
app.include_router(benchmark_router)

@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "app": settings.app_name,
        "version": settings.version,
        "database": "postgresql"
    }
