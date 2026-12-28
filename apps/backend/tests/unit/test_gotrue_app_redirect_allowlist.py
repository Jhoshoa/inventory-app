"""La vuelta de Google a la app pasa por la lista de GoTrue (GOTRUE_URI_ALLOW_LIST).

GoTrue compara la dirección completa, con el ?state= que arma el backend, contra cada
entrada como glob (gobwas, separadores '.' y '/'). Si ninguna calza, manda al SITE_URL y la
app se queda esperando: pasó con el primer APK. Este test lee docker-compose.yml y revisa
que la dirección real de la app calce y que otras no.
"""

import re
from pathlib import Path
from uuid import uuid4

import pytest

from src.presentation.api.v1.auth import APP_OAUTH_REDIRECT

COMPOSE = Path(__file__).resolve().parents[4] / "docker-compose.yml"


def _glob(pattern: str) -> re.Pattern[str]:
    """Lo mismo que gobwas/glob con separadores '.' y '/': ** cruza todo, * no cruza . ni /, ? un carácter."""
    out = ""
    i = 0
    while i < len(pattern):
        if pattern.startswith("**", i):
            out += ".*"
            i += 2
            continue
        ch = pattern[i]
        out += "[^./]*" if ch == "*" else "[^./]" if ch == "?" else re.escape(ch)
        i += 1
    return re.compile(f"^{out}$")


def _allow_list() -> list[str]:
    if not COMPOSE.exists():
        pytest.skip("docker-compose.yml no está en este checkout")
    match = re.search(r"GOTRUE_URI_ALLOW_LIST:\s*(\S+)", COMPOSE.read_text(encoding="utf-8"))
    assert match, "docker-compose.yml ya no define GOTRUE_URI_ALLOW_LIST"
    return [entry for entry in match.group(1).split(",") if not entry.startswith("${")]


def _allowed(url: str) -> bool:
    return any(_glob(entry).match(url) for entry in _allow_list())


def test_the_app_return_with_state_is_allowed():
    # La misma forma que arma oauth_google para client "app".
    assert _allowed(f"{APP_OAUTH_REDIRECT}?state={uuid4()}")
    assert _allowed(APP_OAUTH_REDIRECT)


@pytest.mark.parametrize(
    "url",
    ["evil://auth/callback?state=x", "tutiendamiga://otra?state=x", "https://evil.example/auth/callback"],
)
def test_other_addresses_are_not_allowed(url):
    assert not _allowed(url)


def test_the_glob_helper_matches_gotrue_on_the_old_entry():
    # Con la entrada exacta de antes, el ?state= no calzaba (probado contra GoTrue local).
    assert not _glob("tutiendamiga://auth/callback").match("tutiendamiga://auth/callback?state=abc")
