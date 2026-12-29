import uuid
import json
import asyncio
import io
import re
import shutil
import zipfile
from datetime import datetime
from pathlib import Path
from typing import List, Optional, Dict, Any, Tuple
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response, StreamingResponse
from sqlalchemy.orm import Session
from backend.app.db.session import get_db
from backend.app.db.models import User, Experiment, ExperimentShare, DatasetRecord, DatasetShare
from backend.app.api.auth import get_current_user
from backend.app.core.config import settings
from backend.app.core.dataset_engine import dataset_engine
from backend.app.schemas.experiment import (
    ExperimentCreate,
    ExperimentSummary,
    ExperimentResponse,
    ExperimentShareRequest,
    ExperimentShareRespondRequest,
    ExperimentShareEntryOut,
)
from backend.app.core.experiment_queue import experiment_queue

router = APIRouter(prefix="/api/experiments", tags=["experiments"])


def _get_accessible_experiment(
    experiment_id: str,
    user: User,
    db: Session,
    require_edit: bool = False,
) -> tuple[Experiment, Optional[ExperimentShare]]:
    exp = db.query(Experiment).filter(Experiment.id == experiment_id).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Experimento no encontrado")

    share = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.experiment_id == experiment_id,
            ExperimentShare.target_user_id == user.id,
        )
        .first()
    )
    if exp.user_id == user.id:
        return exp, share
    if not share:
        raise HTTPException(status_code=404, detail="Experimento no encontrado")
    if require_edit and share.share_mode == "view":
        raise HTTPException(status_code=403, detail="Este experimento está compartido contigo en modo solo lectura")
    return exp, share


def _get_family_members(exp: Experiment, db: Session) -> tuple[str, List[Experiment]]:
    """Returns (root_id, sorted list of all experiments in this version family)."""
    root_id = exp.parent_experiment_id or exp.id
    members = (
        db.query(Experiment)
        .filter((Experiment.id == root_id) | (Experiment.parent_experiment_id == root_id))
        .all()
    )
    members.sort(key=lambda e: (int(e.version_number or 1), e.created_at or datetime.min, e.id))
    return root_id, members


def _clean_eval_spec_for_clone(eval_spec: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Copies experiment configuration while stripping transient runtime/execution keys."""
    if not isinstance(eval_spec, dict):
        return {}
    skip_keys = {
        "_runtime_phase",
        "_current_row",
        "_retry_runtime",
        "omitted_models",
        "permanent_failed_models",
    }
    return {k: v for k, v in eval_spec.items() if k not in skip_keys}


def _reindex_family(members: List[Experiment], promote_root: bool = False) -> None:
    """Assigns contiguous 1..N version_number positions; promotes members[0] if needed."""
    if not members:
        return
    if promote_root:
        new_root = members[0]
        new_root.parent_experiment_id = None
        for other in members[1:]:
            other.parent_experiment_id = new_root.id
    for idx, m in enumerate(members, start=1):
        m.version_number = idx


@router.get("", response_model=List[ExperimentSummary])
def list_experiments(
    status: Optional[str] = Query(None, description="Filtrar por estado"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    own_query = db.query(Experiment).filter(Experiment.user_id == current_user.id)
    if status:
        own_query = own_query.filter(Experiment.status == status)
    own_exps = own_query.order_by(Experiment.created_at.desc()).all()
    from sqlalchemy.orm.attributes import flag_modified
    for _e in own_exps:
        if _e.status in ("paused", "failed", "queued") and _finalize_if_all_models_complete(_e):
            flag_modified(_e, "eval_spec")
            _recompute_exp_aggregates(_e, db)

    incoming_shares = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.target_user_id == current_user.id,
            ExperimentShare.status.in_(["pending", "accepted"]),
        )
        .all()
    )
    outgoing_shared_ids = {
        s.experiment_id
        for s in db.query(ExperimentShare)
        .filter(
            ExperimentShare.owner_user_id == current_user.id,
            ExperimentShare.share_mode.in_(["view", "edit"]),
            ExperimentShare.status.in_(["pending", "accepted"]),
        )
        .all()
    }

    share_by_exp_id = {s.experiment_id: s for s in incoming_shares}
    shared_exp_ids = [s.experiment_id for s in incoming_shares]

    extra_shared_exps = []
    if shared_exp_ids:
        shared_query = db.query(Experiment).filter(
            Experiment.id.in_(shared_exp_ids),
            Experiment.user_id != current_user.id,
        )
        if status:
            shared_query = shared_query.filter(Experiment.status == status)
        extra_shared_exps = shared_query.order_by(Experiment.created_at.desc()).all()

    owner_ids = {s.owner_user_id for s in incoming_shares}
    owners = (
        {u.id: u.username for u in db.query(User).filter(User.id.in_(owner_ids)).all()}
        if owner_ids
        else {}
    )

    combined = list(own_exps) + list(extra_shared_exps)
    combined.sort(key=lambda e: e.created_at or 0, reverse=True)

    result: List[ExperimentSummary] = []
    for exp in combined:
        summary = ExperimentSummary.model_validate(exp, from_attributes=True)
        share = share_by_exp_id.get(exp.id)
        if share:
            summary = summary.model_copy(
                update={
                    "is_shared": True,
                    "is_shared_by_owner": exp.id in outgoing_shared_ids,
                    "share_mode": share.share_mode,
                    "share_status": share.status,
                    "shared_by": owners.get(share.owner_user_id, ""),
                    "share_id": share.id,
                }
            )
        else:
            summary = summary.model_copy(
                update={"is_shared_by_owner": exp.id in outgoing_shared_ids}
            )
        result.append(summary)
    return result

@router.post("", response_model=ExperimentResponse)
async def create_experiment(
    req: ExperimentCreate,
    auto_start: bool = Query(True, description="Iniciar o encolar inmediatamente"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if auto_start and not req.model_ids:
        raise HTTPException(status_code=400, detail="Debes seleccionar al menos un modelo para ejecutar el experimento.")
    exp_id = f"exp_{uuid.uuid4().hex[:8]}"
    eval_spec_payload = _clean_eval_spec_for_clone(req.eval_spec)
    if req.spec_columns:
        eval_spec_payload["spec_columns"] = list(req.spec_columns)

    resolved_parent_id: Optional[str] = None
    resolved_version_number = 1
    if req.parent_experiment_id:
        parent_exp, _ = _get_accessible_experiment(
            req.parent_experiment_id, current_user, db, require_edit=False
        )
        if req.dataset_id != parent_exp.dataset_id:
            raise HTTPException(
                status_code=400,
                detail="Un subexperimento debe usar obligatoriamente el mismo dataset que el experimento raíz.",
            )
        root_id, members = _get_family_members(parent_exp, db)
        resolved_parent_id = root_id
        resolved_version_number = len(members) + 1

    experiment = Experiment(
        id=exp_id,
        user_id=current_user.id,
        parent_experiment_id=resolved_parent_id,
        version_number=resolved_version_number,
        name=req.name,
        description=req.description or "",
        dataset_id=req.dataset_id,
        dataset_name=req.dataset_name or "",
        input_columns=req.input_columns,
        context_columns=req.context_columns,
        id_column=req.id_column,
        model_ids=req.model_ids,
        ground_truth_dataset_id=req.ground_truth_dataset_id or (req.ground_truth_dataset_ids[0] if req.ground_truth_dataset_ids else None),
        ground_truth_dataset_ids=req.ground_truth_dataset_ids or ([req.ground_truth_dataset_id] if req.ground_truth_dataset_id else []),
        ground_truth_name=req.ground_truth_name or "Experto Humano",
        template=req.template,
        system_prompt=req.system_prompt or "",
        task_type=req.task_type or "generic",
        eval_spec=eval_spec_payload,
        sample_size=req.sample_size,
        execution_mode=req.execution_mode,
        model_temperatures=req.model_temperatures or {},
        model_repeat_penalties=req.model_repeat_penalties or {},
        model_thinking=req.model_thinking or {},
        status="draft",
        current_model_index=0,
        current_sample_index=0,
        total_samples=req.sample_size,
        progress_pct=0.0,
        raw_results={m: [] for m in req.model_ids},
        summaries={},
        pairwise_matrix=[],
        best_performers={}
    )
    db.add(experiment)
    db.commit()
    db.refresh(experiment)

    if auto_start:
        await experiment_queue.enqueue_or_start(exp_id)
        db.refresh(experiment)

    return experiment

class RenameExperimentRequest(BaseModel):
    name: str


@router.patch("/{experiment_id}/rename", response_model=ExperimentSummary)
def rename_experiment(
    experiment_id: str,
    req: RenameExperimentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    clean_name = (req.name or "").strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="El nombre del experimento no puede estar vacío.")
    exp.name = clean_name
    db.commit()
    db.refresh(exp)
    return exp


@router.put("/{experiment_id}", response_model=ExperimentResponse)
def update_experiment_template(
    experiment_id: str,
    req: ExperimentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp = db.query(Experiment).filter(
        Experiment.id == experiment_id,
        Experiment.user_id == current_user.id
    ).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Plantilla no encontrada")
    if exp.status != "draft":
        raise HTTPException(status_code=400, detail="Solo se pueden editar plantillas en estado borrador")

    eval_spec_payload = dict(req.eval_spec or {})
    if req.spec_columns:
        eval_spec_payload["spec_columns"] = list(req.spec_columns)

    exp.name = req.name
    exp.description = req.description or ""
    exp.dataset_id = req.dataset_id
    exp.dataset_name = req.dataset_name or ""
    exp.input_columns = req.input_columns
    exp.context_columns = req.context_columns
    exp.id_column = req.id_column
    exp.model_ids = req.model_ids
    exp.ground_truth_dataset_id = req.ground_truth_dataset_id or (req.ground_truth_dataset_ids[0] if req.ground_truth_dataset_ids else None)
    exp.ground_truth_dataset_ids = req.ground_truth_dataset_ids or ([req.ground_truth_dataset_id] if req.ground_truth_dataset_id else [])
    exp.ground_truth_name = req.ground_truth_name or "Experto Humano"
    exp.template = req.template
    exp.system_prompt = req.system_prompt or ""
    exp.task_type = req.task_type or "generic"
    exp.eval_spec = eval_spec_payload
    exp.sample_size = req.sample_size
    exp.total_samples = req.sample_size
    exp.execution_mode = req.execution_mode
    exp.model_temperatures = req.model_temperatures or {}
    exp.model_repeat_penalties = req.model_repeat_penalties or {}
    exp.model_thinking = req.model_thinking or {}

    db.commit()
    db.refresh(exp)
    return exp

@router.get("/{experiment_id}", response_model=ExperimentResponse)
def get_experiment(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, share = _get_accessible_experiment(experiment_id, current_user, db, require_edit=False)
    if exp.status in ("paused", "failed", "queued") and _finalize_if_all_models_complete(exp):
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(exp, "eval_spec")
        _recompute_exp_aggregates(exp, db)
    resp = ExperimentResponse.model_validate(exp, from_attributes=True)
    if share:
        owner = db.query(User).filter(User.id == share.owner_user_id).first()
        resp = resp.model_copy(
            update={
                "is_shared": True,
                "share_mode": share.share_mode,
                "share_status": share.status,
                "shared_by": owner.username if owner else "",
                "share_id": share.id,
            }
        )
    return resp


@router.get("/{experiment_id}/shares", response_model=List[ExperimentShareEntryOut])
def list_experiment_shares(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    shares = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.experiment_id == experiment_id,
            ExperimentShare.owner_user_id == current_user.id,
            ExperimentShare.share_mode.in_(["view", "edit"]),
            ExperimentShare.status.in_(["pending", "accepted"]),
        )
        .all()
    )
    if not shares:
        return []
    user_ids = {s.target_user_id for s in shares}
    users = {u.id: u.username for u in db.query(User).filter(User.id.in_(user_ids)).all()}
    return [
        ExperimentShareEntryOut(
            id=s.id,
            target_user_id=s.target_user_id,
            target_username=users.get(s.target_user_id, ""),
            share_mode=s.share_mode,
            status=s.status,
        )
        for s in shares
    ]


@router.patch("/{experiment_id}/shares/{share_id}", response_model=ExperimentShareEntryOut)
def update_experiment_share_mode(
    experiment_id: str,
    share_id: int,
    req: dict,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    new_mode = str(req.get("share_mode") or "").strip()
    if new_mode not in ("view", "edit"):
        raise HTTPException(status_code=400, detail="Modo de compartición inválido")
    share = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.id == share_id,
            ExperimentShare.experiment_id == experiment_id,
            ExperimentShare.owner_user_id == current_user.id,
        )
        .first()
    )
    if not share:
        raise HTTPException(status_code=404, detail="Compartición no encontrada")
    share.share_mode = new_mode
    db.commit()
    db.refresh(share)
    target_user = db.query(User).filter(User.id == share.target_user_id).first()
    return ExperimentShareEntryOut(
        id=share.id,
        target_user_id=share.target_user_id,
        target_username=target_user.username if target_user else "",
        share_mode=share.share_mode,
        status=share.status,
    )


@router.delete("/{experiment_id}/shares/{share_id}")
def revoke_experiment_share(
    experiment_id: str,
    share_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.id == share_id,
            ExperimentShare.experiment_id == experiment_id,
            ExperimentShare.owner_user_id == current_user.id,
        )
        .first()
    )
    if not share:
        raise HTTPException(status_code=404, detail="Compartición no encontrada")
    db.delete(share)
    db.commit()
    return {"status": "revoked", "share_id": share_id}


@router.post("/{experiment_id}/share")
def share_experiment(
    experiment_id: str,
    req: ExperimentShareRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp = db.query(Experiment).filter(
        Experiment.id == experiment_id,
        Experiment.user_id == current_user.id,
    ).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Experimento no encontrado")
    if exp.status not in ("completed", "running", "queued", "paused", "draft"):
        raise HTTPException(status_code=400, detail="Solo se pueden compartir plantillas o experimentos en ejecución, pausados o finalizados")
    if req.target_user_id == current_user.id:
        raise HTTPException(status_code=400, detail="No puedes compartir un experimento contigo mismo")

    mode = req.share_mode if req.share_mode in ("view", "edit", "copy") else "view"
    target_user = db.query(User).filter(User.id == req.target_user_id, User.is_active == True).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="Usuario destino no encontrado")
    if target_user.allow_dataset_sharing is False:
        raise HTTPException(
            status_code=400,
            detail="Este usuario no tiene habilitada la recepción de recursos compartidos.",
        )

    effective_dataset_id = exp.dataset_id
    if exp.status == "draft" and exp.dataset_id:
        ds_rec = db.query(DatasetRecord).filter(DatasetRecord.dataset_id == exp.dataset_id).first()
        owned_by_target = bool(ds_rec and ds_rec.owner_user_id == target_user.id)
        existing_ds_share = (
            db.query(DatasetShare)
            .filter(
                DatasetShare.target_user_id == target_user.id,
                (DatasetShare.dataset_id == exp.dataset_id) | (DatasetShare.source_dataset_id == exp.dataset_id),
            )
            .first()
        )
        if not owned_by_target and not existing_ds_share:
            ds_mode = req.dataset_share_mode if req.dataset_share_mode in ("view", "edit", "copy") else "view"
            if ds_mode == "copy":
                ds_summary = dataset_engine.get_dataset(exp.dataset_id)
                meta = dataset_engine.datasets.get(exp.dataset_id)
                src_path = meta.get("file_path") if meta else None
                if not ds_summary or not src_path or not Path(src_path).exists():
                    raise HTTPException(status_code=500, detail="No se encontró el archivo origen del dataset para copiar")
                copy_stem = f"copy_{uuid.uuid4().hex[:8]}_{Path(src_path).stem}"
                copy_filename = f"{copy_stem}{Path(src_path).suffix}"
                copy_path = settings.upload_dir / copy_filename
                shutil.copy2(src_path, copy_path)
                copied_summary = dataset_engine.register_dataset(
                    file_path=copy_path,
                    name=f"{ds_summary.name} (Copia)",
                    is_sample=False,
                    dataset_id=f"upload_{copy_stem}",
                    is_ground_truth=ds_summary.is_ground_truth,
                    force_new=True,
                )
                effective_dataset_id = copied_summary.id
                db.add(
                    DatasetRecord(
                        dataset_id=effective_dataset_id,
                        owner_user_id=target_user.id,
                        display_name=f"{ds_summary.name} (Copia)",
                        is_ground_truth=ds_summary.is_ground_truth,
                    )
                )
            db.add(
                DatasetShare(
                    dataset_id=effective_dataset_id,
                    source_dataset_id=exp.dataset_id,
                    owner_user_id=current_user.id,
                    target_user_id=target_user.id,
                    share_mode=ds_mode,
                    status="accepted",
                )
            )
            db.flush()
        elif existing_ds_share:
            effective_dataset_id = existing_ds_share.dataset_id

    target_exp_id = exp.id
    if mode == "copy":
        new_exp_id = f"exp_{uuid.uuid4().hex[:8]}"
        cloned = Experiment(
            id=new_exp_id,
            user_id=target_user.id,
            name=f"{exp.name} (Copia)",
            description=exp.description or "",
            dataset_id=effective_dataset_id,
            dataset_name=exp.dataset_name or "",
            input_columns=list(exp.input_columns or []),
            context_columns=list(exp.context_columns or []),
            id_column=exp.id_column,
            model_ids=list(exp.model_ids or []),
            ground_truth_dataset_id=exp.ground_truth_dataset_id,
            ground_truth_dataset_ids=list(exp.ground_truth_dataset_ids or []),
            ground_truth_name=exp.ground_truth_name,
            template=exp.template,
            system_prompt=exp.system_prompt or "",
            task_type=exp.task_type or "generic",
            eval_spec=dict(exp.eval_spec or {}),
            sample_size=exp.sample_size,
            execution_mode=exp.execution_mode,
            model_temperatures=dict(exp.model_temperatures or {}),
            model_repeat_penalties=dict(exp.model_repeat_penalties or {}),
            model_thinking=dict(exp.model_thinking or {}),
            status=exp.status,
            current_model_index=exp.current_model_index,
            current_sample_index=exp.current_sample_index,
            total_samples=exp.total_samples,
            progress_pct=exp.progress_pct,
            raw_results=dict(exp.raw_results or {}),
            summaries=dict(exp.summaries or {}),
            pairwise_matrix=list(exp.pairwise_matrix or []),
            best_performers=dict(exp.best_performers or {}),
            completed_at=exp.completed_at,
            notification_read=True,
        )
        db.add(cloned)
        db.flush()
        target_exp_id = new_exp_id

    existing = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.experiment_id == target_exp_id,
            ExperimentShare.target_user_id == target_user.id,
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=400,
            detail="Este experimento ya está compartido con ese usuario.",
        )

    db.add(
        ExperimentShare(
            experiment_id=target_exp_id,
            owner_user_id=current_user.id,
            target_user_id=target_user.id,
            share_mode=mode,
            status="pending",
        )
    )
    db.commit()
    try:
        from backend.app.core.email_service import notify_share_by_email
        notify_share_by_email(
            target_user=target_user,
            sender_username=current_user.username,
            resource_type="template" if exp.status == "draft" else "experiment",
            resource_name=exp.name,
            share_mode=mode,
            resource_id=target_exp_id,
        )
    except Exception:
        pass
    return {"status": "shared", "experiment_id": target_exp_id, "share_mode": mode, "target_username": target_user.username}


@router.post("/shares/{share_id}/respond")
def respond_to_experiment_share(
    share_id: int,
    req: ExperimentShareRespondRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.id == share_id,
            ExperimentShare.target_user_id == current_user.id,
        )
        .first()
    )
    if not share:
        raise HTTPException(status_code=404, detail="Invitación de experimento no encontrada")

    if req.accept:
        share.status = "accepted"
        db.commit()
        return {"status": "accepted", "share_id": share_id}

    is_copy = share.share_mode == "copy"
    copy_exp_id = share.experiment_id
    db.delete(share)
    if is_copy:
        copy_exp = db.query(Experiment).filter(Experiment.id == copy_exp_id, Experiment.user_id == current_user.id).first()
        if copy_exp:
            db.delete(copy_exp)
    db.commit()
    return {"status": "rejected", "share_id": share_id}

@router.post("/{experiment_id}/start", response_model=ExperimentResponse)
async def start_experiment(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    await experiment_queue.enqueue_or_start(experiment_id)
    db.refresh(exp)
    return exp

@router.post("/{experiment_id}/pause", response_model=ExperimentResponse)
async def pause_experiment(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    await experiment_queue.pause_experiment(experiment_id)
    db.refresh(exp)
    return exp

def _finalize_if_all_models_complete(exp: Experiment) -> bool:
    """If every remaining model in exp.model_ids is complete (or omitted/permanently failed), mark exp completed."""
    model_ids = list(exp.model_ids or [])
    if not model_ids:
        return False
    total_rows = max(1, int(exp.total_samples or exp.sample_size or 1))
    summaries = dict(exp.summaries or {})
    eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
    closed_set = set(eval_spec_dict.get("omitted_models") or []) | set(
        eval_spec_dict.get("permanent_failed_models") or []
    )
    for m in model_ids:
        if m in closed_set:
            continue
        s = summaries.get(m)
        if not isinstance(s, dict):
            return False
        if int(s.get("total_samples") or 0) < total_rows:
            return False
        ok_rate = min(float(s.get("success_rate", 100.0)), float(s.get("json_validity_rate", 100.0)))
        failed = int(s.get("failed_samples") or 0)
        if failed > 0 or ok_rate < 100.0:
            return False
    exp.status = "completed"
    exp.progress_pct = 100.0
    exp.current_model_index = max(0, len(model_ids) - 1)
    exp.current_sample_index = total_rows
    exp.error_message = None
    eval_spec_dict.pop("_retry_runtime", None)
    eval_spec_dict.pop("_runtime_phase", None)
    exp.eval_spec = eval_spec_dict
    return True


@router.post("/{experiment_id}/resume", response_model=ExperimentResponse)
async def resume_experiment(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    from sqlalchemy.orm.attributes import flag_modified
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    if _finalize_if_all_models_complete(exp):
        flag_modified(exp, "eval_spec")
        return _recompute_exp_aggregates(exp, db)

    await experiment_queue.resume_experiment(experiment_id)
    db.refresh(exp)
    return exp

class RetryFailedRequest(BaseModel):
    model_ids: Optional[List[str]] = None

class OmitModelRequest(BaseModel):
    model_id: str
    omit: bool = True

class RetryConfigUpdateRequest(BaseModel):
    mode: str  # "auto" | "manual" | "omit"
    duration_hours: Optional[int] = None
    duration_days: Optional[int] = None
    interval_mode: Optional[str] = None  # "app" | "custom"
    interval_seconds: Optional[int] = None

def _recompute_exp_aggregates(exp: Experiment, db: Session):
    """Deduplicates raw_results by sample_index and recomputes summaries, pairwise_matrix, and best_performers excluding omitted models."""
    from backend.app.metrics.engine import metrics_engine
    from backend.app.schemas.prompt import EvaluationSpec
    from sqlalchemy.orm.attributes import flag_modified

    raw_results = dict(exp.raw_results or {})
    total_cap = exp.total_samples or exp.sample_size or 0
    for r_id, res_list in list(raw_results.items()):
        dedup: dict = {}
        for idx, r in enumerate(res_list or []):
            s_i = int(r.get("sample_index", idx))
            if total_cap <= 0 or 0 <= s_i < total_cap:
                dedup[s_i] = r
        raw_results[r_id] = [dedup[k] for k in sorted(dedup.keys())]

    eval_spec_dict = exp.eval_spec or {}
    omitted_set = set(eval_spec_dict.get("omitted_models") or [])
    permanent_set = set(eval_spec_dict.get("permanent_failed_models") or [])
    excluded_set = omitted_set | permanent_set
    eval_spec = EvaluationSpec(**eval_spec_dict) if eval_spec_dict else EvaluationSpec()

    new_summaries = {}
    for rater_id, res_list in raw_results.items():
        summary = metrics_engine.compute_model_metrics(
            model_id=rater_id,
            results=res_list,
            eval_spec=eval_spec
        )
        s_dict = summary.model_dump()
        if rater_id.startswith("human_expert") or rater_id == "human_expert":
            s_dict["is_human_baseline"] = True
            if exp.summaries and rater_id in exp.summaries and "model_name" in exp.summaries[rater_id]:
                s_dict["model_name"] = exp.summaries[rater_id]["model_name"]
        new_summaries[rater_id] = s_dict

    active_raters = [r for r in raw_results.keys() if r not in excluded_set]
    human_rater_ids = [r for r in active_raters if r.startswith("human_expert") or r == "human_expert"]
    pairwise_list = []

    for i in range(len(active_raters)):
        for j in range(i + 1, len(active_raters)):
            ma = active_raters[i]
            mb = active_raters[j]
            pair_comp = metrics_engine.compute_pairwise_comparison(
                model_a=ma,
                results_a=raw_results.get(ma, []),
                model_b=mb,
                results_b=raw_results.get(mb, []),
                eval_spec=eval_spec
            )
            if (ma in human_rater_ids) or (mb in human_rater_ids):
                pair_comp.is_vs_human = True
            pairwise_list.append(pair_comp)

    human_human_pairs = [
        p for p in pairwise_list
        if p.model_a in human_rater_ids and p.model_b in human_rater_ids
    ]
    if human_human_pairs and human_human_pairs[0].cohens_kappa > 0:
        h_kappa = human_human_pairs[0].cohens_kappa
        for p in pairwise_list:
            if p.is_vs_human:
                p.human_baseline_ratio = round(p.cohens_kappa / h_kappa, 4)

    active_summaries = {k: v for k, v in new_summaries.items() if k not in excluded_set}
    best = experiment_queue._calculate_best_performers(active_summaries)

    exp.raw_results = raw_results
    exp.summaries = new_summaries
    exp.pairwise_matrix = [p.model_dump() for p in pairwise_list]
    exp.best_performers = best
    if pairwise_list:
        exp.task_type = pairwise_list[0].task_type
    flag_modified(exp, "raw_results")
    flag_modified(exp, "summaries")
    db.commit()
    db.refresh(exp)
    return exp

@router.post("/{experiment_id}/retry-failed", response_model=ExperimentResponse)
async def retry_failed_experiment_samples(
    experiment_id: str,
    req_body: Optional[RetryFailedRequest] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    await experiment_queue.retry_failed_samples(
        experiment_id,
        target_model_ids=req_body.model_ids if req_body else None,
    )
    db.refresh(exp)
    return exp

@router.post("/{experiment_id}/retry-config", response_model=ExperimentResponse)
async def update_retry_config(
    experiment_id: str,
    req_body: RetryConfigUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if req_body.mode not in ("auto", "manual", "omit"):
        raise HTTPException(status_code=400, detail="Modo de reintento inválido (usa auto, manual u omit).")

    from sqlalchemy.orm.attributes import flag_modified
    eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
    retry_cfg = dict(eval_spec_dict.get("retry_config") or {})
    retry_cfg["mode"] = req_body.mode
    if req_body.duration_hours is not None:
        retry_cfg["duration_hours"] = req_body.duration_hours
    if req_body.duration_days is not None:
        retry_cfg["duration_days"] = req_body.duration_days
    if req_body.interval_mode is not None:
        retry_cfg["interval_mode"] = req_body.interval_mode
    if req_body.interval_seconds is not None:
        retry_cfg["interval_seconds"] = req_body.interval_seconds
    eval_spec_dict["retry_config"] = retry_cfg

    if req_body.mode == "omit":
        omitted = set(eval_spec_dict.get("omitted_models") or [])
        for m_id in (exp.model_ids or []):
            s = (exp.summaries or {}).get(m_id)
            if s and ((s.get("success_rate", 100) < 100) or (s.get("json_validity_rate", 100) < 100)):
                omitted.add(m_id)
        eval_spec_dict["omitted_models"] = list(omitted)

    exp.eval_spec = eval_spec_dict
    flag_modified(exp, "eval_spec")
    db.commit()
    db.refresh(exp)

    if exp.status == "completed":
        if req_body.mode == "omit":
            return _recompute_exp_aggregates(exp, db)
        if req_body.mode == "auto":
            has_errored = any(
                (exp.summaries or {}).get(m_id)
                and (
                    ((exp.summaries or {})[m_id].get("success_rate", 100) < 100)
                    or ((exp.summaries or {})[m_id].get("json_validity_rate", 100) < 100)
                )
                and m_id not in (eval_spec_dict.get("permanent_failed_models") or [])
                and m_id not in (eval_spec_dict.get("omitted_models") or [])
                for m_id in (exp.model_ids or [])
            )
            if has_errored:
                await experiment_queue.retry_failed_samples(experiment_id)
                db.refresh(exp)
    return exp

class AddModelsRequest(BaseModel):
    model_ids: List[str]
    model_temperatures: Optional[Dict[str, float]] = None
    model_repeat_penalties: Optional[Dict[str, float]] = None
    model_thinking: Optional[Dict[str, Any]] = None
    ollama_model_options: Optional[Dict[str, Dict[str, Any]]] = None


class AddGroundTruthsRequest(BaseModel):
    ground_truth_ids: List[str]


@router.post("/{experiment_id}/models/add", response_model=ExperimentResponse)
async def add_experiment_models(
    experiment_id: str,
    req_body: AddModelsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if exp.status == "running":
        raise HTTPException(status_code=400, detail="Espera o pausa el experimento antes de añadir nuevos modelos.")

    existing_models = list(exp.model_ids or [])
    executed_keys = list((exp.summaries or {}).keys()) + list((exp.raw_results or {}).keys())
    existing_lower = {str(m).strip().lower() for m in (existing_models + executed_keys) if m}
    existing_bare = {m.split("/", 1)[-1] for m in existing_lower}

    new_models: List[str] = []
    seen_lower = set(existing_lower)
    for raw_m in req_body.model_ids or []:
        clean_m = (raw_m or "").strip()
        if not clean_m:
            continue
        low_m = clean_m.lower()
        bare_m = low_m.split("/", 1)[-1]
        if low_m in seen_lower or bare_m in existing_bare:
            continue
        seen_lower.add(low_m)
        existing_bare.add(bare_m)
        new_models.append(clean_m)

    if not new_models:
        raise HTTPException(status_code=400, detail="Los modelos seleccionados ya forman parte del experimento.")

    from sqlalchemy.orm.attributes import flag_modified
    exp.model_ids = existing_models + new_models
    flag_modified(exp, "model_ids")

    if req_body.model_temperatures:
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        temps = dict(eval_spec_dict.get("model_temperatures") or {})
        for k, v in req_body.model_temperatures.items():
            if v is not None:
                temps[k] = float(v)
        eval_spec_dict["model_temperatures"] = temps
        exp.eval_spec = eval_spec_dict
        flag_modified(exp, "eval_spec")

    if req_body.model_repeat_penalties:
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        penalties = dict(eval_spec_dict.get("model_repeat_penalties") or {})
        for k, v in req_body.model_repeat_penalties.items():
            if v is not None:
                penalties[k] = float(v)
        eval_spec_dict["model_repeat_penalties"] = penalties
        exp.eval_spec = eval_spec_dict
        flag_modified(exp, "eval_spec")

    if req_body.model_thinking:
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        thinks = dict(eval_spec_dict.get("model_thinking") or {})
        for k, v in req_body.model_thinking.items():
            if v is not None:
                thinks[k] = v
        eval_spec_dict["model_thinking"] = thinks
        exp.eval_spec = eval_spec_dict
        flag_modified(exp, "eval_spec")

    if req_body.ollama_model_options:
        eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
        per_model_opts = dict(eval_spec_dict.get("ollama_model_options") or {})
        for k, v in req_body.ollama_model_options.items():
            if isinstance(v, dict) and len(v) > 0:
                per_model_opts[k] = v
        eval_spec_dict["ollama_model_options"] = per_model_opts
        exp.eval_spec = eval_spec_dict
        flag_modified(exp, "eval_spec")

    db.commit()
    await experiment_queue.retry_failed_samples(experiment_id, target_model_ids=new_models)
    db.refresh(exp)
    return exp


@router.post("/{experiment_id}/ground-truths/add", response_model=ExperimentResponse)
async def add_experiment_ground_truths(
    experiment_id: str,
    req_body: AddGroundTruthsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from backend.app.api.datasets import _assert_dataset_access
    from sqlalchemy.orm.attributes import flag_modified

    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if exp.status == "running":
        raise HTTPException(status_code=400, detail="Espera a que termine la ejecución antes de añadir un corpus de validación.")

    gt_id_list = list(exp.ground_truth_dataset_ids or [])
    if exp.ground_truth_dataset_id and exp.ground_truth_dataset_id not in gt_id_list:
        gt_id_list.append(exp.ground_truth_dataset_id)

    added_gts: List[str] = []
    for raw_gt in req_body.ground_truth_ids or []:
        clean_gt = (raw_gt or "").strip()
        if clean_gt and clean_gt not in gt_id_list:
            _assert_dataset_access(clean_gt, current_user, db)
            gt_id_list.append(clean_gt)
            added_gts.append(clean_gt)

    if not added_gts:
        raise HTTPException(status_code=400, detail="Los corpus seleccionados ya están vinculados al experimento.")

    def _extract_row_id(r_dict: dict) -> str:
        for k in ["id", "review_id", "sample_id", "key"]:
            if k in r_dict and r_dict[k] is not None:
                return str(r_dict[k]).strip()
        if exp.id_column and exp.id_column in r_dict and r_dict[exp.id_column] is not None:
            return str(r_dict[exp.id_column]).strip()
        return ""

    raw_results = dict(exp.raw_results or {})
    summaries = dict(exp.summaries or {})

    # Reconstruct exact evaluated rows from existing model results to preserve 1:1 sample_index alignment
    rows: List[Dict[str, Any]] = []
    for m_id in (exp.model_ids or []):
        m_rows = raw_results.get(m_id) or []
        if m_rows:
            sorted_m = sorted(m_rows, key=lambda x: int(x.get("sample_index", 0)))
            rows = [r.get("row_context") or {} for r in sorted_m]
            break
    if not rows:
        rows = dataset_engine.get_paginated_rows(
            dataset_id=exp.dataset_id,
            offset=0,
            limit=exp.sample_size or 25,
        ).rows

    gt_datasets_info = []
    for gt_id in gt_id_list:
        gt_ds_meta = dataset_engine.get_dataset(gt_id)
        if not gt_ds_meta:
            raise HTTPException(status_code=404, detail=f"Corpus de validación no encontrado: {gt_id}")
        gt_paginated = dataset_engine.get_paginated_rows(dataset_id=gt_id, offset=0, limit=100000)
        row_map = {}
        for g_row in gt_paginated.rows:
            gid = _extract_row_id(g_row)
            if gid:
                row_map[gid] = g_row
        matched = sum(1 for r in rows if _extract_row_id(r) in row_map)
        if matched == 0:
            raise HTTPException(
                status_code=400,
                detail=f"El corpus '{gt_ds_meta.name}' no tiene IDs coincidentes con las muestras evaluadas.",
            )
        gt_datasets_info.append((gt_id, gt_ds_meta.name or gt_id, row_map))

    # Remove stale human_expert keys before rebuilding consistent multi-GT keys
    for key in list(raw_results.keys()):
        if key == "human_expert" or key.startswith("human_expert_"):
            raw_results.pop(key, None)
    for key in list(summaries.keys()):
        if key == "human_expert" or key.startswith("human_expert_"):
            summaries.pop(key, None)

    for gt_id, gt_display_name, gt_map in gt_datasets_info:
        human_model_id = f"human_expert_{gt_id}" if len(gt_datasets_info) > 1 else "human_expert"
        human_results = []
        for idx, row in enumerate(rows):
            rid = _extract_row_id(row)
            g_row = gt_map.get(rid, {})
            parsed_gt = {}
            if "_raw_json" in g_row and g_row["_raw_json"]:
                try:
                    full_obj = json.loads(g_row["_raw_json"])
                    parsed_gt = full_obj.get("ground_truth") or full_obj.get("target") or full_obj
                except Exception:
                    parsed_gt = dict(g_row)
            else:
                reconstructed: Dict[str, Any] = {}
                for gk, gv in g_row.items():
                    if gk.startswith("ground_truth.") or gk.startswith("target."):
                        parts = gk.split(".")
                        if len(parts) >= 3:
                            d_name, f_name = parts[1], parts[2]
                            if d_name not in reconstructed:
                                reconstructed[d_name] = {}
                            try:
                                reconstructed[d_name][f_name] = json.loads(gv) if (isinstance(gv, str) and gv.startswith("[")) else gv
                            except Exception:
                                reconstructed[d_name][f_name] = gv
                parsed_gt = reconstructed if reconstructed else dict(g_row)

            human_results.append({
                "sample_index": idx,
                "sample_id": rid,
                "row_context": row,
                "is_valid_json": True,
                "parsed_json": parsed_gt,
                "raw_response": json.dumps(parsed_gt, ensure_ascii=False),
                "latency_ms": 0.0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "estimated_cost_usd": 0.0,
                "success": True,
                "model_id": human_model_id,
            })

        raw_results[human_model_id] = human_results
        summaries[human_model_id] = {
            "is_human_baseline": True,
            "model_name": gt_display_name if len(gt_datasets_info) > 1 else (exp.ground_truth_name or gt_display_name or "Experto Humano"),
        }

    exp.ground_truth_dataset_ids = gt_id_list
    if not exp.ground_truth_dataset_id and gt_id_list:
        exp.ground_truth_dataset_id = gt_id_list[0]
        exp.ground_truth_name = gt_datasets_info[0][1]
    exp.raw_results = raw_results
    exp.summaries = summaries
    flag_modified(exp, "ground_truth_dataset_ids")
    flag_modified(exp, "raw_results")
    flag_modified(exp, "summaries")
    db.commit()

    return _recompute_exp_aggregates(exp, db)


@router.post("/{experiment_id}/models/omit", response_model=ExperimentResponse)
async def toggle_omit_experiment_model(
    experiment_id: str,
    req_body: OmitModelRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if exp.status == "running":
        raise HTTPException(status_code=400, detail="Pausa el experimento antes de omitir o incluir modelos.")

    from sqlalchemy.orm.attributes import flag_modified
    eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
    omitted = list(eval_spec_dict.get("omitted_models") or [])
    if req_body.omit:
        if req_body.model_id not in omitted:
            omitted.append(req_body.model_id)
    else:
        omitted = [m for m in omitted if m != req_body.model_id]
    eval_spec_dict["omitted_models"] = omitted
    exp.eval_spec = eval_spec_dict
    flag_modified(exp, "eval_spec")
    return _recompute_exp_aggregates(exp, db)

@router.delete("/{experiment_id}/models/{model_id:path}", response_model=ExperimentResponse)
async def remove_experiment_model(
    experiment_id: str,
    model_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if exp.status == "running":
        raise HTTPException(status_code=400, detail="Pausa el experimento antes de eliminar un modelo.")

    from sqlalchemy.orm.attributes import flag_modified
    exp.model_ids = [m for m in (exp.model_ids or []) if m != model_id]
    raw_results = dict(exp.raw_results or {})
    raw_results.pop(model_id, None)
    exp.raw_results = raw_results
    summaries = dict(exp.summaries or {})
    summaries.pop(model_id, None)
    exp.summaries = summaries

    eval_spec_dict = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
    omitted = [m for m in (eval_spec_dict.get("omitted_models") or []) if m != model_id]
    eval_spec_dict["omitted_models"] = omitted
    perm_failed = [m for m in (eval_spec_dict.get("permanent_failed_models") or []) if m != model_id]
    eval_spec_dict["permanent_failed_models"] = perm_failed
    exp.eval_spec = eval_spec_dict

    if not exp.model_ids:
        exp.current_model_index = 0
        exp.current_sample_index = 0
        exp.progress_pct = 0.0
        if exp.status in ("paused", "queued"):
            exp.status = "failed"
            exp.error_message = "Todos los modelos fueron eliminados del experimento."
    else:
        exp.current_model_index = min(max(0, int(exp.current_model_index or 0)), len(exp.model_ids) - 1)
        if exp.status in ("paused", "failed", "queued") and not _finalize_if_all_models_complete(exp):
            exp.progress_pct = experiment_queue._compute_true_progress_pct(
                list(exp.model_ids),
                raw_results,
                max(1, int(exp.total_samples or exp.sample_size or 1)),
                eval_spec_dict,
            )

    flag_modified(exp, "model_ids")
    flag_modified(exp, "raw_results")
    flag_modified(exp, "summaries")
    flag_modified(exp, "eval_spec")
    return _recompute_exp_aggregates(exp, db)

@router.post("/{experiment_id}/cancel", response_model=ExperimentResponse)
async def cancel_experiment(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    await experiment_queue.cancel_experiment(experiment_id)
    db.refresh(exp)
    return exp

@router.delete("/{experiment_id}")
async def delete_experiment(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    shared_for_user = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.experiment_id == experiment_id,
            ExperimentShare.target_user_id == current_user.id,
        )
        .first()
    )
    if shared_for_user:
        is_copy = shared_for_user.share_mode == "copy"
        db.delete(shared_for_user)
        if is_copy:
            copy_exp = db.query(Experiment).filter(
                Experiment.id == experiment_id,
                Experiment.user_id == current_user.id,
            ).first()
            if copy_exp:
                db.delete(copy_exp)
        db.commit()
        return {"message": "Experimento compartido eliminado de tu perfil", "id": experiment_id}

    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    active_shares = (
        db.query(ExperimentShare)
        .filter(
            ExperimentShare.experiment_id == experiment_id,
            ExperimentShare.share_mode.in_(["view", "edit"]),
        )
        .count()
    )
    if active_shares > 0:
        raise HTTPException(
            status_code=400,
            detail="No puedes eliminar este experimento mientras esté compartido con otros usuarios. Deja de compartirlo primero.",
        )

    if exp.status == "running":
        await experiment_queue.cancel_experiment(experiment_id)

    was_root = exp.parent_experiment_id is None
    _, family_members = _get_family_members(exp, db)
    remaining = [m for m in family_members if m.id != exp.id]

    db.query(ExperimentShare).filter(ExperimentShare.experiment_id == experiment_id).delete(synchronize_session=False)
    db.delete(exp)
    if remaining:
        _reindex_family(remaining, promote_root=was_root)
    db.commit()
    return {"message": "Experimento eliminado correctamente", "id": experiment_id}

class RecalculateRequest(BaseModel):
    eval_spec: Optional[Dict[str, Any]] = None

@router.post("/{experiment_id}/recalculate", response_model=ExperimentResponse)
async def recalculate_experiment_metrics(
    experiment_id: str,
    req_body: Optional[RecalculateRequest] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    from sqlalchemy.orm.attributes import flag_modified

    raw_results = exp.raw_results or {}
    if not raw_results:
        return exp

    if req_body and req_body.eval_spec:
        merged = {**(exp.eval_spec or {}), **req_body.eval_spec}
        exp.eval_spec = merged
        flag_modified(exp, "eval_spec")

    return _recompute_exp_aggregates(exp, db)

@router.get("/{experiment_id}/stream")
async def stream_experiment_progress(
    experiment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Server-Sent Events (SSE) stream for live progress updates."""
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    queue = experiment_queue.subscribe(experiment_id)

    async def event_generator():
        try:
            # First send initial status snapshot
            initial_data = {
                "experiment_id": exp.id,
                "status": exp.status,
                "progress_pct": exp.progress_pct,
                "current_model_index": exp.current_model_index,
                "current_sample_index": exp.current_sample_index,
                "total_samples": exp.total_samples,
                "summaries": exp.summaries,
                "pairwise_matrix": exp.pairwise_matrix,
                "best_performers": exp.best_performers
            }
            yield f"event: snapshot\ndata: {json.dumps(initial_data)}\n\n"

            while True:
                # Wait for next event broadcast
                msg = await queue.get()
                event = msg.get("event", "update")
                data = msg.get("data", {})
                yield f"event: {event}\ndata: {json.dumps(data)}\n\n"
                if event in ["experiment_completed", "cancelled"]:
                    break
        finally:
            experiment_queue.unsubscribe(experiment_id, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )

def _resolve_sample_id(r: Dict[str, Any], idx: int, id_col: Optional[str]) -> Tuple[str, str]:
    row_ctx = r.get("row_context") or {}
    if id_col and id_col in row_ctx and row_ctx[id_col] is not None and str(row_ctx[id_col]).strip() != "":
        return (id_col, str(row_ctx[id_col]).strip())
    if r.get("sample_id") is not None and str(r.get("sample_id")).strip() != "":
        return (id_col or "ID", str(r.get("sample_id")).strip())
    for cand in ["review_id", "id", "ID", "Id", "comment_id", "item_id", "row_id", "uid", "code", "key"]:
        if cand in row_ctx and row_ctx[cand] is not None and str(row_ctx[cand]).strip() != "":
            return (cand, str(row_ctx[cand]).strip())
    return (id_col or "ID", str(r.get("sample_index", idx) + 1))

@router.get("/{experiment_id}/audit/model/{model_id:path}")
def audit_model_failures(
    experiment_id: str,
    model_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Returns audit details for a specific model in an experiment:
    - Hallucinated quotes (Verbatim failures)
    - Self-contradictory overlapping quotes (Disjointness failures)
    - Rule violations
    """
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    raw_results = exp.raw_results or {}
    results = raw_results.get(model_id, [])
    if not results:
        for k in raw_results.keys():
            if model_id == k or model_id in k or k.endswith(model_id):
                results = raw_results[k]
                model_id = k
                break

    from backend.app.metrics.engine import (
        extract_aspect_items,
        normalize_for_verbatim,
        classify_verbatim_quote,
        resolve_source_text,
        find_snippet_overlaps,
        apply_computed_specs_to_parsed,
    )
    from backend.app.core.prompt_engine import prompt_engine
    from backend.app.schemas.prompt import ComputedSpec

    _, _extracted_spec = prompt_engine.extract_evaluation_spec(exp.template or "", exp.task_type)
    _audit_computed_specs = list(_extracted_spec.computed_specs or [])
    if exp.eval_spec and isinstance(exp.eval_spec, dict) and exp.eval_spec.get("computed_specs"):
        _audit_computed_specs = [
            cs if isinstance(cs, ComputedSpec) else ComputedSpec(**cs)
            for cs in exp.eval_spec["computed_specs"]
        ]

    verbatim_mode = "tolerant"
    disjointness_scope = "global"
    if exp.eval_spec and isinstance(exp.eval_spec, dict):
        m_cfg = exp.eval_spec.get("methodology_config") or {}
        p1_cfg = m_cfg.get("pilar_1") or {}
        if p1_cfg.get("verbatim_mode") in ["strict", "tolerant"]:
            verbatim_mode = p1_cfg["verbatim_mode"]
        if p1_cfg.get("disjointness_scope") in ["global", "block"]:
            disjointness_scope = p1_cfg["disjointness_scope"]

    verbatim_failures = []
    typo_corrections = []
    disjoint_failures = []
    rule_failures = []

    for idx, r in enumerate(results):
        row_ctx = r.get("row_context") or {}
        parsed = apply_computed_specs_to_parsed(row_ctx, r.get("parsed_json") or {}, _audit_computed_specs)
        source_text = resolve_source_text(row_ctx, exp.eval_spec, exp.input_columns)
        resolved_id_col, resolved_sample_id = _resolve_sample_id(r, idx, exp.id_column)

        aspects = extract_aspect_items(parsed)

        sample_hallucinations = []
        sample_typos = []
        seen_quotes = set()
        pos_snippets = set()
        neg_snippets = set()
        neu_snippets = set()
        block_overlaps = []

        for item in aspects:
            citas = list(item.get("citas") or item.get("snippets") or [])
            if isinstance(citas, str):
                citas = [citas]
            for field in ["markers_positive", "markers_negative", "markers_neutral"]:
                citas.extend(item.get(field, []))

            for snip in set(citas):
                clean = normalize_for_verbatim(snip)
                if not clean or clean in ["blank", "none"] or clean in seen_quotes:
                    continue
                seen_quotes.add(clean)
                cls_res = classify_verbatim_quote(snip, source_text)
                if cls_res["status"] == "typo_corrected":
                    sample_typos.append({
                        "quote": snip,
                        "matched_span": cls_res["matched_span"],
                        "similarity": cls_res["similarity"]
                    })
                    if verbatim_mode == "strict":
                        sample_hallucinations.append(snip)
                elif cls_res["status"] == "hallucinated":
                    sample_hallucinations.append(snip)

            item_pos = set()
            item_neg = set()
            item_neu = set()
            for snip in item.get("markers_positive", []):
                cs = normalize_for_verbatim(snip)
                if cs and cs not in ["blank", "none"]:
                    pos_snippets.add(cs)
                    item_pos.add(cs)
            for snip in item.get("markers_negative", []):
                cs = normalize_for_verbatim(snip)
                if cs and cs not in ["blank", "none"]:
                    neg_snippets.add(cs)
                    item_neg.add(cs)
            for snip in item.get("markers_neutral", []):
                cs = normalize_for_verbatim(snip)
                if cs and cs not in ["blank", "none"]:
                    neu_snippets.add(cs)
                    item_neu.add(cs)

            if disjointness_scope == "block":
                block_overlaps.extend(find_snippet_overlaps(item_pos, item_neg, item_neu))

            pol = str(item.get("polaridad") or item.get("sentiment") or "").lower()
            if pol not in ["positive", "negative", "neutral", "mixed", "blank", ""]:
                rule_failures.append({
                    "sample_index": r.get("sample_index", idx),
                    "sample_id": resolved_sample_id,
                    "id_column": resolved_id_col,
                    "source_text": source_text,
                    "rule_broken": f"Polaridad inválida '{pol}'",
                    "details": f"Dimensión '{item.get('dimension')}' devolvió polaridad no canónica."
                })

        if sample_hallucinations:
            verbatim_failures.append({
                "sample_index": r.get("sample_index", idx),
                "sample_id": resolved_sample_id,
                "id_column": resolved_id_col,
                "source_text": source_text,
                "hallucinated_quotes": sample_hallucinations
            })

        if sample_typos:
            typo_corrections.append({
                "sample_index": r.get("sample_index", idx),
                "sample_id": resolved_sample_id,
                "id_column": resolved_id_col,
                "source_text": source_text,
                "corrected_quotes": sample_typos
            })

        overlap_quotes = (
            block_overlaps
            if disjointness_scope == "block"
            else find_snippet_overlaps(pos_snippets, neg_snippets, neu_snippets)
        )

        if overlap_quotes:
            disjoint_failures.append({
                "sample_index": r.get("sample_index", idx),
                "sample_id": resolved_sample_id,
                "id_column": resolved_id_col,
                "source_text": source_text,
                "overlapping_quotes": overlap_quotes
            })

    return {
        "experiment_id": experiment_id,
        "model_id": model_id,
        "id_column": exp.id_column,
        "total_samples": len(results),
        "verbatim_mode": verbatim_mode,
        "evaluated_fields": ["markers_positive", "markers_negative", "markers_neutral", "citas", "review_comment"],
        "verbatim_failures": verbatim_failures,
        "typo_corrections": typo_corrections,
        "disjointness_failures": disjoint_failures,
        "rule_failures": rule_failures
    }

@router.get("/{experiment_id}/audit/pairwise")
def audit_pairwise_discrepancies(
    experiment_id: str,
    model_a: str = Query(..., description="Primer modelo / juez"),
    model_b: str = Query(..., description="Segundo modelo / juez"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Returns exact row-by-row discrepancies between two raters/models:
    - Target fields evaluated
    - Agreement and disagreement counts
    - Detailed list of rows where raters disagreed with quotes and source text
    """
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)

    raw_results = exp.raw_results or {}
    results_a = raw_results.get(model_a, [])
    results_b = raw_results.get(model_b, [])

    if not results_a:
        for k in raw_results.keys():
            if model_a == k or model_a in k or k.endswith(model_a):
                results_a = raw_results[k]
                model_a = k
                break
    if not results_b:
        for k in raw_results.keys():
            if model_b == k or model_b in k or k.endswith(model_b):
                results_b = raw_results[k]
                model_b = k
                break

    min_len = min(len(results_a), len(results_b))
    from backend.app.metrics.engine import extract_aspect_items, resolve_source_text, is_verbatim_match

    def _build_typed_quotes(item: Dict[str, Any], src_text: str) -> List[Dict[str, Any]]:
        typed: List[Dict[str, Any]] = []
        seen: set = set()
        for field, pol_tag in [
            ("markers_positive", "positive"),
            ("markers_negative", "negative"),
            ("markers_neutral", "neutral"),
            ("citas", "neutral"),
        ]:
            for q in item.get(field, []) or []:
                qs = str(q).strip()
                if not qs or qs.lower() in ["blank", "none"] or qs.lower() in seen:
                    continue
                seen.add(qs.lower())
                typed.append({
                    "quote": qs,
                    "polarity": pol_tag,
                    "is_verbatim": bool(src_text and is_verbatim_match(qs, src_text, mode="tolerant")),
                })
        return typed

    def _build_assigned_fields(row_ctx: Dict[str, Any]) -> Tuple[List[Dict[str, str]], List[Dict[str, str]]]:
        if not row_ctx or not isinstance(row_ctx, dict):
            return [], []
        ctx_cols = list(dict.fromkeys([c for c in ((exp.input_columns or []) + (exp.context_columns or [])) if c]))
        spec_dict = exp.eval_spec if isinstance(exp.eval_spec, dict) else {}
        spec_cols = [c for c in (spec_dict.get("spec_columns") or []) if c]
        if not spec_cols:
            inferred: List[str] = []
            gt_col = spec_dict.get("ground_truth_col")
            if gt_col and isinstance(gt_col, str):
                inferred.append(gt_col.strip("{}"))
            for of in spec_dict.get("output_fields") or []:
                if isinstance(of, dict) and of.get("ground_truth_col"):
                    inferred.append(str(of["ground_truth_col"]).strip("{}"))
            for cs in spec_dict.get("computed_specs") or []:
                if isinstance(cs, dict):
                    for arg in cs.get("arguments") or []:
                        if isinstance(arg, str):
                            inferred.append(arg)
                    if cs.get("ground_truth_col"):
                        inferred.append(str(cs["ground_truth_col"]).strip("{}"))
            m_cfg = spec_dict.get("methodology_config") or {}
            if isinstance(m_cfg, dict):
                p4_col = (m_cfg.get("pilar_4") or {}).get("rating_col")
                if p4_col:
                    inferred.append(str(p4_col))
            for col in inferred:
                if col in row_ctx and col not in ctx_cols and col != exp.id_column and col not in spec_cols:
                    spec_cols.append(col)

        context_fields = [
            {"name": col, "value": "" if row_ctx.get(col) is None else str(row_ctx.get(col)), "role": "context"}
            for col in ctx_cols
            if col in row_ctx
        ]
        spec_fields = [
            {"name": col, "value": "" if row_ctx.get(col) is None else str(row_ctx.get(col)), "role": "spec"}
            for col in spec_cols
            if col in row_ctx and col not in ctx_cols and col != exp.id_column
        ]
        return context_fields, spec_fields

    discrepancies = []
    agreements = []
    agreements_count = 0
    total_evals = 0
    evaluated_fields = set()
    labels_a: List[str] = []
    labels_b: List[str] = []
    dim_stats: Dict[str, Dict[str, int]] = {}
    from collections import Counter
    confusion_counts: Counter = Counter()

    from backend.app.metrics.engine import apply_computed_specs_to_parsed
    from backend.app.core.prompt_engine import prompt_engine
    from backend.app.schemas.prompt import ComputedSpec

    _, _extracted_spec = prompt_engine.extract_evaluation_spec(exp.template or "", exp.task_type)
    _audit_computed_specs = list(_extracted_spec.computed_specs or [])
    if exp.eval_spec and isinstance(exp.eval_spec, dict) and exp.eval_spec.get("computed_specs"):
        _audit_computed_specs = [
            cs if isinstance(cs, ComputedSpec) else ComputedSpec(**cs)
            for cs in exp.eval_spec["computed_specs"]
        ]

    for idx in range(min_len):
        ra = results_a[idx]
        rb = results_b[idx]
        row_ctx = ra.get("row_context") or rb.get("row_context") or {}
        pa = apply_computed_specs_to_parsed(ra.get("row_context") or row_ctx, ra.get("parsed_json") or {}, _audit_computed_specs)
        pb = apply_computed_specs_to_parsed(rb.get("row_context") or row_ctx, rb.get("parsed_json") or {}, _audit_computed_specs)
        source_text = resolve_source_text(row_ctx, exp.eval_spec, exp.input_columns)
        context_fields, spec_fields = _build_assigned_fields(row_ctx)
        resolved_id_col, resolved_sample_id = _resolve_sample_id(ra if ra.get("row_context") else rb, idx, exp.id_column)

        aspects_a = {item["dimension"].lower(): item for item in extract_aspect_items(pa)}
        aspects_b = {item["dimension"].lower(): item for item in extract_aspect_items(pb)}

        if aspects_a and aspects_b:
            all_dims = sorted(list(set(aspects_a.keys()) | set(aspects_b.keys())))
            sample_diffs = []
            sample_matches = []
            for dk in all_dims:
                evaluated_fields.add(f"{dk}.sentiment")
                item_a = aspects_a.get(dk, {})
                item_b = aspects_b.get(dk, {})
                pol_a = str(item_a.get("polaridad") or item_a.get("sentiment") or "blank").lower()
                pol_b = str(item_b.get("polaridad") or item_b.get("sentiment") or "blank").lower()

                labels_a.append(pol_a)
                labels_b.append(pol_b)
                if dk not in dim_stats:
                    dim_stats[dk] = {"agreements": 0, "disagreements": 0, "total": 0}
                dim_stats[dk]["total"] += 1

                total_evals += 1
                if pol_a == pol_b:
                    agreements_count += 1
                    dim_stats[dk]["agreements"] += 1
                    typed_a = _build_typed_quotes(item_a, source_text)
                    typed_b = _build_typed_quotes(item_b, source_text)
                    sample_matches.append({
                        "dimension": dk,
                        "model_a_val": pol_a,
                        "model_b_val": pol_b,
                        "quotes_a": [t["quote"] for t in typed_a],
                        "quotes_b": [t["quote"] for t in typed_b],
                        "typed_quotes_a": typed_a,
                        "typed_quotes_b": typed_b,
                    })
                else:
                    dim_stats[dk]["disagreements"] += 1
                    confusion_counts[(pol_a, pol_b)] += 1
                    typed_a = _build_typed_quotes(item_a, source_text)
                    typed_b = _build_typed_quotes(item_b, source_text)
                    sample_diffs.append({
                        "dimension": dk,
                        "model_a_val": pol_a,
                        "model_b_val": pol_b,
                        "quotes_a": [t["quote"] for t in typed_a],
                        "quotes_b": [t["quote"] for t in typed_b],
                        "typed_quotes_a": typed_a,
                        "typed_quotes_b": typed_b,
                    })
            if sample_diffs:
                discrepancies.append({
                    "sample_index": ra.get("sample_index", idx),
                    "sample_id": resolved_sample_id,
                    "id_column": resolved_id_col,
                    "source_text": source_text,
                    "context_fields": context_fields,
                    "spec_fields": spec_fields,
                    "differences": sample_diffs
                })
            if sample_matches:
                agreements.append({
                    "sample_index": ra.get("sample_index", idx),
                    "sample_id": resolved_sample_id,
                    "id_column": resolved_id_col,
                    "source_text": source_text,
                    "context_fields": context_fields,
                    "spec_fields": spec_fields,
                    "differences": sample_matches
                })
        else:
            target_field = "resultado_calculo"
            va = pa.get(target_field) if target_field in pa else pa.get("polaridad_global")
            vb = pb.get(target_field) if target_field in pb else pb.get("polaridad_global")
            pol_a = str(va).lower() if va is not None else "blank"
            pol_b = str(vb).lower() if vb is not None else "blank"
            labels_a.append(pol_a)
            labels_b.append(pol_b)
            evaluated_fields.add(target_field)
            total_evals += 1
            if va == vb:
                agreements_count += 1
                agreements.append({
                    "sample_index": ra.get("sample_index", idx),
                    "sample_id": resolved_sample_id,
                    "id_column": resolved_id_col,
                    "source_text": source_text,
                    "context_fields": context_fields,
                    "spec_fields": spec_fields,
                    "differences": [{
                        "dimension": "global",
                        "model_a_val": str(va),
                        "model_b_val": str(vb),
                        "quotes_a": [],
                        "quotes_b": []
                    }]
                })
            else:
                confusion_counts[(pol_a, pol_b)] += 1
                discrepancies.append({
                    "sample_index": ra.get("sample_index", idx),
                    "sample_id": resolved_sample_id,
                    "id_column": resolved_id_col,
                    "source_text": source_text,
                    "context_fields": context_fields,
                    "spec_fields": spec_fields,
                    "differences": [{
                        "dimension": "global",
                        "model_a_val": str(va),
                        "model_b_val": str(vb),
                        "quotes_a": [],
                        "quotes_b": []
                    }]
                })

    n_labels = len(labels_a)
    po = (agreements_count / n_labels) if n_labels > 0 else 0.0
    categories = sorted(list(set(labels_a) | set(labels_b)))
    pe = 0.0
    if n_labels > 0:
        for cat in categories:
            pa_cat = sum(1 for a in labels_a if a == cat) / n_labels
            pb_cat = sum(1 for b in labels_b if b == cat) / n_labels
            pe += pa_cat * pb_cat
    kappa_val = 1.0 if (1.0 - pe) == 0 and po == 1.0 else (0.0 if (1.0 - pe) == 0 else round((po - pe) / (1.0 - pe), 4))

    do_val = (sum(1 for a, b in zip(labels_a, labels_b) if a != b) / n_labels) if n_labels > 0 else 0.0
    label_counts = Counter(labels_a + labels_b)
    total_2n = 2 * n_labels
    sum_nc_sq = sum(c ** 2 for c in label_counts.values())
    de_val = ((total_2n ** 2 - sum_nc_sq) / (total_2n * (total_2n - 1))) if total_2n > 1 else 0.0
    alpha_val = 1.0 if de_val == 0 and do_val == 0 else (0.0 if de_val == 0 else round(1.0 - (do_val / de_val), 4))

    return {
        "experiment_id": experiment_id,
        "model_a": model_a,
        "model_b": model_b,
        "id_column": exp.id_column,
        "evaluated_fields": sorted(list(evaluated_fields)),
        "total_compared": min_len,
        "total_aspect_evaluations": total_evals,
        "agreements_count": agreements_count,
        "disagreements_count": total_evals - agreements_count,
        "samples_with_discrepancy": len(discrepancies),
        "samples_with_agreement": len(agreements),
        "calculation_breakdown": {
            "po": round(po, 4),
            "pe": round(pe, 4),
            "kappa": kappa_val,
            "do": round(do_val, 4),
            "de": round(de_val, 4),
            "alpha": alpha_val,
            "raw_agreement_rate": round(po * 100.0, 1),
            "dimension_breakdown": [
                {
                    "dimension": dk,
                    "agreements": st["agreements"],
                    "disagreements": st["disagreements"],
                    "total": st["total"],
                    "agreement_pct": round((st["agreements"] / st["total"]) * 100.0, 1) if st["total"] > 0 else 0.0,
                }
                for dk, st in sorted(dim_stats.items())
            ],
            "top_confusions": [
                {"model_a_val": k[0], "model_b_val": k[1], "count": c}
                for k, c in confusion_counts.most_common(6)
            ],
        },
        "discrepancies": discrepancies,
        "agreements": agreements,
    }


class ExportModelsJsonRequest(BaseModel):
    model_ids: List[str]


@router.post("/{experiment_id}/export-json")
def export_experiment_models_json(
    experiment_id: str,
    req: ExportModelsJsonRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=False)
    raw_results = exp.raw_results or {}
    if not req.model_ids:
        raise HTTPException(status_code=400, detail="Selecciona al menos un modelo para exportar")

    resolved_items: List[Tuple[str, List[Dict[str, Any]]]] = []
    seen_keys = set()
    for req_id in req.model_ids:
        matched_key = None
        if req_id in raw_results:
            matched_key = req_id
        else:
            for k in raw_results.keys():
                if req_id == k or k.endswith(f"/{req_id}") or req_id in k:
                    matched_key = k
                    break
        if matched_key and matched_key not in seen_keys:
            seen_keys.add(matched_key)
            resolved_items.append((matched_key, raw_results.get(matched_key) or []))

    if not resolved_items:
        raise HTTPException(status_code=404, detail="No se encontraron resultados JSON para los modelos seleccionados")

    from backend.app.metrics.engine import apply_computed_specs_to_parsed
    from backend.app.core.prompt_engine import prompt_engine
    from backend.app.schemas.prompt import ComputedSpec

    _, _extracted_spec = prompt_engine.extract_evaluation_spec(exp.template or "", exp.task_type)
    output_schema = None
    if exp.eval_spec and isinstance(exp.eval_spec, dict):
        schema_candidate = exp.eval_spec.get("output_schema")
        if isinstance(schema_candidate, dict) and len(schema_candidate) > 0:
            output_schema = schema_candidate
    if not output_schema and _extracted_spec.output_schema:
        output_schema = _extracted_spec.output_schema

    export_computed_specs = list(_extracted_spec.computed_specs or [])
    if exp.eval_spec and isinstance(exp.eval_spec, dict) and exp.eval_spec.get("computed_specs"):
        export_computed_specs = [
            cs if isinstance(cs, ComputedSpec) else ComputedSpec(**cs)
            for cs in exp.eval_spec["computed_specs"]
        ]

    def project_output_to_schema(raw_val: Any, schema: Optional[Dict[str, Any]]) -> Any:
        if not schema or not isinstance(raw_val, dict):
            return raw_val
        dim_source = raw_val.get("dimensions") if isinstance(raw_val.get("dimensions"), dict) else {}
        projected: Dict[str, Any] = {}
        for k, s_val in schema.items():
            found = None
            if k in raw_val:
                found = raw_val[k]
            else:
                for rk, rv in raw_val.items():
                    if rk.lower() == k.lower():
                        found = rv
                        break
            if found is None and dim_source:
                if k in dim_source:
                    found = dim_source[k]
                else:
                    for dk, dv in dim_source.items():
                        if dk.lower() == k.lower():
                            found = dv
                            break
            if isinstance(s_val, dict):
                projected[k] = project_output_to_schema(found if isinstance(found, dict) else {}, s_val)
            elif found is not None:
                projected[k] = found
            elif isinstance(s_val, list):
                projected[k] = []
            elif isinstance(s_val, bool):
                projected[k] = False
            elif isinstance(s_val, (int, float)):
                projected[k] = 0.0
            else:
                projected[k] = "blank" if k.lower() in ("sentiment", "polarity", "polaridad") else ""
        return projected

    def build_model_payload(model_key: str, rows: List[Dict[str, Any]]) -> Dict[str, Any]:
        payload_results = []
        for idx, r in enumerate(rows):
            row_ctx = r.get("row_context") or {}
            raw_parsed = r.get("parsed_json") if r.get("parsed_json") is not None else r.get("raw_output")
            if isinstance(raw_parsed, dict) and export_computed_specs:
                raw_parsed = apply_computed_specs_to_parsed(row_ctx, raw_parsed, export_computed_specs)
            payload_results.append(
                {
                    "sample_id": _resolve_sample_id(r, idx, exp.id_column)[1],
                    "input": row_ctx,
                    "output": project_output_to_schema(raw_parsed, output_schema),
                    "specs": {
                        "latency_ms": r.get("latency_ms"),
                        "error": r.get("error"),
                    },
                }
            )
        return {
            "experiment_id": exp.id,
            "experiment_name": exp.name,
            "model_id": model_key,
            "dataset_id": exp.dataset_id,
            "total_samples": len(rows),
            "results": payload_results,
        }

    def safe_slug(val: str) -> str:
        return re.sub(r"[^a-zA-Z0-9._-]+", "_", val).strip("_") or "model"

    if len(resolved_items) == 1:
        model_key, rows = resolved_items[0]
        payload = build_model_payload(model_key, rows)
        filename = f"{safe_slug(model_key.split('/')[-1])}.json"
        return Response(
            content=json.dumps(payload, ensure_ascii=False, indent=2),
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    zip_buf = io.BytesIO()
    used_names: Dict[str, int] = {}
    with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for model_key, rows in resolved_items:
            payload = build_model_payload(model_key, rows)
            base_name = safe_slug(model_key.split("/")[-1])
            count = used_names.get(base_name, 0)
            used_names[base_name] = count + 1
            entry_name = f"{base_name}.json" if count == 0 else f"{base_name}_{count + 1}.json"
            zf.writestr(entry_name, json.dumps(payload, ensure_ascii=False, indent=2))

    zip_name = f"{safe_slug(exp.name or exp.id)}_models_json.zip"
    return Response(
        content=zip_buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{zip_name}"'},
    )


# ---------------------------------------------------------------------------
# Paper-Readiness Suite: Reproducible Manifest, Deterministic Assertions,
# Experiment A/B Comparison, and Multi-Run Intra-Model Self-Consistency
# ---------------------------------------------------------------------------

class AssertionRuleIn(BaseModel):
    type: str
    field: str
    label: Optional[str] = None
    allowed: Optional[List[str]] = None
    when_field: Optional[str] = None
    when_value: Optional[str] = None
    value: Optional[int] = None
    input_field: Optional[str] = None


class AssertionsRequest(BaseModel):
    rules: List[AssertionRuleIn]
    model_ids: Optional[List[str]] = None


class CompareExperimentsRequest(BaseModel):
    experiment_ids: List[str]


class SelfConsistencyRequest(BaseModel):
    experiment_ids: List[str]
    model_id: str
    label_field: Optional[str] = None


@router.get("/{experiment_id}/manifest")
async def get_experiment_manifest(
    experiment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Exports a self-contained reproducible manifest JSON for academic reporting."""
    import hashlib
    import httpx
    from datetime import datetime
    from pathlib import Path
    from backend.app.core.config import settings

    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=False)
    eval_spec = dict(exp.eval_spec or {})
    # Never leak secrets/tokens inside the exported manifest
    eval_spec.pop("ollama_api_key", None)

    dataset_sha256: Optional[str] = None
    if exp.dataset_id:
        for base in (Path("/app/dataset"), Path("/app/uploads")):
            if not base.exists():
                continue
            for candidate in base.rglob("*"):
                if candidate.is_file() and exp.dataset_id in candidate.stem:
                    try:
                        h = hashlib.sha256()
                        with open(candidate, "rb") as f:
                            for chunk in iter(lambda: f.read(65536), b""):
                                h.update(chunk)
                        dataset_sha256 = h.hexdigest()
                        break
                    except Exception:
                        pass
            if dataset_sha256:
                break

    ollama_version: Optional[str] = None
    ollama_url = str(eval_spec.get("ollama_url") or settings.default_ollama_url or "").strip().rstrip("/")
    if ollama_url:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                r = await client.get(f"{ollama_url}/api/version")
                if r.status_code == 200:
                    ollama_version = r.json().get("version")
        except Exception:
            pass

    raw_results = exp.raw_results or {}
    raw_counts = {
        k: len(v) if isinstance(v, list) else 0
        for k, v in raw_results.items()
    }

    manifest = {
        "schema_version": "calibrai-manifest/1.0",
        "calibrai_version": "1.0.0",
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "experiment": {
            "id": exp.id,
            "name": exp.name,
            "status": exp.status,
            "task_type": exp.task_type,
            "dataset_id": exp.dataset_id,
            "dataset_sha256": dataset_sha256,
            "id_column": exp.id_column,
            "model_ids": list(exp.model_ids or []),
            "sample_size": exp.sample_size,
            "created_at": exp.created_at.isoformat() if getattr(exp, "created_at", None) else None,
        },
        "runtime": {
            "ollama_url": ollama_url or None,
            "ollama_version": ollama_version,
            "ollama_model_options": eval_spec.get("ollama_model_options") or {},
        },
        "prompt": {
            "template": exp.template,
            "eval_spec": eval_spec,
        },
        "results_summary": {
            "raw_counts": raw_counts,
            "summaries": exp.summaries or {},
            "pairwise_matrix": exp.pairwise_matrix or [],
        },
        "reproduction_notes": (
            "Import this manifest's prompt template and eval_spec into CalibrAI with the matching "
            "dataset (verified via dataset_sha256) and model options to reproduce these metrics."
        ),
    }

    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", exp.name or exp.id).strip("_") or exp.id
    return Response(
        content=json.dumps(manifest, ensure_ascii=False, indent=2),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_manifest.json"'},
    )


@router.post("/{experiment_id}/assertions")
def run_experiment_assertions(
    experiment_id: str,
    req: AssertionsRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Runs deterministic row-level assertions over persisted parsed_json outputs without re-inference."""
    from backend.app.metrics.assertions import evaluate_assertions_for_model

    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=False)
    raw_results = exp.raw_results or {}
    rules = [r.model_dump() for r in req.rules]
    target_models = req.model_ids if req.model_ids else [
        k for k in raw_results.keys() if not k.startswith("human_expert")
    ]

    report: Dict[str, Any] = {}
    for mid in target_models:
        rows = raw_results.get(mid)
        if not isinstance(rows, list):
            continue
        report[mid] = evaluate_assertions_for_model(rows, rules)

    return {
        "experiment_id": exp.id,
        "rules_count": len(rules),
        "models": report,
    }


def _best_human_kappa(exp: Experiment, model_id: str) -> Tuple[Optional[float], Optional[float], Optional[float]]:
    pairs = [
        p for p in (exp.pairwise_matrix or [])
        if p.get("is_vs_human") and model_id in (p.get("model_a"), p.get("model_b"))
    ]
    if not pairs:
        return None, None, None
    best = max(pairs, key=lambda p: p.get("cohens_kappa", -1.0))
    return (
        best.get("cohens_kappa"),
        best.get("raw_agreement_rate"),
        best.get("krippendorff_alpha"),
    )


@router.post("/compare")
def compare_experiments(
    req: CompareExperimentsRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Compares 2 or more experiments/subexperiments side-by-side (including A/B deltas for the first two)."""
    if len(req.experiment_ids) < 2:
        raise HTTPException(status_code=400, detail="Selecciona al menos 2 experimentos para comparar.")

    seen = set()
    exps: List[Experiment] = []
    for eid in req.experiment_ids:
        if eid in seen:
            continue
        seen.add(eid)
        e, _ = _get_accessible_experiment(eid, current_user, db, require_edit=False)
        exps.append(e)

    if len(exps) < 2:
        raise HTTPException(status_code=400, detail="Selecciona al menos 2 experimentos distintos para comparar.")

    all_models_set = set()
    for e in exps:
        all_models_set |= set((e.summaries or {}).keys())
    all_models = sorted(k for k in all_models_set if not k.startswith("human_expert"))

    exp_a, exp_b = exps[0], exps[1]
    sum_a = exp_a.summaries or {}
    sum_b = exp_b.summaries or {}

    def _delta(x: Optional[float], y: Optional[float], digits: int = 4) -> Optional[float]:
        if x is None or y is None:
            return None
        return round(float(y) - float(x), digits)

    rows = []
    matrix = []
    metrics_catalog: Dict[str, Dict[str, Any]] = {}

    def _register_metric(
        mid_key: str,
        label: str,
        unit: str = "",
        higher_is_better: bool = True,
        description: str = "",
        digits: int = 2,
    ) -> None:
        if mid_key not in metrics_catalog:
            metrics_catalog[mid_key] = {
                "id": mid_key,
                "label": label,
                "unit": unit,
                "higher_is_better": bool(higher_is_better),
                "description": description,
                "digits": digits,
            }

    for mid in all_models:
        runs_map: Dict[str, Dict[str, Optional[float]]] = {}
        formatted_map: Dict[str, Dict[str, str]] = {}
        best_kappa_val: Optional[float] = None
        best_kappa_exp_id: Optional[str] = None
        for e in exps:
            s = (e.summaries or {}).get(mid)
            if not s:
                continue
            k, po, alpha = _best_human_kappa(e, mid)
            run_vals: Dict[str, Optional[float]] = {}
            run_fmt: Dict[str, str] = {}

            if k is not None:
                _register_metric("kappa", "κ (Cohen)", "", True, "Acuerdo con el experto humano corregido por azar (-1 a 1).", 4)
                run_vals["kappa"] = float(k)
                run_fmt["kappa"] = f"{float(k):.4f}"
            if po is not None:
                _register_metric("po", "Po (%)", "%", True, "Acuerdo bruto observado entre el modelo y el experto humano.", 1)
                run_vals["po"] = float(po)
                run_fmt["po"] = f"{float(po):.1f}%"
            if alpha is not None:
                _register_metric("alpha", "α (Krippendorff)", "", True, "Fiabilidad inter-anotador α de Krippendorff.", 4)
                run_vals["alpha"] = float(alpha)
                run_fmt["alpha"] = f"{float(alpha):.4f}"

            # Dynamically include every metric_card calculated by CalibrAI (including user-created metrics)
            cards = s.get("metric_cards") or []
            if isinstance(cards, list) and cards:
                for c in cards:
                    if not isinstance(c, dict):
                        continue
                    cid = str(c.get("id") or "").strip()
                    val = c.get("value")
                    if not cid or not isinstance(val, (int, float)):
                        continue
                    label = str(c.get("label") or cid)
                    unit = str(c.get("unit") or "")
                    hib = bool(c.get("higher_is_better", True))
                    desc = str(c.get("description") or "")
                    _register_metric(cid, label, unit, hib, desc, 2)
                    run_vals[cid] = float(val)
                    run_fmt[cid] = str(c.get("formatted") or f"{float(val):.2f}{unit}")
            else:
                # Legacy fallback when metric_cards is absent
                for cid, label, unit, hib, val, digits in [
                    ("verbatim", "Fidelidad Verbatim", "%", True, s.get("verbatim_faithfulness_rate"), 1),
                    ("consistency", "Consistencia Global", "%", True, s.get("internal_consistency_score"), 1),
                    ("json_validity", "Cumplimiento Esquema", "%", True, s.get("json_validity_rate"), 1),
                    ("latency", "Latencia Media", "ms", False, s.get("mean_latency_ms"), 0),
                ]:
                    if isinstance(val, (int, float)):
                        _register_metric(cid, label, unit, hib, "", digits)
                        run_vals[cid] = float(val)
                        run_fmt[cid] = f"{float(val):.{digits}f}{unit}"

            runs_map[e.id] = run_vals
            formatted_map[e.id] = run_fmt
            if k is not None and (best_kappa_val is None or k > best_kappa_val):
                best_kappa_val = k
                best_kappa_exp_id = e.id

        matrix.append({
            "model_id": mid,
            "runs": runs_map,
            "formatted": formatted_map,
            "best_kappa_exp_id": best_kappa_exp_id,
        })

        sa = sum_a.get(mid) or {}
        sb = sum_b.get(mid) or {}
        ka, poa, alphaa = _best_human_kappa(exp_a, mid)
        kb, pob, alphab = _best_human_kappa(exp_b, mid)
        la = sa.get("mean_latency_ms")
        lb = sb.get("mean_latency_ms")
        va = sa.get("verbatim_faithfulness_rate")
        vb = sb.get("verbatim_faithfulness_rate")
        ja = sa.get("json_validity_rate")
        jb = sb.get("json_validity_rate")
        ca = sa.get("internal_consistency_score")
        cb = sb.get("internal_consistency_score")

        rows.append({
            "model_id": mid,
            "in_both": (mid in sum_a) and (mid in sum_b),
            "kappa_a": ka,
            "kappa_b": kb,
            "delta_kappa": _delta(ka, kb, 4),
            "po_a": poa,
            "po_b": pob,
            "delta_po": _delta(poa, pob, 2),
            "alpha_a": alphaa,
            "alpha_b": alphab,
            "latency_a": la,
            "latency_b": lb,
            "delta_latency_ms": _delta(la, lb, 1),
            "verbatim_a": va,
            "verbatim_b": vb,
            "delta_verbatim": _delta(va, vb, 2),
            "json_validity_a": ja,
            "json_validity_b": jb,
            "delta_json_validity": _delta(ja, jb, 2),
            "consistency_a": ca,
            "consistency_b": cb,
            "delta_consistency": _delta(ca, cb, 2),
        })

    # Build Pillars (I-IV) summary per (experiment, model) and global cross-experiment concordance matrix
    from backend.app.metrics.engine import (
        calculate_cohens_kappa,
        calculate_cohens_kappa_bootstrap_ci,
        calculate_symmetry_test,
    )

    def _card_val(summary: Dict[str, Any], cid: str) -> Optional[float]:
        for c in (summary.get("metric_cards") or []):
            if isinstance(c, dict) and str(c.get("id") or "") == cid:
                v = c.get("value")
                if isinstance(v, (int, float)):
                    return float(v)
        return None

    def _row_signature(r: Dict[str, Any]) -> str:
        parsed = r.get("parsed_json") or {}
        if not isinstance(parsed, dict):
            return ""
        # Use sentiment/label fields if present; else canonical sorted JSON
        if "label" in parsed:
            return str(parsed.get("label") or "").strip().lower()
        sent_parts = []
        for k in sorted(parsed.keys()):
            v = parsed[k]
            if isinstance(v, dict) and "sentiment" in v:
                sent_parts.append(f"{k}:{str(v.get('sentiment') or '').strip().lower()}")
        if sent_parts:
            return "|".join(sent_parts)
        return json.dumps(parsed, sort_keys=True, ensure_ascii=False, separators=(",", ":"))

    def _extract_sig_map(rows_list: List[Dict[str, Any]], id_col: Optional[str]) -> Dict[str, str]:
        out: Dict[str, str] = {}
        for r in rows_list:
            ctx = r.get("row_context") or {}
            sid = None
            if id_col and isinstance(ctx, dict) and ctx.get(id_col) is not None:
                sid = str(ctx.get(id_col))
            elif r.get("sample_id") is not None:
                sid = str(r.get("sample_id"))
            else:
                sid = str(r.get("sample_index"))
            out[sid] = _row_signature(r)
        return out

    pillars_comparison: List[Dict[str, Any]] = []
    participants: List[Dict[str, Any]] = []
    sig_maps_by_key: Dict[str, Dict[str, str]] = {}
    human_added = False

    for exp_idx, e in enumerate(exps, start=1):
        e_sums = e.summaries or {}
        e_raw = e.raw_results or {}
        # Find human baseline agreement (if multiple human raters exist) for HBR
        human_pairs = [
            p for p in (e.pairwise_matrix or [])
            if p.get("model_a", "").startswith("human_expert") and p.get("model_b", "").startswith("human_expert")
        ]
        human_k = max((p.get("cohens_kappa", 0.0) for p in human_pairs), default=None)

        # Include first available human baseline once in the global concordance matrix
        if not human_added:
            for hk, hrows in e_raw.items():
                if hk.startswith("human_expert") and isinstance(hrows, list) and hrows:
                    pkey = f"human::{hk}"
                    participants.append({
                        "key": pkey,
                        "label": (e_sums.get(hk) or {}).get("model_name") or hk,
                        "is_human": True,
                    })
                    sig_maps_by_key[pkey] = _extract_sig_map(hrows, e.id_column)
                    human_added = True
                    break

        for mid in sorted(k for k in e_sums.keys() if not k.startswith("human_expert")):
            s = e_sums.get(mid) or {}
            k, po, alpha = _best_human_kappa(e, mid)
            short_mid = mid.split("/")[-1] if "/" in mid else mid
            display_label = f"{short_mid} (#{exp_idx})"
            hbr = round(float(k) / float(human_k), 3) if (k is not None and human_k and human_k > 0) else None
            # Best ICC from pairwise matrix vs human
            vs_human_pairs = [
                p for p in (e.pairwise_matrix or [])
                if p.get("is_vs_human") and mid in (p.get("model_a"), p.get("model_b"))
            ]
            best_pair = max(vs_human_pairs, key=lambda p: p.get("cohens_kappa", -1.0), default=None)
            icc_val = (best_pair or {}).get("polarity_icc") if best_pair else None

            pillars_comparison.append({
                "key": f"{e.id}::{mid}",
                "exp_id": e.id,
                "exp_index": exp_idx,
                "exp_name": e.name,
                "model_id": mid,
                "display_label": display_label,
                "pillar_1_verbatim": _card_val(s, "verbatim") if _card_val(s, "verbatim") is not None else s.get("verbatim_faithfulness_rate"),
                "pillar_1_consistency": _card_val(s, "rule_consistency") if _card_val(s, "rule_consistency") is not None else s.get("rule_consistency_rate"),
                "pillar_1_disjointness": _card_val(s, "disjointness"),
                "pillar_2_kappa": k,
                "pillar_2_alpha": alpha,
                "pillar_2_po": po,
                "pillar_2_hbr": hbr,
                "pillar_3_icc": icc_val,
                "pillar_4_spearman": _card_val(s, "rating_congruence"),
            })

            mrows = e_raw.get(mid)
            if isinstance(mrows, list) and mrows:
                pkey = f"{e.id}::{mid}"
                participants.append({
                    "key": pkey,
                    "label": display_label,
                    "is_human": False,
                })
                sig_maps_by_key[pkey] = _extract_sig_map(mrows, e.id_column)

    global_cells: List[Dict[str, Any]] = []
    for i in range(len(participants)):
        for j in range(i + 1, len(participants)):
            pa = participants[i]
            pb = participants[j]
            ma = sig_maps_by_key.get(pa["key"], {})
            mb = sig_maps_by_key.get(pb["key"], {})
            common = sorted(set(ma.keys()) & set(mb.keys()))
            if not common:
                continue
            la = [ma[s] for s in common]
            lb = [mb[s] for s in common]
            cats = sorted(set(la) | set(lb))
            k_val = calculate_cohens_kappa(la, lb, cats)
            ci_lo, ci_hi = calculate_cohens_kappa_bootstrap_ci(la, lb, cats, n_bootstrap=200, seed=42)
            sym_name, sym_p = calculate_symmetry_test(la, lb)
            po_val = round(sum(1 for a, b in zip(la, lb) if a == b) / len(common) * 100.0, 1)
            global_cells.append({
                "a_key": pa["key"],
                "b_key": pb["key"],
                "kappa": round(float(k_val), 4),
                "ci_low": ci_lo,
                "ci_high": ci_hi,
                "po": po_val,
                "symmetry_test": sym_name,
                "symmetry_p": sym_p,
                "n_common": len(common),
            })

    return {
        "experiments": [
            {
                "id": e.id,
                "name": e.name,
                "dataset_id": e.dataset_id,
                "sample_size": e.sample_size,
                "version_number": e.version_number,
            }
            for e in exps
        ],
        "available_metrics": list(metrics_catalog.values()),
        "matrix": matrix,
        "pillars_comparison": pillars_comparison,
        "global_matrix": {
            "participants": participants,
            "cells": global_cells,
        },
        "experiment_a": {"id": exp_a.id, "name": exp_a.name, "dataset_id": exp_a.dataset_id, "sample_size": exp_a.sample_size},
        "experiment_b": {"id": exp_b.id, "name": exp_b.name, "dataset_id": exp_b.dataset_id, "sample_size": exp_b.sample_size},
        "models": rows,
    }


@router.post("/self-consistency")
def compute_self_consistency(
    req: SelfConsistencyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Measures intra-model stability across k >= 2 repeated runs (experiments) of the same model."""
    from backend.app.metrics.engine import calculate_cohens_kappa

    if len(req.experiment_ids) < 2:
        raise HTTPException(status_code=400, detail="Selecciona al menos 2 ejecuciones (experimentos) del mismo modelo.")

    exps = [_get_accessible_experiment(eid, current_user, db, require_edit=False)[0] for eid in req.experiment_ids]

    def _extract_label_map(rows: List[Dict[str, Any]], label_field: Optional[str]) -> Dict[str, str]:
        out: Dict[str, str] = {}
        for idx, r in enumerate(rows):
            sid = str(_resolve_sample_id(r, idx, None)[1])
            parsed = r.get("parsed_json")
            if not isinstance(parsed, dict):
                out[sid] = ""
                continue
            if label_field:
                cur: Any = parsed
                for part in label_field.split("."):
                    cur = cur.get(part) if isinstance(cur, dict) else None
                out[sid] = json.dumps(cur, sort_keys=True, ensure_ascii=False) if isinstance(cur, (dict, list)) else str(cur or "").strip().lower()
            else:
                out[sid] = json.dumps(parsed, sort_keys=True, ensure_ascii=False)
        return out

    run_maps = []
    for e in exps:
        rows = (e.raw_results or {}).get(req.model_id)
        if not isinstance(rows, list) or not rows:
            raise HTTPException(status_code=400, detail=f"El modelo '{req.model_id}' no tiene resultados en '{e.name or e.id}'.")
        run_maps.append(_extract_label_map(rows, req.label_field))

    common_ids = sorted(set.intersection(*(set(m.keys()) for m in run_maps)))
    if not common_ids:
        raise HTTPException(status_code=400, detail="No hay muestras comunes entre las ejecuciones seleccionadas.")

    exact_matches = 0
    unstable_ids: List[str] = []
    for sid in common_ids:
        vals = [m[sid] for m in run_maps]
        if len(set(vals)) == 1:
            exact_matches += 1
        else:
            unstable_ids.append(sid)

    pairwise_kappas: List[float] = []
    for i in range(len(run_maps)):
        for j in range(i + 1, len(run_maps)):
            la = [run_maps[i][sid] for sid in common_ids]
            lb = [run_maps[j][sid] for sid in common_ids]
            cats = sorted(set(la) | set(lb))
            pairwise_kappas.append(calculate_cohens_kappa(la, lb, cats))

    return {
        "model_id": req.model_id,
        "runs_count": len(run_maps),
        "samples_compared": len(common_ids),
        "exact_agreement_rate": round(exact_matches / len(common_ids) * 100.0, 2),
        "mean_pairwise_kappa": round(sum(pairwise_kappas) / len(pairwise_kappas), 4) if pairwise_kappas else 1.0,
        "unstable_count": len(unstable_ids),
        "sample_unstable_ids": unstable_ids[:20],
    }


class CreateVersionRequest(BaseModel):
    name: Optional[str] = None


class ReorderVersionRequest(BaseModel):
    direction: Optional[str] = None  # "up" | "down"
    target_position: Optional[int] = None  # 1-indexed


@router.post("/{experiment_id}/create-version", response_model=ExperimentResponse)
def create_experiment_version(
    experiment_id: str,
    req: Optional[CreateVersionRequest] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Creates a new draft subexperiment/version inside the same experiment family."""
    source, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=False)
    root_id, members = _get_family_members(source, db)
    next_version = len(members) + 1
    new_name = (req.name.strip() if (req and req.name and req.name.strip()) else source.name)

    new_exp = Experiment(
        id=f"exp_{uuid.uuid4().hex[:8]}",
        user_id=current_user.id,
        parent_experiment_id=root_id,
        version_number=next_version,
        name=new_name,
        description=source.description or "",
        dataset_id=source.dataset_id,
        dataset_name=source.dataset_name or "",
        input_columns=list(source.input_columns or []),
        context_columns=list(source.context_columns or []),
        id_column=source.id_column,
        model_ids=list(source.model_ids or []),
        ground_truth_dataset_id=source.ground_truth_dataset_id,
        ground_truth_dataset_ids=list(source.ground_truth_dataset_ids or []),
        ground_truth_name=source.ground_truth_name or "Experto Humano",
        template=source.template,
        system_prompt=source.system_prompt or "",
        task_type=source.task_type or "generic",
        eval_spec=_clean_eval_spec_for_clone(source.eval_spec),
        sample_size=source.sample_size,
        execution_mode=source.execution_mode or "sequential",
        model_temperatures=dict(source.model_temperatures or {}),
        model_repeat_penalties=dict(source.model_repeat_penalties or {}),
        model_thinking=dict(source.model_thinking or {}),
        status="draft",
        total_samples=source.sample_size,
    )
    db.add(new_exp)
    db.commit()
    db.refresh(new_exp)
    return new_exp


@router.post("/{experiment_id}/reorder-version")
def reorder_experiment_version(
    experiment_id: str,
    req: ReorderVersionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Moves a version/subexperiment to another position inside its family and reindexes 1..N."""
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    root_id, members = _get_family_members(exp, db)
    if len(members) <= 1:
        return {"family_id": root_id, "order": [{"id": m.id, "version_number": m.version_number} for m in members]}

    cur_idx = next((i for i, m in enumerate(members) if m.id == exp.id), -1)
    if cur_idx < 0:
        raise HTTPException(status_code=404, detail="Experimento no encontrado en su familia.")

    if req.target_position is not None:
        new_idx = max(0, min(len(members) - 1, int(req.target_position) - 1))
    elif req.direction == "up":
        new_idx = max(0, cur_idx - 1)
    elif req.direction == "down":
        new_idx = min(len(members) - 1, cur_idx + 1)
    else:
        raise HTTPException(status_code=400, detail="Debes indicar direction ('up'|'down') o target_position.")

    if new_idx != cur_idx:
        item = members.pop(cur_idx)
        members.insert(new_idx, item)
        _reindex_family(members, promote_root=False)
        db.commit()

    return {
        "family_id": root_id,
        "order": [{"id": m.id, "version_number": m.version_number} for m in members],
    }


class AttachExperimentRequest(BaseModel):
    parent_experiment_id: str


@router.post("/{experiment_id}/detach")
def detach_experiment(
    experiment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Detaches a subexperiment from its parent family and promotes it to a standalone experiment."""
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    _, members = _get_family_members(exp, db)
    if len(members) <= 1:
        raise HTTPException(
            status_code=400,
            detail="Este experimento ya es individual y no pertenece a un grupo de subexperimentos.",
        )

    was_root = exp.parent_experiment_id is None
    remaining = [m for m in members if m.id != exp.id]
    exp.parent_experiment_id = None
    exp.version_number = 1
    _reindex_family(remaining, promote_root=was_root)
    db.commit()
    db.refresh(exp)
    return {
        "id": exp.id,
        "parent_experiment_id": exp.parent_experiment_id,
        "version_number": exp.version_number,
        "message": "Subexperimento convertido en experimento individual.",
    }


@router.post("/{experiment_id}/attach")
def attach_experiment(
    experiment_id: str,
    req: AttachExperimentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Attaches a standalone experiment as the last subexperiment of another experiment on the same dataset."""
    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    _, own_members = _get_family_members(exp, db)
    if len(own_members) > 1:
        raise HTTPException(
            status_code=400,
            detail="Un experimento que ya tiene subexperimentos no puede convertirse en subexperimento.",
        )
    if exp.parent_experiment_id is not None:
        raise HTTPException(
            status_code=400,
            detail="Este experimento ya es un subexperimento. Desvincúlalo primero.",
        )

    target, _ = _get_accessible_experiment(req.parent_experiment_id, current_user, db, require_edit=True)
    target_root_id, target_members = _get_family_members(target, db)
    if target_root_id == exp.id:
        raise HTTPException(status_code=400, detail="No puedes vincular un experimento consigo mismo.")
    if exp.dataset_id != target.dataset_id:
        raise HTTPException(
            status_code=400,
            detail="Solo puedes convertir en subexperimento un experimento que use el mismo dataset que el experimento padre.",
        )

    exp.parent_experiment_id = target_root_id
    exp.version_number = len(target_members) + 1
    db.commit()
    db.refresh(exp)
    return {
        "id": exp.id,
        "parent_experiment_id": exp.parent_experiment_id,
        "version_number": exp.version_number,
        "family_id": target_root_id,
        "message": "Experimento añadido como subexperimento.",
    }


@router.get("/cache/stats")
def inference_cache_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Returns persistent LLM inference cache statistics."""
    from backend.app.core.inference_cache import get_cache_stats
    return get_cache_stats(db)


@router.delete("/cache")
def inference_cache_clear(
    model_id: Optional[str] = Query(None, description="Limpiar solo la caché de un modelo"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Clears persistent LLM inference cache entries."""
    from backend.app.core.inference_cache import clear_cache
    deleted = clear_cache(db, model_id=model_id)
    return {"deleted": deleted, "model_id": model_id}


class ReconfigureModelRequest(BaseModel):
    model_id: str
    temperature: Optional[float] = None
    repeat_penalty: Optional[float] = None
    seed: Optional[int] = None
    top_k: Optional[int] = None
    top_p: Optional[float] = None
    num_predict: Optional[int] = None
    stop: Optional[List[str]] = None


@router.post("/{experiment_id}/models/reconfigure-and-rerun", response_model=ExperimentResponse)
async def reconfigure_and_rerun_model(
    experiment_id: str,
    req: ReconfigureModelRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Updates an Ollama model's sampling parameters and re-queues only that model for re-execution."""
    from sqlalchemy.orm.attributes import flag_modified

    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if exp.status == "running":
        raise HTTPException(status_code=400, detail="Pausa el experimento antes de reconfigurar y reejecutar un modelo.")
    model_ids = list(exp.model_ids or [])
    if req.model_id not in model_ids:
        model_ids.append(req.model_id)
        exp.model_ids = model_ids
        flag_modified(exp, "model_ids")

    temps = dict(exp.model_temperatures or {})
    if req.temperature is not None:
        temps[req.model_id] = float(req.temperature)
    exp.model_temperatures = temps

    repeats = dict(exp.model_repeat_penalties or {})
    if req.repeat_penalty is not None:
        repeats[req.model_id] = float(req.repeat_penalty)
    exp.model_repeat_penalties = repeats

    eval_spec = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
    per_model_all = dict(eval_spec.get("ollama_model_options") or {})
    cur_opts = dict(per_model_all.get(req.model_id) or {})
    if req.seed is not None:
        cur_opts["seed"] = int(req.seed)
    else:
        cur_opts.pop("seed", None)
    if req.top_k is not None:
        cur_opts["top_k"] = int(req.top_k)
    else:
        cur_opts.pop("top_k", None)
    if req.top_p is not None:
        cur_opts["top_p"] = float(req.top_p)
    else:
        cur_opts.pop("top_p", None)
    if req.num_predict is not None:
        cur_opts["num_predict"] = int(req.num_predict)
    else:
        cur_opts.pop("num_predict", None)
    if req.stop is not None and len(req.stop) > 0:
        cur_opts["stop"] = [str(s) for s in req.stop if str(s).strip()]
    else:
        cur_opts.pop("stop", None)
    per_model_all[req.model_id] = cur_opts
    eval_spec["ollama_model_options"] = per_model_all
    eval_spec["omitted_models"] = [m for m in (eval_spec.get("omitted_models") or []) if m != req.model_id]
    eval_spec["permanent_failed_models"] = [m for m in (eval_spec.get("permanent_failed_models") or []) if m != req.model_id]
    exp.eval_spec = eval_spec

    raw_results = dict(exp.raw_results or {})
    raw_results[req.model_id] = []
    exp.raw_results = raw_results

    summaries = dict(exp.summaries or {})
    summaries.pop(req.model_id, None)
    exp.summaries = summaries

    exp.current_model_index = model_ids.index(req.model_id)
    exp.current_sample_index = 0
    exp.status = "queued"
    exp.error_message = None
    exp.completed_at = None

    flag_modified(exp, "model_temperatures")
    flag_modified(exp, "model_repeat_penalties")
    flag_modified(exp, "eval_spec")
    flag_modified(exp, "raw_results")
    flag_modified(exp, "summaries")
    db.commit()
    db.refresh(exp)

    await experiment_queue.enqueue_or_start(exp.id)
    db.refresh(exp)
    return exp


# ─────────────────────────────────────────────────────────────────────────────
# 2.A Pre-launch Time / Quota Estimator (Local Ollama vs Cloud Providers)
# ─────────────────────────────────────────────────────────────────────────────

class EstimateRequest(BaseModel):
    model_ids: List[str]
    sample_size: int = 10
    dataset_id: Optional[str] = None


def _heuristic_latency_ms(model_id: str) -> float:
    low = model_id.lower()
    if any(k in low for k in ("70b", "72b", "65b")):
        return 5500.0
    if any(k in low for k in ("32b", "31b", "30b", "27b", "26b", "24b")):
        return 2600.0
    if any(k in low for k in ("20b", "14b", "12b", "13b")):
        return 1400.0
    if any(k in low for k in ("8b", "7b", "9b", "3b", "4b")):
        return 750.0
    return 1200.0


def _is_cloud_model(model_id: str) -> bool:
    low = model_id.lower()
    return (
        low.startswith(("gemini/", "openai/", "anthropic/", "groq/", "mistral/", "deepseek/"))
        or ":cloud" in low
        or "gpt-" in low
        or "claude-" in low
        or "gemini-" in low
    )


@router.post("/estimate")
async def estimate_experiment_runtime(
    req: EstimateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Estimates runtime range for local Ollama models and API call/quota status for cloud models."""
    from backend.app.db.models import InferenceCache

    n_samples = max(1, int(req.sample_size or 1))
    # Gather historical average latencies from completed experiments owned by user
    hist_latencies: dict[str, list[float]] = {}
    past_exps = (
        db.query(Experiment)
        .filter(Experiment.user_id == current_user.id, Experiment.summaries.isnot(None))
        .order_by(Experiment.completed_at.desc())
        .limit(40)
        .all()
    )
    for pe in past_exps:
        if not isinstance(pe.summaries, dict):
            continue
        for mid, s in pe.summaries.items():
            if isinstance(s, dict) and s.get("mean_latency_ms") and not s.get("is_human_baseline"):
                lat = float(s["mean_latency_ms"])
                if lat > 0:
                    hist_latencies.setdefault(mid, []).append(lat)

    local_models = []
    cloud_models = []
    total_local_low_s = 0.0
    total_local_high_s = 0.0

    for mid in req.model_ids:
        cache_count = (
            db.query(InferenceCache)
            .filter(InferenceCache.model_id == mid)
            .count()
        )
        if _is_cloud_model(mid):
            cloud_models.append({
                "model_id": mid,
                "net_calls": n_samples,
                "cache_entries": cache_count,
                "quota_note": "Sujeto a límites del proveedor (RPM/RPD)",
                "daily_free_tier_warning": n_samples > 50,
            })
        else:
            samples_lat = hist_latencies.get(mid, [])
            if samples_lat:
                avg_ms = sum(samples_lat) / len(samples_lat)
                source = "historical"
            else:
                avg_ms = _heuristic_latency_ms(mid)
                source = "heuristic"
            est_s = (n_samples * avg_ms) / 1000.0
            low_s = round(est_s * 0.85, 1)
            high_s = round(est_s * 1.25, 1)
            total_local_low_s += low_s
            total_local_high_s += high_s
            local_models.append({
                "model_id": mid,
                "mean_latency_ms": round(avg_ms, 0),
                "source": source,
                "cache_entries": cache_count,
                "est_seconds_low": low_s,
                "est_seconds_high": high_s,
            })

    return {
        "sample_size": n_samples,
        "local_models": local_models,
        "cloud_models": cloud_models,
        "total_local_seconds_low": round(total_local_low_s, 1),
        "total_local_seconds_high": round(total_local_high_s, 1),
    }


# ─────────────────────────────────────────────────────────────────────────────
# 2.C In-Situ Human Adjudication (Overwrite current GT or create new version)
# ─────────────────────────────────────────────────────────────────────────────

class AdjudicationDecision(BaseModel):
    sample_id: str
    dimension: str
    value: Any
    note: Optional[str] = None


class AdjudicateRequest(BaseModel):
    mode: str  # "overwrite" | "new"
    new_ground_truth_name: Optional[str] = None
    ground_truth_dataset_id: Optional[str] = None
    decisions: List[AdjudicationDecision]


@router.post("/{experiment_id}/adjudicate")
async def adjudicate_experiment_discrepancies(
    experiment_id: str,
    req: AdjudicateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Applies human adjudication decisions by overwriting the current GT or creating a new versioned GT."""
    import json as _json
    import uuid as _uuid
    from pathlib import Path as _Path
    from sqlalchemy.orm.attributes import flag_modified
    from backend.app.db.models import DatasetRecord

    exp, _ = _get_accessible_experiment(experiment_id, current_user, db, require_edit=True)
    if req.mode not in ("overwrite", "new"):
        raise HTTPException(status_code=400, detail="El modo debe ser 'overwrite' o 'new'.")
    if not req.decisions:
        raise HTTPException(status_code=400, detail="Debes incluir al menos una decisión de adjudicación.")
    if req.mode == "new" and not (req.new_ground_truth_name or "").strip():
        raise HTTPException(status_code=400, detail="Debes indicar un nombre para el nuevo Ground Truth.")

    target_gt_id = req.ground_truth_dataset_id or exp.ground_truth_dataset_id
    target_gt_name = exp.ground_truth_name or "Ground Truth"
    uploads_dir = _Path("/app/uploads")

    # Helper to locate an existing GT JSON file
    gt_file: Optional[_Path] = None
    if target_gt_id and uploads_dir.exists():
        for cand in uploads_dir.glob(f"{target_gt_id}*.json"):
            gt_file = cand
            break

    now_iso = datetime.now(timezone.utc).isoformat()
    audit_entries = [
        {
            "sample_id": d.sample_id,
            "dimension": d.dimension,
            "value": d.value,
            "note": d.note,
            "adjudicated_by": current_user.username,
            "adjudicated_at": now_iso,
        }
        for d in req.decisions
    ]

    result_gt_id = target_gt_id
    result_gt_name = target_gt_name

    if req.mode == "new":
        new_id = f"ds_adj_{_uuid.uuid4().hex[:8]}"
        new_name = req.new_ground_truth_name.strip()
        rows_data = []
        if gt_file and gt_file.exists():
            try:
                loaded = _json.loads(gt_file.read_text(encoding="utf-8"))
                rows_data = loaded if isinstance(loaded, list) else loaded.get("rows", [])
            except Exception:
                rows_data = []

        # Apply decisions onto copied rows
        by_id = {str(r.get(exp.id_column or "id") or r.get("sample_id") or r.get("id")): r for r in rows_data if isinstance(r, dict)}
        for d in req.decisions:
            sid = str(d.sample_id)
            if sid in by_id:
                by_id[sid][d.dimension] = d.value
            else:
                new_row = {exp.id_column or "sample_id": sid, d.dimension: d.value}
                rows_data.append(new_row)
                by_id[sid] = new_row

        if uploads_dir.exists():
            out_path = uploads_dir / f"{new_id}__{new_name.replace(' ', '_')}.json"
            out_path.write_text(_json.dumps(rows_data, ensure_ascii=False, indent=2), encoding="utf-8")

        db.add(DatasetRecord(
            dataset_id=new_id,
            owner_user_id=current_user.id,
            display_name=new_name,
            is_ground_truth=True,
            file_hash=f"adj_{_uuid.uuid4().hex[:12]}",
        ))
        result_gt_id = new_id
        result_gt_name = new_name
        gt_ids = list(exp.ground_truth_dataset_ids or [])
        if new_id not in gt_ids:
            gt_ids.append(new_id)
        exp.ground_truth_dataset_ids = gt_ids
        exp.ground_truth_dataset_id = new_id
        exp.ground_truth_name = new_name
        flag_modified(exp, "ground_truth_dataset_ids")
    else:
        # Overwrite existing GT JSON file in place if present
        if gt_file and gt_file.exists():
            try:
                loaded = _json.loads(gt_file.read_text(encoding="utf-8"))
                rows_data = loaded if isinstance(loaded, list) else loaded.get("rows", [])
                by_id = {str(r.get(exp.id_column or "id") or r.get("sample_id") or r.get("id")): r for r in rows_data if isinstance(r, dict)}
                for d in req.decisions:
                    sid = str(d.sample_id)
                    if sid in by_id:
                        by_id[sid][d.dimension] = d.value
                    else:
                        new_row = {exp.id_column or "sample_id": sid, d.dimension: d.value}
                        rows_data.append(new_row)
                        by_id[sid] = new_row
                gt_file.write_text(_json.dumps(rows_data, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception as exc:
                raise HTTPException(status_code=500, detail=f"No se pudo sobreescribir el Ground Truth: {exc}")

    # Record immutable adjudication history inside eval_spec
    eval_spec = dict(exp.eval_spec or {}) if isinstance(exp.eval_spec, dict) else {}
    existing_log = list(eval_spec.get("_adjudications") or [])
    existing_log.extend(audit_entries)
    eval_spec["_adjudications"] = existing_log
    exp.eval_spec = eval_spec
    flag_modified(exp, "eval_spec")
    db.commit()

    return {
        "mode": req.mode,
        "ground_truth_dataset_id": result_gt_id,
        "ground_truth_name": result_gt_name,
        "decisions_applied": len(req.decisions),
        "total_adjudications": len(existing_log),
        "message": (
            f"Se creó el nuevo Ground Truth '{result_gt_name}' con {len(req.decisions)} adjudicaciones."
            if req.mode == "new"
            else f"Se sobrescribió '{result_gt_name}' con {len(req.decisions)} adjudicaciones."
        ),
    }
