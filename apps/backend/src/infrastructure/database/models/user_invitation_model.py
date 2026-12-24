from datetime import UTC, datetime

from sqlalchemy import Column, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, String

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class UserInvitationModel(Base):
    __tablename__ = "user_invitations"

    id = Column(GUID(), primary_key=True)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    email = Column(String(255), nullable=False)
    role = Column(String(20), nullable=False, default="cashier")
    token_hash = Column(String(255), nullable=False, unique=True)
    status = Column(String(20), nullable=False, default="pending")
    expires_at = Column(DateTime(timezone=True), nullable=False)
    invited_by_user_id = Column(GUID(), ForeignKey("users.id"), nullable=False)
    accepted_by_user_id = Column(GUID(), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(UTC))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(UTC), onupdate=lambda: datetime.now(UTC))
    accepted_at = Column(DateTime(timezone=True), nullable=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    last_sent_at = Column(DateTime(timezone=True), nullable=True)
    send_count = Column(Integer, nullable=False, default=0)

    __table_args__ = (
        Index("ix_user_invitations_store_status", "store_id", "status"),
        Index("ix_user_invitations_email", "email"),
        Index("ix_user_invitations_expires_at", "expires_at"),
    )


class UserInvitationBranchModel(Base):
    """Sucursales de una invitación (Fase 3c, plan §6.3 v2): al aceptarla, la membresía
    queda en estas (las que sigan activas). Sin filas: la Principal, como siempre."""

    __tablename__ = "user_invitation_branches"

    invitation_id = Column(GUID(), ForeignKey("user_invitations.id", ondelete="CASCADE"), primary_key=True)
    branch_id = Column(GUID(), primary_key=True)
    store_id = Column(GUID(), nullable=False)

    __table_args__ = (
        # La sucursal es del negocio de la invitación.
        ForeignKeyConstraint(
            ["store_id", "branch_id"],
            ["branches.store_id", "branches.id"],
            name="fk_user_invitation_branches_branch",
        ),
    )
