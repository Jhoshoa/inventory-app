"""Membresías: que una persona trabaje en un negocio, con un rol (plan de sucursales §3.5).

Una persona = una cuenta (`users`, el correo sigue único) con una o varias membresías.
`membership_branches` dice en qué sucursales trabaja un Encargado o un Cajero; el Dueño
ve siempre todas y no necesita filas.

**Escritura doble (Fase 1c):** el código todavía escribe `users.store_id`, `users.role` y
`users.is_active`; la base copia cada cambio a la membresía de ese negocio con un trigger,
en la misma sentencia (igual que el stock en la 1b). Los cajeros quedan en la Principal.
Así quedan cubiertos el registro, las invitaciones, los cambios de rol y de estado, el
panel de plataforma, SQL a mano y el código anterior si hay que volver atrás. En la Fase 2
(varios negocios por persona) el código pasa a escribir las membresías directamente.

Los mismos triggers se crean con `create_all` (tests, SQLite y Postgres) y con la
migración 058 (producción).
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    DDL,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    event,
    text,
)

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID

MEMBERSHIP_ROLES = ("owner", "manager", "cashier")


class MembershipModel(Base):
    __tablename__ = "memberships"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    user_id = Column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    role = Column(String(20), nullable=False, default="cashier")
    # "Ya no trabaja en este negocio". No afecta sus otros negocios (§3.5).
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Para entrar directo al último negocio usado (Fase 2).
    last_used_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )

    __table_args__ = (
        UniqueConstraint("user_id", "store_id", name="uq_memberships_user_store"),
        # Destino de la clave compuesta de membership_branches.
        UniqueConstraint("store_id", "id", name="uq_memberships_store_id_id"),
        CheckConstraint("role IN ('owner', 'manager', 'cashier')", name="ck_memberships_role"),
        Index("ix_memberships_store", "store_id"),
    )


class MembershipBranchModel(Base):
    __tablename__ = "membership_branches"

    membership_id = Column(GUID(), primary_key=True)
    branch_id = Column(GUID(), primary_key=True)
    store_id = Column(GUID(), nullable=False)

    __table_args__ = (
        # La membresía y la sucursal son del mismo negocio: nadie trabaja en el local de otro.
        ForeignKeyConstraint(
            ["store_id", "membership_id"],
            ["memberships.store_id", "memberships.id"],
            name="fk_membership_branches_membership",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["store_id", "branch_id"],
            ["branches.store_id", "branches.id"],
            name="fk_membership_branches_branch",
        ),
    )


# --- Escritura doble: users.store_id / role / is_active → membresía ----------------------
# Rol desconocido en users (no debería existir) → cajero: no da permisos de más y la
# conciliación lo avisa. Los tres pasos son los mismos en Postgres y en SQLite.

_ROLE = "CASE WHEN NEW.role IN ('owner', 'manager', 'cashier') THEN NEW.role ELSE 'cashier' END"
_BRANCH_FOR_NON_OWNER = f"""
    INSERT INTO membership_branches (membership_id, branch_id, store_id)
    SELECT m.id, b.id, m.store_id
    FROM memberships m JOIN branches b ON b.store_id = m.store_id AND b.is_primary
    WHERE m.user_id = NEW.id AND m.store_id = NEW.store_id AND {_ROLE} <> 'owner'
      AND NOT EXISTS (SELECT 1 FROM membership_branches mb WHERE mb.membership_id = m.id)
"""

PG_MIRROR_FUNCTION_SQL = f"""
CREATE OR REPLACE FUNCTION public.mirror_membership() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.store_id IS NOT DISTINCT FROM OLD.store_id
       AND NEW.role IS NOT DISTINCT FROM OLD.role
       AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active THEN
        RETURN NULL;
    END IF;
    -- Cambió de negocio (hoy no pasa): la membresía anterior queda inactiva, no se borra.
    IF TG_OP = 'UPDATE' AND OLD.store_id IS NOT NULL AND OLD.store_id IS DISTINCT FROM NEW.store_id THEN
        UPDATE memberships SET is_active = false, updated_at = now()
        WHERE user_id = NEW.id AND store_id = OLD.store_id AND is_active;
    END IF;
    IF NEW.store_id IS NULL THEN
        RETURN NULL;
    END IF;
    INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at)
    VALUES (gen_random_uuid(), NEW.id, NEW.store_id, {_ROLE}, COALESCE(NEW.is_active, true), now(), now())
    ON CONFLICT (user_id, store_id) DO UPDATE
        SET role = EXCLUDED.role, is_active = EXCLUDED.is_active, updated_at = now()
        WHERE memberships.role IS DISTINCT FROM EXCLUDED.role
           OR memberships.is_active IS DISTINCT FROM EXCLUDED.is_active;
    {_BRANCH_FOR_NON_OWNER};
    RETURN NULL;
END
$$;
"""

PG_MIRROR_TRIGGER = "trg_users_mirror_membership"
PG_MIRROR_TRIGGER_SQL = (
    f"CREATE TRIGGER {PG_MIRROR_TRIGGER} AFTER INSERT OR UPDATE OF store_id, role, is_active ON users "
    "FOR EACH ROW EXECUTE FUNCTION public.mirror_membership()"
)

# SQLite (tests): sin funciones ni gen_random_uuid; un UUID v4 en texto como guarda GUID.
_SQLITE_UUID = (
    "lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || "
    "substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || "
    "substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))"
)
_SQLITE_UPSERT = f"""
    INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at)
    SELECT {_SQLITE_UUID}, NEW.id, NEW.store_id, {_ROLE}, COALESCE(NEW.is_active, 1),
           CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    WHERE NEW.store_id IS NOT NULL
    ON CONFLICT (user_id, store_id) DO UPDATE
        SET role = excluded.role, is_active = excluded.is_active, updated_at = CURRENT_TIMESTAMP
        WHERE memberships.role IS NOT excluded.role OR memberships.is_active IS NOT excluded.is_active;
"""
SQLITE_MIRROR_TRIGGERS_SQL = (
    "CREATE TRIGGER trg_users_mirror_membership_insert AFTER INSERT ON users "
    f"BEGIN {_SQLITE_UPSERT} {_BRANCH_FOR_NON_OWNER}; END",
    "CREATE TRIGGER trg_users_mirror_membership_update AFTER UPDATE OF store_id, role, is_active ON users "
    "WHEN NEW.store_id IS NOT OLD.store_id OR NEW.role IS NOT OLD.role OR NEW.is_active IS NOT OLD.is_active "
    "BEGIN "
    "UPDATE memberships SET is_active = 0, updated_at = CURRENT_TIMESTAMP "
    "WHERE user_id = NEW.id AND store_id = OLD.store_id AND OLD.store_id IS NOT NULL "
    "AND OLD.store_id IS NOT NEW.store_id AND is_active; "
    f"{_SQLITE_UPSERT} {_BRANCH_FOR_NON_OWNER}; END",
)

# Después de crear membership_branches (la última de las dos tablas).
event.listen(MembershipBranchModel.__table__, "after_create", DDL(PG_MIRROR_FUNCTION_SQL).execute_if(dialect="postgresql"))
event.listen(MembershipBranchModel.__table__, "after_create", DDL(PG_MIRROR_TRIGGER_SQL).execute_if(dialect="postgresql"))
for _sql in SQLITE_MIRROR_TRIGGERS_SQL:
    # DDL usa el formato de Python con %: el módulo del UUID se escribe %%.
    event.listen(
        MembershipBranchModel.__table__, "after_create", DDL(_sql.replace("%", "%%")).execute_if(dialect="sqlite")
    )


# --- Fase 6b: membresía → users.store_id / role / is_active (migración 068) ---------------
# La app escribe solo memberships; esto mantiene users al día para volver atrás y para la
# conciliación. Solo para quien está en un único negocio (la regla de siempre). Escribe solo
# si cambió y no corre desde otro trigger: sin bucle con el de arriba.

PG_MIRROR_BACK_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION public.mirror_membership_back() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF pg_trigger_depth() > 1 THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE'
       AND NEW.role IS NOT DISTINCT FROM OLD.role
       AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active THEN
        RETURN NULL;
    END IF;
    IF (SELECT COUNT(*) FROM memberships WHERE user_id = NEW.user_id) <> 1 THEN
        RETURN NULL;
    END IF;
    UPDATE users SET store_id = NEW.store_id, role = NEW.role, is_active = NEW.is_active
    WHERE id = NEW.user_id
      AND (store_id IS DISTINCT FROM NEW.store_id
           OR role IS DISTINCT FROM NEW.role
           OR is_active IS DISTINCT FROM NEW.is_active);
    RETURN NULL;
END
$$;
"""
PG_MIRROR_BACK_TRIGGER = "trg_memberships_mirror_back"
PG_MIRROR_BACK_TRIGGER_SQL = (
    f"CREATE TRIGGER {PG_MIRROR_BACK_TRIGGER} AFTER INSERT OR UPDATE OF role, is_active ON memberships "
    "FOR EACH ROW EXECUTE FUNCTION public.mirror_membership_back()"
)

_SQLITE_BACK = """
    UPDATE users SET store_id = NEW.store_id, role = NEW.role, is_active = NEW.is_active
    WHERE id = NEW.user_id
      AND (store_id IS NOT NEW.store_id OR role IS NOT NEW.role OR is_active IS NOT NEW.is_active);
"""
_SQLITE_SINGLE = "(SELECT COUNT(*) FROM memberships WHERE user_id = NEW.user_id) = 1"
SQLITE_MIRROR_BACK_TRIGGERS_SQL = (
    f"CREATE TRIGGER trg_memberships_mirror_back_insert AFTER INSERT ON memberships "
    f"WHEN {_SQLITE_SINGLE} BEGIN {_SQLITE_BACK} END",
    "CREATE TRIGGER trg_memberships_mirror_back_update AFTER UPDATE OF role, is_active ON memberships "
    f"WHEN (NEW.role IS NOT OLD.role OR NEW.is_active IS NOT OLD.is_active) AND {_SQLITE_SINGLE} "
    f"BEGIN {_SQLITE_BACK} END",
)

event.listen(MembershipBranchModel.__table__, "after_create", DDL(PG_MIRROR_BACK_FUNCTION_SQL).execute_if(dialect="postgresql"))
event.listen(MembershipBranchModel.__table__, "after_create", DDL(PG_MIRROR_BACK_TRIGGER_SQL).execute_if(dialect="postgresql"))
for _sql in SQLITE_MIRROR_BACK_TRIGGERS_SQL:
    event.listen(MembershipBranchModel.__table__, "after_create", DDL(_sql).execute_if(dialect="sqlite"))
