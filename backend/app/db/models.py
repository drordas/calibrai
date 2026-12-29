import datetime
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Boolean, Float
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(100), unique=True, index=True, nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=True)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(200), default="David Rordas")
    is_active = Column(Boolean, default=True)
    allow_dataset_sharing = Column(Boolean, default=True, nullable=False)
    email_notifications_enabled = Column(Boolean, default=False, nullable=False)
    email_notify_shares = Column(Boolean, default=True, nullable=False)
    email_notify_experiments = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    # Relationships
    configuration = relationship("UserConfiguration", back_populates="user", uselist=False, cascade="all, delete-orphan")
    saved_benchmarks = relationship("SavedBenchmark", back_populates="user", cascade="all, delete-orphan")
    experiments = relationship("Experiment", back_populates="user", cascade="all, delete-orphan")
    saved_prompts = relationship("SavedPrompt", back_populates="user", cascade="all, delete-orphan")
    connection_profiles = relationship("ConnectionProfile", back_populates="user", cascade="all, delete-orphan")


class DatasetRecord(Base):
    __tablename__ = "datasets_registry"

    dataset_id = Column(String(100), primary_key=True, index=True)
    owner_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    display_name = Column(String(255), nullable=True)
    is_ground_truth = Column(Boolean, nullable=True)
    file_hash = Column(String(64), nullable=True, index=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


class DatasetShare(Base):
    __tablename__ = "dataset_shares"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(String(100), nullable=False, index=True)
    source_dataset_id = Column(String(100), nullable=True, index=True)
    owner_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    share_mode = Column(String(20), default="view", nullable=False)  # "view" | "edit" | "copy"
    status = Column(String(20), default="pending", nullable=False)  # "pending" | "accepted"
    custom_name = Column(String(255), nullable=True)
    notification_read = Column(Boolean, default=False)
    notification_dismissed = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


class ExperimentShare(Base):
    __tablename__ = "experiment_shares"

    id = Column(Integer, primary_key=True, index=True)
    experiment_id = Column(String(50), ForeignKey("experiments.id", ondelete="CASCADE"), nullable=False, index=True)
    owner_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    share_mode = Column(String(20), default="view", nullable=False)  # "view" | "edit"
    status = Column(String(20), default="pending", nullable=False)  # "pending" | "accepted"
    notification_read = Column(Boolean, default=False)
    notification_dismissed = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

class UserConfiguration(Base):
    __tablename__ = "user_configurations"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    ollama_url = Column(String(255), default="")
    default_sample_size = Column(Integer, default=25)
    default_task_type = Column(String(100), default="aaker_dimensions")
    selected_models = Column(JSONB, default=list)
    api_keys = Column(JSONB, default=dict)
    language = Column(String(10), default="es")
    output_format_config = Column(JSONB, nullable=True)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    user = relationship("User", back_populates="configuration")

class SavedBenchmark(Base):
    __tablename__ = "saved_benchmarks"

    id = Column(String(50), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, default="")
    dataset_id = Column(String(100), nullable=False)
    dataset_name = Column(String(255), default="")
    task_type = Column(String(100), default="aaker_dimensions")
    template = Column(Text, nullable=False)
    system_prompt = Column(Text, default="")
    model_ids = Column(JSONB, default=list)
    sample_size = Column(Integer, default=25)
    model_summaries = Column(JSONB, default=dict)
    pairwise_matrix = Column(JSONB, default=list)
    best_performers = Column(JSONB, default=dict)
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)

    user = relationship("User", back_populates="saved_benchmarks")

class Experiment(Base):
    __tablename__ = "experiments"

    id = Column(String(50), primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    parent_experiment_id = Column(String(50), nullable=True, index=True)
    version_number = Column(Integer, default=1, nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text, default="")
    dataset_id = Column(String(100), nullable=False)
    dataset_name = Column(String(255), default="")
    
    # Columns definition
    input_columns = Column(JSONB, default=list)
    context_columns = Column(JSONB, default=list)
    id_column = Column(String(100), nullable=True)
    
    # Models to benchmark
    model_ids = Column(JSONB, default=list)

    # Optional Ground Truth / Human Expert baseline dataset
    ground_truth_dataset_id = Column(String(100), nullable=True)
    ground_truth_dataset_ids = Column(JSONB, default=list, nullable=True)
    ground_truth_name = Column(String(255), nullable=True, default="Experto Humano")
    
    # Prompt and spec
    template = Column(Text, nullable=False)
    system_prompt = Column(Text, default="")
    task_type = Column(String(100), default="generic")
    eval_spec = Column(JSONB, default=dict)
    
    # Execution configuration
    sample_size = Column(Integer, default=25)
    execution_mode = Column(String(50), default="sequential") # "sequential" or "parallel"
    model_temperatures = Column(JSONB, default=dict)
    model_repeat_penalties = Column(JSONB, default=dict)
    model_thinking = Column(JSONB, default=dict)
    
    # Status and checkpoint state
    status = Column(String(50), default="draft", index=True) # "draft", "queued", "running", "paused", "completed", "failed", "cancelled"
    current_model_index = Column(Integer, default=0)
    current_sample_index = Column(Integer, default=0) # Row checkpoint index
    total_samples = Column(Integer, default=0)
    progress_pct = Column(Float, default=0.0) # 0.0 - 100.0
    
    # Checkpointed partial & total results
    raw_results = Column(JSONB, default=dict) # { [model_id]: [ { sample_index, row_context, ... } ] }
    summaries = Column(JSONB, default=dict) # { [model_id]: ModelBenchmarkSummary }
    pairwise_matrix = Column(JSONB, default=list)
    best_performers = Column(JSONB, default=dict)
    error_message = Column(Text, nullable=True)
    
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)
    started_at = Column(DateTime, nullable=True)
    paused_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)
    notification_read = Column(Boolean, default=False)
    notification_dismissed = Column(Boolean, default=False)

    user = relationship("User", back_populates="experiments")


class SavedPrompt(Base):
    __tablename__ = "saved_prompts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    dataset_id = Column(String(100), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    system_prompt = Column(Text, default="", nullable=False)
    model_prompt = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    user = relationship("User", back_populates="saved_prompts")


class PromptShare(Base):
    __tablename__ = "prompt_shares"

    id = Column(Integer, primary_key=True, index=True)
    prompt_id = Column(Integer, ForeignKey("saved_prompts.id", ondelete="CASCADE"), nullable=False, index=True)
    owner_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    share_mode = Column(String(20), default="view", nullable=False)  # "view" | "edit" | "copy"
    status = Column(String(20), default="accepted", nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


class ConnectionProfile(Base):
    __tablename__ = "connection_profiles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    provider = Column(String(50), nullable=False, index=True)  # "ollama" | "openai" | "gemini" | "anthropic" | "openai_compatible"
    ollama_url = Column(String(255), default="", nullable=False)
    api_key = Column(Text, default="", nullable=False)
    vram_gb = Column(Float, nullable=True)
    config_json = Column(JSONB, nullable=True, default=dict)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    user = relationship("User", back_populates="connection_profiles")
    shares = relationship("ConnectionProfileShare", back_populates="profile", cascade="all, delete-orphan")


class ConnectionProfileShare(Base):
    __tablename__ = "connection_profile_shares"

    id = Column(Integer, primary_key=True, index=True)
    profile_id = Column(Integer, ForeignKey("connection_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    owner_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    max_vram_gb = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    profile = relationship("ConnectionProfile", back_populates="shares")


class InferenceCache(Base):
    """Persistent content-addressed cache of successful LLM responses."""
    __tablename__ = "inference_cache"

    cache_key = Column(String(64), primary_key=True, index=True)  # SHA-256 hex
    model_id = Column(String(255), nullable=False, index=True)
    provider = Column(String(50), nullable=False, default="unknown")
    raw_response = Column(Text, nullable=False, default="")
    parsed_json = Column(JSONB, nullable=True, default=dict)
    is_valid_json = Column(Boolean, nullable=False, default=False)
    prompt_tokens = Column(Integer, nullable=False, default=0)
    completion_tokens = Column(Integer, nullable=False, default=0)
    estimated_cost_usd = Column(Float, nullable=False, default=0.0)
    latency_ms = Column(Float, nullable=False, default=0.0)
    hit_count = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)
