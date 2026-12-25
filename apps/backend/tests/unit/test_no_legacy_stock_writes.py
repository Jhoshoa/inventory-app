"""Fase 6a (plan de sucursales §14.13): el stock y el mínimo se escriben y se leen solo en
`product_stock`. Si algún código vuelve a usar `products.stock`/`min_stock`, esto falla antes
de que la 6c borre esas columnas (lo único que las toca son los triggers y la conciliación)."""

import re
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src"

ALLOWED = {
    "infrastructure/database/models/product_model.py",  # la columna, hasta la 6c
    "infrastructure/database/models/product_stock_model.py",  # los triggers
    "infrastructure/database/stock_reconciliation.py",  # compara los dos lados
    "infrastructure/database/stock_source.py",  # el mínimo heredado de una sucursal sin fila
}
PATTERNS = (
    re.compile(r"ProductModel\.stock\b"),
    re.compile(r"\b(model|product|existing|row)\.stock\s*=[^=]"),
    re.compile(r"\bmodel\.min_stock\s*=[^=]"),
    re.compile(r"\bvalues\([^)]*\bstock\s*="),
    re.compile(r"\bProductModel\([^)]*\bstock\s*="),
)


def test_no_code_writes_or_reads_products_stock():
    found = []
    for path in SRC.rglob("*.py"):
        relative = path.relative_to(SRC).as_posix()
        if relative in ALLOWED or "/alembic/" in f"/{relative}":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            code = line.split("#", 1)[0]
            if any(pattern.search(code) for pattern in PATTERNS):
                found.append(f"{relative}:{number}: {line.strip()}")
    assert found == [], "Escribe o lee products.stock (usar branch_stock.py):\n" + "\n".join(found)
