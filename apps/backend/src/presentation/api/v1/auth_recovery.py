import logging
import time

from fastapi import APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from supabase_auth.errors import AuthApiError, AuthError, AuthRetryableError, AuthWeakPasswordError

from src.application.dto.auth_dto import ForgotPasswordDTO, MessageResponseDTO, ResetPasswordDTO
from src.application.exceptions import ApplicationError, UnauthorizedError
from src.config.settings import settings
from src.infrastructure.auth.jwt_utils import unverified_claims
from src.infrastructure.auth.supabase_client import get_supabase_admin_client, get_supabase_client
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    password_reset_email_rate_limiter,
    password_reset_rate_limiter,
)
from src.presentation.api.v1.auth import _client_ip
from src.presentation.rate_limiting import enforce, private_key

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

# El access token de recuperacion nace cuando el usuario hace clic en el enlace
# del correo. Una sesion mas vieja que esto no es "venir del enlace": es un
# token de login normal, y no debe poder cambiar la contrasena por esta via.
_RESET_TOKEN_MAX_AGE_SECONDS = 15 * 60

_RATE_LIMITED_DETAIL = "Demasiados intentos. Intenta de nuevo en {wait}."
_INVALID_LINK_DETAIL = "El enlace expiró o no es válido. Solicita uno nuevo."
_UNAVAILABLE_DETAIL = "Servicio de autenticación no disponible. Intenta nuevamente."


class PasswordChangeRejectedError(ApplicationError):
    status_code = 400
    error = "password_rejected"


@router.post("/forgot-password", response_model=MessageResponseDTO)
async def forgot_password(dto: ForgotPasswordDTO, request: Request):
    enforce(password_reset_rate_limiter, _client_ip(request), _RATE_LIMITED_DETAIL, kind="password_reset_ip")
    # Por correo, exista o no la cuenta (no revela nada): que nadie llene la bandeja de otro.
    account = str(dto.email).strip().lower()
    enforce(
        password_reset_email_rate_limiter,
        account,
        "Ya te enviamos varios enlaces. Revisa tu correo (también en spam) o intenta de nuevo en {wait}.",
        kind="password_reset_email",
        log_key=private_key(account),
    )

    # Misma respuesta exista o no el correo: no se puede usar este endpoint
    # para averiguar quien tiene cuenta.
    generic = MessageResponseDTO(
        message="Si el correo tiene una cuenta, te enviamos un enlace para restablecer tu contraseña."
    )

    await send_password_reset_email(dto.email)
    return generic


async def send_password_reset_email(email: str) -> None:
    """El mismo enlace de "Olvidé mi contraseña". También lo usa Plataforma (pestaña Personas)."""
    if settings.DEBUG:
        logger.info("forgot-password (DEBUG): no se envia correo en modo desarrollo")
        return

    supabase = get_supabase_client()
    try:
        await run_in_threadpool(
            supabase.auth.reset_password_for_email,
            email,
            {"redirect_to": f"{settings.FRONTEND_URL}/reset-password"},
        )
    except AuthRetryableError as exc:
        raise HTTPException(status_code=503, detail=_UNAVAILABLE_DETAIL) from exc
    except AuthApiError:
        # Por ejemplo el limite por usuario de Supabase (un correo por minuto):
        # responder distinto revelaria que la cuenta existe.
        logger.warning("forgot-password: Supabase rechazo la solicitud", exc_info=True)


@router.post("/reset-password", response_model=MessageResponseDTO)
async def reset_password(dto: ResetPasswordDTO, request: Request):
    enforce(password_reset_rate_limiter, _client_ip(request), _RATE_LIMITED_DETAIL, kind="password_reset_ip")

    if settings.DEBUG:
        raise HTTPException(
            status_code=400,
            detail="El restablecimiento de contraseña requiere Supabase (DEBUG=false).",
        )

    claims = unverified_claims(dto.access_token)
    issued_at = claims.get("iat") if claims else None
    if not isinstance(issued_at, (int, float)) or time.time() - issued_at > _RESET_TOKEN_MAX_AGE_SECONDS:
        raise UnauthorizedError(_INVALID_LINK_DETAIL)

    admin = get_supabase_admin_client()
    try:
        user_response = await run_in_threadpool(admin.auth.get_user, dto.access_token)
    except AuthRetryableError as exc:
        raise HTTPException(status_code=503, detail=_UNAVAILABLE_DETAIL) from exc
    except AuthError as exc:
        raise UnauthorizedError(_INVALID_LINK_DETAIL) from exc

    user = user_response.user if user_response else None
    if user is None:
        raise UnauthorizedError(_INVALID_LINK_DETAIL)

    # Supabase cierra todas las sesiones del usuario al cambiar su contrasena
    # (incluida la de este token de recuperacion, asi que el enlace no se puede
    # reutilizar). No hace falta cerrarlas por separado.
    try:
        await run_in_threadpool(
            admin.auth.admin.update_user_by_id, str(user.id), {"password": dto.password}
        )
    except AuthRetryableError as exc:
        raise HTTPException(status_code=503, detail=_UNAVAILABLE_DETAIL) from exc
    except AuthWeakPasswordError as exc:
        raise PasswordChangeRejectedError(
            "La contraseña no cumple la política de seguridad. Elige una más segura."
        ) from exc
    except AuthError as exc:
        logger.warning("reset-password: Supabase rechazo el cambio de contrasena", exc_info=True)
        raise PasswordChangeRejectedError(
            "No se pudo actualizar la contraseña. Solicita un enlace nuevo."
        ) from exc

    return MessageResponseDTO(message="Contraseña actualizada. Ya puedes iniciar sesión.")
