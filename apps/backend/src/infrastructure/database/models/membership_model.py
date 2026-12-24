"""Membresías: que una persona trabaje en un negocio, con un rol (plan de sucursales §3.5).

Una persona = una cuenta (`users`, el correo sigue único) con una o varias membresías.
`membership_branches` dice en qué sucursales trabaja un Encargado o un Cajero; el Dueño
ve siempre todas y no necesita filas.

Es **la única fuente** del negocio, el rol y el estado de cada persona: `users.store_id` y
`users.role` y los triggers de ida (058) y de vuelta (068) se borraron en la Fase 6c
(migración 069; su copia quedó en `legacy_users_store`). `users.is_active` queda como
estado de la cuenta (personal de la plataforma).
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

from sqlalchemy.orm import relationship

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

    # Solo para el orden de escritura (Fase 6c): una cuenta, un negocio y su membresía
    # guardados juntos se insertan en ese orden (Postgres revisa las claves al instante).
    # `noload`: nunca se cargan; el código lee por los repositorios.
    user = relationship("UserModel", lazy="noload")
    store = relationship("StoreModel", lazy="noload")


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

    # Ídem: la membresía antes que sus sucursales en el mismo guardado.
    membership = relationship(
        "MembershipModel",
        lazy="noload",
        primaryjoin="and_(MembershipBranchModel.membership_id == MembershipModel.id, "
        "MembershipBranchModel.store_id == MembershipModel.store_id)",
        foreign_keys="[MembershipBranchModel.membership_id, MembershipBranchModel.store_id]",
    )
