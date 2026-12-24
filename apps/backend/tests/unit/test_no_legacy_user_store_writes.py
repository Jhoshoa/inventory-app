"""Fases 6b y 6c (plan de sucursales §14.13): el negocio, el rol y el estado de cada persona
viven solo en `memberships`; `users.store_id`/`role` se borraron (migración 069). Esto falla
si el modelo los vuelve a tener o si algún código vuelve a usarlos."""

import re
from pathlib import Path

from src.infrastructure.database.models.user_model import UserModel

SRC = Path(__file__).resolve().parents[2] / "src"

PATTERNS = (
    re.compile(r"UserModel\.(store_id|role)\b"),
    re.compile(r"\bUserModel\([^)]*\b(store_id|role)\s*="),
    # SQL a mano (dentro de un texto) contra la tabla users con alias u.
    re.compile(r"[\"'][^\"']*\bu\.(store_id|role)\b"),
)
ACCOUNT_FILES = {
    "infrastructure/database/repositories/user_repository.py",
    "infrastructure/database/seed/dev_seed.py",
}
ACCOUNT_WRITE = re.compile(r"\b(model|user|cashier)\.(store_id|role)\s*=[^=]")


def test_the_model_has_no_store_or_role_columns():
    columns = set(UserModel.__table__.columns.keys())
    assert not columns & {"store_id", "role"}


def test_no_code_writes_or_reads_users_store_or_role():
    found = []
    for path in SRC.rglob("*.py"):
        relative = path.relative_to(SRC).as_posix()
        if "/alembic/" in f"/{relative}":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            code = line.split("#", 1)[0]
            if any(p.search(code) for p in PATTERNS) or (relative in ACCOUNT_FILES and ACCOUNT_WRITE.search(code)):
                found.append(f"{relative}:{number}: {line.strip()}")
    assert found == [], "Usa users.store_id/role (usar memberships):\n" + "\n".join(found)
