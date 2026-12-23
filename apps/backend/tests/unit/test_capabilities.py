"""El catálogo de funcionalidades no se desincroniza (Planes v2 §3.2)."""

from src.domain.entities.capabilities import AREAS, BASE, CAPABILITIES, OPTIONAL
from src.domain.entities.features import CATALOG


def test_every_optional_feature_is_in_the_catalog():
    # Si falla: agregaste una función a features.CATALOG; descríbela en capabilities.py.
    in_catalog = {c.feature for c in CAPABILITIES if c.kind == OPTIONAL}
    assert {f.key for f in CATALOG} == in_catalog


def test_catalog_is_well_formed():
    keys = [c.key for c in CAPABILITIES]
    assert len(keys) == len(set(keys))
    for c in CAPABILITIES:
        assert c.area in AREAS, c.key
        assert c.kind in (BASE, OPTIONAL), c.key
        assert (c.feature is not None) == (c.kind == OPTIONAL), c.key
        assert c.name and c.description.endswith("."), c.key
