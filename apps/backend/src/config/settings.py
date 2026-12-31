from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    APP_NAME: str = "Inventory API"
    APP_VERSION: str = "0.1.0"
    ENVIRONMENT: str = "local"
    DEBUG: bool = False
    LOG_LEVEL: str = "INFO"

    DATABASE_URL: str = "sqlite+aiosqlite:///./inventory_dev.db"

    SUPABASE_URL: str = "https://example.supabase.co"
    SUPABASE_ANON_KEY: str = "local-anon-key"
    SUPABASE_SERVICE_ROLE_KEY: str = "local-service-role-key"
    # Auth corre en el mismo servidor: la API lo usa por la red interna (SUPABASE_URL)
    # y el navegador por la URL publica (APP_URL/auth/v1/...). Vacio = SUPABASE_URL.
    SUPABASE_PUBLIC_URL: str = ""
    # "Continuar con Google": requiere el proveedor activo en Auth (GOOGLE_CLIENT_ID...).
    AUTH_GOOGLE_ENABLED: bool = False

    CLOUDINARY_CLOUD_NAME: str = "local"
    CLOUDINARY_API_KEY: str = "local"
    CLOUDINARY_API_SECRET: str = "local"

    # Fotos en Cloudflare R2 (docs/despliegue/cloudflare-r2-fotos.md). Sin las cinco, R2 queda
    # apagado y todo va a Cloudinary aunque una tienda tenga R2 elegido.
    R2_ENDPOINT: str = ""  # https://<ACCOUNT_ID>.r2.cloudflarestorage.com
    R2_BUCKET: str = ""
    R2_ACCESS_KEY_ID: str = ""
    R2_SECRET_ACCESS_KEY: str = ""
    R2_PUBLIC_URL: str = ""  # https://fotos.tu-dominio (sin / al final)
    # A dónde van las fotos de las tiendas que no tienen uno elegido en Plataforma.
    PHOTO_PROVIDER_DEFAULT: str = "cloudinary"

    JWT_SECRET: str = "local-jwt-secret"

    TRIAL_DAYS: int = 30
    TRIAL_WARN_DAYS: int = 5
    # Dias de gracia al vencer un pago (D-S1). Las tiendas que ya estaban en mora
    # conservan los 15 de antes (migracion 044).
    GRACE_PERIOD_DAYS: int = 7
    PURCHASE_URL: str = "https://tusitio.com/planes"
    # Modo consulta (docs/suscripcion/PLAN.md): con true, una tienda sin pago sigue
    # entrando, consulta y paga; solo se bloquean escrituras y lecturas costosas
    # (402). Con false, el comportamiento anterior: sin pago no entra (401).
    READ_ONLY_MODE_ENABLED: bool = False
    # Versión mínima de la app móvil (plan móvil B1): con un valor ("1.2.0"), una app más
    # vieja recibe 426 y muestra "Actualiza la app". Vacío: no se exige nada. La web nunca
    # se bloquea (no manda X-Client-Platform).
    MOBILE_MIN_VERSION: str = ""
    # MULTI_BRANCH_RELEASED se borró en la Fase 6b: Multi-sucursal la deciden el plan y
    # Plataforma > Funciones de cada tienda. Si sigue en Dokploy no pasa nada.
    # STOCK_READ_SOURCE se borró en la Fase 6a: el stock se lee siempre de product_stock.
    # Si la variable sigue en Dokploy no pasa nada (extra="ignore").
    # MEMBERSHIP_READ_SOURCE se borró en la Fase 6b: el negocio, el rol y el estado salen
    # siempre de memberships. Si la variable sigue en Dokploy no pasa nada (extra="ignore").
    # Exportaciones CSV por tipo y por dia para una tienda en consulta/archivada.
    READ_ONLY_EXPORTS_PER_DAY: int = 1
    # Rango maximo de reportes para una tienda en consulta (los rangos largos cuestan).
    READ_ONLY_MAX_REPORT_DAYS: int = 31

    # Cron interno (APScheduler) que expira trials y periodos de gracia vencidos.
    # Con varios workers (ver WORKERS) cada uno arranca su scheduler, pero cada
    # trabajo toma un bloqueo de Postgres y corre una sola vez (advisory_lock.py).
    ENABLE_SCHEDULER: bool = True

    # Correo transaccional (invitaciones) por SMTP: sirve cualquier proveedor
    # (Brevo, SES, Mailgun...) y Mailpit en el stack local. Con EMAIL_ENABLED=false
    # no se envia nada: la invitacion se registra en el log y la API devuelve el
    # enlace para que el dueno lo comparta. SMTP_FROM_EMAIL debe ser un remitente
    # de un dominio autenticado en el proveedor (SPF/DKIM), si no cae en spam.
    EMAIL_ENABLED: bool = False
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    # starttls (puerto 587), ssl (puerto 465) o none (solo Mailpit, sin cifrar).
    SMTP_SECURITY: Literal["starttls", "ssl", "none"] = "starttls"
    SMTP_TIMEOUT_SECONDS: float = 10.0
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "Tu Tiendamiga"
    # Logo de los correos: PNG publico (los clientes de correo no muestran SVG).
    # Vacio: {FRONTEND_URL}/email/logo.png, que sirve la web.
    EMAIL_LOGO_URL: str = ""

    SENTRY_DSN: str | None = None
    FRONTEND_URL: str = "http://localhost:3010"
    INVITATION_EXPIRE_DAYS: int = 7

    # Rate limiting (en memoria, por proceso — ver src/infrastructure/services/rate_limit
    # y docs/despliegue/limites-de-peticiones.md). Cada worker cuenta aparte: con
    # WORKERS=2 el tope real queda entre 1x y 2x estos números.
    RATE_LIMIT_ENABLED: bool = True
    # Con sesión: por persona (su token). Uso normal intenso ~30-60/min.
    RATE_LIMIT_USER_MAX: int = 600
    RATE_LIMIT_USER_WINDOW_SECONDS: int = 60
    # Sin sesión: por IP (catálogo, formularios, login...).
    RATE_LIMIT_GLOBAL_MAX: int = 300
    RATE_LIMIT_GLOBAL_WINDOW_SECONDS: int = 60
    # Techo por IP para todo, con o sin sesión: solo frena inundaciones (un WiFi con
    # muchas personas trabajando no llega).
    RATE_LIMIT_IP_MAX: int = 3000
    # Tokens rechazados (401) por IP: frena a quien prueba tokens inventados.
    RATE_LIMIT_BAD_TOKEN_MAX: int = 30
    # Login por IP (un WiFi con todo el equipo entrando a la vez) y por cuenta.
    RATE_LIMIT_LOGIN_MAX: int = 30
    RATE_LIMIT_LOGIN_WINDOW_SECONDS: int = 60
    RATE_LIMIT_LOGIN_ACCOUNT_MAX: int = 10
    RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_SECONDS: int = 900
    # Cuántos proxies de confianza agregan su IP al final de X-Forwarded-For (Traefik = 1).
    # La IP del cliente es la que dejó el último de ellos: lo anterior lo escribe cualquiera.
    TRUSTED_PROXY_HOPS: int = 1
    # Si hay un proxy que pone la IP real en su propia cabecera (p. ej. "cf-connecting-ip"
    # con Cloudflare en naranja), se usa esa. Vacío = X-Forwarded-For.
    CLIENT_IP_HEADER: str = ""
    # SQL en el log: por defecto igual que DEBUG. Apagarlo para medir carga en local.
    SQL_ECHO: bool | None = None
    # Conexiones a Postgres por worker. Las fijas quedan abiertas; las extra se abren en
    # los picos y se cierran al devolverse (abrir una cuesta: con pocas fijas, cada pico
    # paga ese costo). Con WORKERS=2: hasta 40, muy por debajo de max_connections (100).
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 10
    # Segundos esperando una conexión libre antes de responder error.
    DB_POOL_TIMEOUT: int = 30
    # Se recicla cada conexión pasado este tiempo (evita conexiones viejas cortadas).
    DB_POOL_RECYCLE_SECONDS: int = 1800

    # Ciclo de vida de tiendas suspendidas (ver ArchiveStoresUseCase)
    STORE_ARCHIVE_AFTER_SUSPENDED_DAYS: int = 90
    CORS_ALLOWED_ORIGINS: str = "http://localhost:3010,http://localhost:8081"
    MAX_IMAGE_SIZE_MB: int = 5

    @property
    def MAX_IMAGE_SIZE_BYTES(self) -> int:
        return self.MAX_IMAGE_SIZE_MB * 1024 * 1024

    EXPOSE_ERROR_DETAILS: bool | None = None
    # /docs, /redoc y /openapi.json. Por defecto apagados en production: muestran el mapa
    # completo de la API a cualquiera. El openapi.json del repo se genera igual (CI).
    API_DOCS_ENABLED: bool | None = None
    # Tamaño máximo de una petición (middleware/body_limit.py). Las fotos y el CSV usan
    # además su propio máximo; este es el techo para todo.
    MAX_REQUEST_BODY_MB: int = 6

    @field_validator("SQL_ECHO", "EXPOSE_ERROR_DETAILS", "API_DOCS_ENABLED", mode="before")
    @classmethod
    def empty_means_default(cls, value: object) -> object:
        # docker-compose pasa `${VAR:-}` como texto vacío: eso es "sin definir", no un error.
        # Sin esto la API no arrancaba (31/12/2026, API_DOCS_ENABLED vacío en producción).
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("PHOTO_PROVIDER_DEFAULT")
    @classmethod
    def _known_photo_provider(cls, value: str) -> str:
        value = (value or "cloudinary").strip().lower()
        if value not in {"cloudinary", "r2"}:
            raise ValueError("PHOTO_PROVIDER_DEFAULT debe ser 'cloudinary' o 'r2'")
        return value

    @field_validator("R2_PUBLIC_URL", "R2_ENDPOINT")
    @classmethod
    def _no_trailing_slash(cls, value: str) -> str:
        return (value or "").strip().rstrip("/")

    @property
    def R2_ENABLED(self) -> bool:
        return all(
            (self.R2_ENDPOINT, self.R2_BUCKET, self.R2_ACCESS_KEY_ID, self.R2_SECRET_ACCESS_KEY, self.R2_PUBLIC_URL)
        ) and self.R2_PUBLIC_URL.startswith("https://")

    @field_validator("FRONTEND_URL")
    @classmethod
    def strip_trailing_slash(cls, value: str) -> str:
        # Se concatena como f"{FRONTEND_URL}/invite/...": una barra final daria "//".
        return value.strip().rstrip("/")

    @property
    def cors_allowed_origins(self) -> list[str]:
        # El header Origin del navegador nunca lleva barra final, asi que un origen
        # configurado con ella no coincidiria jamas.
        return [origin.strip().rstrip("/") for origin in self.CORS_ALLOWED_ORIGINS.split(",") if origin.strip()]

    @property
    def supabase_public_url(self) -> str:
        return (self.SUPABASE_PUBLIC_URL.strip() or self.SUPABASE_URL).rstrip("/")

    @property
    def email_logo_url(self) -> str:
        return self.EMAIL_LOGO_URL.strip() or f"{self.FRONTEND_URL}/email/logo.png"

    @property
    def api_docs_enabled(self) -> bool:
        if self.API_DOCS_ENABLED is not None:
            return self.API_DOCS_ENABLED
        return self.ENVIRONMENT.lower() != "production"

    @property
    def max_request_body_bytes(self) -> int:
        # Nunca menos que una foto permitida más el resto del formulario.
        return max(self.MAX_REQUEST_BODY_MB, self.MAX_IMAGE_SIZE_MB + 1) * 1024 * 1024

    @property
    def expose_error_details(self) -> bool:
        return self.DEBUG if self.EXPOSE_ERROR_DETAILS is None else self.EXPOSE_ERROR_DETAILS

    @model_validator(mode="after")
    def validate_production_settings(self) -> "Settings":
        environment = self.ENVIRONMENT.lower()
        if environment not in {"local", "test", "staging", "production"}:
            raise ValueError("ENVIRONMENT debe ser local, test, staging o production")
        if self.EMAIL_ENABLED and not (self.SMTP_HOST.strip() and self.SMTP_FROM_EMAIL.strip()):
            raise ValueError("Con EMAIL_ENABLED=true hacen falta SMTP_HOST y SMTP_FROM_EMAIL")
        if environment != "production":
            return self

        if self.DEBUG:
            raise ValueError("DEBUG debe ser false en production")
        if self.DATABASE_URL.startswith("sqlite"):
            raise ValueError("DATABASE_URL no puede usar SQLite en production")
        if "*" in self.cors_allowed_origins:
            raise ValueError("CORS_ALLOWED_ORIGINS no puede contener * en production")

        if not self.FRONTEND_URL.startswith("https://"):
            raise ValueError(
                "FRONTEND_URL (APP_URL) debe usar https:// en production: las cookies de sesión son "
                "Secure y el navegador no las guarda sobre http, así que el login no se mantendría"
            )

        if self.AUTH_GOOGLE_ENABLED and not self.supabase_public_url.startswith("https://"):
            raise ValueError(
                "SUPABASE_PUBLIC_URL (APP_URL) debe usar https:// en production: el navegador "
                "abre esa URL para entrar con Google"
            )
        if self.EMAIL_ENABLED and self.SMTP_SECURITY == "none":
            raise ValueError("SMTP_SECURITY=none solo sirve para Mailpit: en production usa starttls o ssl")

        placeholders = {
            self.SUPABASE_URL,
            self.SUPABASE_ANON_KEY,
            self.SUPABASE_SERVICE_ROLE_KEY,
            self.JWT_SECRET,
        }
        if any(
            value.startswith(("local", "your-", "replace-with")) or "example" in value for value in placeholders
        ):
            raise ValueError("Production no puede usar secretos placeholder")
        return self

    # extra="ignore": un .env con variables que esta clase no declara (por ejemplo
    # SUPABASE_JWT_SECRET, que el backend no usa) no debe impedir que arranque.
    model_config = {"env_file": ".env", "env_file_encoding": "utf-8", "extra": "ignore"}


settings = Settings()
