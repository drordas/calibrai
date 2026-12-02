import copy
import json
from pathlib import Path
from typing import Any, Dict, Optional
from sqlalchemy.orm import Session

DEFAULT_CONFIG_PATH = Path(__file__).parent / "default_output_format_config.json"


def load_default_output_format_config() -> Dict[str, Any]:
    with open(DEFAULT_CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def get_effective_output_format_config(
    db: Optional[Session] = None,
    user_id: Optional[int] = None,
) -> Dict[str, Any]:
    base = load_default_output_format_config()
    if db is None or user_id is None:
        return base
    from backend.app.db.models import UserConfiguration

    cfg = db.query(UserConfiguration).filter(UserConfiguration.user_id == user_id).first()
    if cfg and isinstance(cfg.output_format_config, dict) and cfg.output_format_config:
        merged = copy.deepcopy(base)
        for section in ("syntax", "list_parsing", "types"):
            if isinstance(cfg.output_format_config.get(section), dict):
                if section == "types":
                    merged["types"] = copy.deepcopy(cfg.output_format_config["types"])
                else:
                    merged[section] = {**merged.get(section, {}), **cfg.output_format_config[section]}
        for extra_k, extra_v in cfg.output_format_config.items():
            if extra_k not in ("syntax", "list_parsing", "types"):
                merged[extra_k] = copy.deepcopy(extra_v)
        return merged
    return base
