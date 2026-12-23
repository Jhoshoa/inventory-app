import asyncio
import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from supabase_auth.errors import AuthApiError, AuthRetryableError

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.auth_dto import (
    AuthResponseDTO,
    CurrentUserDTO,
    LoginDTO,
    OAuthCallbackDTO,
    RefreshTokenDTO,
    RegisterDTO,
    RegisterSuccessDTO,
)
from src.application.exceptions import UnauthorizedError
from src.application.use_cases.auth.default_branch import default_branch_id
from src.application.use_cases.auth.ensure_local_user import (
    EnsureLocalUserInput,
    EnsureLocalUserUseCase,
)
from src.application.use_cases.auth.register_store_owner import (
    RegisterStoreOwnerInput,
    RegisterStoreOwnerUseCase,
)
from src.application.use_cases.trials.expire_trials import ExpireTrialsUseCase
from src.application.use_cases.trials.trial_status import BillingStatusUseCase
from src.config.settings import settings
from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel, access_denied_message
from src.infrastructure.auth.password import hash_password, verify_password
from src.infrastructure.auth.supabase_client import get_supabase_admin_client, get_supabase_client
from src.infrastructure.auth.token_cache import access_token_cache
from src.infrastructure.database.models.pkce_verifier_model import PkceVerifierModel
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    login_rate_limiter,
)
from src.presentation.api.v1._auth_errors import translate_auth_error
from src.presentation.dependencies import (
    DEV_ACCESS_TOKEN,
    DEV_CASHIER_ACCESS_TOKEN,
    DEV_CASHIER_USER_ID,
    DEV_STORE_ID,
    DEV_USER_ID,
    get_current_user_context,
    get_db_session,
    get_membership_repo,
    get_store_repo,
    get_user_repo,
)
from src.presentation.subscription_policy import allow_in_archived

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

_PKCE_VERIFIER_TTL = timedelta(minutes=10)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _auth_response_from_supabase(response) -> AuthResponseDTO:
    session = response.session
    user = response.user
    if not session or not user:
        raise PermissionError("Credenciales inválidas")
    return AuthResponseDTO(
        access_token=session.access_token,
        refresh_token=session.refresh_token,
        user={
            "id": user.id,
            "email": user.email,
            "store_id": user.user_metadata.get("store_id"),
            "store_name": user.user_metadata.get("store_name"),
            "full_name": user.user_metadata.get("full_name"),
            "role": user.user_metadata.get("role"),
        },
    )


def _auth_response(
    access_token: str,
    refresh_token: str,
    *,
    user_id,
    email,
    store_id,
    full_name,
    role: str,
    store_name: str | None = None,
    trial_expires_at: datetime | None = None,
    days_until_trial_ends: int | None = None,
    subscription_status: str = "trial",
    access_status: str = "active",
    access_level: str = "full",
) -> AuthResponseDTO:
    return AuthResponseDTO(
        access_token=access_token,
        refresh_token=refresh_token,
        user={
            "id": str(user_id),
            "email": email,
            "store_id": str(store_id),
            "store_name": store_name,
            "full_name": full_name,
            "role": role,
            "trial_expires_at": trial_expires_at.isoformat() if trial_expires_at else None,
            "days_until_trial_ends": days_until_trial_ends,
            "subscription_status": subscription_status,
            "access_status": access_status,
            "access_level": access_level,
        },
    )


def _ensure_store_access(store: Store | None) -> None:
    """Corta el login/refresh si la tienda no puede entrar (store_access.py).

    Con el modo consulta activado, una tienda en consulta o archivada si entra
    (para consultar y pagar); solo una tienda bloqueada no entra.
    """
    if store is None:
        return
    access = store.access()
    if access.is_full:
        return
    if settings.READ_ONLY_MODE_ENABLED and access.level in (AccessLevel.READ_ONLY, AccessLevel.ARCHIVED):
        return
    raise UnauthorizedError(access_denied_message(access))


async def _with_branch(response: AuthResponseDTO, membership_repo: MembershipRepository) -> AuthResponseDTO:
    """Suma la sucursal con la que entra la persona (Fase 1d): la web nombra con ella su
    base sin conexión. Si no se sabe, no se manda (la web sigue con la base por negocio)."""
    user = response.user
    try:
        user_id, store_id = UUID(str(user["id"])), UUID(str(user["store_id"]))
    except (KeyError, TypeError, ValueError):
        return response
    branch_id = await default_branch_id(membership_repo, user_id, store_id, str(user.get("role") or "cashier"))
    if branch_id is not None:
        user["branch_id"] = str(branch_id)
    return response


def _enrich_with_trial(response: AuthResponseDTO, store: Store | None) -> None:
    """Agrega datos de trial al dict user de la respuesta."""
    if store is None:
        return
    response.user["trial_expires_at"] = store.trial_expires_at.isoformat() if store.trial_expires_at else None
    response.user["days_until_trial_ends"] = store.days_until_trial_ends


def _dev_auth_response(
    email: str = "dev@local.dev",
    store_id=DEV_STORE_ID,
    user_id=DEV_USER_ID,
    role: str = "owner",
    full_name: str = "Dev User",
    store_name: str = "Mi Tienda Demo",
) -> AuthResponseDTO:
    access_token = DEV_CASHIER_ACCESS_TOKEN if role == "cashier" else DEV_ACCESS_TOKEN
    return AuthResponseDTO(
        access_token=access_token,
        refresh_token="dev-refresh-123",
        user={
            "id": str(user_id),
            "email": email,
            "store_id": str(store_id),
            "store_name": store_name,
            "full_name": full_name,
            "role": role,
        },
    )


@router.post("/login", response_model=AuthResponseDTO)
async def login(
    dto: LoginDTO,
    request: Request,
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    if not login_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Intenta nuevamente en unos minutos.")

    if settings.DEBUG:
        existing_with_pw = await user_repo.get_by_email_with_password(dto.email)
        if not existing_with_pw or not existing_with_pw[1]:
            raise HTTPException(status_code=401, detail="Credenciales inválidas")
        existing, password_hash = existing_with_pw
        if not verify_password(dto.password, password_hash):
            raise HTTPException(status_code=401, detail="Credenciales inválidas")

        local_user = await EnsureLocalUserUseCase(user_repo, store_repo).execute(
            EnsureLocalUserInput(
                user_id=existing.id,
                email=existing.email,
                store_id=existing.store_id,
                full_name=existing.full_name,
                role=existing.role,
                touch_login=True,
            )
        )
        store = await store_repo.get_by_id(local_user.store_id)
        return await _with_branch(_auth_response(
            str(local_user.id),
            "dev-refresh-123",
            user_id=local_user.id,
            email=local_user.email,
            store_id=local_user.store_id,
            store_name=store.name if store else None,
            full_name=local_user.full_name,
            role=local_user.role,
            trial_expires_at=store.trial_expires_at if store else None,
            days_until_trial_ends=store.days_until_trial_ends if store else None,
            subscription_status=store.subscription_status if store else "trial",
            access_status=store.access_status if store else "active",
            access_level=store.access().level.value if store else "full",
        ), membership_repo)

    supabase = get_supabase_client()
    try:
        response = await run_in_threadpool(
            supabase.auth.sign_in_with_password,
            {"email": dto.email, "password": dto.password},
        )
    except (AuthApiError, AuthRetryableError) as exc:
        raise translate_auth_error(exc, action="login") from exc
    auth_response = _auth_response_from_supabase(response)
    raw_user = auth_response.user

    store_id = raw_user.get("store_id")
    if not store_id:
        existing = await user_repo.get_by_email(dto.email)
        if existing is None or existing.store_id is None:
            raise UnauthorizedError("No se pudo resolver la tienda del usuario")
        raw_user["store_id"] = str(existing.store_id)
    else:
        existing_store = await store_repo.get_by_id(UUID(str(store_id)))
        if existing_store is None:
            store = Store(
                id=UUID(str(store_id)),
                name=raw_user.get("store_name", raw_user.get("full_name", "Mi Tienda")),
            )
            store.trial_expires_at = Store.calculate_trial_expiry()
            await store_repo.save(store)

    local_user = await EnsureLocalUserUseCase(user_repo, store_repo).execute(
        EnsureLocalUserInput(
            user_id=UUID(str(raw_user["id"])),
            email=str(raw_user["email"]),
            store_id=UUID(str(raw_user["store_id"])),
            full_name=raw_user.get("full_name"),
            role=str(raw_user.get("role") or "cashier"),
            touch_login=True,
        )
    )
    store = await store_repo.get_by_id(local_user.store_id)
    _ensure_store_access(store)
    if not local_user.is_active:
        raise UnauthorizedError("Usuario inactivo")
    return await _with_branch(_auth_response(
        auth_response.access_token,
        auth_response.refresh_token,
        user_id=local_user.id,
        email=local_user.email,
        store_id=local_user.store_id,
        store_name=store.name if store else None,
        full_name=local_user.full_name,
        role=local_user.role,
        trial_expires_at=store.trial_expires_at if store else None,
        days_until_trial_ends=store.days_until_trial_ends if store else None,
        subscription_status=store.subscription_status if store else "trial",
        access_status=store.access_status if store else "active",
        access_level=store.access().level.value if store else "full",
    ), membership_repo)


@router.post("/register", status_code=201)
async def register(
    dto: RegisterDTO,
    request: Request,
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    if not login_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Intenta nuevamente en unos minutos.")

    if settings.DEBUG:
        await RegisterStoreOwnerUseCase(store_repo, user_repo).execute(
            RegisterStoreOwnerInput(
                user_id=uuid4(),
                email=dto.email,
                full_name=dto.full_name,
                store_name=dto.store_name,
                password_hash=hash_password(dto.password),
            )
        )
        return RegisterSuccessDTO(message="Tienda creada exitosamente. Ahora puedes iniciar sesión.")

    store_id = str(uuid4())
    supabase = get_supabase_client()
    try:
        response = await run_in_threadpool(
            supabase.auth.sign_up,
            {
                "email": dto.email,
                "password": dto.password,
                "options": {
                    "data": {
                        "full_name": dto.full_name,
                        "store_name": dto.store_name,
                        "store_id": store_id,
                        "role": "owner",
                    },
                    # El SDK lee email_redirect_to (no redirect_to): sin esto el enlace del
                    # correo volvia a la pagina de inicio en vez de "Correo confirmado".
                    "email_redirect_to": f"{settings.FRONTEND_URL}/login?verified=true",
                },
            },
        )
    except AuthApiError as e:
        if "already registered" in str(e).lower():
            raise HTTPException(status_code=409, detail="Este email ya está registrado")
        raise HTTPException(status_code=400, detail=str(e))
    except AuthRetryableError as e:
        raise translate_auth_error(e, action="login") from e

    if not response.session:
        return RegisterSuccessDTO(
            message="Revisa tu email para confirmar tu cuenta. Luego inicia sesión."
        )

    auth_response = _auth_response_from_supabase(response)
    result = await RegisterStoreOwnerUseCase(store_repo, user_repo).execute(
        RegisterStoreOwnerInput(
            user_id=UUID(str(auth_response.user["id"])),
            email=dto.email,
            full_name=dto.full_name,
            store_name=dto.store_name,
            store_id=UUID(store_id),
        )
    )
    return await _with_branch(_auth_response(
        auth_response.access_token,
        auth_response.refresh_token,
        user_id=result.user.id,
        email=result.user.email,
        store_id=result.store.id,
        store_name=result.store.name,
        full_name=result.user.full_name,
        role=result.user.role,
        trial_expires_at=result.store.trial_expires_at,
        days_until_trial_ends=result.store.days_until_trial_ends,
        subscription_status=result.store.subscription_status,
        access_status=result.store.access_status,
    ), membership_repo)


@router.post("/refresh", response_model=AuthResponseDTO)
async def refresh_token(
    dto: RefreshTokenDTO,
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    if settings.DEBUG:
        return _dev_auth_response()

    supabase = get_supabase_client()
    try:
        response = await run_in_threadpool(supabase.auth.refresh_session, dto.refresh_token)
    except (AuthApiError, AuthRetryableError) as exc:
        raise translate_auth_error(exc, action="refresh") from exc
    auth_response = _auth_response_from_supabase(response)

    raw_user = auth_response.user
    local_user = await EnsureLocalUserUseCase(user_repo, store_repo).execute(
        EnsureLocalUserInput(
            user_id=UUID(str(raw_user["id"])),
            email=str(raw_user["email"]),
            store_id=UUID(str(raw_user["store_id"])),
            full_name=raw_user.get("full_name"),
            role=str(raw_user.get("role") or "cashier"),
            touch_login=True,
        )
    )
    if not local_user.is_active:
        raise UnauthorizedError("Usuario inactivo")

    store = await store_repo.get_by_id(local_user.store_id)
    _ensure_store_access(store)

    return await _with_branch(_auth_response(
        auth_response.access_token,
        auth_response.refresh_token,
        user_id=local_user.id,
        email=local_user.email,
        store_id=local_user.store_id,
        store_name=store.name if store else None,
        full_name=local_user.full_name,
        role=local_user.role,
        trial_expires_at=store.trial_expires_at if store else None,
        days_until_trial_ends=store.days_until_trial_ends if store else None,
        subscription_status=store.subscription_status if store else "trial",
        access_status=store.access_status if store else "active",
        access_level=store.access().level.value if store else "full",
    ), membership_repo)


@router.post("/logout", status_code=204)
async def logout(request: Request) -> Response:
    """Revoca en Supabase la sesion (solo la de este dispositivo) del access token.

    Es best-effort: el frontend borra sus cookies pase lo que pase, asi que un
    token ya vencido o un Supabase caido no deben impedir cerrar sesion.
    """
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() == "bearer" and token and not settings.DEBUG:
        access_token_cache.invalidate(token)
        try:
            await run_in_threadpool(get_supabase_admin_client().auth.admin.sign_out, token, "local")
        except Exception:
            logger.info("Logout: no se pudo revocar la sesion en Supabase", exc_info=True)
    return Response(status_code=204)


@router.post("/dev-login", response_model=AuthResponseDTO)
async def dev_login(
    role: str = "owner",
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    if not settings.DEBUG:
        raise PermissionError("Dev login is disabled")
    if role not in {"owner", "cashier"}:
        raise PermissionError("Rol dev inválido")
    is_cashier = role == "cashier"
    user_id = DEV_CASHIER_USER_ID if is_cashier else DEV_USER_ID
    email = "cashier@local.dev" if is_cashier else "dev@local.dev"
    full_name = "Demo Cashier" if is_cashier else "Dev User"
    await EnsureLocalUserUseCase(user_repo, store_repo).execute(
        EnsureLocalUserInput(
            user_id=user_id,
            email=email,
            store_id=DEV_STORE_ID,
            full_name=full_name,
            role=role,
            touch_login=True,
        )
    )
    return _dev_auth_response(email, user_id=user_id, role=role, full_name=full_name)


@router.post("/oauth/google")
async def oauth_google(
    session: AsyncSession = Depends(get_db_session, scope="function"),
):
    if settings.DEBUG or settings.ENVIRONMENT == "local":
        return {"url": f"{settings.FRONTEND_URL}/login?oauth=dev"}
    if not settings.AUTH_GOOGLE_ENABLED:
        raise HTTPException(status_code=400, detail="El ingreso con Google no está activado. Entra con tu correo.")
    state = str(uuid4())
    redirect_to = f"{settings.FRONTEND_URL}/auth/callback?state={state}"
    supabase = get_supabase_client()
    response = supabase.auth.sign_in_with_oauth(
        {
            "provider": "google",
            "options": {
                "redirect_to": redirect_to,
                # Sin esto Google entra directo con la cuenta que ya tiene
                # abierta en el navegador: despues de "Salir" no se podia
                # elegir otra. Supabase reenvia el parametro a Google.
                "query_params": {"prompt": "select_account"},
            },
        }
    )
    verifier_key = f"{supabase.auth._storage_key}-code-verifier"
    code_verifier = supabase.auth._storage.get_item(verifier_key)
    if code_verifier:
        try:
            session.add(PkceVerifierModel(state=state, code_verifier=code_verifier))
        except Exception:
            logger.exception("OAuth/google: error al guardar PKCE verifier en DB")
    return {"url": public_auth_url(response.url)}


def public_auth_url(url: str) -> str:
    """El SDK arma la URL de Google con SUPABASE_URL (la red interna, que el navegador
    no ve): se cambia por la base pública, que la web reenvía a Auth."""
    internal = settings.SUPABASE_URL.rstrip("/")
    public = settings.supabase_public_url
    if internal != public and url.startswith(internal + "/"):
        return public + url[len(internal) :]
    return url


@router.post("/oauth/callback", response_model=AuthResponseDTO)
async def oauth_callback(
    dto: OAuthCallbackDTO,
    session: AsyncSession = Depends(get_db_session, scope="function"),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    if settings.DEBUG or settings.ENVIRONMENT == "local":
        return _dev_auth_response()

    supabase = get_supabase_client()

    code_verifier = None
    if dto.state:
        try:
            cutoff = datetime.now(timezone.utc) - _PKCE_VERIFIER_TTL
            await session.execute(
                delete(PkceVerifierModel).where(PkceVerifierModel.created_at < cutoff)
            )
            result = await session.execute(
                select(PkceVerifierModel).where(PkceVerifierModel.state == dto.state)
            )
            verifier_row = result.scalar_one_or_none()
            if verifier_row:
                code_verifier = verifier_row.code_verifier
                await session.delete(verifier_row)
        except Exception:
            logger.exception("OAuth callback: error al buscar PKCE verifier en DB")
            raise HTTPException(
                status_code=503,
                detail="Error de conexión con la base de datos. Intente de nuevo más tarde.",
            )

    if not code_verifier:
        logger.warning("OAuth callback: no se encontro PKCE verifier para state=%s", dto.state)

    try:
        exchange_params = {"auth_code": dto.code}
        if code_verifier:
            exchange_params["code_verifier"] = code_verifier
        auth_resp = await asyncio.wait_for(
            asyncio.to_thread(supabase.auth.exchange_code_for_session, exchange_params),
            timeout=30,
        )
    except asyncio.TimeoutError:
        logger.error("OAuth callback: timeout al intercambiar codigo con Supabase")
        raise HTTPException(status_code=502, detail="Supabase no respondio a tiempo")
    except AuthApiError as e:
        logger.error("OAuth callback: error de autenticacion con Supabase: %s", e)
        raise HTTPException(status_code=401, detail=str(e))
    except Exception:
        logger.exception("OAuth callback: error inesperado al intercambiar codigo")
        raise HTTPException(status_code=500, detail="Error al iniciar sesión con Google. Intente de nuevo.")

    try:
        supabase_session = auth_resp.session
        supabase_user = auth_resp.user

        user_data = {
            "id": supabase_user.id,
            "email": supabase_user.email,
            "store_id": supabase_user.user_metadata.get("store_id"),
            "full_name": supabase_user.user_metadata.get("full_name") or supabase_user.user_metadata.get("name"),
            "role": supabase_user.user_metadata.get("role", "cashier"),
        }

        if not user_data["store_id"]:
            existing = await user_repo.get_by_email(user_data["email"])
            if existing and existing.store_id:
                user_data["store_id"] = str(existing.store_id)
            else:
                # Se puede cambiar en Configuracion > Datos de la tienda.
                store_name = f"Tienda de {user_data.get('full_name') or user_data['email'].split('@')[0]}"
                new_store = Store.create(store_name)
                new_store.trial_expires_at = Store.calculate_trial_expiry()
                new_store = await store_repo.save(new_store)
                user_data["store_id"] = str(new_store.id)
                user_data["role"] = "owner"

        local_user = await EnsureLocalUserUseCase(user_repo, store_repo).execute(
            EnsureLocalUserInput(
                user_id=UUID(user_data["id"]),
                email=user_data["email"],
                store_id=UUID(str(user_data["store_id"])),
                full_name=user_data.get("full_name"),
                role=str(user_data.get("role") or "cashier"),
                touch_login=True,
            )
        )

        if not local_user.is_active:
            raise UnauthorizedError("Usuario inactivo")

        store = await store_repo.get_by_id(local_user.store_id)
        _ensure_store_access(store)

        return await _with_branch(_auth_response(
            supabase_session.access_token,
            supabase_session.refresh_token,
            user_id=local_user.id,
            email=local_user.email,
            store_id=local_user.store_id,
            store_name=store.name if store else None,
            full_name=local_user.full_name,
            role=local_user.role,
            trial_expires_at=store.trial_expires_at if store else None,
            days_until_trial_ends=store.days_until_trial_ends if store else None,
            subscription_status=store.subscription_status if store else "trial",
            access_status=store.access_status if store else "active",
            access_level=store.access().level.value if store else "full",
        ), membership_repo)
    except UnauthorizedError:
        raise
    except Exception:
        logger.exception("OAuth callback: error al acceder a base de datos")
        raise HTTPException(
            status_code=503,
            detail="Error de conexión con la base de datos. Intente de nuevo más tarde.",
        )


@router.get("/trial-status")
@allow_in_archived
async def trial_status(
    user=Depends(get_current_user_context),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    uc = BillingStatusUseCase(store_repo)
    return await uc.execute(user.store_id)


@router.post("/admin/expire-trials")
async def expire_trials(
    store_repo: StoreRepository = Depends(get_store_repo),
):
    if not settings.DEBUG:
        raise HTTPException(status_code=403, detail="Solo disponible en modo debug")
    uc = ExpireTrialsUseCase(store_repo)
    count = await uc.execute()
    return {"deactivated": count}


@router.get("/me", response_model=CurrentUserDTO)
@allow_in_archived
async def me(
    user=Depends(get_current_user_context),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    store = await store_repo.get_by_id(user.store_id)
    return CurrentUserDTO(
        id=user.id,
        email=user.email,
        store_id=user.store_id,
        full_name=user.full_name,
        role=user.role,
        is_active=user.is_active,
        trial_expires_at=store.trial_expires_at if store else None,
        days_until_trial_ends=store.days_until_trial_ends if store else None,
        subscription_status=store.subscription_status if store else "trial",
        access_status=store.access_status if store else "active",
        grace_days_remaining=store.grace_days_remaining if store else None,
        billing_exempt=store.billing_exempt if store else False,
        access_level=user.access_level,
        can_pay=user.can(StorePermission.BILLING_MANAGE),
        read_only_since=user.read_only_since,
        platform_role=user.platform_role,
    )
