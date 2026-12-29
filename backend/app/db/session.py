import os
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, Session
from backend.app.db.models import Base, User, UserConfiguration, SavedBenchmark, Experiment
from backend.app.core.security import get_password_hash

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://benchmarker:benchmarker_secret@localhost:5434/llm_benchmark"
)

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_size=20,
    max_overflow=40
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

def init_db():
    """Initializes PostgreSQL tables, schema migrations, and optional env-configured seed user."""
    Base.metadata.create_all(bind=engine)

    # Ensure schema migrations for user email, language, and ground_truth columns
    try:
        with engine.connect() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255)"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS allow_dataset_sharing BOOLEAN DEFAULT TRUE"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notifications_enabled BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notify_shares BOOLEAN DEFAULT TRUE"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notify_experiments BOOLEAN DEFAULT TRUE"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email) WHERE email IS NOT NULL"))
            conn.execute(text("ALTER TABLE user_configurations ADD COLUMN IF NOT EXISTS language VARCHAR(10) DEFAULT 'es'"))
            conn.execute(text("ALTER TABLE user_configurations ADD COLUMN IF NOT EXISTS output_format_config JSONB"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS ground_truth_dataset_id VARCHAR(100)"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS ground_truth_dataset_ids JSONB DEFAULT '[]'::jsonb"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS ground_truth_name VARCHAR(255) DEFAULT 'Experto Humano'"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS model_temperatures JSONB DEFAULT '{}'::jsonb"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS model_repeat_penalties JSONB DEFAULT '{}'::jsonb"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS model_thinking JSONB DEFAULT '{}'::jsonb"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS notification_read BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS notification_dismissed BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS parent_experiment_id VARCHAR(50)"))
            conn.execute(text("ALTER TABLE experiments ADD COLUMN IF NOT EXISTS version_number INTEGER DEFAULT 1"))
            conn.execute(text("UPDATE experiments SET version_number = 1 WHERE version_number IS NULL"))
            conn.execute(text("ALTER TABLE dataset_shares ADD COLUMN IF NOT EXISTS share_mode VARCHAR(20) DEFAULT 'view'"))
            conn.execute(text("ALTER TABLE dataset_shares ADD COLUMN IF NOT EXISTS source_dataset_id VARCHAR(100)"))
            conn.execute(text("ALTER TABLE dataset_shares ADD COLUMN IF NOT EXISTS custom_name VARCHAR(255)"))
            conn.execute(text("ALTER TABLE dataset_shares ADD COLUMN IF NOT EXISTS notification_read BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE dataset_shares ADD COLUMN IF NOT EXISTS notification_dismissed BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE experiment_shares ADD COLUMN IF NOT EXISTS notification_read BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE experiment_shares ADD COLUMN IF NOT EXISTS notification_dismissed BOOLEAN DEFAULT FALSE"))
            conn.execute(text("ALTER TABLE saved_prompts ADD COLUMN IF NOT EXISTS dataset_id VARCHAR(100)"))
            conn.execute(text("ALTER TABLE datasets_registry ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64)"))
            conn.execute(text("ALTER TABLE connection_profiles ADD COLUMN IF NOT EXISTS vram_gb FLOAT"))
            conn.execute(text("ALTER TABLE connection_profiles ADD COLUMN IF NOT EXISTS config_json JSONB DEFAULT '{}'::jsonb"))
            conn.execute(text("UPDATE saved_prompts SET dataset_id = 'sample_extracted_target_reviews' WHERE (dataset_id IS NULL OR dataset_id = '') AND LOWER(name) LIKE '%aaker%'"))
            conn.commit()
    except Exception as e:
        print(f"[init_db] Note on schema check: {e}")

    # Optional seed user via environment variables (never hardcoded in source)
    seed_user = os.getenv("DEFAULT_ADMIN_USER", "").strip()
    seed_pass = os.getenv("DEFAULT_ADMIN_PASSWORD", "")
    if not seed_user or not seed_pass:
        return

    db: Session = SessionLocal()
    try:
        user = db.query(User).filter(User.username == seed_user).first()
        if not user:
            user = User(
                username=seed_user,
                hashed_password=get_password_hash(seed_pass),
                full_name=os.getenv("DEFAULT_ADMIN_NAME", "").strip() or None,
                is_active=True
            )
            db.add(user)
            db.commit()
            db.refresh(user)

            config = UserConfiguration(
                user_id=user.id,
                ollama_url="",
                default_sample_size=25,
                default_task_type="numeric_math",
                selected_models=[],
                api_keys={}
            )
            db.add(config)
            db.commit()
        elif not user.configuration:
            config = UserConfiguration(
                user_id=user.id,
                ollama_url="",
                default_sample_size=25,
                default_task_type="numeric_math",
                selected_models=[],
                api_keys={}
            )
            db.add(config)
            db.commit()
    except Exception as e:
        print(f"[init_db] Error initializing database: {e}")
        db.rollback()
    finally:
        db.close()
