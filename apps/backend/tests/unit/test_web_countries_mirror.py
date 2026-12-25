"""La lista de países del registro web es un espejo del catálogo del backend.

`packages/core/src/countries.ts` (lo usa la web) no puede pedirlos a la API (todavía no hay sesión). Si
alguien suma un país en un lado y no en el otro, esta prueba falla. Se salta si la web no
está en el checkout (p. ej. una imagen solo del backend).
"""

import re
from pathlib import Path

import pytest

from src.domain.entities.countries import COUNTRIES

# Vive en packages/core desde el plan móvil C1 (la web y el móvil lo importan de ahí).
WEB_COUNTRIES = Path(__file__).resolve().parents[4] / "packages" / "core" / "src" / "countries.ts"
ROW = re.compile(r'\{\s*code:\s*"(?P<code>[A-Z]{2})",\s*name:\s*"(?P<name>[^"]+)",\s*currency:\s*"(?P<currency>[A-Z]{3})"\s*\}')


@pytest.mark.skipif(not WEB_COUNTRIES.exists(), reason="la web no está en este checkout")
def test_the_web_register_countries_match_the_backend_catalog():
    rows = [m.groupdict() for m in ROW.finditer(WEB_COUNTRIES.read_text(encoding="utf-8"))]

    assert rows, "no se encontraron países en countries.ts (¿cambió el formato?)"
    assert [r["code"] for r in rows] == list(COUNTRIES), "mismos países y en el mismo orden"
    for row in rows:
        country = COUNTRIES[row["code"]]
        assert (row["name"], row["currency"]) == (country.name, country.currency), row["code"]
