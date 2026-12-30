import ipaddress
from contextlib import AbstractContextManager, nullcontext
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.countries import country_of
from src.application.dto.storefront_dto import (
    PublicPickupBranchDTO,
    PublicStorefrontCategoryDTO,
    PublicStorefrontDTO,
    PublicStorefrontFeaturedDTO,
    PublicStorefrontProductDTO,
    PublicStorefrontProductListDTO,
)
from src.application.dto.storefront_request_dto import (
    CreateStorefrontOrderDTO,
    CreateStorefrontRequestDTO,
    StorefrontOrderResponseDTO,
    StorefrontRequestResponseDTO,
)
from src.application.dto.storefront_settings_dto import storefront_settings_of
from src.application.exceptions import NotFoundError
from src.application.use_cases.branches.store_feature import MULTI_BRANCH, store_feature
from src.domain.entities.branch import Branch
from src.infrastructure.database.branch_defaults import use_branch
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.application.use_cases.storefront.get_public_storefront import (
    GetPublicStorefrontUseCase,
)
from src.application.use_cases.storefront.list_public_categories import (
    ListPublicCategoriesUseCase,
)
from src.application.use_cases.storefront.list_public_products import (
    GetPublicProductUseCase,
    ListFeaturedProductsUseCase,
    ListPublicProductsUseCase,
)
from src.application.use_cases.storefront_requests.create_storefront_request import (
    CreateStorefrontOrderInput,
    CreateStorefrontOrderUseCase,
    CreateStorefrontRequestInput,
    CreateStorefrontRequestUseCase,
    StorefrontOrderLineInput,
)
from src.infrastructure.database.repositories.product_category_repository import (
    ProductCategoryRepository,
)
from src.infrastructure.database.repositories.product_repository import ProductRepository
from src.infrastructure.database.repositories.storefront_request_repository import (
    StorefrontRequestRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    storefront_ip_rate_limiter,
    storefront_request_rate_limiter,
    storefront_slug_rate_limiter,
)
from src.infrastructure.services.photo_storages import is_hosted_photo_url
from src.presentation.dependencies import (
    get_branch_repo,
    get_db_session,
    get_plan_repo,
    get_store_feature_repo,
    get_product_category_repo,
    get_product_repo,
    get_storefront_request_repo,
    get_store_repo,
)

router = APIRouter(prefix="/public/storefront", tags=["public"])


def _servable_image(url: str | None) -> str | None:
    # La web solo carga imagenes de Cloudinary y de nuestro R2 (CSP img-src). Un logo/banner
    # guardado como URL externa antes de que se subieran se veria roto: se omite.
    return url if is_hosted_photo_url(url) else None


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _is_internal_call(request: Request) -> bool:
    """El servidor web pidiendo por la red interna, no un visitante.

    Las paginas del catalogo se arman en el servidor de Next, que llama a la
    API sin X-Forwarded-For (sus fetch se cachean por URL, no pueden llevar la
    IP de cada visitante). Limitar esas llamadas por IP sumaba a todos los
    visitantes de todas las tiendas en un solo cupo. Lo que llega de internet
    pasa por el proxy, que agrega X-Forwarded-For, y sigue limitado por IP.
    """
    if request.headers.get("x-forwarded-for") or request.client is None:
        return False
    try:
        address = ipaddress.ip_address(request.client.host)
    except ValueError:
        return False
    return address.is_private or address.is_loopback


def _check_rate_limit(request: Request, slug: str) -> None:
    if not _is_internal_call(request) and not storefront_ip_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiadas solicitudes. Intenta nuevamente en unos minutos.")
    if not storefront_slug_rate_limiter.is_allowed(slug):
        raise HTTPException(status_code=429, detail="Este catálogo está recibiendo mucho tráfico. Intenta nuevamente en unos minutos.")


PICKUP_GONE = "Esa sucursal ya no recibe pedidos. Elige otra."


class Pickup:
    """Dónde se recoge (Fase 3d, plan §6.9). Con 2 o más sucursales activas y Multi-sucursal,
    el cliente elige una: ve el stock de esa sucursal y su pedido le llega a ella. Si no, nada
    cambia (la Principal, como siempre)."""

    def __init__(
        self,
        session: AsyncSession = Depends(get_db_session, scope="function"),
        store_repo: StoreRepository = Depends(get_store_repo),
        branch_repo: BranchRepository = Depends(get_branch_repo),
        plan_repo: PlanRepository = Depends(get_plan_repo),
        feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    ):
        self._session = session
        self._store_repo = store_repo
        self._branch_repo = branch_repo
        self._plan_repo = plan_repo
        self._feature_repo = feature_repo

    async def choices(self, store_id: UUID) -> list[Branch]:
        active = [b for b in await self._branch_repo.list_by_store(store_id) if b.is_active]
        if len(active) < 2:
            return []
        state = await store_feature(self._store_repo, self._plan_repo, self._feature_repo, store_id, MULTI_BRANCH)
        return active if state.active else []

    async def scope(self, slug: str, branch_id: UUID | None, *, strict: bool = False) -> AbstractContextManager:
        """Lecturas y escrituras de la petición en la sucursal elegida. Una que ya no está
        (página vieja): al mirar, la Principal; al pedir (`strict`), 400."""
        if branch_id is None:
            return nullcontext()
        store = (await GetPublicStorefrontUseCase(self._store_repo).execute(slug)).store
        chosen = next((b for b in await self.choices(store.id) if b.id == branch_id), None)
        if chosen is None:
            if strict:
                raise HTTPException(status_code=400, detail=PICKUP_GONE)
            return nullcontext()
        return use_branch(self._session, store.id, chosen.id, is_primary=chosen.is_primary)


@router.get("/{slug}", response_model=PublicStorefrontDTO)
async def get_storefront(
    slug: str,
    request: Request,
    store_repo: StoreRepository = Depends(get_store_repo),
    pickup: Pickup = Depends(),
):
    _check_rate_limit(request, slug)
    try:
        result = await GetPublicStorefrontUseCase(store_repo).execute(slug)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e

    store = result.store
    return PublicStorefrontDTO(
        name=store.name,
        tier=store.storefront_tier,
        logo_url=_servable_image(store.storefront_logo_url),
        banner_url=_servable_image(store.storefront_banner_url),
        color_primary=store.storefront_color_primary,
        color_secondary=store.storefront_color_secondary,
        description=store.storefront_description,
        whatsapp=store.storefront_whatsapp or store.phone,
        payment_qr_url=store.storefront_payment_qr_url,
        payment_instructions=store.storefront_payment_instructions,
        timezone=store.timezone,
        currency=store.currency,
        locale=store.locale,
        phone_prefix=country_of(store.country).phone_prefix,
        settings=storefront_settings_of(store),
        pickup_branches=[
            PublicPickupBranchDTO(id=b.id, name=b.name, address=b.address) for b in await pickup.choices(store.id)
        ],
    )


@router.get("/{slug}/categories", response_model=list[PublicStorefrontCategoryDTO])
async def list_storefront_categories(
    slug: str,
    request: Request,
    store_repo: StoreRepository = Depends(get_store_repo),
    category_repo: ProductCategoryRepository = Depends(get_product_category_repo),
):
    _check_rate_limit(request, slug)
    try:
        results = await ListPublicCategoriesUseCase(store_repo, category_repo).execute(slug)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e

    return [
        PublicStorefrontCategoryDTO(id=r.category.id, name=r.category.name, product_count=r.product_count)
        for r in results
    ]


@router.get("/{slug}/products", response_model=PublicStorefrontProductListDTO)
async def list_storefront_products(
    slug: str,
    request: Request,
    q: str | None = Query(default=None, max_length=100),
    category_id: UUID | None = Query(default=None),
    on_sale: bool = Query(default=False),
    sort: Literal["name", "price_asc", "price_desc", "popular"] = Query(default="name"),
    # La plantilla "lista" muestra hasta 200 productos por pagina, agrupados.
    limit: int = Query(default=24, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    branch: UUID | None = Query(default=None),
    store_repo: StoreRepository = Depends(get_store_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
    pickup: Pickup = Depends(),
):
    _check_rate_limit(request, slug)
    try:
        with await pickup.scope(slug, branch):
            result = await ListPublicProductsUseCase(store_repo, product_repo).execute(
                slug, q=q, category_id=category_id, on_sale=on_sale, sort=sort, limit=limit, offset=offset
            )
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e

    show_low_stock = storefront_settings_of(result.store).stock_display == "all"
    return PublicStorefrontProductListDTO(
        items=[PublicStorefrontProductDTO.from_product(p, show_low_stock=show_low_stock) for p in result.items],
        total=result.total,
        limit=limit,
        offset=offset,
    )


@router.get("/{slug}/featured", response_model=PublicStorefrontFeaturedDTO)
async def list_storefront_featured(
    slug: str,
    request: Request,
    branch: UUID | None = Query(default=None),
    store_repo: StoreRepository = Depends(get_store_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
    pickup: Pickup = Depends(),
):
    _check_rate_limit(request, slug)
    try:
        with await pickup.scope(slug, branch):
            result = await ListFeaturedProductsUseCase(store_repo, product_repo).execute(slug)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e

    show_low_stock = storefront_settings_of(result.store).stock_display == "all"
    return PublicStorefrontFeaturedDTO(
        items=[PublicStorefrontProductDTO.from_product(p, show_low_stock=show_low_stock) for p in result.items],
        source=result.source,
    )


@router.get("/{slug}/products/{product_id}", response_model=PublicStorefrontProductDTO)
async def get_storefront_product(
    slug: str,
    product_id: UUID,
    request: Request,
    branch: UUID | None = Query(default=None),
    store_repo: StoreRepository = Depends(get_store_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
    pickup: Pickup = Depends(),
):
    _check_rate_limit(request, slug)
    try:
        with await pickup.scope(slug, branch):
            result = await GetPublicProductUseCase(store_repo, product_repo).execute(slug, product_id)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e

    show_low_stock = storefront_settings_of(result.store).stock_display == "all"
    return PublicStorefrontProductDTO.from_product(result.product, show_low_stock=show_low_stock)


@router.post(
    "/{slug}/products/{product_id}/requests",
    response_model=StorefrontRequestResponseDTO,
    status_code=201,
)
async def create_storefront_request(
    slug: str,
    product_id: UUID,
    dto: CreateStorefrontRequestDTO,
    request: Request,
    store_repo: StoreRepository = Depends(get_store_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
    request_repo: StorefrontRequestRepository = Depends(get_storefront_request_repo),
    pickup: Pickup = Depends(),
):
    _check_rate_limit(request, slug)
    if not storefront_request_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiadas solicitudes. Intenta nuevamente en unos minutos.")

    try:
        with await pickup.scope(slug, dto.branch_id, strict=True):
            result = await CreateStorefrontRequestUseCase(store_repo, product_repo, request_repo).execute(
                CreateStorefrontRequestInput(
                    slug=slug,
                    product_id=product_id,
                    customer_name=dto.customer_name,
                    customer_phone=dto.customer_phone,
                    note=dto.note,
                )
            )
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e

    return result


@router.post("/{slug}/orders", response_model=StorefrontOrderResponseDTO, status_code=201)
async def create_storefront_order(
    slug: str,
    dto: CreateStorefrontOrderDTO,
    request: Request,
    store_repo: StoreRepository = Depends(get_store_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
    request_repo: StorefrontRequestRepository = Depends(get_storefront_request_repo),
    pickup: Pickup = Depends(),
):
    _check_rate_limit(request, slug)
    if not storefront_request_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiadas solicitudes. Intenta nuevamente en unos minutos.")

    try:
        # Fase 3d: disponibilidad y pedido en la sucursal elegida (sin ella, la Principal).
        with await pickup.scope(slug, dto.branch_id, strict=True):
            return await CreateStorefrontOrderUseCase(store_repo, product_repo, request_repo).execute(
                CreateStorefrontOrderInput(
                    slug=slug,
                    items=[StorefrontOrderLineInput(product_id=i.product_id, quantity=i.quantity) for i in dto.items],
                    customer_name=dto.customer_name,
                    customer_phone=dto.customer_phone,
                    note=dto.note,
                    delivery_method=dto.delivery_method,
                )
            )
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
