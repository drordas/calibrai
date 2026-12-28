import os
import base64
import hashlib
import bcrypt
import jwt
from datetime import datetime, timedelta
from typing import Optional, Dict, Any
from cryptography.fernet import Fernet, InvalidToken

_DEFAULT_DEV_JWT_SECRET = "calibrai-dev-jwt-secret-change-in-production"
SECRET_KEY = os.getenv("JWT_SECRET_KEY", _DEFAULT_DEV_JWT_SECRET)
if SECRET_KEY == _DEFAULT_DEV_JWT_SECRET:
    print("[security] WARNING: Using default development JWT_SECRET_KEY; set JWT_SECRET_KEY in production.")
API_KEY_ENCRYPTION_KEY = os.getenv("API_KEY_ENCRYPTION_KEY", "")
if not API_KEY_ENCRYPTION_KEY.strip():
    print("[security] WARNING: API_KEY_ENCRYPTION_KEY is not set; falling back to JWT_SECRET_KEY for Fernet encryption.")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7  # 7 days
_ENC_PREFIX = "enc:v1:"


def _get_fernet() -> Fernet:
    raw = API_KEY_ENCRYPTION_KEY.strip() or SECRET_KEY
    digest = hashlib.sha256(raw.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def is_masked_secret(value: Optional[str]) -> bool:
    return bool(value and "••••" in value)


def encrypt_secret(plain: Optional[str]) -> str:
    val = (plain or "").strip()
    if not val:
        return ""
    if val.startswith(_ENC_PREFIX):
        return val
    token = _get_fernet().encrypt(val.encode("utf-8")).decode("utf-8")
    return f"{_ENC_PREFIX}{token}"


def decrypt_secret(stored: Optional[str]) -> str:
    val = (stored or "").strip()
    if not val:
        return ""
    if not val.startswith(_ENC_PREFIX):
        return val
    try:
        return _get_fernet().decrypt(val[len(_ENC_PREFIX):].encode("utf-8")).decode("utf-8")
    except (InvalidToken, Exception):
        return ""


def mask_secret(stored_or_plain: Optional[str]) -> str:
    plain = decrypt_secret(stored_or_plain)
    if not plain:
        return ""
    if len(plain) <= 8:
        return "••••"
    return f"{plain[:4]}••••{plain[-4:]}"


def _is_secret_config_key(key: str) -> bool:
    k = (key or "").strip().lower()
    if not k or k in ("ollama_url", "ollama") or k.endswith("_profile_id"):
        return False
    return True


def encrypt_api_keys_dict(
    incoming: Optional[Dict[str, str]],
    existing: Optional[Dict[str, str]] = None,
) -> Dict[str, str]:
    out: Dict[str, str] = {}
    prev = existing or {}
    for k, v in (incoming or {}).items():
        val = "" if v is None else str(v).strip()
        if not _is_secret_config_key(k):
            if val:
                out[k] = val
            continue
        if is_masked_secret(val):
            if prev.get(k):
                out[k] = prev[k]
        elif val:
            out[k] = encrypt_secret(val)
    return out


def decrypt_api_keys_dict(stored: Optional[Dict[str, str]]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for k, v in (stored or {}).items():
        val = "" if v is None else str(v).strip()
        if not val:
            continue
        out[k] = decrypt_secret(val) if _is_secret_config_key(k) else val
    return out


def mask_api_keys_dict(stored: Optional[Dict[str, str]]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for k, v in (stored or {}).items():
        val = "" if v is None else str(v).strip()
        if not val:
            continue
        out[k] = mask_secret(val) if _is_secret_config_key(k) else val
    return out

def get_password_hash(password: str) -> str:
    pwd_bytes = password.encode("utf-8")
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode("utf-8")

def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            hashed_password.encode("utf-8")
        )
    except Exception:
        return False

def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)

def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except Exception:
        return None
