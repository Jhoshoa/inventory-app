import asyncio
import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from supabase_auth.errors import AuthApiError, AuthRetryableError

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.auth_dto import (
    AuthResponseDTO,
    CurrentUserDTO,
    LoginDTO,
    OAuthCallbackDTO,
    OAuthStartDTO,
    RefreshTokenDTO,
    RegisterDTO,
    RegisterSuccessDTO,
)
from src.application.exceptions import (
    ConflictError,
    ForbiddenError,
    NoStoreForAppError,
    NotFoundError,
    UnauthorizedError,
)
from src.application.use_cases.auth.session_store import choose_session_store
from src.application.use_cases.user_invitations.accept_invitation_as_member import (
    OTHER_ACCOUNT_MESSAGE,
    AcceptInvitationAsMemberUseCase,
)
from src.application.use_cases.user_invitations.accept_user_invitation import pending_invitation
from src.application.use_cases.users.person_branches import apply_invitation_branches
from src.domain.entities.user_invitation import UserInvitation
from src.application.use_cases.auth.store_context import BRANCH_HEADER, STORE_HEADER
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
from src.domain.entities.countries import DEFAULT_COUNTRY, apply_store_locale, locale_for_new_store
from src.domain.entities.store import Store
from src.infrastructure.auth.password import hash_password, verify_password
from src.infrastructure.auth.supabase_client import get_supabase_admin_client, get_supabase_client
from src.infrastructure.auth.token_cache import access_token_cache
from src.infrastructure.database.models.pkce_verifier_model import PkceVerifierModel
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_invitation_repository import UserInvitationRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    login_account_rate_limiter,
    login_rate_limiter,
    register_rate_limiter,
)
from src.presentation.api.v1._auth_errors import translate_auth_error
from src.presentation.api.v1.session_payload import (
    _auth_response,
    _with_branch,
    chosen_store_response,
    session_auth_response,
)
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
    get_user_invitation_repo,
    get_user_repo,
)
from src.presentation.subscription_policy import allow_in_archived
from src.presentation.client_ip import ip_key
from src.presentation.rate_limiting import enforce, private_key

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

_PKCE_VERIFIER_TTL = timedelta(minutes=10)


def _client_ip(request: Request) -> str:
    """La IP real del cliente, lista para contar límites (ver presentation/client_ip.py)."""
    return ip_key(request)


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
            "country": user.user_metadata.get("country"),
            "full_name": user.user_metadata.get("full_name"),
            "role": user.user_metadata.get("role"),
        },
    )


def _metadata_uuid(value) -> UUID | None:
    """UUID de los metadatos de Supabase, o None si falta o no es un UUID."""
    if not value:
        return None
    try:
        return UUID(str(value))
    except ValueError:
        return None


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
    enforce(
        login_rate_limiter,
        _client_ip(request),
        "Demasiados intentos de inicio de sesión desde tu conexión. Intenta de nuevo en {wait}.",
        kind="login_ip",
        path="/auth/login",
    )
    account = dto.email.strip().lower()
    enforce(
        login_account_rate_limiter,
        account,
        "Demasiados intentos para esta cuenta. Intenta de nuevo en {wait} o recupera tu contraseña.",
        kind="login_account",
        path="/auth/login",
        log_key=private_key(account),
    )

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
            store=store,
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
            # El país que eligió al registrarse (guardado en Supabase hasta confirmar el correo).
            apply_store_locale(store, locale_for_new_store(raw_user.get("country")))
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
    return await session_auth_response(
        auth_response.access_token, auth_response.refresh_token, local_user, store_repo, membership_repo
    )


@router.post("/register", status_code=201)
async def register(
    dto: RegisterDTO,
    request: Request,
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    enforce(
        register_rate_limiter,
        _client_ip(request),
        "Ya se crearon varias tiendas desde tu conexión. Intenta de nuevo en {wait}.",
        kind="register",
        path="/auth/register",
    )

    if settings.DEBUG:
        await RegisterStoreOwnerUseCase(store_repo, user_repo).execute(
            RegisterStoreOwnerInput(
                user_id=uuid4(),
                email=dto.email,
                full_name=dto.full_name,
                store_name=dto.store_name,
                password_hash=hash_password(dto.password),
                country=dto.country,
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
                        "country": dto.country or DEFAULT_COUNTRY,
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
            country=dto.country,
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
        store=result.store,
    ), membership_repo)


@router.post("/refresh", response_model=AuthResponseDTO)
async def refresh_token(
    dto: RefreshTokenDTO,
    request: Request,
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
    user_id = UUID(str(raw_user["id"]))
    # Quien entró con Google no tiene `store_id` en los metadatos de Supabase (el callback de
    # OAuth usa la tienda del usuario local). Antes, aquí salía UUID("None") → 400 y la
    # sesión se cerraba a la hora, en la web y en la app.
    existing = await user_repo.get_by_id(user_id)
    store_id = _metadata_uuid(raw_user.get("store_id")) or (existing.store_id if existing else None)
    if store_id is None:
        raise UnauthorizedError("Sesión expirada. Inicia sesión nuevamente.")
    local_user = await EnsureLocalUserUseCase(user_repo, store_repo).execute(
        EnsureLocalUserInput(
            user_id=user_id,
            email=str(raw_user["email"]),
            store_id=store_id,
            full_name=raw_user.get("full_name"),
            role=str(raw_user.get("role") or (existing.role if existing else None) or "cashier"),
            touch_login=True,
        )
    )
    # La tienda de la sesión de este equipo (X-Store-Id): renovar nunca cambia de tienda
    # aunque en otro equipo se haya elegido otra (Fase 2).
    return await session_auth_response(
        auth_response.access_token,
        auth_response.refresh_token,
        local_user,
        store_repo,
        membership_repo,
        requested_store_id=request.headers.get(STORE_HEADER),
        # Fase 3b: renovar no cambia la sucursal del equipo (si todavía puede trabajar ahí).
        requested_branch_id=request.headers.get(BRANCH_HEADER),
        check_active_first=True,
    )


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


# A donde vuelve Supabase despues de Google cuando se entra desde la app (el esquema de
# app.config.ts). Tiene que estar tambien en la lista de "Redirect URLs" de Supabase.
APP_OAUTH_REDIRECT = "tutiendamiga://auth/callback"


def allowed_app_redirect(url: str) -> bool:
    """Solo direcciones conocidas: si no, cualquiera podria recibir el codigo de Google.

    Fuera de produccion se acepta tambien Expo Go (exp://<host>/--/auth/callback), que es
    como se prueba la app en el emulador.
    """
    if url == APP_OAUTH_REDIRECT:
        return True
    if settings.ENVIRONMENT.lower() == "production":
        return False
    return url.startswith("exp://") and url.endswith("/--/auth/callback") and "?" not in url and "#" not in url


@router.post("/oauth/google")
async def oauth_google(
    dto: OAuthStartDTO | None = None,
    session: AsyncSession = Depends(get_db_session, scope="function"),
):
    app_redirect = dto.app_redirect if dto else None
    if app_redirect is not None and not allowed_app_redirect(app_redirect):
        raise HTTPException(status_code=400, detail="Dirección de vuelta no permitida.")
    if not app_redirect and (settings.DEBUG or settings.ENVIRONMENT == "local"):
        return {"url": f"{settings.FRONTEND_URL}/login?oauth=dev"}
    if not settings.AUTH_GOOGLE_ENABLED:
        raise HTTPException(status_code=400, detail="El ingreso con Google no está activado. Entra con tu correo.")
    state = str(uuid4())
    redirect_to = f"{app_redirect or settings.FRONTEND_URL + '/auth/callback'}?state={state}"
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
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
):
    if dto.client == "web" and (settings.DEBUG or settings.ENVIRONMENT == "local"):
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
        # El texto de Supabase va al log; a la persona, uno que entienda (antes llegaba
        # "invalid flow state, no valid flow state found" en inglés).
        raise HTTPException(
            status_code=401, detail="Google no confirmó el ingreso o el intento venció. Vuelve a intentarlo."
        )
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

        invitation = await _google_invitation(dto.invite_token, user_data, user_repo, invitation_repo)
        if invitation is not None:
            return await _join_with_google(
                invitation, user_data, supabase_session, user_repo, store_repo, membership_repo, invitation_repo
            )

        if not user_data["store_id"]:
            existing = await user_repo.get_by_email(user_data["email"])
            if existing and existing.store_id:
                user_data["store_id"] = str(existing.store_id)
            elif dto.client == "app":
                raise NoStoreForAppError()
            else:
                # Se puede cambiar en Configuracion > Datos de la tienda.
                store_name = f"Tienda de {user_data.get('full_name') or user_data['email'].split('@')[0]}"
                new_store = Store.create(store_name)
                # El país elegido en el registro (sin país = Bolivia; se cambia en País y moneda
                # hasta abrir la primera caja).
                apply_store_locale(new_store, locale_for_new_store(dto.country))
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

        return await session_auth_response(
            supabase_session.access_token,
            supabase_session.refresh_token,
            local_user,
            store_repo,
            membership_repo,
            check_active_first=True,
        )
    except (UnauthorizedError, NoStoreForAppError, ConflictError, ForbiddenError, NotFoundError):
        raise
    except Exception:
        logger.exception("OAuth callback: error al acceder a base de datos")
        raise HTTPException(
            status_code=503,
            detail="Error de conexión con la base de datos. Intente de nuevo más tarde.",
        )


async def _google_invitation(
    invite_token: str | None,
    user_data: dict,
    user_repo: UserRepository,
    invitation_repo: UserInvitationRepository,
) -> UserInvitation | None:
    """¿Este ingreso con Google es para unirse a una tienda?

    - Desde la invitación ("Continuar con Google"): sí, si el correo de Google es el invitado.
    - Sin invitación de por medio: solo si es alguien nuevo (sin cuenta) con una invitación
      pendiente. Así quien fue invitado y tocó "Entrar con Google" entra a esa tienda en vez de
      quedar con una tienda propia vacía. Quien ya tiene cuenta entra como siempre.
    """
    email = (user_data.get("email") or "").strip().lower()
    if invite_token:
        invitation = await pending_invitation(invitation_repo, invite_token, datetime.now(timezone.utc))
        if invitation.email.strip().lower() != email:
            raise ForbiddenError(OTHER_ACCOUNT_MESSAGE)
        return invitation
    if not email or user_data.get("store_id"):
        return None
    if await user_repo.get_by_id(UUID(str(user_data["id"]))) or await user_repo.get_by_email(email):
        return None
    invitation = await invitation_repo.get_latest_pending_by_email(email)
    if invitation is None:
        return None
    expires_at = invitation.expires_at if invitation.expires_at.tzinfo else invitation.expires_at.replace(tzinfo=timezone.utc)
    return invitation if expires_at > datetime.now(timezone.utc) else None


async def _join_with_google(
    invitation: UserInvitation,
    user_data: dict,
    supabase_session,
    user_repo: UserRepository,
    store_repo: StoreRepository,
    membership_repo: MembershipRepository,
    invitation_repo: UserInvitationRepository,
):
    """Unirse a la tienda de la invitación con la cuenta de Google y entrar a ella.

    - Ya tiene cuenta: suma esta tienda (como aceptar con la sesión abierta); las suyas siguen.
    - Es nueva: su cuenta nace en esta tienda con el rol invitado, sin tienda propia.
    """
    now = datetime.now(timezone.utc)
    user_id = UUID(str(user_data["id"]))
    account = await user_repo.get_by_id(user_id) or await user_repo.get_by_email(user_data["email"])
    if account is not None:
        try:
            await AcceptInvitationAsMemberUseCase(invitation_repo, user_repo, membership_repo).accept(invitation, account.id)
        except IntegrityError as exc:
            raise ConflictError("Esta invitación ya fue utilizada") from exc
        user_id = account.id
    else:
        await EnsureLocalUserUseCase(user_repo, store_repo).execute(
            EnsureLocalUserInput(
                user_id=user_id,
                email=user_data["email"],
                store_id=invitation.store_id,
                full_name=user_data.get("full_name"),
                role=invitation.role,
                touch_login=True,
            )
        )
        invitation.status = "accepted"
        invitation.accepted_by_user_id = user_id
        invitation.accepted_at = now
        await invitation_repo.save(invitation)
    await apply_invitation_branches(invitation_repo, membership_repo, invitation, user_id)

    user = await user_repo.get_by_id(user_id)
    chosen = await choose_session_store(
        membership_repo,
        store_repo,
        user_id=user_id,
        home_store_id=user.store_id if user else None,
        requested_store_id=invitation.store_id,
    )
    logger.info(
        "invitation.accepted_with_google",
        extra={"user_id": str(user_id), "store_id": str(invitation.store_id), "new_account": account is None},
    )
    return await chosen_store_response(
        supabase_session.access_token, supabase_session.refresh_token, user, chosen, membership_repo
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
        access_reason=store.access().reason.value if store else "ok",
        can_pay=user.can(StorePermission.BILLING_MANAGE),
        read_only_since=user.read_only_since,
        platform_role=user.platform_role,
    )
