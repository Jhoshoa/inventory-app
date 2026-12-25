"""Fase 6b (plan de sucursales §14.13): el negocio, el rol y el estado de cada persona se
escriben y se leen solo en `memberships`; `users` es la cuenta.

- Alta, cambio de rol y baja escriben la membresía; el trigger de la 068 copia de vuelta a
  `users` solo para quien está en un único negocio.
- Con varios negocios, una baja en uno no toca `users.is_active` (el código anterior la
  sacaría de todos si se volviera atrás).
- Los dos triggers (058 y 068) no entran en bucle.
- Guardar la cuenta nunca cambia el rol o el estado de una membresía que ya existe.
- El negocio de siempre es la membresía más antigua.
- Las variables borradas que sigan en Dokploy no rompen el arranque.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select, update

from src.application.use_cases.branches.store_feature import feature_globals
from src.config.settings import Settings
from src.domain.entities.user import User
from src.infrastructure.database.membership_reconciliation import reconcile_memberships
from src.infrastructure.database.models import BranchModel, MembershipBranchModel, MembershipModel, StoreModel, UserModel
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation import dependencies

STORE_ID = dependencies.DEV_STORE_ID


async def _store(session, name: str = "Tienda B") -> UUID:
    store_id = uuid4()
    session.add(StoreModel(id=store_id, name=name, address="Calle 1", phone="70000001"))
    await session.commit()
    return store_id


async def _users_row(session, user_id) -> tuple:
    session.expire_all()
    row = await session.get(UserModel, user_id)
    return (row.store_id, row.role, bool(row.is_active))


async def _membership(session, user_id, store_id) -> MembershipModel:
    session.expire_all()
    return (
        await session.execute(
            select(MembershipModel).where(MembershipModel.user_id == user_id, MembershipModel.store_id == store_id)
        )
    ).scalar_one()


async def _new_person(session, role="cashier", store_id=STORE_ID) -> UUID:
    user_id = uuid4()
    await UserRepository(session).save(
        User(id=user_id, email=f"{user_id.hex[:10]}@local.test", store_id=store_id, role=role, full_name="Persona")
    )
    await session.commit()
    return user_id


async def _join(session, user_id, store_id, role="cashier", created_at=None) -> None:
    now = datetime.now(UTC)
    await session.execute(
        MembershipModel.__table__.insert().values(
            id=uuid4(), user_id=user_id, store_id=store_id, role=role, is_active=True,
            created_at=created_at or now, updated_at=now,
        )
    )
    await session.commit()


# --- Se escribe en memberships y vuelve a users ---------------------------------------------


async def test_a_new_person_is_written_to_memberships_and_copied_back_to_users(db_session):
    person = await _new_person(db_session)

    membership = await _membership(db_session, person, STORE_ID)
    assert (membership.role, membership.is_active) == ("cashier", True)
    primary = (
        await db_session.execute(select(BranchModel.id).where(BranchModel.store_id == STORE_ID, BranchModel.is_primary))
    ).scalar_one()
    branches = (
        await db_session.execute(
            select(MembershipBranchModel.branch_id).where(MembershipBranchModel.membership_id == membership.id)
        )
    ).scalars().all()
    assert branches == [primary]  # un cajero nuevo trabaja en la Principal
    # La app no escribió users.store_id/role: los copió el trigger de la 068.
    assert await _users_row(db_session, person) == (STORE_ID, "cashier", True)
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_role_and_status_changes_write_the_membership_and_users_follows(db_session):
    person = await _new_person(db_session)
    repo = UserRepository(db_session)

    changed = await repo.update_role(STORE_ID, person, "manager")
    assert changed.role == "manager"
    await repo.update_status(STORE_ID, person, False)
    await db_session.commit()

    membership = await _membership(db_session, person, STORE_ID)
    assert (membership.role, membership.is_active) == ("manager", False)
    assert await _users_row(db_session, person) == (STORE_ID, "manager", False)
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_with_two_stores_a_change_in_one_does_not_touch_users(db_session):
    person = await _new_person(db_session)
    other = await _store(db_session)
    await _join(db_session, person, other, "owner")
    repo = UserRepository(db_session)

    # Dado de baja en su negocio de siempre: sigue trabajando en el otro. Si se copiara a
    # users.is_active, el código anterior (al volver atrás) la sacaría de los dos.
    await repo.update_status(STORE_ID, person, False)
    await repo.update_role(STORE_ID, person, "manager")
    await db_session.commit()

    assert await _users_row(db_session, person) == (STORE_ID, "cashier", True)
    assert (await _membership(db_session, person, other)).is_active is True
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_the_two_triggers_do_not_loop(db_session):
    person = await _new_person(db_session)

    # Camino nuevo: membresía → users (068) → la 058 ve los mismos valores y no hace nada.
    await db_session.execute(
        update(MembershipModel)
        .where(MembershipModel.user_id == person)
        .values(role="manager", updated_at=datetime.now(UTC))
    )
    await db_session.commit()
    assert await _users_row(db_session, person) == (STORE_ID, "manager", True)

    # Camino anterior (si se vuelve atrás): users → membresía (058) → la 068 no vuelve.
    await db_session.execute(update(UserModel).where(UserModel.id == person).values(role="cashier", is_active=False))
    await db_session.commit()
    membership = await _membership(db_session, person, STORE_ID)
    assert (membership.role, membership.is_active) == ("cashier", False)
    assert await _users_row(db_session, person) == (STORE_ID, "cashier", False)

    # Repetir el mismo valor no escribe nada (ni toca updated_at de users).
    before = (await db_session.get(UserModel, person)).updated_at
    await db_session.execute(update(MembershipModel).where(MembershipModel.user_id == person).values(role="cashier"))
    await db_session.commit()
    db_session.expire_all()
    assert (await db_session.get(UserModel, person)).updated_at == before


async def test_saving_the_account_never_changes_an_existing_membership(db_session):
    """Un `store_id`/`role` viejo en el token (user_metadata) no asciende ni reactiva."""
    person = await _new_person(db_session)
    repo = UserRepository(db_session)
    await repo.update_status(STORE_ID, person, False)
    await db_session.commit()

    await repo.save(
        User(id=person, email=f"nuevo-{person.hex[:6]}@local.test", store_id=STORE_ID, role="owner", is_active=True,
             full_name="Nombre nuevo")
    )
    await db_session.commit()

    membership = await _membership(db_session, person, STORE_ID)
    assert (membership.role, membership.is_active) == ("cashier", False)
    account = await db_session.get(UserModel, person)
    assert (account.full_name, account.email.startswith("nuevo-")) == ("Nombre nuevo", True)


# --- El negocio de siempre ------------------------------------------------------------------


async def test_the_home_store_is_the_oldest_membership(db_session):
    person = await _new_person(db_session)
    newer = await _store(db_session, "Más nueva")
    await _join(db_session, person, newer, "owner")
    account = await UserRepository(db_session).get_by_id(person)
    assert (account.store_id, account.role) == (STORE_ID, "cashier")

    # Una más antigua (no pasa en la app: la 058 creó la primera desde users.store_id)
    # pasaría a ser la de siempre, y la conciliación lo avisa.
    older = await _store(db_session, "Más antigua")
    await _join(db_session, person, older, "manager", created_at=datetime(2020, 1, 1, tzinfo=UTC))
    account = await UserRepository(db_session).get_by_id(person)
    assert (account.store_id, account.role) == (older, "manager")
    report = await reconcile_memberships(db_session)
    assert report["checks"]["home_store_differs"]["sample"] == [str(person)]


async def test_an_account_without_memberships_has_no_store(db_session):
    staff_id = uuid4()
    db_session.add(UserModel(id=staff_id, email="soporte@local.test", platform_role="support", is_active=True))
    await db_session.commit()
    account = await UserRepository(db_session).get_by_id(staff_id)
    assert (account.store_id, account.is_active, account.platform_role) == (None, True, "support")


async def test_login_enters_the_last_used_store_else_the_home_store(client, db_session):
    from src.main import app

    person = await _new_person(db_session)
    other = await _store(db_session, "Tienda B")
    await _join(db_session, person, other, "owner")

    async def current_user():
        return {"id": str(person), "email": "x@local.test"}

    app.dependency_overrides[dependencies.get_current_user] = current_user
    try:
        me = (await client.get("/api/v1/auth/me")).json()
        assert (me["store_id"], me["role"]) == (str(STORE_ID), "cashier")
        await db_session.execute(
            update(MembershipModel)
            .where(MembershipModel.user_id == person, MembershipModel.store_id == other)
            .values(last_used_at=datetime.now(UTC) - timedelta(minutes=1))
        )
        await db_session.commit()
        me = (await client.get("/api/v1/auth/me")).json()
        assert (me["store_id"], me["role"]) == (str(other), "owner")
    finally:
        app.dependency_overrides.pop(dependencies.get_current_user, None)


# --- Interruptores borrados ------------------------------------------------------------------


def test_removed_switches_left_in_the_environment_are_ignored(monkeypatch):
    monkeypatch.setenv("MEMBERSHIP_READ_SOURCE", "legacy")
    monkeypatch.setenv("MULTI_BRANCH_RELEASED", "false")
    monkeypatch.setenv("STOCK_READ_SOURCE", "products")
    loaded = Settings()
    for name in ("MEMBERSHIP_READ_SOURCE", "MULTI_BRANCH_RELEASED", "STOCK_READ_SOURCE"):
        assert not hasattr(loaded, name)
    # Multi-sucursal ya no tiene interruptor global: la deciden el plan y Funciones.
    assert all(feature_globals().values())

