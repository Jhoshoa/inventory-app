import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Boolean, Column, Date, DateTime, Integer, Numeric, String, Text

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class StoreModel(Base):
    __tablename__ = "stores"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    name = Column(String(100), nullable=False)
    address = Column(String(255))
    phone = Column(String(20))
    is_active = Column(Boolean, default=True)
    timezone = Column(String(64), nullable=False, default="America/La_Paz")
    # Plan Internacional (migración 070): la lista permitida vive en domain/entities/countries.py.
    country = Column(String(2), nullable=False, default="BO", server_default="BO")
    currency = Column(String(3), nullable=False, default="BOB", server_default="BOB")
    locale = Column(String(10), nullable=False, default="es-BO", server_default="es-BO")
    first_business_date = Column(Date)
    trial_expires_at = Column(DateTime(timezone=True), nullable=True)
    access_status = Column(String(20), nullable=False, default="active")
    suspended_at = Column(DateTime(timezone=True), nullable=True)
    archived_at = Column(DateTime(timezone=True), nullable=True)
    # Fase B2: la única dueña pidió borrar su cuenta (solo lectura) / se borró.
    deletion_requested_at = Column(DateTime(timezone=True), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    # Momento en que la tienda dejo de tener acceso completo: el corte de las
    # ventas sin conexion (docs/suscripcion/PLAN.md §7).
    read_only_since = Column(DateTime(timezone=True), nullable=True)
    subscription_status = Column(String(20), nullable=False, default="trial")
    next_billing_date = Column(DateTime(timezone=True), nullable=True)
    grace_period_started_at = Column(DateTime(timezone=True), nullable=True)
    # Fin de la gracia por pago vencido; el admin puede extenderla (PLAN.md §8).
    grace_ends_at = Column(DateTime(timezone=True), nullable=True)
    subscription_started_at = Column(DateTime(timezone=True), nullable=True)
    billing_email = Column(String(255), nullable=True)
    billing_nit = Column(String(50), nullable=True)
    billing_razon_social = Column(String(255), nullable=True)
    billing_exempt = Column(Boolean, nullable=False, default=False, server_default="false")
    billing_exempt_reason = Column(Text, nullable=True)
    plan_code = Column(String(40), nullable=False, default="standard", server_default="standard")
    custom_price = Column(Numeric(12, 2), nullable=True)
    custom_price_reason = Column(Text, nullable=True)
    allow_percentage_discount = Column(Boolean, nullable=False, default=False)
    max_percentage_discount = Column(Numeric(5, 2), nullable=False, default=0)
    allow_manual_discount = Column(Boolean, nullable=False, default=False)
    max_manual_discount_amount = Column(Numeric(12, 2), nullable=False, default=0)
    allow_cashier_discount_override = Column(Boolean, nullable=False, default=False)
    # Permisos extra que el dueño le da al Cajero (store_permissions.CASHIER_GRANTABLE).
    cashier_permissions = Column(JSON, nullable=False, default=list, server_default="[]")
    default_alert_days = Column(Integer, nullable=False, default=5, server_default="5")
    # Contador del SKU de los productos sin categoria (PRD000001...), migracion 073.
    generic_sku_next_number = Column(Integer, nullable=False, default=1, server_default="1")
    storefront_enabled = Column(Boolean, nullable=False, default=False)
    storefront_slug = Column(String(60), unique=True, nullable=True)
    storefront_tier = Column(String(20), nullable=False, default="none")
    storefront_logo_url = Column(String(500), nullable=True)
    storefront_banner_url = Column(String(500), nullable=True)
    storefront_color_primary = Column(String(7), nullable=True)
    storefront_color_secondary = Column(String(7), nullable=True)
    storefront_description = Column(String(280), nullable=True)
    storefront_whatsapp = Column(String(20), nullable=True)
    storefront_payment_qr_url = Column(String(500), nullable=True)
    storefront_payment_instructions = Column(String(280), nullable=True)
    storefront_settings = Column(JSON, nullable=True)
    # Dónde van las fotos nuevas: "cloudinary", "r2" o NULL (PHOTO_PROVIDER_DEFAULT). Migración 074.
    photo_provider = Column(String(20), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(UTC))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(UTC), onupdate=lambda: datetime.now(UTC))
