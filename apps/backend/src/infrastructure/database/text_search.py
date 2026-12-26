"""Búsqueda de texto sin distinguir acentos ni mayúsculas: "cafe" encuentra "Café" y
"nandu" encuentra "Ñandú", igual que la búsqueda sin conexión del web
(`matchesPosQuery` en `packages/core/src/pos/search.ts`).

- Postgres: `unaccent(lower(col))`, con la extensión `unaccent` (migración 071).
- SQLite (tests y desarrollo local): una función `fold` en Python que hace lo mismo,
  registrada en cada conexión SQLite.
"""

import unicodedata

from sqlalchemy import String, event, literal
from sqlalchemy.engine import Engine
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.elements import ColumnElement
from sqlalchemy.sql.functions import FunctionElement


def fold_text(value: str | None) -> str | None:
    """Minúsculas y sin marcas diacríticas ("Ñandú" -> "nandu")."""
    if value is None:
        return None
    decomposed = unicodedata.normalize("NFD", value.lower())
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


class folded(FunctionElement):
    """`col` en minúsculas y sin acentos, para comparar con `LIKE`."""

    type = String()
    inherit_cache = True
    name = "folded"


@compiles(folded, "postgresql")
def _folded_postgresql(element, compiler, **kw):
    return f"unaccent(lower({compiler.process(element.clauses, **kw)}))"


@compiles(folded)
def _folded_default(element, compiler, **kw):
    return f"fold({compiler.process(element.clauses, **kw)})"


def contains_folded(column: ColumnElement, term: str) -> ColumnElement[bool]:
    """`column` contiene `term`, sin distinguir acentos ni mayúsculas."""
    return folded(column).like(folded(literal(f"%{term}%", String())))


@event.listens_for(Engine, "connect")
def _register_sqlite_fold(dbapi_connection, _connection_record) -> None:
    module = type(dbapi_connection).__module__
    if "sqlite" in module:
        dbapi_connection.create_function("fold", 1, fold_text, deterministic=True)
