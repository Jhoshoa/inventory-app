import os
from collections.abc import AsyncGenerator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool, StaticPool

from src.config.settings import settings
from src.infrastructure.database.branch_defaults import forget_request_branches
from src.infrastructure.auth.token_cache import access_token_cache
from src.infrastructure.database import models as _models
from src.infrastructure.database.models import StoreModel
from src.infrastructure.database.models.product_model import Base
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    global_rate_limiter,
    invitation_accept_rate_limiter,
    lead_rate_limiter,
    login_rate_limiter,
    password_reset_rate_limiter,
    restricted_export_rate_limiter,
    storefront_ip_rate_limiter,
    storefront_request_rate_limiter,
    storefront_slug_rate_limiter,
)
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    platform_read_rate_limiter,
    platform_write_rate_limiter,
)
from src.main import app
from src.presentation import dependencies
from tests.people import person

# Por defecto SQLite en memoria (rapido, sin dependencias). El CI corre la suite
# otra vez contra Postgres real (TEST_DATABASE_URL=postgresql+asyncpg://...) para
# probar lo que SQLite no tiene: bloqueos, FOR UPDATE, indices parciales, tipos.
TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL") or "sqlite+aiosqlite:///:memory:"
IS_SQLITE = TEST_DATABASE_URL.startswith("sqlite")
_ = _models


def _create_test_engine():
    if IS_SQLITE:
        return create_async_engine(
            TEST_DATABASE_URL,
            echo=False,
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
    return create_async_engine(TEST_DATABASE_URL, echo=False, poolclass=NullPool)


_pg_schema_ready = False


def seed_plans():
    from datetime import UTC, datetime
    from decimal import Decimal

    from src.infrastructure.database.models import PlanModel

    since = datetime(2026, 1, 1, 4, tzinfo=UTC)
    return [
        PlanModel(code="standard", name="Estándar", monthly_price=Decimal("70.00"), is_public=True,
                  description="Todo lo de hoy · 1 sucursal", effective_from=since, created_by_email="system"),
        PlanModel(code="multi_branch", name="Multi-sucursal", monthly_price=Decimal("100.00"),
                  extra_branch_price=Decimal("25.00"), is_public=False, effective_from=since,
                  features=["multi_branch", "transfers", "branch_manager_role", "consolidated_reports"],
                  branches_max=5,
                  created_by_email="system"),
    ]


async def _prepare_schema(conn) -> None:
    global _pg_schema_ready
    if IS_SQLITE:
        await conn.run_sync(Base.metadata.create_all)
        return
    if not _pg_schema_ready:
        # Una vez por corrida: esquema desde cero aunque una corrida anterior
        # se haya cortado a mitad.
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
        # La busqueda sin acentos usa unaccent (migracion 071; create_all no la crea).
        await conn.execute(text("CREATE EXTENSION IF NOT EXISTS unaccent"))
        _pg_schema_ready = True
        return
    # Entre tests: vaciar las tablas (hijas primero). Con tablas casi vacias,
    # DELETE es mucho mas rapido que TRUNCATE o que recrear el esquema.
    for table in reversed(Base.metadata.sorted_tables):
        await conn.execute(text(f'DELETE FROM "{table.name}"'))


@pytest.fixture
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    engine = _create_test_engine()
    async with engine.begin() as conn:
        await _prepare_schema(conn)

    async_session = async_sessionmaker(engine, expire_on_commit=False)
    async with async_session() as session:
        session.add(
            StoreModel(
                id=dependencies.DEV_STORE_ID,
                name="Dev Store",
                address="Av. Siempre Viva",
                phone="70000000",
            )
        )
        session.add_all(
            person(
                id=dependencies.DEV_USER_ID,
                email="dev@local.dev",
                store_id=dependencies.DEV_STORE_ID,
                full_name="Dev User",
                role="owner",
                is_active=True,
            )
        )
        # Los planes que carga la migracion 052 (create_all no corre migraciones).
        for plan in seed_plans():
            session.add(plan)
        await session.commit()
        yield session

    if IS_SQLITE:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncGenerator[AsyncClient, None]:
    original_debug = settings.DEBUG
    original_environment = settings.ENVIRONMENT
    settings.DEBUG = True
    settings.ENVIRONMENT = "test"

    # El estado de los rate limiters es un singleton por proceso: sin este
    # reset, tests que no tienen nada que ver con rate limiting empiezan a
    # fallar con 429 apenas la suite acumula suficientes requests.
    global_rate_limiter.reset()
    login_rate_limiter.reset()
    password_reset_rate_limiter.reset()
    access_token_cache.clear()
    lead_rate_limiter.reset()
    invitation_accept_rate_limiter.reset()
    storefront_ip_rate_limiter.reset()
    storefront_slug_rate_limiter.reset()
    storefront_request_rate_limiter.reset()
    restricted_export_rate_limiter.reset()
    platform_read_rate_limiter.reset()
    platform_write_rate_limiter.reset()

    async def override_db_session():
        # Los tests comparten una sesión entre peticiones; en producción cada petición
        # tiene la suya. La sucursal de una petición no puede quedar para la siguiente.
        forget_request_branches(db_session)
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise
        finally:
            forget_request_branches(db_session)

    async def override_current_user():
        return {
            "id": dependencies.DEV_USER_ID,
            "email": "dev@local.dev",
            "store_id": dependencies.DEV_STORE_ID,
        }

    app.dependency_overrides[dependencies.get_db_session] = override_db_session
    app.dependency_overrides[dependencies.get_current_user] = override_current_user

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as async_client:
        yield async_client

    app.dependency_overrides.clear()
    settings.DEBUG = original_debug
    settings.ENVIRONMENT = original_environment
