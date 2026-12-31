from uuid import UUID

from fastapi import Depends, HTTPException, Request

from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    platform_read_rate_limiter,
    platform_write_rate_limiter,
)
from fastapi.security import HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from supabase_auth.errors import AuthError, AuthRetryableError

from src.application.use_cases.billing.billing_notices import BillingNotifier
from src.application.exceptions import ForbiddenError, UnauthorizedError
from src.application.ports.email_sender import IEmailSender
from src.application.ports.photo_storage import IPhotoStorage
from src.application.use_cases.auth.ensure_local_user import (
    EnsureLocalUserInput,
    EnsureLocalUserUseCase,
)
from src.application.use_cases.platform.get_platform_actor import (
    GetPlatformActorUseCase,
    PlatformActor,
)
from src.application.use_cases.auth.store_context import BRANCH_HEADER, STORE_HEADER, check_requested_store
from src.application.use_cases.auth.get_current_user_context import (
    CurrentUserContext,
    GetCurrentUserContextUseCase,
)
from src.config.dev_constants import DEV_CASHIER_USER_ID, DEV_STORE_ID, DEV_USER_ID
from src.config.settings import settings
from src.domain.entities.platform_access import PlatformPermission
from src.application.use_cases.sales.void_rights import VoidRights
from src.domain.entities.store_permissions import StorePermission, can_with_grants
from src.domain.entities.store import Store
from src.infrastructure.auth.supabase_auth import verify_jwt
from src.infrastructure.auth.jwt_utils import is_expired
from src.infrastructure.auth.token_cache import access_token_cache
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.infrastructure.database.repositories.billing_notification_repository import (
    BillingNotificationRepository,
)
from src.infrastructure.database.repositories.billing_payment_repository import (
    BillingPaymentRepository,
)
from src.infrastructure.database.repositories.stock_transfer_repository import StockTransferRepository
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.cash_movement_repository import (
    CashMovementRepository,
)
from src.infrastructure.database.repositories.exchange_rate_repository import (
    ExchangeRateRepository,
)
from src.infrastructure.database.repositories.import_job_repository import (
    ImportJobRepository,
)
from src.infrastructure.database.repositories.lead_repository import LeadRepository
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.product_batch_repository import (
    ProductBatchRepository,
)
from src.infrastructure.database.repositories.product_category_repository import (
    ProductCategoryRepository,
)
from src.infrastructure.database.repositories.product_repository import (
    ProductRepository,
)
from src.infrastructure.database.repositories.sale_repository import SaleRepository
from src.infrastructure.database.repositories.stock_movement_repository import (
    StockMovementRepository,
)
from src.infrastructure.database.repositories.store_business_day_event_repository import (
    StoreBusinessDayEventRepository,
)
from src.infrastructure.database.repositories.store_business_day_repository import (
    StoreBusinessDayRepository,
)
from src.infrastructure.database.repositories.storefront_request_repository import (
    StorefrontRequestRepository,
)
from src.infrastructure.database.repositories.store_location_repository import (
    StoreLocationRepository,
)
from src.infrastructure.database.queries.platform_queries import PlatformQueries
from src.infrastructure.database.repositories.payment_request_repository import PaymentRequestRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.promotion_repository import PromotionRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.platform_audit_log_repository import PlatformAuditLogRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.infrastructure.database.repositories.user_invitation_repository import (
    UserInvitationRepository,
)
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.database.branch_defaults import set_request_branch
from src.infrastructure.database.session import get_session
from src.infrastructure.services.cloudinary.photo_storage import (
    CloudinaryPhotoStorage,
)
from src.infrastructure.services.photo_storages import PhotoStorages
from src.infrastructure.services.r2.photo_storage import R2PhotoStorage
from src.infrastructure.database.repositories.photo_provider_repository import PhotoProviderRepository
from src.infrastructure.services.email.factory import build_email_sender
from src.presentation.subscription_policy import enforce_subscription_policy
from src.presentation.client_ip import UNKNOWN, client_ip
from src.presentation.rate_limiting import enforce

security_scheme = HTTPBearer(auto_error=False)
DEV_ACCESS_TOKEN = "dev-token-123"
DEV_CASHIER_ACCESS_TOKEN = "dev-cashier-token-123"


async def get_db_session():
    # Se usa siempre con scope="function": asi el commit pasa al terminar el endpoint,
    # antes de enviar la respuesta. Con el alcance por defecto FastAPI cerraba la sesion
    # despues de responder y una lectura inmediata podia traer datos viejos (E15).
    async with get_session() as session:
        yield session


def get_user_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> UserRepository:
    return UserRepository(session)


async def get_current_user(
    token: str = Depends(security_scheme),
    user_repo: UserRepository = Depends(get_user_repo),
) -> dict:
    if settings.DEBUG and token is None:
        return {
            "id": DEV_USER_ID,
            "email": "dev@local.dev",
            "store_id": DEV_STORE_ID,
            "full_name": "Dev User",
            "role": "owner",
        }
    if token is None:
        raise HTTPException(status_code=401, detail="Token requerido")
    if settings.DEBUG and token.credentials == DEV_ACCESS_TOKEN:
        return {
            "id": DEV_USER_ID,
            "email": "dev@local.dev",
            "store_id": DEV_STORE_ID,
            "full_name": "Dev User",
            "role": "owner",
        }
    if settings.DEBUG and token.credentials == DEV_CASHIER_ACCESS_TOKEN:
        return {
            "id": DEV_CASHIER_USER_ID,
            "email": "cashier@local.dev",
            "store_id": DEV_STORE_ID,
            "full_name": "Demo Cashier",
            "role": "cashier",
        }
    try:
        if settings.DEBUG:
            payload = dict(verify_jwt(token.credentials))
        else:
            payload = dict(await _verify_jwt_cached(token.credentials))
        if payload.get("store_id") is not None:
            payload["store_id"] = UUID(str(payload["store_id"]))
        elif payload.get("id") is not None:
            user = await user_repo.get_by_id(UUID(str(payload["id"])))
            if user is not None and user.store_id is not None:
                payload["store_id"] = user.store_id
        if payload.get("id") is not None:
            payload["id"] = UUID(str(payload["id"]))
        return payload
    except AuthRetryableError as e:
        # Supabase Auth no responde: no es culpa del token, no hay que cerrar la sesion.
        raise HTTPException(
            status_code=503, detail="Servicio de autenticación no disponible. Intenta nuevamente."
        ) from e
    except AuthError as e:
        # Token vencido, revocado o mal formado: Supabase lo rechaza con AuthApiError.
        raise HTTPException(status_code=401, detail="Token inválido") from e
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=401, detail="Token inválido") from e


async def _verify_jwt_cached(token: str) -> dict:
    """verify_jwt hace una llamada de red sincrona a Supabase: se ejecuta en un
    hilo para no bloquear el event loop, y se cachea unos segundos."""
    cached = access_token_cache.get(token)
    if cached is not None:
        return cached
    # Una sesión vencida es lo normal cada hora: se rechaza sin ir a Supabase (no la
    # salva ninguna firma) y el cliente la renueva. Ahorra una llamada de red por token.
    if is_expired(token):
        raise PermissionError("Token vencido")
    payload = await run_in_threadpool(verify_jwt, token)
    access_token_cache.set(token, payload)
    return payload


def get_product_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> ProductRepository:
    return ProductRepository(session)


def get_product_batch_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> ProductBatchRepository:
    return ProductBatchRepository(session)


def get_store_location_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> StoreLocationRepository:
    return StoreLocationRepository(session)


def get_product_category_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> ProductCategoryRepository:
    return ProductCategoryRepository(session)


def get_sale_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> SaleRepository:
    return SaleRepository(session)


def get_sync_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> SyncRepository:
    return SyncRepository(session)


def get_membership_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> MembershipRepository:
    return MembershipRepository(session)


def get_branch_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> BranchRepository:
    return BranchRepository(session)


def get_stock_transfer_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> StockTransferRepository:
    return StockTransferRepository(session)


def get_store_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> StoreRepository:
    return StoreRepository(session)


def get_store_business_day_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> StoreBusinessDayRepository:
    return StoreBusinessDayRepository(session)


def get_store_business_day_event_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> StoreBusinessDayEventRepository:
    return StoreBusinessDayEventRepository(session)


def get_exchange_rate_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> ExchangeRateRepository:
    return ExchangeRateRepository(session)


def get_import_job_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> ImportJobRepository:
    return ImportJobRepository(session)


def get_stock_movement_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> StockMovementRepository:
    return StockMovementRepository(session)


def get_cash_movement_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> CashMovementRepository:
    return CashMovementRepository(session)


def get_lead_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> LeadRepository:
    return LeadRepository(session)


def get_storefront_request_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> StorefrontRequestRepository:
    return StorefrontRequestRepository(session)


def get_billing_payment_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> BillingPaymentRepository:
    return BillingPaymentRepository(session)


def get_billing_charge_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
):
    from src.infrastructure.database.repositories.billing_charge_repository import BillingChargeRepository

    return BillingChargeRepository(session)


def get_store_request_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
):
    from src.infrastructure.database.repositories.store_request_repository import StoreRequestRepository

    return StoreRequestRepository(session)


def get_addon_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
):
    from src.infrastructure.database.repositories.addon_repository import AddonRepository

    return AddonRepository(session)


def get_billing_notifier(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> BillingNotifier:
    return BillingNotifier(UserRepository(session), BillingNotificationRepository(session), build_email_sender())


def get_platform_queries(session: AsyncSession = Depends(get_db_session, scope="function")) -> PlatformQueries:
    return PlatformQueries(session)


def get_plan_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> PlanRepository:
    return PlanRepository(session)


def get_promotion_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> PromotionRepository:
    return PromotionRepository(session)


def get_store_feature_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> StoreFeatureRepository:
    return StoreFeatureRepository(session)


def get_payment_request_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> PaymentRequestRepository:
    return PaymentRequestRepository(session)


def get_platform_audit_log_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> PlatformAuditLogRepository:
    return PlatformAuditLogRepository(session)


def get_billing_audit_log_repo(
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> BillingAuditLogRepository:
    return BillingAuditLogRepository(session)


async def get_current_user_context(
    request: Request,
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
    session: AsyncSession = Depends(get_db_session, scope="function"),
) -> CurrentUserContext:
    requested_store = request.headers.get(STORE_HEADER)
    context = await _resolve_user_context(
        raw_user, user_repo, store_repo, membership_repo, requested_store, request.headers.get(BRANCH_HEADER)
    )
    # El negocio que propone el navegador (opcional) tiene que ser el de la persona.
    check_requested_store(requested_store, context.store_id)
    # Fase 3a: todo lo de esta petición (lo que se guarda, el stock, la caja, las ventas
    # que se leen) es de su sucursal. La sesión es la misma que usan los repositorios.
    set_request_branch(session, context.store_id, context.branch_id, is_primary=context.branch_is_primary)
    # Modo consulta: bloqueo por defecto de escrituras (subscription_policy.py).
    enforce_subscription_policy(
        request, access_level=context.access_level, role=context.role, reason=context.access_reason
    )
    return context


async def _resolve_user_context(
    raw_user: dict,
    user_repo: UserRepository,
    store_repo: StoreRepository,
    membership_repo: MembershipRepository | None = None,
    requested_store: str | None = None,
    requested_branch: str | None = None,
) -> CurrentUserContext:
    try:
        use_case = GetCurrentUserContextUseCase(
            user_repo,
            store_repo if not settings.DEBUG else None,
            membership_repo,
        )
        return await use_case.execute(raw_user, requested_store, requested_branch)
    except UnauthorizedError as exc:
        if not settings.DEBUG or exc.detail != "Usuario local no encontrado":
            raise
        user_id = UUID(str(raw_user["id"]))
        user = await user_repo.get_by_id(user_id)
        if user is not None:
            return CurrentUserContext(
                id=user.id,
                email=user.email,
                store_id=user.store_id,
                full_name=user.full_name,
                role=user.role,
                is_active=user.is_active,
            )
        store_id = raw_user.get("store_id")
        if store_id is None:
            store_id = DEV_STORE_ID
        store = await store_repo.get_by_id(UUID(str(store_id)))
        if store is None:
            await store_repo.save(Store(id=UUID(str(store_id)), name="Dev Store"))
        user = await EnsureLocalUserUseCase(user_repo, store_repo).execute(
            EnsureLocalUserInput(
                user_id=user_id,
                email=str(raw_user.get("email") or "dev@local.dev"),
                store_id=UUID(str(store_id)),
                full_name=raw_user.get("full_name"),
                role=str(raw_user.get("role") or "owner"),
            )
        )
        return CurrentUserContext(
            id=user.id,
            email=user.email,
            store_id=user.store_id,
            full_name=user.full_name,
            role=user.role,
            is_active=user.is_active,
        )


async def require_active_user(user: CurrentUserContext = Depends(get_current_user_context)) -> CurrentUserContext:
    if not user.is_active:
        raise UnauthorizedError("Usuario inactivo")
    return user


def _permission_dependency(permission: StorePermission):
    async def require_permission(user: CurrentUserContext = Depends(require_active_user)) -> CurrentUserContext:
        if not user.can(permission):
            # Mismo texto que antes de los permisos (plan de sucursales §9: la API no cambia).
            raise ForbiddenError("Permiso requerido: owner")
        return user

    require_permission.permission = permission  # type: ignore[attr-defined]
    return require_permission


# Una dependencia por permiso (la misma función siempre): FastAPI la resuelve una vez
# por petición aunque una ruta la pida dos veces.
_PERMISSION_DEPENDENCIES = {permission: _permission_dependency(permission) for permission in StorePermission}


def require_permission(permission: StorePermission):
    """Exige un permiso del negocio (store_permissions.py), nunca un rol."""
    return _PERMISSION_DEPENDENCIES[permission]


async def get_void_rights(
    user: CurrentUserContext = Depends(require_active_user),
    store_repo: StoreRepository = Depends(get_store_repo),
    business_day_repo: StoreBusinessDayRepository = Depends(get_store_business_day_repo),
) -> VoidRights:
    """Qué ventas puede anular esta persona (void_rights.py). No se niega: lo usan
    también las lecturas de ventas para decir si se muestra el botón."""
    user_id = UUID(str(user.id))
    # El Dueño en todas; los demás solo en sus sucursales (resolve_branch: None = todas).
    branches = user.branch_ids
    if user.can(StorePermission.SALES_VOID):
        return VoidRights(user_id=user_id, any_sale=True, branch_ids=branches)
    if user.role != "cashier":
        return VoidRights(user_id=user_id)
    store = await store_repo.get_by_id(UUID(str(user.store_id)))
    if store is None or not can_with_grants(user.role, StorePermission.SALES_VOID_OWN, store.cashier_permissions):
        return VoidRights(user_id=user_id)
    open_day = await business_day_repo.get_open_by_store(store.id)
    return VoidRights(
        user_id=user_id, own_open_day=True, open_business_day_id=open_day.id if open_day else None, branch_ids=branches
    )


async def require_void_rights(rights: VoidRights = Depends(get_void_rights)) -> VoidRights:
    """Anular: el Dueño cualquier venta; el Cajero solo si el dueño se lo dio (con sus
    límites, que revisa el caso de uso). Sin ninguno, el 403 de siempre."""
    if not rights.allowed:
        raise ForbiddenError("Permiso requerido: owner")
    return rights


# El mapa de permisos por ruta (test_store_permissions.py) la sigue viendo como "sales.void".
require_void_rights.permission = StorePermission.SALES_VOID  # type: ignore[attr-defined]


def _client_ip(request: Request) -> str | None:
    """Para la auditoría: la IP que dejó el proxy de confianza (presentation/client_ip.py)."""
    ip = client_ip(request)
    return None if ip == UNKNOWN else ip[:64]


async def get_platform_actor(
    request: Request,
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
) -> PlatformActor:
    """Personal de la plataforma. No evalua la tienda propia (PLAN.md §9.3)."""
    return await GetPlatformActorUseCase(user_repo).execute(
        UUID(str(raw_user["id"])),
        ip=_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )


def require_platform_permission(*permissions: PlatformPermission):
    """Exige al menos uno de los permisos. Toda ruta /platform/* lo usa."""

    async def require_platform_permission(
        request: Request, actor: PlatformActor = Depends(get_platform_actor)
    ) -> PlatformActor:
        # Por persona (no por IP): en memoria de cada worker, como los demás límites.
        writes = request.method not in ("GET", "HEAD", "OPTIONS")
        limiter = platform_write_rate_limiter if writes else platform_read_rate_limiter
        enforce(limiter, str(actor.id), "Demasiadas acciones seguidas. Intenta de nuevo en {wait}.", kind="platform")
        if not any(actor.can(p) for p in permissions):
            raise ForbiddenError("Tu rol en la plataforma no permite esta acción")
        return actor

    return require_platform_permission


def get_photo_storage() -> IPhotoStorage:
    return CloudinaryPhotoStorage()


_r2_storage: R2PhotoStorage | None = None


def get_r2_storage() -> R2PhotoStorage | None:
    """R2 si las cinco variables están; si no, None (todo va a Cloudinary)."""
    global _r2_storage
    if not settings.R2_ENABLED:
        return None
    if _r2_storage is None:
        _r2_storage = R2PhotoStorage(
            endpoint=settings.R2_ENDPOINT,
            bucket=settings.R2_BUCKET,
            access_key_id=settings.R2_ACCESS_KEY_ID,
            secret_access_key=settings.R2_SECRET_ACCESS_KEY,
            public_url=settings.R2_PUBLIC_URL,
        )
    return _r2_storage


def get_photo_storages(
    cloudinary: IPhotoStorage = Depends(get_photo_storage),
    r2: R2PhotoStorage | None = Depends(get_r2_storage),
) -> PhotoStorages:
    return PhotoStorages(cloudinary, r2)


def get_photo_provider_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> PhotoProviderRepository:
    return PhotoProviderRepository(session)


def get_user_invitation_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> UserInvitationRepository:
    return UserInvitationRepository(session)


def get_auth_account_remover():
    """Fase B2: borra el acceso en Supabase al ejecutar un borrado de cuenta (los tests lo cambian)."""
    from src.infrastructure.auth.auth_account_remover import SupabaseAuthAccountRemover

    return SupabaseAuthAccountRemover()


def get_email_sender() -> IEmailSender:
    return build_email_sender()
