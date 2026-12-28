"""Borrar los datos de una tienda y dejar anónima a una persona (fase B2).

Todo corre en la transacción de quien llama: si algo falla, no se borra nada.

- Cada tabla con `store_id` está en PURGED (se borra) o en KEPT (se queda: cobros y registros
  de la plataforma). Un test falla si aparece una tabla nueva que no está en ninguna, para que
  nadie se olvide de decidir qué pasa con ella al borrar una cuenta.
- Se borra en el orden de las llaves foráneas (hijas primero), tomado de los modelos.
- La fila de la tienda no se borra: la necesitan los cobros. Queda sin nombre ni contacto,
  archivada, exenta de cobro y con `deleted_at`.
- La fila de la persona tampoco: las ventas y movimientos de otras tiendas la nombran como
  autora. Queda con un correo que no existe, sin nombre ni clave, e inactiva.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import Table, delete, func, inspect, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

import src.infrastructure.database.models  # noqa: F401  (registra todos los modelos)
from src.domain.entities.account_deletion import (
    DELETED_STORE_NAME,
    DELETED_USER_NAME,
    anonymous_email,
    mask_email,
)
from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.models.user_invitation_model import UserInvitationModel  # noqa: F401

# Datos del negocio: se borran con la tienda.
PURGED = frozenset(
    {
        "batch_consumptions",
        "branches",
        "cash_movements",
        "held_sync_changes",
        "import_jobs",
        "membership_branches",
        "memberships",
        "product_batches",
        "product_categories",
        "product_locations",
        "product_stock",
        "products",
        "promotion_stores",
        "sales",
        "stock_loads",
        "stock_movements",
        "stock_transfer_item_batches",
        "stock_transfer_items",
        "stock_transfers",
        "store_business_day_events",
        "store_business_days",
        "store_features",
        "store_locations",
        "storefront_requests",
        "sync_changes",
        "user_invitation_branches",
        "user_invitations",
    }
)
# Se quedan con la tienda anónima: lo que se cobró y pagó, y quién hizo qué en la plataforma.
KEPT = frozenset(
    {
        "billing_audit_log",
        "billing_charges",
        "billing_notifications",
        "billing_payments",
        "payment_requests",
        "platform_audit_log",
        "store_requests",
    }
)
# Hijas sin `store_id`: se borran por su madre.
CHILDREN = {
    "sale_items": ("sale_id", "sales"),
    "storefront_request_items": ("request_id", "storefront_requests"),
}
# Copias viejas sin modelo (migración 069): se borran si existen.
LEGACY_BY_STORE = ("legacy_products_stock", "legacy_users_store")

STORE_PHOTO_FIELDS = ("storefront_logo_url", "storefront_banner_url", "storefront_payment_qr_url")


def store_scoped_tables() -> list[Table]:
    """Las tablas de los modelos con `store_id`, hijas primero."""
    return [t for t in reversed(Base.metadata.sorted_tables) if "store_id" in t.c]


def _table(name: str) -> Table:
    return Base.metadata.tables[name]


async def _existing_tables(session: AsyncSession) -> set[str]:
    conn = await session.connection()
    return set(await conn.run_sync(lambda sync: inspect(sync).get_table_names()))


async def photo_urls(session: AsyncSession, store_id: UUID) -> list[str]:
    """Las fotos de la tienda (productos y vitrina), para borrarlas después de guardar."""
    products = _table("products")
    stores = _table("stores")
    urls = list(
        (
            await session.execute(
                select(products.c.photo_url).where(products.c.store_id == store_id, products.c.photo_url.isnot(None))
            )
        ).scalars()
    )
    row = (
        await session.execute(select(*[stores.c[f] for f in STORE_PHOTO_FIELDS]).where(stores.c.id == store_id))
    ).first()
    if row:
        urls.extend(u for u in row if u)
    return urls


async def purge_store(session: AsyncSession, store_id: UUID, now: datetime) -> dict[str, int]:
    """Borra los datos del negocio y deja la tienda anónima. Devuelve cuántas filas por tabla."""
    counts: dict[str, int] = {}
    for name, (column, parent) in CHILDREN.items():
        child, mother = _table(name), _table(parent)
        ids = select(mother.c.id).where(mother.c.store_id == store_id)
        result = await session.execute(delete(child).where(child.c[column].in_(ids)))
        counts[name] = result.rowcount or 0
    for table in store_scoped_tables():
        if table.name in PURGED:
            result = await session.execute(delete(table).where(table.c.store_id == store_id))
            counts[table.name] = result.rowcount or 0
    existing = await _existing_tables(session)
    for name in LEGACY_BY_STORE:
        if name in existing:
            # Nombre fijo de LEGACY_BY_STORE (no viene de afuera).
            result = await session.execute(text(f"DELETE FROM {name} WHERE store_id = :sid"), {"sid": store_id})
            counts[name] = result.rowcount or 0
    stores = _table("stores")
    await session.execute(
        update(stores)
        .where(stores.c.id == store_id)
        .values(
            name=DELETED_STORE_NAME,
            address=None,
            phone=None,
            billing_email=None,
            billing_nit=None,
            billing_razon_social=None,
            storefront_enabled=False,
            storefront_slug=None,
            storefront_tier="none",
            storefront_logo_url=None,
            storefront_banner_url=None,
            storefront_color_primary=None,
            storefront_color_secondary=None,
            storefront_description=None,
            storefront_whatsapp=None,
            storefront_payment_qr_url=None,
            storefront_payment_instructions=None,
            storefront_settings=None,
            is_active=False,
            access_status="archived",
            archived_at=now,
            deleted_at=now,
            deletion_requested_at=None,
            # Fuera de todo cobro y aviso (cada trabajo diario filtra por `billing_exempt`).
            billing_exempt=True,
            billing_exempt_reason="Cuenta borrada",
        )
    )
    await session.flush()
    return counts


# Correos que se reemplazan aparte: el de la cuenta (anónimo) y los contactos (se borran).
EMAIL_HANDLED_APART = {("users", "email"), ("leads", "email")}


def email_columns() -> list[tuple[Table, str]]:
    """Toda columna de correo de la base (una tabla nueva queda cubierta sola)."""
    return [
        (table, column.name)
        for table in Base.metadata.sorted_tables
        for column in table.columns
        if "email" in column.name and (table.name, column.name) not in EMAIL_HANDLED_APART
    ]


async def anonymize_user(session: AsyncSession, user_id: UUID, email: str) -> dict[str, int]:
    """Saca a la persona de todas las tiendas y borra lo que la identifica."""
    counts: dict[str, int] = {}
    memberships, membership_branches = _table("memberships"), _table("membership_branches")
    ids = select(memberships.c.id).where(memberships.c.user_id == user_id)
    result = await session.execute(delete(membership_branches).where(membership_branches.c.membership_id.in_(ids)))
    counts["membership_branches"] = result.rowcount or 0
    result = await session.execute(delete(memberships).where(memberships.c.user_id == user_id))
    counts["memberships"] = result.rowcount or 0

    lowered = (email or "").strip().lower()
    if lowered:
        invitations, invitation_branches = _table("user_invitations"), _table("user_invitation_branches")
        pending = select(invitations.c.id).where(
            func.lower(invitations.c.email) == lowered, invitations.c.accepted_by_user_id.is_(None)
        )
        await session.execute(delete(invitation_branches).where(invitation_branches.c.invitation_id.in_(pending)))
        result = await session.execute(
            delete(invitations).where(func.lower(invitations.c.email) == lowered, invitations.c.accepted_by_user_id.is_(None))
        )
        counts["user_invitations"] = result.rowcount or 0
        leads = _table("leads")
        result = await session.execute(delete(leads).where(func.lower(leads.c.email) == lowered))
        counts["leads"] = result.rowcount or 0
        requests = _table("store_requests")
        await session.execute(
            update(requests).where(requests.c.user_id == user_id).values(user_email=mask_email(lowered))
        )
        # Lo que se guarda (pagos, solicitudes, invitaciones aceptadas en otras tiendas...) no
        # queda con su correo: se enmascara en toda columna de correo que lo tenga.
        masked = 0
        for table, column in email_columns():
            result = await session.execute(
                update(table).where(func.lower(table.c[column]) == lowered).values({column: mask_email(lowered)})
            )
            masked += result.rowcount or 0
        counts["masked_emails"] = masked

    if "legacy_users_store" in await _existing_tables(session):
        await session.execute(text("DELETE FROM legacy_users_store WHERE user_id = :uid"), {"uid": user_id})

    users = _table("users")
    await session.execute(
        update(users)
        .where(users.c.id == user_id)
        .values(
            email=anonymous_email(user_id),
            full_name=DELETED_USER_NAME,
            password_hash=None,
            is_active=False,
            is_platform_admin=False,
            platform_role=None,
            last_login_at=None,
        )
    )
    await session.flush()
    return counts


class SqlAccountPurger:
    """IAccountPurger sobre la sesión de la petición."""

    def __init__(self, session: AsyncSession):
        self._session = session

    async def photo_urls(self, store_id: UUID) -> list[str]:
        return await photo_urls(self._session, store_id)

    async def purge_store(self, store_id: UUID, now: datetime) -> dict[str, int]:
        return await purge_store(self._session, store_id, now)

    async def anonymize_user(self, user_id: UUID, email: str) -> dict[str, int]:
        return await anonymize_user(self._session, user_id, email)
