"""Pedir el borrado de la cuenta (fase B2, docs/mobile/PLAN.md §8).

La persona:
- `GET /me/account-deletion`: su pedido abierto (si hay) y qué pasaría con cada tienda.
- `POST /me/account-deletion`: pedirlo (desde la web o la app). Pedir dos veces devuelve el mismo.
- `DELETE /me/account-deletion`: cancelarlo dentro de los 30 días.

No pasan por el contexto de una tienda (como `/me/memberships`): se puede pedir o cancelar
aunque la tienda esté en solo lectura, archivada o bloqueada.

La plataforma (`/platform/account-deletions`): ver los pedidos (quien lee tiendas) y, solo el
rol admin, descargar la exportación, rechazar con motivo o ejecutar el borrado.
"""

import logging
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.exceptions import ConflictError, NotFoundError, UnauthorizedError
from src.application.use_cases.account_deletion.export import build_account_export
from src.application.use_cases.account_deletion.service import AccountDeletionService, StoreImpact
from src.application.use_cases.exports.export_cash_movements_csv import ExportCashMovementsCsvUseCase
from src.application.use_cases.exports.export_products_csv import ExportProductsCsvUseCase
from src.application.use_cases.exports.export_sales_csv import ExportSalesCsvUseCase
from src.application.use_cases.exports.export_stock_movements_csv import ExportStockMovementsCsvUseCase
from src.application.use_cases.platform.account_mail import (
    AccountMailer,
    deletion_completed_mail,
    deletion_rejected_mail,
    deletion_requested_mail,
    deletion_staff_mail,
    staff_recipients,
)
from src.application.use_cases.platform.audit import PlatformAction, PlatformAuditor
from src.domain.entities.account_deletion import AccountDeletionRequest
from src.domain.entities.platform_access import PlatformPermission as P
from src.infrastructure.database.account_purge import SqlAccountPurger
from src.infrastructure.database.repositories.account_deletion_repository import AccountDeletionRepository
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.platform_audit_log_repository import PlatformAuditLogRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.services.cloudinary.photo_storage import parse_public_id_from_url
from src.presentation.dependencies import (
    get_auth_account_remover,
    get_cash_movement_repo,
    get_current_user,
    get_db_session,
    get_email_sender,
    get_membership_repo,
    get_photo_storage,
    get_platform_audit_log_repo,
    get_product_repo,
    get_sale_repo,
    get_stock_movement_repo,
    get_store_repo,
    get_user_repo,
    require_platform_permission,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["account-deletion"])


def get_account_deletion_repo(session: AsyncSession = Depends(get_db_session, scope="function")) -> AccountDeletionRepository:
    return AccountDeletionRepository(session)


def _service(requests, memberships, stores, users) -> AccountDeletionService:
    return AccountDeletionService(requests, memberships, stores, users)


class StoreImpactDTO(BaseModel):
    store_id: UUID
    name: str
    role: str
    deleted: bool


class DeletionRequestDTO(BaseModel):
    id: UUID
    status: str
    source: str
    reason: str | None = None
    requested_at: datetime
    scheduled_for: datetime
    cancelled_at: datetime | None = None
    decided_at: datetime | None = None
    decision_note: str | None = None


class MyDeletionDTO(BaseModel):
    request: DeletionRequestDTO | None = None
    # Lo último que se respondió (un rechazo), para mostrar el motivo.
    last: DeletionRequestDTO | None = None
    stores: list[StoreImpactDTO]


def _view(r: AccountDeletionRequest | None) -> DeletionRequestDTO | None:
    return DeletionRequestDTO(**{k: getattr(r, k) for k in DeletionRequestDTO.model_fields}) if r else None


def _impact(items: list[StoreImpact]) -> list[StoreImpactDTO]:
    return [StoreImpactDTO(**i.__dict__) for i in items]


async def _person(raw_user: dict, user_repo: UserRepository):
    user = await user_repo.get_by_id(UUID(str(raw_user["id"])))
    if user is None:
        raise UnauthorizedError("Usuario local no encontrado")
    return user


async def _mine(service: AccountDeletionService, requests: AccountDeletionRepository, user_id: UUID) -> MyDeletionDTO:
    pending = await service.current(user_id)
    latest = await requests.latest_for_user(user_id)
    last = latest if latest is not None and latest.status == "rejected" and pending is None else None
    return MyDeletionDTO(request=_view(pending), last=_view(last), stores=_impact(await service.impact(user_id)))


@router.get("/me/account-deletion", response_model=MyDeletionDTO)
async def my_account_deletion(
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
):
    user = await _person(raw_user, user_repo)
    return await _mine(_service(requests, memberships, stores, user_repo), requests, user.id)


class RequestDeletionDTO(BaseModel):
    source: Literal["web", "app"] = "web"
    reason: str | None = Field(default=None, max_length=500)


@router.post("/me/account-deletion", response_model=MyDeletionDTO, status_code=201)
async def request_account_deletion(
    dto: RequestDeletionDTO,
    background: BackgroundTasks,
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
    email_sender=Depends(get_email_sender),
):
    user = await _person(raw_user, user_repo)
    service = _service(requests, memberships, stores, user_repo)
    before = await service.current(user.id)
    request = await service.request(user, source=dto.source, reason=dto.reason)
    if before is None:
        impact = await service.impact(user.id)
        deleted = [s.name for s in impact if s.deleted]
        logger.info(
            "account_deletion.requested",
            extra={"user_id": str(user.id), "request_id": str(request.id), "stores_deleted": len(deleted)},
        )
        mailer = AccountMailer(email_sender)
        background.add_task(mailer.send, deletion_requested_mail(user.email, request.scheduled_for, deleted))
        staff = await staff_recipients(user_repo, P.ACCOUNTS_DELETE)
        if staff:
            background.add_task(mailer.send, deletion_staff_mail(staff, user.email, request.scheduled_for, len(deleted)))
    return await _mine(service, requests, user.id)


@router.delete("/me/account-deletion", response_model=MyDeletionDTO)
async def cancel_account_deletion(
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
):
    user = await _person(raw_user, user_repo)
    service = _service(requests, memberships, stores, user_repo)
    request = await service.cancel(user.id)
    logger.info("account_deletion.cancelled", extra={"user_id": str(user.id), "request_id": str(request.id)})
    return await _mine(service, requests, user.id)


# --- Plataforma ----------------------------------------------------------------------------


class PlatformDeletionDTO(DeletionRequestDTO):
    user_id: UUID
    user_email: str
    decided_by_email: str | None = None
    exported_at: datetime | None = None
    exported_by_email: str | None = None
    completed_at: datetime | None = None
    auth_deleted_at: datetime | None = None
    due: bool
    stores: list[StoreImpactDTO]
    deleted_store_count: int


class PlatformDeletionListDTO(BaseModel):
    items: list[PlatformDeletionDTO]
    pending_count: int


async def _platform_view(r: AccountDeletionRequest, service: AccountDeletionService, now: datetime) -> PlatformDeletionDTO:
    base = {k: getattr(r, k) for k in DeletionRequestDTO.model_fields}
    extra = {k: getattr(r, k) for k in PlatformDeletionDTO.model_fields if k not in base and hasattr(r, k)}
    stores = _impact(await service.impact(r.user_id)) if r.is_pending else []
    return PlatformDeletionDTO(
        **base,
        **{k: v for k, v in extra.items() if k not in ("stores",)},
        due=r.is_pending and r.is_due(now),
        stores=stores,
        deleted_store_count=len(r.store_ids),
    )


@router.get("/platform/account-deletions", response_model=PlatformDeletionListDTO)
async def list_account_deletions(
    status: Literal["pending", "cancelled", "rejected", "completed", "all"] = "pending",
    _actor=Depends(require_platform_permission(P.STORES_READ)),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
):
    service = _service(requests, memberships, stores, user_repo)
    now = datetime.now(UTC)
    items = await requests.list_by_status(None if status == "all" else status)
    pending = items if status == "pending" else await requests.list_by_status("pending")
    return PlatformDeletionListDTO(
        items=[await _platform_view(r, service, now) for r in items], pending_count=len(pending)
    )


@router.post("/platform/account-deletions/{request_id}/export")
async def export_account(
    request_id: UUID,
    actor=Depends(require_platform_permission(P.ACCOUNTS_DELETE)),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    product_repo=Depends(get_product_repo),
    sale_repo=Depends(get_sale_repo),
    cash_repo=Depends(get_cash_movement_repo),
    stock_repo=Depends(get_stock_movement_repo),
):
    """El ZIP con lo de cada tienda que se borra. Queda registrado: sin él no se puede ejecutar."""
    service = _service(requests, memberships, stores, user_repo)
    request = await service.mark_exported(request_id, by_email=actor.email)
    person = await user_repo.get_by_id(request.user_id)
    cash = ExportCashMovementsCsvUseCase(cash_repo)
    data = await build_account_export(
        request=request,
        full_name=person.full_name if person else None,
        impact=await service.impact(request.user_id),
        store_created_at=stores.created_at,
        products=ExportProductsCsvUseCase(product_repo).execute,
        sales=ExportSalesCsvUseCase(sale_repo).execute,
        cash_movements=lambda store_id, start, end: cash.execute(store_id, start, end, "all"),
        stock_movements=ExportStockMovementsCsvUseCase(stock_repo).execute,
    )
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.ACCOUNT_DELETION_EXPORTED, after={"request_id": str(request.id), "bytes": len(data)}
    )
    filename = f"cuenta-{request.id.hex[:8]}.zip"
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )


class RejectDTO(BaseModel):
    note: str = Field(min_length=3, max_length=500)


@router.post("/platform/account-deletions/{request_id}/reject", response_model=PlatformDeletionDTO)
async def reject_account_deletion(
    request_id: UUID,
    dto: RejectDTO,
    background: BackgroundTasks,
    actor=Depends(require_platform_permission(P.ACCOUNTS_DELETE)),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    email_sender=Depends(get_email_sender),
):
    service = _service(requests, memberships, stores, user_repo)
    request = await service.reject(request_id, note=dto.note, by_email=actor.email)
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.ACCOUNT_DELETION_REJECTED, after={"request_id": str(request.id)}, reason=dto.note
    )
    background.add_task(AccountMailer(email_sender).send, deletion_rejected_mail(request.user_email, dto.note))
    return await _platform_view(request, service, datetime.now(UTC))


class ExecuteDTO(BaseModel):
    confirm_email: str = Field(min_length=3, max_length=255)


class ExecuteResultDTO(BaseModel):
    request: PlatformDeletionDTO
    deleted_stores: int
    left_stores: int
    rows: dict[str, int]
    # False: los datos se borraron pero el acceso (Supabase) no; usar "Reintentar acceso".
    auth_deleted: bool


async def _remove_auth(request_id: UUID, user_id: UUID, remover, service, session: AsyncSession) -> bool:
    try:
        await remover.delete_user(user_id)
    except Exception:
        logger.exception("account_deletion.auth_failed", extra={"request_id": str(request_id)})
        return False
    await service.mark_auth_deleted(request_id)
    await session.commit()
    return True


async def _delete_photos(urls: list[str], storage) -> None:
    for url in urls:
        public_id = parse_public_id_from_url(url)
        if not public_id:
            continue
        try:
            await storage.delete(public_id)
        except Exception:
            logger.warning("account_deletion.photo_not_deleted", extra={"public_id": public_id})


@router.post("/platform/account-deletions/{request_id}/execute", response_model=ExecuteResultDTO)
async def execute_account_deletion(
    request_id: UUID,
    dto: ExecuteDTO,
    background: BackgroundTasks,
    actor=Depends(require_platform_permission(P.ACCOUNTS_DELETE)),
    session: AsyncSession = Depends(get_db_session, scope="function"),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    email_sender=Depends(get_email_sender),
    photo_storage=Depends(get_photo_storage),
    auth_remover=Depends(get_auth_account_remover),
):
    """Borra de verdad. Primero se guarda todo lo de la base (una transacción); recién después
    se borra el acceso en Supabase, para no dejar a alguien sin poder entrar con sus datos aún
    guardados si algo falla a mitad."""
    service = _service(requests, memberships, stores, user_repo)
    pending = await requests.get(request_id)
    email = pending.user_email if pending else ""
    result = await service.execute(
        request_id, purger=SqlAccountPurger(session), confirm_email=dto.confirm_email, by_email=actor.email
    )
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.ACCOUNT_DELETION_EXECUTED,
        after={
            "request_id": str(result.request.id),
            "user_id": str(result.request.user_id),
            "deleted_store_ids": [str(s) for s in result.deleted_store_ids],
            "left_store_ids": [str(s) for s in result.left_store_ids],
            "rows": result.rows,
        },
    )
    await session.commit()
    logger.info(
        "account_deletion.executed",
        extra={"request_id": str(request_id), "stores_deleted": len(result.deleted_store_ids)},
    )
    auth_deleted = await _remove_auth(request_id, result.request.user_id, auth_remover, service, session)
    mailer = AccountMailer(email_sender)
    background.add_task(mailer.send, deletion_completed_mail(email))
    if result.photo_urls:
        background.add_task(_delete_photos, result.photo_urls, photo_storage)
    request = await requests.get(request_id)
    return ExecuteResultDTO(
        request=await _platform_view(request, service, datetime.now(UTC)),
        deleted_stores=len(result.deleted_store_ids),
        left_stores=len(result.left_store_ids),
        rows=result.rows,
        auth_deleted=auth_deleted,
    )


@router.post("/platform/account-deletions/{request_id}/retry-auth", response_model=PlatformDeletionDTO)
async def retry_auth_removal(
    request_id: UUID,
    actor=Depends(require_platform_permission(P.ACCOUNTS_DELETE)),
    session: AsyncSession = Depends(get_db_session, scope="function"),
    requests: AccountDeletionRepository = Depends(get_account_deletion_repo),
    memberships: MembershipRepository = Depends(get_membership_repo),
    stores: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    auth_remover=Depends(get_auth_account_remover),
):
    """Si al ejecutar no se pudo borrar el acceso (Supabase caído), se reintenta solo eso."""
    service = _service(requests, memberships, stores, user_repo)
    request = await requests.get(request_id)
    if request is None:
        raise NotFoundError("Pedido no encontrado")
    if request.status != "completed":
        raise ConflictError("Solo se reintenta en un borrado ya ejecutado")
    if request.auth_deleted_at is None and not await _remove_auth(request_id, request.user_id, auth_remover, service, session):
        raise ConflictError("Todavía no se pudo borrar el acceso. Vuelve a intentar en unos minutos.")
    return await _platform_view(await requests.get(request_id), service, datetime.now(UTC))
