"""La regla de funciones (PLAN de plataforma §8): global y (plan o fila manual vigente)."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from src.domain.entities.features import CATALOG_BY_KEY, MANUAL, PLAN, StoreFeature, resolve_feature, resolve_features

NOW = datetime(2026, 12, 23, 12, tzinfo=UTC)
MULTI = CATALOG_BY_KEY["multi_branch"]
STORE = uuid4()


def _row(enabled=True, **kw):
    return StoreFeature(store_id=STORE, feature="multi_branch", enabled=enabled, **kw)


def test_without_rows_the_plan_decides():
    on = resolve_feature(MULTI, {"multi_branch"}, None, True, NOW)
    off = resolve_feature(MULTI, set(), None, True, NOW)
    assert (on.entitled, on.origin, on.active) == (True, PLAN, True)
    assert (off.entitled, off.origin, off.active) == (False, None, False)


def test_global_off_means_not_active_even_if_entitled():
    state = resolve_feature(MULTI, {"multi_branch"}, _row(), False, NOW)
    assert state.entitled is True
    assert state.active is False


def test_manual_row_wins_over_the_plan_both_ways():
    gift = resolve_feature(MULTI, set(), _row(True, limit_value=3), True, NOW)
    taken = resolve_feature(MULTI, {"multi_branch"}, _row(False, limit_value=3), True, NOW)
    assert (gift.entitled, gift.origin, gift.limit) == (True, MANUAL, 3)
    assert (taken.entitled, taken.origin, taken.limit) == (False, MANUAL, None)


def test_expired_row_falls_back_to_the_plan():
    expired = _row(True, expires_at=NOW - timedelta(seconds=1))
    still = _row(True, expires_at=NOW + timedelta(days=1))
    assert resolve_feature(MULTI, set(), expired, True, NOW).entitled is False
    assert resolve_feature(MULTI, set(), expired, True, NOW).manual is None
    assert resolve_feature(MULTI, set(), expired, True, NOW).expired is expired
    assert resolve_feature(MULTI, set(), still, True, NOW).expired is None
    assert resolve_feature(MULTI, set(), still, True, NOW).entitled is True


def test_resolve_features_lists_the_whole_catalog_in_order():
    states = resolve_features({"transfers"}, [_row()], {"multi_branch": True}, NOW)
    assert [s.feature.key for s in states] == ["multi_branch", "transfers", "branch_manager_role", "consolidated_reports"]
    assert [s.active for s in states] == [True, False, False, False]  # transfers: global apagado
    assert states[1].entitled is True
