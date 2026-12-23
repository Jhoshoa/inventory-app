"""Arranque del contenedor (scripts/migrate_on_start.py): una vuelta atrás de imagen no
debe dejar la API reiniciándose porque la base está en una versión más nueva."""

from alembic.config import Config
from alembic.script import ScriptDirectory

from scripts.migrate_on_start import SKIP_NEWER_DATABASE, UPGRADE, decide

KNOWN = {"054", "055"}


def test_empty_database_or_known_version_is_migrated():
    assert decide((), KNOWN) == UPGRADE
    assert decide(("054",), KNOWN) == UPGRADE
    assert decide(("055",), KNOWN) == UPGRADE


def test_database_newer_than_the_code_is_left_alone():
    assert decide(("056",), KNOWN) == SKIP_NEWER_DATABASE
    assert decide(("055", "056"), KNOWN) == SKIP_NEWER_DATABASE


def test_the_real_head_is_known_to_this_code():
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    known = {revision.revision for revision in script.walk_revisions()}
    assert decide((script.get_current_head(),), known) == UPGRADE
