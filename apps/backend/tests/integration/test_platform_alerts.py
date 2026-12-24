"""Alertas por correo a todos los admins en acciones sensibles (PLAN.md §9.1):
dicen quién, desde dónde y el motivo; nunca bloquean la acción."""

from uuid import UUID

import pytest

from src.application.ports.email_sender import IEmailSender
from src.infrastructure.database.models import StoreModel
from src.infrastructure.services.email.templates import platform_alert_email
from src.main import app
from src.presentation import dependencies
from tests.people import person

STORE = UUID(int=8200)
TARGET = UUID(int=8201)
ADMIN, ADMIN2, BILLING, PLAIN = (UUID(int=8301 + i) for i in range(4))


class RecordingSender(IEmailSender):
    def __init__(self, fail: bool = False):
        self.alerts: list[tuple[str, str, list[str]]] = []
        self.fail = fail

    @property
    def enabled(self) -> bool:
        return True

    async def send_invitation(self, **_kwargs) -> None:  # pragma: no cover
        raise AssertionError

    async def send_platform_alert(self, *, to_email, title, lines) -> None:
        if self.fail:
            raise RuntimeError("SMTP caido")
        self.alerts.append((to_email, title, lines))


@pytest.fixture
async def sender(db_session):
    db_session.add(StoreModel(id=STORE, name="Tienda del equipo"))
    db_session.add(StoreModel(id=TARGET, name="Bazar Sospechoso"))
    await db_session.flush()
    for user_id, email, role in [
        (ADMIN, "jefa@platform.dev", "admin"),
        (ADMIN2, "socio@platform.dev", "admin"),
        (BILLING, "cobros@platform.dev", "billing"),
        (PLAIN, "nueva@tienda.bo", None),
    ]:
        db_session.add_all(person(id=user_id, email=email, role="owner", store_id=STORE, is_active=True,
                                 platform_role=role))
    await db_session.commit()

    async def current():
        return {"id": ADMIN, "email": "jefa@platform.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = current
    recording = RecordingSender()
    app.dependency_overrides[dependencies.get_email_sender] = lambda: recording
    return recording


async def test_blocking_alerts_every_admin_with_who_where_and_why(client, sender):
    response = await client.post(
        f"/api/v1/platform/stores/{TARGET}/block",
        json={"reason": "Fraude con tarjetas", "confirm_name": "Bazar Sospechoso"},
        headers={"user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0"},
    )
    assert response.status_code == 200

    assert sorted(to for to, _, _ in sender.alerts) == ["jefa@platform.dev", "socio@platform.dev"]  # cobros no
    _, title, lines = sender.alerts[0]
    assert title == "Tienda bloqueada: Bazar Sospechoso"
    assert "Motivo: Fraude con tarjetas" in lines
    assert "Hecho por: jefa@platform.dev" in lines
    assert any(line.startswith("Desde: ") and "Chrome/131.0" in line for line in lines)


async def test_team_changes_and_plan_prices_alert(client, sender):
    await client.post("/api/v1/platform/team", json={"email": "nueva@tienda.bo", "role": "billing", "reason": "Cobros"})
    await client.put(f"/api/v1/platform/team/{PLAIN}", json={"role": "admin", "reason": "Socia"})
    await client.post(f"/api/v1/platform/team/{PLAIN}/remove", json={"reason": "Se fue"})
    await client.put("/api/v1/platform/plans/standard", json={"monthly_price": "80", "reason": "Ajuste 2027"})
    # Sin cambio de precio (solo descripcion): no alerta.
    await client.put("/api/v1/platform/plans/standard", json={"description": "Una tienda", "reason": "Texto"})

    titles = [title for to, title, _ in sender.alerts if to == "jefa@platform.dev"]
    assert titles == [
        "nueva@tienda.bo entra a Plataforma",
        "Rol de nueva@tienda.bo cambiado",
        "nueva@tienda.bo ya no entra a Plataforma",
        "Precio del plan Estándar cambiado",
    ]
    price_lines = next(lines for _, title, lines in sender.alerts if title.startswith("Precio del plan"))
    assert "Precio al mes: Bs 70.00 → Bs 80.00" in price_lines


async def test_a_failing_email_never_undoes_the_action(client, sender):
    sender.fail = True
    response = await client.post(f"/api/v1/platform/stores/{TARGET}/block", json={"reason": "Fraude", "confirm_name": "Bazar Sospechoso"})
    assert response.status_code == 200
    log = (await client.get("/api/v1/platform/audit", params={"action": "store.blocked"})).json()["items"]
    assert len(log) == 1


def test_alert_email_escapes_and_links_to_the_log():
    content = platform_alert_email(
        title="Tienda bloqueada: <b>X</b>",
        lines=["Motivo: <script>alert(1)</script>"],
        panel_url="https://app.test/plataforma/registro",
        logo_url="https://app.test/logo.png",
        site_url="https://app.test",
    )
    assert content.subject == "Plataforma: Tienda bloqueada: <b>X</b>"
    assert "<script>" not in content.html and "&lt;script&gt;" in content.html
    assert "/plataforma/registro" in content.html and "quita el acceso" in content.text
