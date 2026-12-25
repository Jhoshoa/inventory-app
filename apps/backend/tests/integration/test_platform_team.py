"""Equipo de plataforma (PLAN.md §5, §6.8): solo admin; la persona ya tiene
cuenta; siempre queda al menos un admin; todo va al registro con motivo."""

from uuid import UUID

import pytest

from src.infrastructure.database.models import StoreModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

STORE = UUID(int=8100)
ADMIN, BILLING, PLAIN, INACTIVE = (UUID(int=8001 + i) for i in range(4))


@pytest.fixture
async def team(db_session):
    db_session.add(StoreModel(id=STORE, name="Tienda del equipo"))
    await db_session.flush()
    for user_id, email, role, active in [
        (ADMIN, "jefa@platform.dev", "admin", True),
        (BILLING, "cobros@platform.dev", "billing", True),
        (PLAIN, "nueva@tienda.bo", None, True),
        (INACTIVE, "baja@tienda.bo", None, False),
    ]:
        db_session.add_all(person(id=user_id, email=email, role="owner", store_id=STORE, is_active=active,
                                 platform_role=role))
    await db_session.commit()
    _as(ADMIN)


def _as(user_id: UUID):
    async def current():
        return {"id": user_id, "email": "x@platform.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = current


async def test_admin_lists_adds_changes_and_removes(client, team):
    listed = (await client.get("/api/v1/platform/team")).json()["items"]
    assert [(m["email"], m["role"], m["is_me"]) for m in listed] == [
        ("jefa@platform.dev", "admin", True),
        ("cobros@platform.dev", "billing", False),
    ]

    added = await client.post(
        "/api/v1/platform/team", json={"email": " Nueva@Tienda.bo ", "role": "support", "reason": "Ayuda con soporte"}
    )
    assert added.status_code == 201 and added.json()["role"] == "support"

    # El nuevo rol vale en la siguiente solicitud: soporte lee, pero no maneja el equipo.
    _as(PLAIN)
    assert (await client.get("/api/v1/platform/stores")).status_code == 200
    assert (await client.get("/api/v1/platform/team")).status_code == 403
    _as(ADMIN)

    changed = await client.put(f"/api/v1/platform/team/{PLAIN}", json={"role": "billing", "reason": "Ahora cobra"})
    assert changed.status_code == 200 and changed.json()["role"] == "billing"
    removed = await client.post(f"/api/v1/platform/team/{PLAIN}/remove", json={"reason": "Dejó el equipo"})
    assert removed.status_code == 204
    _as(PLAIN)
    assert (await client.get("/api/v1/platform/stores")).status_code == 403
    _as(ADMIN)

    log = (await client.get("/api/v1/platform/audit", params={"limit": 10})).json()["items"]
    actions = [(e["action"], e["after"]["platform_role"], e["reason"]) for e in log if e["action"].startswith("team.")]
    assert actions == [
        ("team.member_removed", None, "Dejó el equipo"),
        ("team.role_changed", "billing", "Ahora cobra"),
        ("team.member_added", "support", "Ayuda con soporte"),
    ]


async def test_rules(client, team):
    missing = await client.post("/api/v1/platform/team", json={"email": "nadie@x.bo", "role": "support", "reason": "abc"})
    assert missing.status_code == 404 and "crea su cuenta" in missing.json()["detail"]
    inactive = await client.post("/api/v1/platform/team", json={"email": "baja@tienda.bo", "role": "support", "reason": "abc"})
    assert inactive.status_code == 409
    again = await client.post("/api/v1/platform/team", json={"email": "cobros@platform.dev", "role": "admin", "reason": "abc"})
    assert again.status_code == 409
    not_member = await client.post(f"/api/v1/platform/team/{PLAIN}/remove", json={"reason": "abc"})
    assert not_member.status_code == 404

    # Nunca sin admin: la unica admin no puede bajarse ni irse.
    alone = await client.put(f"/api/v1/platform/team/{ADMIN}", json={"role": "support", "reason": "abc"})
    assert alone.status_code == 409 and "al menos un admin" in alone.json()["detail"]
    assert (await client.post(f"/api/v1/platform/team/{ADMIN}/remove", json={"reason": "abc"})).status_code == 409
    # Con otra admin, si.
    await client.put(f"/api/v1/platform/team/{BILLING}", json={"role": "admin", "reason": "Segunda admin"})
    assert (await client.post(f"/api/v1/platform/team/{ADMIN}/remove", json={"reason": "Me voy"})).status_code == 204


async def test_only_admin_manages_the_team(client, team):
    _as(BILLING)
    assert (await client.get("/api/v1/platform/team")).status_code == 403
    body = {"email": "nueva@tienda.bo", "role": "admin", "reason": "Me subo"}
    assert (await client.post("/api/v1/platform/team", json=body)).status_code == 403


async def test_staff_writes_are_rate_limited_per_person(client, team, monkeypatch):
    from src.infrastructure.services.rate_limit import in_memory_rate_limiter as limits
    from src.presentation import dependencies as deps

    tight = limits.InMemoryRateLimiter(max_requests=2, window_seconds=60)
    monkeypatch.setattr(deps, "platform_write_rate_limiter", tight)
    body = {"role": "support", "reason": "abc"}
    codes = [(await client.put(f"/api/v1/platform/team/{BILLING}", json=body)).status_code for _ in range(3)]
    assert codes[:2] != [429, 429] and codes[2] == 429
    # Las lecturas tienen su propio cupo.
    assert (await client.get("/api/v1/platform/team")).status_code == 200
