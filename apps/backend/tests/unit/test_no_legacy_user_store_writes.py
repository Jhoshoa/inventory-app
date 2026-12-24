"""Fase 6b (plan de sucursales §14.13): el negocio, el rol y el estado de cada persona se
escriben y se leen solo en `memberships`. Si algún código vuelve a usar `users.store_id` /
`users.role` (o a escribir `users.is_active` como "trabaja aquí"), esto falla antes de que
la 6c borre esas columnas. Solo las tocan los triggers y la conciliación."""

import re
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src"

# Las columnas, los triggers y la conciliación que compara los dos lados.
ALLOWED = {
    "infrastructure/database/models/user_model.py",
    "infrastructure/database/models/membership_model.py",
    "infrastructure/database/membership_reconciliation.py",
}
EVERYWHERE = re.compile(r"UserModel\.(store_id|role)\b")
# Donde se arma una fila de `users` (la cuenta): no se escriben esas columnas.
ACCOUNT_FILES = {
    "infrastructure/database/repositories/user_repository.py",
    "infrastructure/database/seed/dev_seed.py",
}
ACCOUNT_WRITE = re.compile(r"\b(model|user|cashier)\.(store_id|role|is_active)\s*=[^=]")


def test_no_code_writes_or_reads_users_store_or_role():
    found = []
    for path in SRC.rglob("*.py"):
        relative = path.relative_to(SRC).as_posix()
        if relative in ALLOWED or "/alembic/" in f"/{relative}":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            code = line.split("#", 1)[0]
            if EVERYWHERE.search(code) or (relative in ACCOUNT_FILES and ACCOUNT_WRITE.search(code)):
                found.append(f"{relative}:{number}: {line.strip()}")
    assert found == [], "Usa users.store_id/role (usar memberships):\n" + "\n".join(found)
