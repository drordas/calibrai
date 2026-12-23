import html
import logging
import smtplib
import ssl
import threading
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Optional

from backend.app.core.config import settings

logger = logging.getLogger(__name__)


def _is_smtp_configured() -> bool:
    return bool((settings.smtp_host or "").strip() and (settings.smtp_from_email or "").strip())


def _share_mode_label(share_mode: Optional[str]) -> str:
    mode = (share_mode or "view").strip().lower()
    if mode == "edit":
        return "Edición"
    if mode == "copy":
        return "Copia independiente"
    return "Solo lectura"


def _resource_type_label(resource_type: str) -> str:
    rt = (resource_type or "").strip().lower()
    mapping = {
        "dataset": "Dataset",
        "experiment": "Experimento",
        "template": "Plantilla de experimento",
        "prompt": "Plantilla de prompt",
        "connection_profile": "Perfil de conexión",
    }
    return mapping.get(rt, "Recurso")


def render_share_notification_email(
    recipient_name: str,
    sender_username: str,
    resource_type: str,
    resource_name: str,
    share_mode: Optional[str],
    action_url: str,
) -> tuple[str, str, str]:
    """
    Returns (subject, text_body, html_body) for a shared resource notification email.
    """
    type_label = _resource_type_label(resource_type)
    mode_label = _share_mode_label(share_mode)
    subject = f"CalibrAI: @{sender_username} quiere compartir un {type_label.lower()} contigo"

    safe_recipient = html.escape(recipient_name or "usuario")
    safe_sender = html.escape(sender_username)
    safe_type = html.escape(type_label)
    safe_resource = html.escape(resource_name)
    safe_mode = html.escape(mode_label)
    safe_url = html.escape(action_url, quote=True)

    text_body = (
        f"Hola {recipient_name or 'usuario'},\n\n"
        f"El usuario @{sender_username} quiere compartir contigo el siguiente recurso en CalibrAI:\n\n"
        f"  - Tipo: {type_label}\n"
        f"  - Nombre: {resource_name}\n"
        f"  - Permiso: {mode_label}\n\n"
        f"Para revisarlo y aceptar o rechazar la solicitud, abre el siguiente enlace:\n"
        f"{action_url}\n\n"
        f"— Equipo CalibrAI"
    )

    html_body = f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF7F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#2C221E;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#FAF7F2;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #E5DDD5;border-radius:6px;overflow:hidden;">
          <tr>
            <td style="background-color:#6D1A2B;padding:20px 28px;">
              <span style="font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:bold;color:#FFFFFF;letter-spacing:0.3px;">CalibrAI</span>
              <span style="float:right;font-family:monospace;font-size:11px;color:#F3DCE0;padding-top:5px;">RECURSO COMPARTIDO</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#2C221E;">
                Hola {safe_recipient},
              </h1>
              <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#574B45;">
                El usuario <strong style="color:#6D1A2B;">@{safe_sender}</strong> quiere compartir un recurso contigo en CalibrAI. Puedes revisarlo y decidir si aceptarlo o rechazarlo.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#FAF7F2;border:1px solid #E5DDD5;border-radius:4px;margin-bottom:24px;">
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #EAE2DA;">
                    <span style="font-family:monospace;font-size:11px;text-transform:uppercase;color:#8A7D76;">Tipo de recurso</span><br/>
                    <strong style="font-size:14px;color:#2C221E;">{safe_type}</strong>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #EAE2DA;">
                    <span style="font-family:monospace;font-size:11px;text-transform:uppercase;color:#8A7D76;">Nombre</span><br/>
                    <strong style="font-size:14px;color:#2C221E;">{safe_resource}</strong>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;">
                    <span style="font-family:monospace;font-size:11px;text-transform:uppercase;color:#8A7D76;">Permiso propuesto</span><br/>
                    <strong style="font-size:14px;color:#6D1A2B;">{safe_mode}</strong>
                  </td>
                </tr>
              </table>
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 auto 18px auto;">
                <tr>
                  <td align="center" style="border-radius:4px;background-color:#6D1A2B;">
                    <a href="{safe_url}" target="_blank" style="display:inline-block;padding:12px 26px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:4px;">
                      Ir al elemento compartido
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:12px 0 0 0;font-size:12px;color:#8A7D76;line-height:1.5;text-align:center;">
                Desde la aplicación podrás aceptar o rechazar esta solicitud en un solo clic.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px;background-color:#F5F0EA;border-top:1px solid #E5DDD5;font-size:11px;color:#8A7D76;text-align:center;">
              Has recibido este correo porque tienes activadas las notificaciones de elementos compartidos en tu Perfil de Usuario de CalibrAI.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, text_body, html_body


def render_experiment_completed_email(
    recipient_name: str,
    experiment_name: str,
    dataset_name: str,
    model_count: int,
    sample_size: int,
    action_url: str,
) -> tuple[str, str, str]:
    """
    Returns (subject, text_body, html_body) for a completed experiment notification email.
    """
    subject = f"CalibrAI: Experimento finalizado — {experiment_name}"

    safe_recipient = html.escape(recipient_name or "usuario")
    safe_exp = html.escape(experiment_name)
    safe_ds = html.escape(dataset_name or "Dataset")
    safe_url = html.escape(action_url, quote=True)

    text_body = (
        f"Hola {recipient_name or 'usuario'},\n\n"
        f"Tu experimento ha finalizado correctamente en CalibrAI:\n\n"
        f"  - Experimento: {experiment_name}\n"
        f"  - Dataset: {dataset_name or 'Dataset'}\n"
        f"  - Modelos evaluados: {model_count}\n"
        f"  - Muestras: {sample_size}\n\n"
        f"Consulta el leaderboard y las métricas completas aquí:\n"
        f"{action_url}\n\n"
        f"— Equipo CalibrAI"
    )

    html_body = f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF7F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#2C221E;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#FAF7F2;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #E5DDD5;border-radius:6px;overflow:hidden;">
          <tr>
            <td style="background-color:#6D1A2B;padding:20px 28px;">
              <span style="font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:bold;color:#FFFFFF;letter-spacing:0.3px;">CalibrAI</span>
              <span style="float:right;font-family:monospace;font-size:11px;color:#F3DCE0;padding-top:5px;">EXPERIMENTO FINALIZADO</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#2C221E;">
                Hola {safe_recipient},
              </h1>
              <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#574B45;">
                Tu experimento <strong style="color:#6D1A2B;">{safe_exp}</strong> ha finalizado correctamente y los resultados ya están listos para revisar.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#FAF7F2;border:1px solid #E5DDD5;border-radius:4px;margin-bottom:24px;">
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #EAE2DA;">
                    <span style="font-family:monospace;font-size:11px;text-transform:uppercase;color:#8A7D76;">Experimento</span><br/>
                    <strong style="font-size:14px;color:#2C221E;">{safe_exp}</strong>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #EAE2DA;">
                    <span style="font-family:monospace;font-size:11px;text-transform:uppercase;color:#8A7D76;">Dataset</span><br/>
                    <strong style="font-size:14px;color:#2C221E;">{safe_ds}</strong>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;">
                    <span style="font-family:monospace;font-size:11px;text-transform:uppercase;color:#8A7D76;">Resumen de ejecución</span><br/>
                    <strong style="font-size:14px;color:#2C221E;">{model_count} modelo{"" if model_count == 1 else "s"} &middot; {sample_size} muestra{"" if sample_size == 1 else "s"}</strong>
                  </td>
                </tr>
              </table>
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 auto 18px auto;">
                <tr>
                  <td align="center" style="border-radius:4px;background-color:#6D1A2B;">
                    <a href="{safe_url}" target="_blank" style="display:inline-block;padding:12px 26px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:4px;">
                      Ver resultados del experimento
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px;background-color:#F5F0EA;border-top:1px solid #E5DDD5;font-size:11px;color:#8A7D76;text-align:center;">
              Has recibido este correo porque tienes activadas las notificaciones de experimentos finalizados en tu Perfil de Usuario de CalibrAI.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, text_body, html_body


def _send_email_sync(to_email: str, subject: str, text_body: str, html_body: str) -> None:
    if not _is_smtp_configured():
        logger.debug("[EmailService] SMTP not configured; skipping email to %s", to_email)
        return
    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"{settings.smtp_from_name} <{settings.smtp_from_email}>" if settings.smtp_from_name else settings.smtp_from_email
        msg["To"] = to_email

        msg.attach(MIMEText(text_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))

        if settings.smtp_use_ssl:
            context = ssl.create_default_context()
            with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=context, timeout=15) as server:
                if settings.smtp_user and settings.smtp_password:
                    server.login(settings.smtp_user, settings.smtp_password)
                server.sendmail(settings.smtp_from_email, [to_email], msg.as_string())
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as server:
                server.ehlo()
                if settings.smtp_use_tls:
                    context = ssl.create_default_context()
                    server.starttls(context=context)
                    server.ehlo()
                if settings.smtp_user and settings.smtp_password:
                    server.login(settings.smtp_user, settings.smtp_password)
                server.sendmail(settings.smtp_from_email, [to_email], msg.as_string())
        logger.info("[EmailService] Sent email '%s' to %s", subject, to_email)
    except Exception as exc:
        logger.warning("[EmailService] Failed to send email to %s: %s", to_email, exc)


def _send_email_async(to_email: str, subject: str, text_body: str, html_body: str) -> None:
    if not _is_smtp_configured() or not to_email:
        return
    t = threading.Thread(
        target=_send_email_sync,
        args=(to_email, subject, text_body, html_body),
        daemon=True,
    )
    t.start()


def notify_share_by_email(
    target_user,
    sender_username: str,
    resource_type: str,
    resource_name: str,
    share_mode: Optional[str] = "view",
    resource_id: Optional[str] = None,
) -> None:
    if not target_user or not getattr(target_user, "email", None):
        return
    if not getattr(target_user, "email_notifications_enabled", False):
        return
    if not getattr(target_user, "email_notify_shares", True):
        return

    base_url = (settings.app_public_url or "http://localhost:5174").rstrip("/")
    query = f"?shared_type={resource_type}"
    if resource_id:
        query += f"&shared_id={resource_id}"
    action_url = f"{base_url}/{query}"

    recipient_name = getattr(target_user, "full_name", None) or getattr(target_user, "username", "")
    subject, text_body, html_body = render_share_notification_email(
        recipient_name=recipient_name,
        sender_username=sender_username,
        resource_type=resource_type,
        resource_name=resource_name,
        share_mode=share_mode,
        action_url=action_url,
    )
    _send_email_async(target_user.email, subject, text_body, html_body)


def notify_experiment_completed_by_email(
    owner_user,
    experiment_id: str,
    experiment_name: str,
    dataset_name: str,
    model_count: int,
    sample_size: int,
) -> None:
    if not owner_user or not getattr(owner_user, "email", None):
        return
    if not getattr(owner_user, "email_notifications_enabled", False):
        return
    if not getattr(owner_user, "email_notify_experiments", True):
        return

    base_url = (settings.app_public_url or "http://localhost:5174").rstrip("/")
    action_url = f"{base_url}/?experiment_id={experiment_id}"

    recipient_name = getattr(owner_user, "full_name", None) or getattr(owner_user, "username", "")
    subject, text_body, html_body = render_experiment_completed_email(
        recipient_name=recipient_name,
        experiment_name=experiment_name,
        dataset_name=dataset_name,
        model_count=model_count,
        sample_size=sample_size,
        action_url=action_url,
    )
    _send_email_async(owner_user.email, subject, text_body, html_body)
