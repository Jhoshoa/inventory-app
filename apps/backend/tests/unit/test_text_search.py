import pytest

from src.infrastructure.database.text_search import fold_text


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("Café", "cafe"),
        ("ÑANDÚ", "nandu"),
        ("Pingüino", "pinguino"),
        ("QR-LAC000001", "qr-lac000001"),
        ("", ""),
        (None, None),
    ],
)
def test_fold_text_lowercases_and_strips_accents(value, expected):
    assert fold_text(value) == expected
