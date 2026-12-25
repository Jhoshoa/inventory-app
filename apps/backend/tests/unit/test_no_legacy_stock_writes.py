"""Fases 6a y 6c (plan de sucursales §14.13): el stock y el mínimo viven solo en
`product_stock`; `products.stock`/`min_stock` se borraron (migración 069). Esto falla si el
modelo los vuelve a tener o si algún código vuelve a leerlos o escribirlos."""

import re
from pathlib import Path

from src.infrastructure.database.models.product_model import ProductModel

SRC = Path(__file__).resolve().parents[2] / "src"

PATTERNS = (
    re.compile(r"ProductModel\.(stock|min_stock)\b"),
    # Lecturas y escrituras en una fila del modelo (la entidad Product sí tiene stock).
    re.compile(r"\b(model|existing)\.(stock|min_stock)\b"),
    re.compile(r"\bvalues\([^)]*\bstock\s*="),
    re.compile(r"\bProductModel\([^)]*\b(stock|min_stock)\s*="),
    # SQL a mano (dentro de un texto) contra la tabla products con alias p.
    re.compile(r"[\"'][^\"']*\bp\.(stock|min_stock)\b"),
)


def test_the_model_has_no_stock_columns():
    columns = set(ProductModel.__table__.columns.keys())
    assert not columns & {"stock", "min_stock"}


def test_no_code_writes_or_reads_products_stock():
    found = []
    for path in SRC.rglob("*.py"):
        relative = path.relative_to(SRC).as_posix()
        if "/alembic/" in f"/{relative}":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            code = line.split("#", 1)[0]
            if any(pattern.search(code) for pattern in PATTERNS):
                found.append(f"{relative}:{number}: {line.strip()}")
    assert found == [], "Lee o escribe products.stock (usar branch_stock.py / product_stock):\n" + "\n".join(found)
