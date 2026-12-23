"""Sucursales: tabla branches, Principal por negocio y branch_id (plan de sucursales §8.2)

- branches: el local físico de un negocio. Todo negocio recibe su sucursal
  **Principal** (copia dirección y teléfono). Una sola Principal por negocio.
- branch_id NOT NULL en las 13 tablas de lo que pasa en un local, con clave foránea
  compuesta (store_id, branch_id) → branches(store_id, id): ninguna fila puede nombrar la
  sucursal de otro negocio. Las filas existentes quedan en la Principal de su negocio.
- Una jornada por sucursal y día (antes por negocio y día). Con una sucursal es lo mismo.
- Trigger (solo Postgres) que llena branch_id vacío con la única sucursal activa del
  negocio: el código anterior que siga corriendo durante el despliegue (o SQL a mano)
  no falla. Si el negocio tiene varias sucursales, rechaza en vez de adivinar.

Seguridad: una sola transacción (Alembic en Postgres), se puede correr dos veces sin
efecto y se verifica a sí misma al final; si algo no cuadra, aborta y no queda nada.
No cambia ni borra datos existentes: solo agrega.

Revision ID: 056
Revises: 055
Create Date: 2026-12-23
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "056"
down_revision: str | None = "055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Copia fija (una migración no importa los modelos: cambian con el tiempo).
SCOPED_TABLES = (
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

OLD_DAY_UNIQUE = "uq_store_business_days_store_date"
NEW_DAY_UNIQUE = "uq_store_business_days_branch_date"

FILL_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION public.fill_branch_id() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    ids uuid[];
BEGIN
    IF NEW.branch_id IS NOT NULL THEN
        RETURN NEW;
    END IF;
    SELECT array_agg(id) INTO ids FROM (
        SELECT id FROM branches WHERE store_id = NEW.store_id AND is_active LIMIT 2
    ) s;
    IF ids IS NULL AND NOT EXISTS (SELECT 1 FROM branches WHERE store_id = NEW.store_id) THEN
        -- Negocio creado por código anterior a esta migración: recibe su Principal.
        INSERT INTO branches (id, store_id, name, kind, is_primary, is_active, address, phone,
                              created_at, updated_at)
        SELECT gen_random_uuid(), st.id, 'Principal', 'store', true, true, st.address, st.phone,
               now(), now()
        FROM stores st WHERE st.id = NEW.store_id
        ON CONFLICT DO NOTHING;
        SELECT array_agg(id) INTO ids FROM (
            SELECT id FROM branches WHERE store_id = NEW.store_id AND is_active LIMIT 2
        ) s;
    END IF;
    IF ids IS NULL OR cardinality(ids) <> 1 THEN
        RAISE EXCEPTION 'Falta la sucursal: el negocio % tiene % sucursales activas',
            NEW.store_id, COALESCE(cardinality(ids), 0)
            USING ERRCODE = 'not_null_violation';
    END IF;
    NEW.branch_id := ids[1];
    RETURN NEW;
END
$$;
"""


def _trigger_name(table: str) -> str:
    return f"trg_{table}_fill_branch_id"


def _fk_name(table: str) -> str:
    return f"fk_{table}_branch"


def _count(bind, sql: str, **params) -> int:
    return int(bind.execute(sa.text(sql), params).scalar() or 0)


def _create_branches(bind) -> None:
    if inspect(bind).has_table("branches"):
        return
    op.create_table(
        "branches",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id"), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False, server_default="store"),
        sa.Column("is_primary", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("address", sa.String(255), nullable=True),
        sa.Column("phone", sa.String(20), nullable=True),
        sa.Column("timezone", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("store_id", "id", name="uq_branches_store_id_id"),
        sa.UniqueConstraint("store_id", "name", name="uq_branches_store_name"),
        sa.CheckConstraint("kind IN ('store', 'warehouse')", name="ck_branches_kind"),
        sa.CheckConstraint("NOT is_primary OR is_active", name="ck_branches_primary_active"),
    )
    op.create_index(
        "uq_branches_store_primary",
        "branches",
        ["store_id"],
        unique=True,
        postgresql_where=sa.text("is_primary"),
        sqlite_where=sa.text("is_primary"),
    )


def _create_primary_branches(bind) -> None:
    missing = bind.execute(
        sa.text(
            "SELECT s.id, s.address, s.phone FROM stores s "
            "WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.store_id = s.id AND b.is_primary)"
        )
    ).all()
    if not missing:
        return
    branches = sa.table(
        "branches",
        sa.column("id", UUID(as_uuid=True)),
        sa.column("store_id", UUID(as_uuid=True)),
        sa.column("name", sa.String),
        sa.column("kind", sa.String),
        sa.column("is_primary", sa.Boolean),
        sa.column("is_active", sa.Boolean),
        sa.column("address", sa.String),
        sa.column("phone", sa.String),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    now = datetime.now(UTC)
    op.bulk_insert(
        branches,
        [
            {
                "id": uuid.uuid4(),
                "store_id": store_id,
                "name": "Principal",
                "kind": "store",
                "is_primary": True,
                "is_active": True,
                "address": address,
                "phone": phone,
                "created_at": now,
                "updated_at": now,
            }
            for store_id, address, phone in missing
        ],
    )


def _add_branch_id(bind, table: str) -> None:
    columns = {c["name"] for c in inspect(bind).get_columns(table)}
    if "branch_id" not in columns:
        op.add_column(table, sa.Column("branch_id", UUID(as_uuid=True), nullable=True))
    bind.execute(
        sa.text(
            f"UPDATE {table} SET branch_id = "
            f"(SELECT b.id FROM branches b WHERE b.store_id = {table}.store_id AND b.is_primary) "
            "WHERE branch_id IS NULL"
        )
    )
    left = _count(bind, f"SELECT COUNT(*) FROM {table} WHERE branch_id IS NULL")
    if left:
        raise RuntimeError(f"056: {left} filas de {table} quedaron sin sucursal (¿negocio inexistente?)")

    fks = {fk["name"] for fk in inspect(bind).get_foreign_keys(table)}
    with op.batch_alter_table(table) as batch:
        batch.alter_column("branch_id", existing_type=UUID(as_uuid=True), nullable=False)
        if _fk_name(table) not in fks:
            batch.create_foreign_key(
                _fk_name(table), "branches", ["store_id", "branch_id"], ["store_id", "id"]
            )


def _switch_day_unique(bind) -> None:
    uniques = {u["name"] for u in inspect(bind).get_unique_constraints("store_business_days")}
    with op.batch_alter_table("store_business_days") as batch:
        if NEW_DAY_UNIQUE not in uniques:
            batch.create_unique_constraint(NEW_DAY_UNIQUE, ["branch_id", "business_date"])
        if OLD_DAY_UNIQUE in uniques:
            batch.drop_constraint(OLD_DAY_UNIQUE, type_="unique")


def _install_triggers(bind) -> None:
    bind.execute(sa.text(FILL_FUNCTION_SQL))
    bind.execute(sa.text("REVOKE ALL ON FUNCTION public.fill_branch_id() FROM PUBLIC"))
    for role in ("anon", "authenticated"):
        if _count(bind, "SELECT COUNT(*) FROM pg_roles WHERE rolname = :r", r=role):
            bind.execute(sa.text(f'REVOKE ALL ON FUNCTION public.fill_branch_id() FROM "{role}"'))
    for table in SCOPED_TABLES:
        bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {_trigger_name(table)} ON {table}"))
        bind.execute(
            sa.text(
                f"CREATE TRIGGER {_trigger_name(table)} BEFORE INSERT ON {table} "
                "FOR EACH ROW EXECUTE FUNCTION public.fill_branch_id()"
            )
        )


def _verify(bind, before: dict[str, int]) -> None:
    problems: list[str] = []
    bad_stores = _count(
        bind,
        "SELECT COUNT(*) FROM stores s WHERE "
        "(SELECT COUNT(*) FROM branches b WHERE b.store_id = s.id AND b.is_primary) <> 1",
    )
    if bad_stores:
        problems.append(f"{bad_stores} negocios sin exactamente una Principal")
    for table in SCOPED_TABLES:
        after = _count(bind, f"SELECT COUNT(*) FROM {table}")
        if after != before[table]:
            problems.append(f"{table}: {before[table]} filas antes y {after} después")
        crossed = _count(
            bind,
            f"SELECT COUNT(*) FROM {table} t JOIN branches b ON b.id = t.branch_id WHERE b.store_id <> t.store_id",
        )
        if crossed:
            problems.append(f"{table}: {crossed} filas con la sucursal de otro negocio")
    if problems:
        raise RuntimeError("056: la verificación falló, no se aplica nada: " + "; ".join(problems))


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    if is_pg:
        # Si otra transacción tiene una tabla tomada (p. ej. un backup), fallar en 15 s y
        # reintentar al reiniciar, en vez de dejar en fila a todas las consultas detrás.
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))

    _create_branches(bind)
    _create_primary_branches(bind)
    before = {table: _count(bind, f"SELECT COUNT(*) FROM {table}") for table in SCOPED_TABLES}
    for table in SCOPED_TABLES:
        _add_branch_id(bind, table)
    _switch_day_unique(bind)
    if is_pg:
        _install_triggers(bind)
    _verify(bind, before)


def downgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    if is_pg:
        for table in SCOPED_TABLES:
            bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {_trigger_name(table)} ON {table}"))
        bind.execute(sa.text("DROP FUNCTION IF EXISTS public.fill_branch_id()"))

    duplicated_days = _count(
        bind,
        "SELECT COUNT(*) FROM (SELECT store_id, business_date FROM store_business_days "
        "GROUP BY store_id, business_date HAVING COUNT(*) > 1) d",
    )
    if duplicated_days:
        raise RuntimeError("056: no se puede bajar: hay negocios con dos jornadas el mismo día (varias sucursales)")
    uniques = {u["name"] for u in inspect(bind).get_unique_constraints("store_business_days")}
    with op.batch_alter_table("store_business_days") as batch:
        if OLD_DAY_UNIQUE not in uniques:
            batch.create_unique_constraint(OLD_DAY_UNIQUE, ["store_id", "business_date"])
        if NEW_DAY_UNIQUE in uniques:
            batch.drop_constraint(NEW_DAY_UNIQUE, type_="unique")

    for table in SCOPED_TABLES:
        insp = inspect(bind)
        if "branch_id" not in {c["name"] for c in insp.get_columns(table)}:
            continue
        fks = {fk["name"] for fk in insp.get_foreign_keys(table)}
        with op.batch_alter_table(table) as batch:
            if _fk_name(table) in fks:
                batch.drop_constraint(_fk_name(table), type_="foreignkey")
            batch.drop_column("branch_id")

    if inspect(bind).has_table("branches"):
        op.drop_table("branches")
