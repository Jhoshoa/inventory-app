import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi
from sentry_sdk import init as sentry_init

from src.config.settings import settings
from src.infrastructure.scheduler import start_scheduler, stop_scheduler
from src.infrastructure.services.cloudinary.photo_storage import close_cloudinary_client
from src.infrastructure.services.r2.photo_storage import close_r2_client
from src.presentation.api.health import router as health_router
from src.presentation.api.v1.router import api_v1_router
from src.presentation.middleware.client_version import add_client_version_middleware
from src.presentation.middleware.error_handler import add_error_handlers
from src.presentation.middleware.body_limit import BodySizeLimitMiddleware
from src.presentation.middleware.rate_limit import add_rate_limit_middleware
from src.presentation.middleware.request_context import add_request_context_middleware

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logging.basicConfig(level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO))
    if settings.SENTRY_DSN:
        sentry_init(dsn=settings.SENTRY_DSN)

    if settings.DEBUG:
        from src.config.database import AsyncSessionLocal
        from src.infrastructure.database.seed.dev_seed import seed_dev_data

        async with AsyncSessionLocal() as session:
            await seed_dev_data(session)
            await session.commit()
            logger.info("Dev seed data ready")

    if settings.EMAIL_ENABLED:
        logger.info(
            "Correo por SMTP: %s:%s (%s) desde %s",
            settings.SMTP_HOST,
            settings.SMTP_PORT,
            settings.SMTP_SECURITY,
            settings.SMTP_FROM_EMAIL,
        )
    elif not settings.DEBUG:
        logger.warning(
            "EMAIL_ENABLED=false: las invitaciones NO se envian por correo; la web muestra "
            "el enlace para compartirlo"
        )

    if settings.ENABLE_SCHEDULER:
        start_scheduler()

    yield

    if settings.ENABLE_SCHEDULER:
        stop_scheduler()
    await close_cloudinary_client()
    await close_r2_client()


def custom_openapi():
    if app.openapi_schema:
        return app.openapi_schema
    openapi_schema = get_openapi(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        routes=app.routes,
    )
    openapi_schema["components"]["securitySchemes"] = {
        "BearerAuth": {
            "type": "http",
            "scheme": "bearer",
            "bearerFormat": "JWT",
        }
    }
    for path in openapi_schema["paths"].values():
        for method in path.values():
            if method.get("tags") in (["health"], ["public"]):
                continue
            method.setdefault("security", [{"BearerAuth": []}])
    app.openapi_schema = openapi_schema
    return app.openapi_schema


def docs_urls(enabled: bool) -> dict:
    """La documentación de la API solo donde está habilitada (en production, apagada)."""
    if enabled:
        return {"docs_url": "/docs", "redoc_url": "/redoc", "openapi_url": "/openapi.json"}
    return {"docs_url": None, "redoc_url": None, "openapi_url": None}


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    lifespan=lifespan,
    **docs_urls(settings.api_docs_enabled),
)

app.openapi = custom_openapi

# Dentro de CORS (se agrega antes): un 413 también lleva las cabeceras de CORS.
app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

add_request_context_middleware(app)
add_rate_limit_middleware(app)
add_client_version_middleware(app)
add_error_handlers(app)
app.include_router(health_router)
app.include_router(api_v1_router, prefix="/api/v1")
