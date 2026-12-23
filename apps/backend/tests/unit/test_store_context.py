from uuid import uuid4

import pytest

from src.application.exceptions import StoreContextMismatchError
from src.application.use_cases.auth.store_context import check_requested_store


def test_without_header_uses_the_person_store():
    check_requested_store(None, uuid4())
    check_requested_store("", uuid4())
    check_requested_store("   ", uuid4())


def test_same_store_passes_even_with_spaces_or_uppercase():
    store = uuid4()
    check_requested_store(str(store), store)
    check_requested_store(f" {str(store).upper()} ", store)


@pytest.mark.parametrize("value", ["otro", "123", str(uuid4())])
def test_other_or_malformed_store_is_rejected(value):
    with pytest.raises(StoreContextMismatchError) as exc:
        check_requested_store(value, uuid4())
    assert exc.value.status_code == 409
    assert exc.value.extra == {"code": "store_context_mismatch"}
