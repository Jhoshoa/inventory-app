"""Sucursales: el local físico donde hay stock, caja y ventas (plan de sucursales §3).

Todo negocio (`stores`) tiene al menos una: la **Principal** (`is_primary`), que no se
puede desactivar. Con una sola sucursal la app se ve igual que antes: nada de esto se
muestra hasta que el negocio tiene Multi-sucursal (Fase 3).

Las tablas de lo que pasa en un local llevan `branch_id` con una clave foránea
**compuesta** `(store_id, branch_id) → branches(store_id, id)`: la base no deja guardar
una fila con la sucursal de otro negocio (§3.8). `branch_id_column()` y `branch_fk()`
arman esa columna y esa clave igual en cada tabla.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    text,
)

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID

PRIMARY_BRANCH_NAME = "Principal"
BRANCH_KINDS = ("store", "warehouse")

# Tablas con sucursal (migración 056). El orden no importa; el nombre de la tabla sí:
# la migración, el ensayo y los tests usan esta misma lista.
BRANCH_SCOPED_TABLES = (
    "product_batches",
    "batch_consumptions",
    "store_locations",
    "product_locations",
    "store_business_days",
    "store_business_day_events",
    "cash_movements",
    "sales",
    "stock_movements",
    "storefront_requests",
    "sync_changes",
    "held_sync_changes",
    "import_jobs",
)


def branch_fk_name(table: str) -> str:
    return f"fk_{table}_branch"


class BranchModel(Base):
    __tablename__ = "branches"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    name = Column(String(100), nullable=False)
    # "store" vende; "warehouse" (bodega) queda listo para más adelante (§13).
    kind = Column(String(20), nullable=False, default="store", server_default="store")
    is_primary = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    address = Column(String(255))
    phone = Column(String(20))
    # Vacío: usa la zona horaria del negocio (§13).
    timezone = Column(String(64))
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )

    __table_args__ = (
        # Destino de las claves foráneas compuestas.
        UniqueConstraint("store_id", "id", name="uq_branches_store_id_id"),
        UniqueConstraint("store_id", "name", name="uq_branches_store_name"),
        # Una sola Principal por negocio.
        Index(
            "uq_branches_store_primary",
            "store_id",
            unique=True,
            postgresql_where=text("is_primary"),
            sqlite_where=text("is_primary"),
        ),
        CheckConstraint("kind IN ('store', 'warehouse')", name="ck_branches_kind"),
        CheckConstraint("NOT is_primary OR is_active", name="ck_branches_primary_active"),
    )


def branch_id_column() -> Column:
    """`branch_id` de una tabla con sucursal. Al guardar sin valor se usa la única
    sucursal activa del negocio (`branch_defaults.py`; en Postgres también un trigger,
    migración 056)."""
    return Column(GUID(), nullable=False)


def branch_fk(table: str) -> ForeignKeyConstraint:
    """Clave foránea compuesta `(store_id, branch_id) → branches(store_id, id)`."""
    if table not in BRANCH_SCOPED_TABLES:
        raise ValueError(f"{table} no está en BRANCH_SCOPED_TABLES")
    return ForeignKeyConstraint(
        ["store_id", "branch_id"],
        ["branches.store_id", "branches.id"],
        name=branch_fk_name(table),
    )
