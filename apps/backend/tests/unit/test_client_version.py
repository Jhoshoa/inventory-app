import pytest

from src.presentation.middleware.client_version import parse_version, requires_update


@pytest.mark.parametrize(
    ("value", "expected"),
    [("1.4.2", (1, 4, 2)), ("1.4", (1, 4, 0)), ("2", (2, 0, 0)), ("v1.0.3-beta.1", (1, 0, 3)), ("", None), (None, None), ("abc", None)],
)
def test_parse_version(value, expected):
    assert parse_version(value) == expected


@pytest.mark.parametrize(
    ("platform", "version", "minimum", "blocked"),
    [
        ("android", "1.0.0", "1.2.0", True),
        ("ios", "1.1.9", "1.2", True),
        ("android", "1.2.0", "1.2.0", False),
        ("android", "1.10.0", "1.9.0", False),  # se compara por número, no como texto
        ("Android", "0.9.0", "1.0.0", True),
        ("android", None, "1.0.0", True),  # app móvil que no dice su versión
        ("android", "basura", "1.0.0", True),
        ("web", "0.0.1", "1.0.0", False),  # la web nunca se bloquea
        (None, None, "1.0.0", False),
        ("android", "0.1.0", "", False),  # sin mínimo no se exige nada
        ("android", "0.1.0", "mal-configurado", False),  # error de config: no bloquea a todos
    ],
)
def test_requires_update(platform, version, minimum, blocked):
    assert requires_update(platform, version, minimum) is blocked
