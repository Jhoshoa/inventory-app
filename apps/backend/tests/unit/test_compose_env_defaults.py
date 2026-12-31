"""La API tiene que arrancar con los valores por defecto de docker-compose.yml.

El 31/12/2026 `API_DOCS_ENABLED: ${API_DOCS_ENABLED:-}` llegó como texto vacío y la API no
arrancó en producción (error al leer la configuración). Esta prueba lee las variables del
servicio `api` y arma la configuración con lo que docker-compose le pasaría.
"""

import re
from pathlib import Path

import pytest

from src.config.settings import Settings

COMPOSE = Path(__file__).resolve().parents[4] / "docker-compose.yml"
LINE = re.compile(r"^\s{6}([A-Z][A-Z0-9_]*):\s*\$\{[A-Z0-9_]+:-([^}$]*)\}\s*$")

# Lo que Dokploy siempre define (obligatorio en compose con `:?`) o lo que depende de otras.
REQUIRED = {
    "ENVIRONMENT": "production",
    "DEBUG": "false",
    "DATABASE_URL": "postgresql+asyncpg://u:p@db:5432/app",
    "JWT_SECRET": "x" * 64,
    "SUPABASE_URL": "http://auth-gateway:8000",
    "SUPABASE_PUBLIC_URL": "https://app.tienda.test",
    "SUPABASE_ANON_KEY": "anon-" + "k" * 40,
    "SUPABASE_SERVICE_ROLE_KEY": "service-" + "k" * 40,
    "SMTP_HOST": "smtp.example.com",
    "SMTP_FROM_EMAIL": "no-reply@example.com",
    "CORS_ALLOWED_ORIGINS": "https://app.example.com",
    "FRONTEND_URL": "https://app.example.com",
}


def _api_defaults() -> dict[str, str]:
    lines = COMPOSE.read_text(encoding="utf-8").splitlines()
    start = lines.index("  api:")
    defaults: dict[str, str] = {}
    for line in lines[start + 1 :]:
        if re.match(r"^  \S", line):  # siguiente servicio
            break
        match = LINE.match(line)
        if match:
            defaults[match.group(1)] = match.group(2)
    return defaults


def test_the_compose_file_has_the_api_variables():
    defaults = _api_defaults()
    assert "API_DOCS_ENABLED" in defaults
    assert "MAX_REQUEST_BODY_MB" in defaults


def test_the_api_starts_with_every_compose_default(monkeypatch: pytest.MonkeyPatch):
    for name, value in {**_api_defaults(), **REQUIRED}.items():
        monkeypatch.setenv(name, value)

    settings = Settings(_env_file=None)

    assert settings.api_docs_enabled is False
    assert settings.max_request_body_bytes == 6 * 1024 * 1024


@pytest.mark.parametrize("name", ["API_DOCS_ENABLED", "EXPOSE_ERROR_DETAILS", "SQL_ECHO"])
def test_an_empty_optional_flag_means_not_set(monkeypatch: pytest.MonkeyPatch, name: str):
    monkeypatch.setenv(name, "")

    assert getattr(Settings(_env_file=None), name) is None
