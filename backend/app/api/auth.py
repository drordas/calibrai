import ipaddress
import os
import re
import time
from collections import defaultdict, deque
from threading import Lock
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel
from sqlalchemy import func, or_
from sqlalchemy.orm import Session
from backend.app.db.session import get_db
from backend.app.db.models import (
    ConnectionProfileShare,
    DatasetRecord,
    DatasetShare,
    Experiment,
    ExperimentShare,
    PromptShare,
    User,
    UserConfiguration,
)
from backend.app.core.dataset_engine import dataset_engine
from backend.app.core.experiment_queue import experiment_queue
from backend.app.core.security import (
    verify_password,
    get_password_hash,
    create_access_token,
    decode_access_token,
    encrypt_api_keys_dict,
    mask_api_keys_dict,
)
from backend.app.schemas.auth import (
    LoginRequest,
    RegisterRequest,
    TokenResponse,
    UserOut,
    UserConfigOut,
    UserConfigUpdate,
    UserProfileUpdate,
    UserProfileResponse,
)

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _normalize_language(lang: Optional[str]) -> str:
    if not lang:
        return "es"
    clean = lang.lower().strip()
    if clean in ("sp", "es"):
        return "es"
    if clean in ("uk", "usa"):
        return clean
    return "es"


def _build_user_out(user: User) -> UserOut:
    from backend.app.core.email_service import _is_smtp_configured
    return UserOut(
        id=user.id,
        username=user.username,
        full_name=user.full_name,
        email=user.email,
        is_active=user.is_active,
        allow_dataset_sharing=True if user.allow_dataset_sharing is None else bool(user.allow_dataset_sharing),
        email_notifications_enabled=bool(user.email_notifications_enabled),
        email_notify_shares=True if user.email_notify_shares is None else bool(user.email_notify_shares),
        email_notify_experiments=True if user.email_notify_experiments is None else bool(user.email_notify_experiments),
        smtp_configured=_is_smtp_configured(),
    )


def _build_config_out(config: Optional[UserConfiguration]) -> UserConfigOut:
    return UserConfigOut(
        ollama_url=(config.ollama_url or "") if config else "",
        default_sample_size=(config.default_sample_size or 25) if config else 25,
        default_task_type=(config.default_task_type or "numeric_math") if config else "numeric_math",
        selected_models=(config.selected_models or []) if config else [],
        api_keys=mask_api_keys_dict(config.api_keys) if config else {},
        language=_normalize_language(config.language if config else "es"),
    )

router = APIRouter(prefix="/api/auth", tags=["auth"])
security_scheme = HTTPBearer(auto_error=False)

def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security_scheme),
    db: Session = Depends(get_db)
) -> User:
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No se proporcionaron credenciales de autenticación",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = credentials.credentials
    payload = decode_access_token(token)
    if not payload or "sub" not in payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido o expirado",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload["sub"]
    user = db.query(User).filter(User.username == username).first()
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario no encontrado o inactivo",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security_scheme),
    db: Session = Depends(get_db)
) -> Optional[User]:
    if not credentials:
        return None
    payload = decode_access_token(credentials.credentials)
    if not payload or "sub" not in payload:
        return None
    user = db.query(User).filter(User.username == payload["sub"]).first()
    if not user or not user.is_active:
        return None
    return user

_AUTH_RATE_LOCK = Lock()
_AUTH_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_AUTH_RATE_MAX = 20
_AUTH_RATE_WINDOW_SEC = 60.0


def _check_auth_rate_limit(client_key: str) -> None:
    now = time.monotonic()
    with _AUTH_RATE_LOCK:
        bucket = _AUTH_RATE_BUCKETS[client_key]
        while bucket and now - bucket[0] > _AUTH_RATE_WINDOW_SEC:
            bucket.popleft()
        if len(bucket) >= _AUTH_RATE_MAX:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Demasiados intentos. Espera un minuto antes de volver a intentarlo.",
            )
        bucket.append(now)


def _get_client_ip(request: Request) -> str:
    peer_ip = (request.client.host if request.client else "") or ""
    if peer_ip:
        try:
            ip_obj = ipaddress.ip_address(peer_ip)
            if ip_obj.is_private or ip_obj.is_loopback:
                real_ip = (request.headers.get("x-real-ip") or "").strip()
                if real_ip:
                    return real_ip
                xff = (request.headers.get("x-forwarded-for") or "").strip()
                if xff:
                    first_ip = xff.split(",")[0].strip()
                    if first_ip:
                        return first_ip
        except ValueError:
            pass
    return peer_ip or "unknown"


@router.post("/login", response_model=TokenResponse)
def login(req: LoginRequest, request: Request, db: Session = Depends(get_db)):
    client_ip = _get_client_ip(request)
    _check_auth_rate_limit(f"login:{client_ip}")
    user = db.query(User).filter(User.username == req.username).first()
    if not user or not verify_password(req.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario o contraseña incorrectos"
        )
    
    access_token = create_access_token(data={"sub": user.username, "uid": user.id})
    config = user.configuration
    if not config:
        config = UserConfiguration(user_id=user.id)
        db.add(config)
        db.commit()
        db.refresh(config)

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=_build_user_out(user),
        config=_build_config_out(config),
    )

@router.post("/register", response_model=TokenResponse)
def register(req: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    if os.getenv("ALLOW_SELF_REGISTRATION", "true").strip().lower() not in ("1", "true", "yes", "on"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El registro público está deshabilitado en este servidor.",
        )
    client_ip = _get_client_ip(request)
    _check_auth_rate_limit(f"register:{client_ip}")
    clean_username = req.username.strip()
    if len(clean_username) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El nombre de usuario debe tener al menos 3 caracteres"
        )
    if len(req.password) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La contraseña debe tener al menos 8 caracteres"
        )
    existing = db.query(User).filter(func.lower(User.username) == clean_username.lower()).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El nombre de usuario ya está registrado"
        )

    clean_email = (req.email or "").strip().lower() or None
    if clean_email:
        if not EMAIL_REGEX.match(clean_email):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El correo electrónico no tiene un formato válido"
            )
        if db.query(User).filter(User.email == clean_email).first():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El correo electrónico ya está registrado"
            )

    user = User(
        username=clean_username,
        full_name=(req.full_name or "").strip() or None,
        email=clean_email,
        hashed_password=get_password_hash(req.password),
        is_active=True
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    lang = _normalize_language(req.language)
    config = UserConfiguration(user_id=user.id, language=lang)
    db.add(config)
    db.commit()
    db.refresh(config)

    access_token = create_access_token(data={"sub": user.username, "uid": user.id})
    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=_build_user_out(user),
        config=_build_config_out(config),
    )

@router.get("/me")
def get_me(user: User = Depends(get_current_user)):
    return {
        "user": _build_user_out(user),
        "config": _build_config_out(user.configuration),
    }

@router.put("/profile", response_model=UserProfileResponse)
def update_user_profile(
    update: UserProfileUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if update.email is not None:
        clean_email = update.email.strip().lower()
        if clean_email:
            if not EMAIL_REGEX.match(clean_email):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="El correo electrónico no tiene un formato válido"
                )
            existing_email = db.query(User).filter(
                User.email == clean_email,
                User.id != user.id
            ).first()
            if existing_email:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Ese correo electrónico ya está en uso por otro usuario"
                )
            user.email = clean_email
        else:
            user.email = None

    if update.full_name is not None:
        user.full_name = update.full_name.strip() or None

    if update.allow_dataset_sharing is not None:
        user.allow_dataset_sharing = bool(update.allow_dataset_sharing)

    if update.email_notifications_enabled is not None:
        from backend.app.core.email_service import _is_smtp_configured
        if bool(update.email_notifications_enabled) and not _is_smtp_configured():
            raise HTTPException(
                status_code=400,
                detail="El servidor de correo electrónico (SMTP) no está configurado. Contacta con el administrador para habilitarlo.",
            )
        user.email_notifications_enabled = bool(update.email_notifications_enabled)

    if update.email_notify_shares is not None:
        user.email_notify_shares = bool(update.email_notify_shares)

    if update.email_notify_experiments is not None:
        user.email_notify_experiments = bool(update.email_notify_experiments)

    if update.new_password is not None and update.new_password != "":
        if not update.current_password or not verify_password(update.current_password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La contraseña actual es incorrecta"
            )
        if len(update.new_password) < 8:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La nueva contraseña debe tener al menos 8 caracteres"
            )
        user.hashed_password = get_password_hash(update.new_password)

    config = user.configuration
    if not config:
        config = UserConfiguration(user_id=user.id)
        db.add(config)

    if update.language is not None:
        config.language = _normalize_language(update.language)

    db.commit()
    db.refresh(user)
    db.refresh(config)

    return UserProfileResponse(
        user=_build_user_out(user),
        config=_build_config_out(config),
    )


class DeleteProfileRequest(BaseModel):
    password: str


@router.post("/profile/delete")
async def delete_user_profile(
    req: DeleteProfileRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not req.password or not verify_password(req.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La contraseña actual es incorrecta",
        )

    user_experiments = db.query(Experiment).filter(Experiment.user_id == user.id).all()
    for exp in user_experiments:
        if exp.status == "running":
            await experiment_queue.cancel_experiment(exp.id)

    user_exp_ids = [exp.id for exp in user_experiments]
    if user_exp_ids:
        db.query(ExperimentShare).filter(ExperimentShare.experiment_id.in_(user_exp_ids)).delete(synchronize_session=False)
    db.query(ExperimentShare).filter(
        or_(ExperimentShare.owner_user_id == user.id, ExperimentShare.target_user_id == user.id)
    ).delete(synchronize_session=False)
    db.query(Experiment).filter(Experiment.user_id == user.id).delete(synchronize_session=False)

    # Delete only datasets owned by this user (never datasets owned by other users and shared with this user)
    owned_dataset_ids = [
        row.dataset_id
        for row in db.query(DatasetRecord).filter(DatasetRecord.owner_user_id == user.id).all()
    ]
    if owned_dataset_ids:
        db.query(DatasetShare).filter(DatasetShare.dataset_id.in_(owned_dataset_ids)).delete(synchronize_session=False)
        db.query(DatasetRecord).filter(DatasetRecord.dataset_id.in_(owned_dataset_ids)).delete(synchronize_session=False)
    db.query(DatasetShare).filter(
        or_(DatasetShare.owner_user_id == user.id, DatasetShare.target_user_id == user.id)
    ).delete(synchronize_session=False)
    db.query(PromptShare).filter(
        or_(PromptShare.owner_user_id == user.id, PromptShare.target_user_id == user.id)
    ).delete(synchronize_session=False)
    db.query(ConnectionProfileShare).filter(
        or_(ConnectionProfileShare.owner_user_id == user.id, ConnectionProfileShare.target_user_id == user.id)
    ).delete(synchronize_session=False)

    db.delete(user)
    db.commit()

    for ds_id in owned_dataset_ids:
        dataset_engine.delete_dataset(ds_id)

    return {"status": "deleted"}


@router.get("/notifications")
def get_notifications(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    items = []

    completed_exps = (
        db.query(Experiment)
        .filter(
            Experiment.user_id == user.id,
            Experiment.status == "completed",
            Experiment.notification_dismissed == False,
        )
        .order_by(Experiment.completed_at.desc())
        .limit(15)
        .all()
    )
    for exp in completed_exps:
        items.append({
            "id": f"exp_done_{exp.id}",
            "type": "experiment_completed",
            "title": exp.name,
            "resource_id": exp.id,
            "is_read": bool(exp.notification_read),
            "created_at": (exp.completed_at or exp.created_at).isoformat() if (exp.completed_at or exp.created_at) else None,
        })

    ds_shares = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.target_user_id == user.id,
            DatasetShare.status == "pending",
            DatasetShare.notification_dismissed == False,
        )
        .order_by(DatasetShare.created_at.desc())
        .all()
    )
    exp_shares = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.target_user_id == user.id,
            ExperimentShare.status == "pending",
            ExperimentShare.notification_dismissed == False,
        )
        .order_by(ExperimentShare.created_at.desc())
        .all()
    )

    owner_ids = {s.owner_user_id for s in ds_shares} | {s.owner_user_id for s in exp_shares}
    owners = (
        {u.id: u.username for u in db.query(User).filter(User.id.in_(owner_ids)).all()}
        if owner_ids
        else {}
    )

    for s in ds_shares:
        ds = dataset_engine.get_dataset(s.dataset_id)
        items.append({
            "id": f"ds_share_{s.id}",
            "type": "dataset_shared",
            "title": ds.name if ds else s.dataset_id,
            "resource_id": s.dataset_id,
            "share_id": s.id,
            "share_mode": s.share_mode,
            "from_username": owners.get(s.owner_user_id, ""),
            "is_read": bool(s.notification_read),
            "created_at": s.created_at.isoformat() if s.created_at else None,
        })

    exp_ids = {s.experiment_id for s in exp_shares}
    shared_exps = (
        {e.id: e for e in db.query(Experiment).filter(Experiment.id.in_(exp_ids)).all()}
        if exp_ids
        else {}
    )
    for s in exp_shares:
        exp = shared_exps.get(s.experiment_id)
        items.append({
            "id": f"exp_share_{s.id}",
            "type": "experiment_shared",
            "title": exp.name if exp else s.experiment_id,
            "resource_id": s.experiment_id,
            "share_id": s.id,
            "share_mode": s.share_mode,
            "from_username": owners.get(s.owner_user_id, ""),
            "is_read": bool(s.notification_read),
            "created_at": s.created_at.isoformat() if s.created_at else None,
        })

    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    unread_count = sum(1 for item in items if not item.get("is_read"))
    return {"notifications": items, "unread_count": unread_count}


@router.post("/notifications/experiments/{experiment_id}/read")
def mark_experiment_notification_read(
    experiment_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp = db.query(Experiment).filter(
        Experiment.id == experiment_id,
        Experiment.user_id == user.id,
    ).first()
    if exp:
        exp.notification_read = True
        db.commit()
    return {"status": "ok"}


@router.delete("/notifications/experiments/{experiment_id}")
def dismiss_experiment_notification(
    experiment_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp = db.query(Experiment).filter(
        Experiment.id == experiment_id,
        Experiment.user_id == user.id,
    ).first()
    if exp:
        exp.notification_dismissed = True
        exp.notification_read = True
        db.commit()
    return {"status": "ok"}


@router.delete("/notifications/shares/{share_type}/{share_id}")
def dismiss_share_notification(
    share_type: str,
    share_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if share_type == "dataset":
        share = db.query(DatasetShare).filter(
            DatasetShare.id == share_id,
            DatasetShare.target_user_id == user.id,
        ).first()
        if share:
            share.notification_dismissed = True
            share.notification_read = True
            db.commit()
    elif share_type == "experiment":
        share = db.query(ExperimentShare).filter(
            ExperimentShare.id == share_id,
            ExperimentShare.target_user_id == user.id,
        ).first()
        if share:
            share.notification_dismissed = True
            share.notification_read = True
            db.commit()
    return {"status": "ok"}


@router.post("/notifications/shares/{share_type}/{share_id}/read")
def mark_share_notification_read(
    share_type: str,
    share_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if share_type == "dataset":
        share = db.query(DatasetShare).filter(
            DatasetShare.id == share_id,
            DatasetShare.target_user_id == user.id,
        ).first()
        if share:
            share.notification_read = True
            db.commit()
    elif share_type == "experiment":
        share = db.query(ExperimentShare).filter(
            ExperimentShare.id == share_id,
            ExperimentShare.target_user_id == user.id,
        ).first()
        if share:
            share.notification_read = True
            db.commit()
    return {"status": "ok"}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.query(Experiment).filter(
        Experiment.user_id == user.id,
        Experiment.status == "completed",
        Experiment.notification_read == False,
    ).update({"notification_read": True}, synchronize_session=False)
    db.query(DatasetShare).filter(
        DatasetShare.target_user_id == user.id,
        DatasetShare.notification_read == False,
    ).update({"notification_read": True}, synchronize_session=False)
    db.query(ExperimentShare).filter(
        ExperimentShare.target_user_id == user.id,
        ExperimentShare.notification_read == False,
    ).update({"notification_read": True}, synchronize_session=False)
    db.commit()
    return {"status": "ok"}

@router.put("/config", response_model=UserConfigOut)
def update_user_config(
    update: UserConfigUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    config = user.configuration
    if not config:
        config = UserConfiguration(user_id=user.id)
        db.add(config)

    if update.ollama_url is not None:
        config.ollama_url = update.ollama_url
    if update.default_sample_size is not None:
        config.default_sample_size = update.default_sample_size
    if update.default_task_type is not None:
        config.default_task_type = update.default_task_type
    if update.selected_models is not None:
        config.selected_models = update.selected_models
    if update.api_keys is not None:
        config.api_keys = encrypt_api_keys_dict(update.api_keys, config.api_keys or {})
    if update.language is not None:
        lang_val = update.language.lower()
        config.language = "es" if lang_val in ("sp", "es") else lang_val

    db.commit()
    db.refresh(config)

    res_lang = config.language or "es"
    if res_lang == "sp":
        res_lang = "es"

    return UserConfigOut(
        ollama_url=config.ollama_url,
        default_sample_size=config.default_sample_size,
        default_task_type=config.default_task_type,
        selected_models=config.selected_models or [],
        api_keys=mask_api_keys_dict(config.api_keys),
        language=res_lang
    )


@router.get("/output-format-config")
def get_user_output_format_config(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from backend.app.core.output_format_config import get_effective_output_format_config

    cfg = user.configuration
    is_custom = bool(cfg and isinstance(cfg.output_format_config, dict) and cfg.output_format_config)
    return {
        "config": get_effective_output_format_config(db, user.id),
        "is_custom": is_custom,
    }


@router.put("/output-format-config")
def update_user_output_format_config(
    payload: dict,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from fastapi import HTTPException
    from backend.app.core.output_format_config import get_effective_output_format_config

    cfg_body = payload.get("config") if isinstance(payload, dict) and "config" in payload else payload
    if not isinstance(cfg_body, dict) or not isinstance(cfg_body.get("types"), dict):
        raise HTTPException(
            status_code=400,
            detail="La configuración debe ser un objeto JSON válido con la clave 'types'.",
        )

    config = user.configuration
    if not config:
        config = UserConfiguration(user_id=user.id)
        db.add(config)

    config.output_format_config = cfg_body
    db.commit()
    db.refresh(config)
    return {
        "config": get_effective_output_format_config(db, user.id),
        "is_custom": True,
    }


@router.delete("/output-format-config")
def reset_user_output_format_config(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from backend.app.core.output_format_config import load_default_output_format_config

    config = user.configuration
    if config:
        config.output_format_config = None
        db.commit()
    return {
        "config": load_default_output_format_config(),
        "is_custom": False,
    }
