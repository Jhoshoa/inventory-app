"""Quién puede anular qué venta (void_rights.py)."""

from uuid import uuid4

from src.application.use_cases.sales.void_rights import DAY_NOT_OPEN, NOT_OWN_SALE, VoidRights
from src.domain.entities.sale import Sale

ME, OTHER, OPEN_DAY, OLD_DAY = uuid4(), uuid4(), uuid4(), uuid4()


def _sale(author=ME, day=OPEN_DAY, status="completed") -> Sale:
    return Sale(id=uuid4(), store_id=uuid4(), created_by_user_id=author, business_day_id=day, status=status)


def test_the_owner_voids_any_completed_sale():
    rights = VoidRights(user_id=ME, any_sale=True)
    assert rights.can_void(_sale(author=OTHER, day=OLD_DAY))
    assert not rights.can_void(_sale(status="voided"))


def test_the_cashier_with_the_permission_only_their_own_of_the_open_day():
    rights = VoidRights(user_id=ME, own_open_day=True, open_business_day_id=OPEN_DAY)
    assert rights.can_void(_sale())
    assert rights.refusal(_sale(author=OTHER)) == NOT_OWN_SALE
    assert rights.refusal(_sale(day=OLD_DAY)) == DAY_NOT_OPEN
    assert rights.refusal(_sale(day=None)) == DAY_NOT_OPEN
    assert not rights.can_void(_sale(status="voided"))


def test_with_no_open_day_the_cashier_cannot_void():
    rights = VoidRights(user_id=ME, own_open_day=True, open_business_day_id=None)
    assert rights.refusal(_sale(day=None)) == DAY_NOT_OPEN


def test_without_any_permission_nothing():
    rights = VoidRights(user_id=ME)
    assert not rights.allowed
    assert rights.refusal(_sale()) == "Permiso requerido: owner"
