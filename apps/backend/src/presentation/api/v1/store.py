import time
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.store_dto import (
    CountryOptionDTO,
    CurrencyOptionDTO,
    StoreLocaleResponseDTO,
    StoreLocaleUpdateDTO,
    StoreResponseDTO,
    StoreUpdateDTO,
)
from src.application.ports.image_validator import (
    ALLOWED_MIME_TYPES,
    validate_image_magic_bytes,
)
from src.application.ports.photo_storage import InvalidImageError
from src.application.use_cases.store.get_store import GetStoreUseCase
from src.application.use_cases.store.update_store import (
    UpdateStoreInput,
    UpdateStoreUseCase,
    refresh_storefront_tier,
)
from src.application.use_cases.store.update_store_locale import (
    UpdateStoreLocaleInput,
    UpdateStoreLocaleUseCase,
    currency_locked,
)
from src.config.settings import settings
from src.domain.entities.countries import COUNTRIES, CURRENCIES
from src.infrastructure.database.repositories.store_business_day_repository import StoreBusinessDayRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.photo_provider_repository import PhotoProviderRepository
from src.infrastructure.services.photo_storages import PhotoStorages
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.presentation.dependencies import (
    require_active_user,
    get_photo_provider_repo,
    get_photo_storages,
    get_store_business_day_repo,
    get_store_repo,
    require_permission,
)
from src.presentation.subscription_policy import allow_in_archived

router = APIRouter(prefix="/store", tags=["store"])


@router.get("", response_model=StoreResponseDTO)
@allow_in_archived
async def get_store(
    user: CurrentUserContext = Depends(require_active_user),
    repo: StoreRepository = Depends(get_store_repo),
):
    return await GetStoreUseCase(repo).execute(UUID(str(user.store_id)))


@router.patch("", response_model=StoreResponseDTO)
async def update_store(
    dto: StoreUpdateDTO,
    user: CurrentUserContext = Depends(require_active_user),
    _owner=Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: StoreRepository = Depends(get_store_repo),
):
    return await UpdateStoreUseCase(repo).execute(
        UpdateStoreInput(
            store_id=UUID(str(user.store_id)),
            name=dto.name,
            address=dto.address,
            phone=dto.phone,
            allow_percentage_discount=dto.allow_percentage_discount,
            max_percentage_discount=dto.max_percentage_discount,
            allow_manual_discount=dto.allow_manual_discount,
            max_manual_discount_amount=dto.max_manual_discount_amount,
            allow_cashier_discount_override=dto.allow_cashier_discount_override,
            cashier_permissions=dto.cashier_permissions,
            default_alert_days=dto.default_alert_days,
            storefront_enabled=dto.storefront_enabled,
            storefront_slug=dto.storefront_slug,
            storefront_color_primary=dto.storefront_color_primary,
            storefront_color_secondary=dto.storefront_color_secondary,
            storefront_description=dto.storefront_description,
            storefront_whatsapp=dto.storefront_whatsapp,
            storefront_payment_instructions=dto.storefront_payment_instructions,
            storefront_settings=(
                dto.storefront_settings.model_dump(mode="json")
                if dto.storefront_settings is not None
                else None
            ),
        )
    )


_COUNTRY_OPTIONS = [
    CountryOptionDTO(
        code=c.code,
        name=c.name,
        currency=c.currency,
        currencies=list(c.currencies),
        locale=c.locale,
        timezones=list(c.timezones),
        phone_prefix=c.phone_prefix,
        tax_id_label=c.tax_id_label,
    )
    for c in COUNTRIES.values()
]
_CURRENCY_OPTIONS = [CurrencyOptionDTO(code=c.code, name=c.name, decimals=c.decimals) for c in CURRENCIES.values()]


async def _locale_response(
    store_id: UUID, repo: StoreRepository, days: StoreBusinessDayRepository
) -> StoreLocaleResponseDTO:
    locked = await repo.lock_for_locale_change(store_id)
    if locked is None:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    store, has_sales = locked
    return StoreLocaleResponseDTO(
        country=store.country,
        currency=store.currency,
        locale=store.locale,
        timezone=store.timezone,
        currency_locked=currency_locked(store.first_business_date, has_sales),
        timezone_locked=await days.get_open_by_store(store_id) is not None,
        countries=_COUNTRY_OPTIONS,
        currencies=_CURRENCY_OPTIONS,
    )


@router.get("/locale", response_model=StoreLocaleResponseDTO)
async def get_store_locale(
    user: CurrentUserContext = Depends(require_active_user),
    _owner=Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: StoreRepository = Depends(get_store_repo),
    days: StoreBusinessDayRepository = Depends(get_store_business_day_repo),
):
    """País, moneda y zona del negocio, si se pueden cambiar y las opciones (plan
    Internacional I1)."""
    return await _locale_response(UUID(str(user.store_id)), repo, days)


@router.patch("/locale", response_model=StoreLocaleResponseDTO)
async def update_store_locale(
    dto: StoreLocaleUpdateDTO,
    user: CurrentUserContext = Depends(require_active_user),
    _owner=Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: StoreRepository = Depends(get_store_repo),
    days: StoreBusinessDayRepository = Depends(get_store_business_day_repo),
):
    """Cambia país, moneda y zona juntos. 409 si la moneda ya quedó fija (primera caja) o
    si se cambia la zona con la caja abierta."""
    store_id = UUID(str(user.store_id))
    await UpdateStoreLocaleUseCase(repo, days).execute(
        UpdateStoreLocaleInput(
            store_id=store_id,
            user_id=UUID(str(user.id)),
            country=dto.country,
            currency=dto.currency,
            timezone=dto.timezone,
        )
    )
    return await _locale_response(store_id, repo, days)


_STOREFRONT_IMAGES = {
    # ruta -> (campo de la tienda, nombre de la imagen)
    "payment-qr": ("storefront_payment_qr_url", "payment-qr"),
    "storefront-logo": ("storefront_logo_url", "storefront-logo"),
    "storefront-banner": ("storefront_banner_url", "storefront-banner"),
}


async def _read_valid_image(file: UploadFile) -> bytes:
    if not file.content_type or file.content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Formato no soportado. Usar: {', '.join(sorted(ALLOWED_MIME_TYPES))}",
        )

    # A lo sumo un byte más que el máximo: no se carga en memoria lo que igual se rechaza.
    image_bytes = await file.read(settings.MAX_IMAGE_SIZE_BYTES + 1)

    if len(image_bytes) == 0:
        raise HTTPException(status_code=400, detail="El archivo está vacío")

    if len(image_bytes) > settings.MAX_IMAGE_SIZE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"La imagen no debe superar los {settings.MAX_IMAGE_SIZE_MB} MB",
        )

    if not validate_image_magic_bytes(image_bytes):
        raise HTTPException(
            status_code=415,
            detail="El archivo no es una imagen válida (JPEG, PNG o WebP)",
        )
    return image_bytes


async def _upload_storefront_image(kind, file, user, repo, storages: PhotoStorages, providers: PhotoProviderRepository):
    field, name = _STOREFRONT_IMAGES[kind]
    store = await repo.get_by_id(UUID(str(user.store_id)))
    if not store:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")

    image_bytes = await _read_valid_image(file)
    old_url = getattr(store, field)
    # Un nombre nuevo cada vez: en R2 cada imagen se guarda en caché un año.
    public_id = f"stores/{store.id}/{name}_{int(time.time() * 1000)}"
    provider = storages.provider_for(await providers.get(store.id))
    # Primero la nueva: si la subida falla, la tienda conserva la que tenía.
    try:
        new_url = await storages.upload(provider, image_bytes, public_id)
    except InvalidImageError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="No se pudo subir la imagen. Intenta de nuevo en unos minutos.") from exc
    setattr(store, field, new_url)
    refresh_storefront_tier(store)
    saved = await repo.save(store)
    if old_url and old_url != new_url:
        await storages.delete_url(old_url, owned_prefix=f"stores/{store.id}/")
    return saved


async def _delete_storefront_image(kind, user, repo, storages: PhotoStorages):
    field, _ = _STOREFRONT_IMAGES[kind]
    store = await repo.get_by_id(UUID(str(user.store_id)))
    if not store:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")

    old_url = getattr(store, field)
    setattr(store, field, None)
    refresh_storefront_tier(store)
    saved = await repo.save(store)
    if old_url:
        await storages.delete_url(old_url, owned_prefix=f"stores/{store.id}/")
    return saved


def _register_storefront_image_routes(kind: str) -> None:
    # Las imagenes del catalogo se suben a Cloudinary o R2: el CSP de la web solo
    # permite imagenes propias, de res.cloudinary.com y de R2_PUBLIC_URL.
    async def upload(
        file: UploadFile = File(...),
        user: CurrentUserContext = Depends(require_active_user),
        _owner=Depends(require_permission(StorePermission.STORE_MANAGE)),
        repo: StoreRepository = Depends(get_store_repo),
        storages: PhotoStorages = Depends(get_photo_storages),
        providers: PhotoProviderRepository = Depends(get_photo_provider_repo),
    ):
        return await _upload_storefront_image(kind, file, user, repo, storages, providers)

    async def delete(
        user: CurrentUserContext = Depends(require_active_user),
        _owner=Depends(require_permission(StorePermission.STORE_MANAGE)),
        repo: StoreRepository = Depends(get_store_repo),
        storages: PhotoStorages = Depends(get_photo_storages),
    ):
        return await _delete_storefront_image(kind, user, repo, storages)

    name = kind.replace("-", "_")
    router.add_api_route(
        f"/{kind}", upload, methods=["POST"], response_model=StoreResponseDTO, name=f"upload_{name}"
    )
    router.add_api_route(
        f"/{kind}", delete, methods=["DELETE"], response_model=StoreResponseDTO, name=f"delete_{name}"
    )


for _kind in _STOREFRONT_IMAGES:
    _register_storefront_image_routes(_kind)
