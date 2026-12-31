from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from src.config.settings import settings

def _pool_options(url: str) -> dict:
    if url.startswith("sqlite"):
        return {}  # SQLite (pruebas) no usa este pool.
    return {
        "pool_size": settings.DB_POOL_SIZE,
        "max_overflow": settings.DB_MAX_OVERFLOW,
        "pool_timeout": settings.DB_POOL_TIMEOUT,
        "pool_recycle": settings.DB_POOL_RECYCLE_SECONDS,
        # Revisa la conexión antes de usarla: después de reiniciar Postgres (deploy,
        # backup) la primera petición no falla con una conexión cortada.
        "pool_pre_ping": True,
    }


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG if settings.SQL_ECHO is None else settings.SQL_ECHO,
    **_pool_options(settings.DATABASE_URL),
)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)
