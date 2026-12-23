import hashlib
import logging
import re
import shutil
import uuid
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, UploadFile, File, Form, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy.orm import Session
from backend.app.api.auth import get_current_user, get_optional_current_user
from backend.app.core.config import settings
from backend.app.core.dataset_engine import dataset_engine
from backend.app.db.models import (
    ConnectionProfileShare,
    DatasetRecord,
    DatasetShare,
    Experiment,
    ExperimentShare,
    PromptShare,
    User,
)
from backend.app.db.session import get_db
from backend.app.schemas.dataset import (
    DatasetRenameRequest,
    DatasetShareEntryOut,
    DatasetShareRequest,
    DatasetShareRespondRequest,
    DatasetSummary,
    PaginatedRowsResponse,
    ShareUserOut,
)

router = APIRouter(prefix="/api/datasets", tags=["datasets"])
logger = logging.getLogger(__name__)


class UpdateShareModeRequest(BaseModel):
    share_mode: str

def _ensure_dataset_ownership(datasets: List[DatasetSummary], db: Session) -> Dict[str, DatasetRecord]:
    records = {r.dataset_id: r for r in db.query(DatasetRecord).all()}
    first_user = db.query(User).order_by(User.id.asc()).first()
    if first_user:
        added = False
        for ds in datasets:
            if ds.id not in records:
                rec = DatasetRecord(
                    dataset_id=ds.id,
                    owner_user_id=first_user.id,
                    display_name=ds.name,
                    is_ground_truth=ds.is_ground_truth,
                )
                db.add(rec)
                records[ds.id] = rec
                added = True
        if added:
            db.commit()
    return records


def _assert_dataset_access(dataset_id: str, current_user: User, db: Session):
    rec = db.query(DatasetRecord).filter(DatasetRecord.dataset_id == dataset_id).first()
    if rec and rec.owner_user_id == current_user.id:
        return rec, None
    share = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.dataset_id == dataset_id,
            DatasetShare.target_user_id == current_user.id,
            DatasetShare.status.in_(["pending", "accepted"]),
        )
        .first()
    )
    if share:
        return rec, share
    raise HTTPException(status_code=403, detail="No tienes acceso a este dataset.")


@router.get("", response_model=List[DatasetSummary])
def list_datasets(
    current_user: Optional[User] = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
):
    datasets = dataset_engine.list_datasets()
    if not current_user:
        return datasets

    records = _ensure_dataset_ownership(datasets, db)

    incoming_shares = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.target_user_id == current_user.id,
            DatasetShare.status.in_(["pending", "accepted"]),
        )
        .all()
    )
    outgoing_shares = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.owner_user_id == current_user.id,
            DatasetShare.status.in_(["pending", "accepted"]),
        )
        .all()
    )
    outgoing_shared_ids = set()
    hidden_copy_ids = set()
    for s in outgoing_shares:
        if s.share_mode == "copy":
            if s.source_dataset_id:
                outgoing_shared_ids.add(s.source_dataset_id)
            if s.target_user_id != current_user.id:
                hidden_copy_ids.add(s.dataset_id)
        elif s.share_mode in ("view", "edit"):
            outgoing_shared_ids.add(s.dataset_id)

    owner_ids = {s.owner_user_id for s in incoming_shares}
    owners = (
        {
            u.id: u.username
            for u in db.query(User).filter(User.id.in_(owner_ids)).all()
        }
        if owner_ids
        else {}
    )
    share_by_dataset = {s.dataset_id: s for s in incoming_shares}

    enriched: List[DatasetSummary] = []
    for ds in datasets:
        if ds.id in hidden_copy_ids:
            continue
        rec = records.get(ds.id)
        share = share_by_dataset.get(ds.id)
        is_owner = bool(rec and rec.owner_user_id == current_user.id)

        # Only show datasets owned by this user or shared with this user
        if not is_owner and not share:
            continue

        overrides: Dict[str, Any] = {}
        if rec:
            if rec.display_name:
                overrides["name"] = rec.display_name
            if rec.is_ground_truth is not None:
                overrides["is_ground_truth"] = rec.is_ground_truth

        if share:
            if share.custom_name:
                overrides["name"] = share.custom_name
            overrides.update(
                {
                    "is_shared": True,
                    "is_shared_by_owner": ds.id in outgoing_shared_ids,
                    "share_mode": share.share_mode,
                    "share_status": share.status,
                    "shared_by": owners.get(share.owner_user_id, ""),
                    "share_id": share.id,
                }
            )
        else:
            overrides["is_shared_by_owner"] = ds.id in outgoing_shared_ids

        enriched.append(ds.model_copy(update=overrides))
    return enriched


@router.get("/share/users", response_model=List[ShareUserOut])
def list_shareable_users(
    q: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share_counts: Counter[int] = Counter()
    for model in (DatasetShare, ExperimentShare, PromptShare, ConnectionProfileShare):
        rows = (
            db.query(model.target_user_id)
            .filter(model.owner_user_id == current_user.id)
            .all()
        )
        for (target_id,) in rows:
            if target_id and target_id != current_user.id:
                share_counts[target_id] += 1

    clean_q = (q or "").strip().lstrip("@").strip()
    base_query = db.query(User).filter(
        User.is_active == True,
        User.id != current_user.id,
        User.allow_dataset_sharing == True,
    )

    if clean_q:
        escaped_q = clean_q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped_q}%"
        users = (
            base_query.filter(
                or_(
                    User.username.ilike(pattern, escape="\\"),
                    User.full_name.ilike(pattern, escape="\\"),
                )
            )
            .all()
        )
        users.sort(key=lambda u: (-share_counts.get(u.id, 0), (u.username or "").lower()))
        users = users[:20]
    else:
        if not share_counts:
            return []
        users = base_query.filter(User.id.in_(list(share_counts.keys()))).all()
        users.sort(key=lambda u: (-share_counts.get(u.id, 0), (u.username or "").lower()))
        users = users[:10]

    return [
        ShareUserOut(
            id=u.id,
            username=u.username,
            full_name=u.full_name,
            share_count=share_counts.get(u.id, 0),
        )
        for u in users
    ]


@router.get("/{dataset_id}/shares", response_model=List[DatasetShareEntryOut])
def list_dataset_shares(
    dataset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    shares = (
        db.query(DatasetShare)
        .filter(
            or_(
                DatasetShare.dataset_id == dataset_id,
                DatasetShare.source_dataset_id == dataset_id,
            ),
            DatasetShare.owner_user_id == current_user.id,
            DatasetShare.status.in_(["pending", "accepted"]),
        )
        .all()
    )
    if not shares:
        return []
    user_ids = {s.target_user_id for s in shares}
    users = {u.id: u.username for u in db.query(User).filter(User.id.in_(user_ids)).all()}
    return [
        DatasetShareEntryOut(
            id=s.id,
            target_user_id=s.target_user_id,
            target_username=users.get(s.target_user_id, ""),
            share_mode=s.share_mode,
            status=s.status,
        )
        for s in shares
    ]


@router.patch("/{dataset_id}/shares/{share_id}", response_model=DatasetShareEntryOut)
def update_dataset_share_mode(
    dataset_id: str,
    share_id: int,
    req: UpdateShareModeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if req.share_mode not in ("view", "edit"):
        raise HTTPException(status_code=400, detail="Modo de compartición inválido")
    share = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.id == share_id,
            DatasetShare.dataset_id == dataset_id,
            DatasetShare.owner_user_id == current_user.id,
        )
        .first()
    )
    if not share:
        raise HTTPException(status_code=404, detail="Compartición no encontrada")
    share.share_mode = req.share_mode
    db.commit()
    db.refresh(share)
    target_user = db.query(User).filter(User.id == share.target_user_id).first()
    return DatasetShareEntryOut(
        id=share.id,
        target_user_id=share.target_user_id,
        target_username=target_user.username if target_user else "",
        share_mode=share.share_mode,
        status=share.status,
    )


@router.delete("/{dataset_id}/shares/{share_id}")
def revoke_dataset_share(
    dataset_id: str,
    share_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.id == share_id,
            or_(
                DatasetShare.dataset_id == dataset_id,
                DatasetShare.source_dataset_id == dataset_id,
            ),
            DatasetShare.owner_user_id == current_user.id,
        )
        .first()
    )
    if not share:
        raise HTTPException(status_code=404, detail="Compartición no encontrada")
    is_copy = share.share_mode == "copy"
    copy_ds_id = share.dataset_id
    db.delete(share)
    if is_copy:
        db.query(DatasetRecord).filter(DatasetRecord.dataset_id == copy_ds_id).delete(synchronize_session=False)
        dataset_engine.delete_dataset(copy_ds_id)
    db.commit()
    return {"status": "revoked", "share_id": share_id}


@router.post("/{dataset_id}/share")
def share_dataset(
    dataset_id: str,
    req: DatasetShareRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = dataset_engine.get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset no encontrado")
    if req.target_user_id == current_user.id:
        raise HTTPException(status_code=400, detail="No puedes compartir un dataset contigo mismo")

    if current_user.allow_dataset_sharing is False:
        raise HTTPException(
            status_code=403,
            detail="Tienes deshabilitada la opción de compartir datasets en tu perfil.",
        )

    mode = req.share_mode if req.share_mode in ("view", "edit", "copy") else "view"
    target_user = db.query(User).filter(User.id == req.target_user_id, User.is_active == True).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="Usuario destino no encontrado")
    if target_user.allow_dataset_sharing is False:
        raise HTTPException(
            status_code=400,
            detail="Este usuario no tiene habilitada la recepción de datasets compartidos.",
        )

    target_dataset_id = dataset_id
    copy_display_name: Optional[str] = None
    if mode == "copy":
        meta = dataset_engine.datasets.get(dataset_id)
        src_path = meta.get("file_path") if meta else None
        if not src_path or not Path(src_path).exists():
            raise HTTPException(status_code=500, detail="No se encontró el archivo origen del dataset para copiar")
        copy_display_name = (req.copy_name or "").strip() or ds.name
        copy_stem = f"copy_{uuid.uuid4().hex[:8]}_{Path(src_path).stem}"
        copy_filename = f"{copy_stem}{Path(src_path).suffix}"
        copy_path = settings.upload_dir / copy_filename
        shutil.copy2(src_path, copy_path)
        copied_summary = dataset_engine.register_dataset(
            file_path=copy_path,
            name=copy_display_name,
            is_sample=False,
            dataset_id=f"upload_{copy_stem}",
            is_ground_truth=ds.is_ground_truth,
            force_new=True,
        )
        target_dataset_id = copied_summary.id
        db.add(
            DatasetRecord(
                dataset_id=target_dataset_id,
                owner_user_id=target_user.id,
                display_name=copy_display_name,
                is_ground_truth=ds.is_ground_truth,
            )
        )

    existing = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.dataset_id == target_dataset_id,
            DatasetShare.target_user_id == target_user.id,
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=400,
            detail="Este dataset ya está compartido con ese usuario.",
        )

    db.add(
        DatasetShare(
            dataset_id=target_dataset_id,
            source_dataset_id=dataset_id,
            owner_user_id=current_user.id,
            target_user_id=target_user.id,
            share_mode=mode,
            status="pending",
            custom_name=copy_display_name,
        )
    )
    db.commit()
    try:
        from backend.app.core.email_service import notify_share_by_email
        notify_share_by_email(
            target_user=target_user,
            sender_username=current_user.username,
            resource_type="dataset",
            resource_name=copy_display_name or ds.name,
            share_mode=mode,
            resource_id=target_dataset_id,
        )
    except Exception:
        pass
    return {"status": "shared", "dataset_id": target_dataset_id, "share_mode": mode, "target_username": target_user.username}


@router.post("/{dataset_id}/copy", response_model=DatasetSummary)
def copy_dataset(
    dataset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = dataset_engine.get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset no encontrado")

    meta = dataset_engine.datasets.get(dataset_id)
    src_path = meta.get("file_path") if meta else None
    if not src_path or not Path(src_path).exists():
        raise HTTPException(status_code=500, detail="No se encontró el archivo origen del dataset para copiar")

    copy_stem = f"copy_{uuid.uuid4().hex[:8]}_{Path(src_path).stem}"
    copy_filename = f"{copy_stem}{Path(src_path).suffix}"
    copy_path = settings.upload_dir / copy_filename
    shutil.copy2(src_path, copy_path)

    copy_name = f"{ds.name} (Copia)"
    copied_summary = dataset_engine.register_dataset(
        file_path=copy_path,
        name=copy_name,
        is_sample=False,
        dataset_id=f"upload_{copy_stem}",
        is_ground_truth=ds.is_ground_truth,
        force_new=True,
    )
    db.add(
        DatasetRecord(
            dataset_id=copied_summary.id,
            owner_user_id=current_user.id,
            display_name=copy_name,
            is_ground_truth=ds.is_ground_truth,
        )
    )
    db.commit()
    return copied_summary


@router.post("/shares/{share_id}/respond")
def respond_to_dataset_share(
    share_id: int,
    req: DatasetShareRespondRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.id == share_id,
            DatasetShare.target_user_id == current_user.id,
        )
        .first()
    )
    if not share:
        raise HTTPException(status_code=404, detail="Invitación de dataset no encontrada")

    if req.accept:
        share.status = "accepted"
        db.commit()
        return {"status": "accepted", "share_id": share_id}

    is_copy = share.share_mode == "copy"
    copy_ds_id = share.dataset_id
    db.delete(share)
    db.commit()
    if is_copy:
        dataset_engine.delete_dataset(copy_ds_id)
    return {"status": "rejected", "share_id": share_id}


@router.get("/{dataset_id}", response_model=DatasetSummary)
def get_dataset(
    dataset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = dataset_engine.get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    _assert_dataset_access(dataset_id, current_user, db)
    return ds


@router.patch("/{dataset_id}", response_model=DatasetSummary)
def rename_dataset(
    dataset_id: str,
    req: DatasetRenameRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = dataset_engine.get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")

    clean_name = req.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="El nombre del dataset no puede estar vacío")

    share = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.dataset_id == dataset_id,
            DatasetShare.target_user_id == current_user.id,
        )
        .first()
    )
    if share and share.share_mode != "copy":
        share.custom_name = clean_name
        db.commit()
        return ds.model_copy(update={"name": clean_name})

    rec = db.query(DatasetRecord).filter(DatasetRecord.dataset_id == dataset_id).first()
    if rec and rec.owner_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Solo el propietario puede renombrar este dataset.")
    if rec:
        rec.display_name = clean_name
    else:
        db.add(
            DatasetRecord(
                dataset_id=dataset_id,
                owner_user_id=current_user.id,
                display_name=clean_name,
                is_ground_truth=ds.is_ground_truth,
            )
        )
    if dataset_id in dataset_engine.datasets and dataset_engine.datasets[dataset_id].get("summary"):
        dataset_engine.datasets[dataset_id]["summary"].name = clean_name
    db.commit()
    return ds.model_copy(update={"name": clean_name})

@router.delete("/{dataset_id}")
def delete_dataset(
    dataset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp_query = db.query(Experiment).filter(
        or_(
            Experiment.dataset_id == dataset_id,
            Experiment.ground_truth_dataset_id == dataset_id,
        )
    )
    shared_for_user = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.dataset_id == dataset_id,
            DatasetShare.target_user_id == current_user.id,
        )
        .first()
    )
    if shared_for_user:
        exp_query.filter(Experiment.user_id == current_user.id).delete(synchronize_session=False)
        is_copy = shared_for_user.share_mode == "copy"
        db.delete(shared_for_user)
        db.commit()
        if is_copy:
            dataset_engine.delete_dataset(dataset_id)
        return {"status": "unshared", "dataset_id": dataset_id}

    rec = db.query(DatasetRecord).filter(DatasetRecord.dataset_id == dataset_id).first()
    if not rec or rec.owner_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Solo el propietario puede eliminar este dataset.")

    active_shares = (
        db.query(DatasetShare)
        .filter(
            DatasetShare.dataset_id == dataset_id,
            DatasetShare.share_mode.in_(["view", "edit"]),
        )
        .count()
    )
    if active_shares > 0:
        raise HTTPException(
            status_code=400,
            detail="No puedes eliminar este dataset mientras esté compartido con otros usuarios. Deja de compartirlo primero.",
        )

    deleted_experiments = exp_query.delete(synchronize_session=False)
    db.query(DatasetShare).filter(DatasetShare.dataset_id == dataset_id).delete(synchronize_session=False)
    db.query(DatasetRecord).filter(DatasetRecord.dataset_id == dataset_id).delete(synchronize_session=False)
    db.commit()

    success = dataset_engine.delete_dataset(dataset_id)
    if not success:
        raise HTTPException(status_code=404, detail="Dataset no encontrado")
    return {"status": "deleted", "dataset_id": dataset_id, "deleted_experiments": deleted_experiments}


@router.get("/{dataset_id}/rows", response_model=PaginatedRowsResponse)
def get_dataset_rows(
    dataset_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=500),
    columns: Optional[str] = Query(None, description="Comma-separated column names"),
    search: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _assert_dataset_access(dataset_id, current_user, db)
    col_list = [c.strip() for c in columns.split(",") if c.strip()] if columns else None
    try:
        return dataset_engine.get_paginated_rows(
            dataset_id=dataset_id,
            offset=offset,
            limit=limit,
            columns=col_list,
            search=search
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="Dataset not found")
    except Exception:
        logger.exception("Error fetching dataset rows for %s", dataset_id)
        raise HTTPException(status_code=500, detail="Error interno al consultar las filas del dataset.")

@router.get("/{dataset_id}/compatible-ground-truths")
def get_compatible_ground_truths(
    dataset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _assert_dataset_access(dataset_id, current_user, db)
    try:
        compatibles = dataset_engine.get_compatible_ground_truths(dataset_id)

        records = {r.dataset_id: r for r in db.query(DatasetRecord).all()}
        shares = {
            s.dataset_id: s
            for s in db.query(DatasetShare)
            .filter(
                DatasetShare.target_user_id == current_user.id,
                DatasetShare.status.in_(["pending", "accepted"]),
            )
            .all()
        }
        filtered = []
        for item in compatibles:
            gt_id = item["dataset_id"]
            rec = records.get(gt_id)
            share = shares.get(gt_id)
            is_owner = bool(rec and rec.owner_user_id == current_user.id)
            if not is_owner and not share:
                continue
            enriched_item = dict(item)
            if share and share.custom_name:
                enriched_item["dataset_name"] = share.custom_name
            elif rec and rec.display_name:
                enriched_item["dataset_name"] = rec.display_name
            filtered.append(enriched_item)
        return filtered
    except Exception:
        logger.exception("Error finding compatible ground truths for %s", dataset_id)
        raise HTTPException(status_code=500, detail="Error interno al buscar Ground Truths compatibles.")

@router.post("/check-compatibility")
def check_compatibility(
    input_dataset_id: str = Query(...),
    ground_truth_dataset_id: str = Query(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _assert_dataset_access(input_dataset_id, current_user, db)
    _assert_dataset_access(ground_truth_dataset_id, current_user, db)
    try:
        return dataset_engine.check_ground_truth_compatibility(input_dataset_id, ground_truth_dataset_id)
    except Exception:
        logger.exception("Error checking compatibility for %s / %s", input_dataset_id, ground_truth_dataset_id)
        raise HTTPException(status_code=500, detail="Error interno al verificar compatibilidad.")

@router.get("/{dataset_id}/export")
def export_dataset(
    dataset_id: str,
    format: str = Query("csv", pattern="^(csv|json)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _assert_dataset_access(dataset_id, current_user, db)
    try:
        content, media_type, filename = dataset_engine.export_dataset(dataset_id, fmt=format)
        safe_dl = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(filename).name) or f"dataset.{format}"
        return Response(
            content=content,
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{safe_dl}"'},
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="Dataset not found")
    except Exception:
        logger.exception("Error exporting dataset %s", dataset_id)
        raise HTTPException(status_code=500, detail="Error interno al exportar el dataset.")


@router.post("/upload", response_model=DatasetSummary)
async def upload_dataset(
    file: UploadFile = File(...),
    name: Optional[str] = Form(None),
    expected_input_dataset_id: Optional[str] = Form(None),
    is_ground_truth: Optional[bool] = Form(None),
    confirm_duplicate: bool = Form(False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    safe_filename = Path(file.filename or "dataset.csv").name
    if not safe_filename or safe_filename in (".", ".."):
        safe_filename = "dataset.csv"
    ext = Path(safe_filename).suffix.lower()
    if ext not in [".csv", ".json", ".jsonl", ".xlsx", ".xls"]:
        raise HTTPException(
            status_code=400,
            detail=f"Formato '{ext}' no soportado. Por favor sube archivos CSV, JSON o Excel (.xlsx/.xls)."
        )

    raw_bytes = await file.read()
    max_upload_bytes = 100 * 1024 * 1024  # 100 MB
    if len(raw_bytes) > max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail="El archivo supera el límite máximo permitido de 100 MB."
        )
    file_hash = hashlib.sha256(raw_bytes).hexdigest()

    if not confirm_duplicate:
        existing_matches: Dict[str, Dict[str, Any]] = {}
        for m in dataset_engine.find_datasets_by_hash(file_hash):
            existing_matches[m["id"]] = m
        for rec in db.query(DatasetRecord).filter(DatasetRecord.file_hash == file_hash).all():
            if rec.dataset_id not in dataset_engine.datasets:
                continue
            if rec.dataset_id in existing_matches:
                if rec.display_name:
                    existing_matches[rec.dataset_id]["name"] = rec.display_name
            else:
                existing_matches[rec.dataset_id] = {
                    "id": rec.dataset_id,
                    "name": rec.display_name or rec.dataset_id,
                    "filename": rec.display_name or rec.dataset_id,
                    "is_ground_truth": bool(rec.is_ground_truth),
                }
        if existing_matches:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "DUPLICATE_DATASET_HASH",
                    "message": "Ya existe un dataset guardado con exactamente el mismo contenido.",
                    "file_hash": file_hash,
                    "existing_datasets": list(existing_matches.values()),
                },
            )

    is_force_new = bool(expected_input_dataset_id or is_ground_truth or confirm_duplicate)
    assigned_id = f"ds_{uuid.uuid4().hex[:10]}" if is_force_new else None
    stored_filename = f"{assigned_id}__{safe_filename}" if assigned_id else safe_filename
    upload_root = settings.upload_dir.resolve()
    file_path = (upload_root / stored_filename).resolve()
    if not file_path.is_relative_to(upload_root):
        raise HTTPException(status_code=400, detail="Nombre de archivo inválido.")
    try:
        with open(file_path, "wb") as buffer:
            buffer.write(raw_bytes)
        
        summary = dataset_engine.register_dataset(
            file_path=file_path,
            name=name or Path(safe_filename).stem.replace("_", " ").title(),
            dataset_id=assigned_id,
            is_ground_truth=is_ground_truth,
            force_new=is_force_new,
        )

        # If an expected input dataset ID is provided, validate compatibility
        if expected_input_dataset_id:
            compat = dataset_engine.check_ground_truth_compatibility(expected_input_dataset_id, summary.id)
            if not compat.get("compatible"):
                dataset_engine.delete_dataset(summary.id)
                raise HTTPException(
                    status_code=400,
                    detail=compat.get("error") or "El archivo de Ground Truth subido no comparte IDs coincidentes con el dataset de entrada seleccionado."
                )

        if current_user:
            existing_rec = db.query(DatasetRecord).filter(DatasetRecord.dataset_id == summary.id).first()
            if existing_rec:
                existing_rec.owner_user_id = current_user.id
                existing_rec.display_name = summary.name
                existing_rec.is_ground_truth = summary.is_ground_truth
                existing_rec.file_hash = file_hash
            else:
                db.add(
                    DatasetRecord(
                        dataset_id=summary.id,
                        owner_user_id=current_user.id,
                        display_name=summary.name,
                        is_ground_truth=summary.is_ground_truth,
                        file_hash=file_hash,
                    )
                )
            db.commit()

        return summary
    except HTTPException:
        raise
    except Exception as e:
        if file_path.exists():
            file_path.unlink()
        logger.exception("Error processing uploaded dataset: %s", e)
        raise HTTPException(status_code=500, detail="Error procesando dataset.")

