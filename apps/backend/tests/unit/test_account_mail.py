"""Fase 5e: textos y plantilla del correo de cuenta."""

from decimal import Decimal

from src.application.ports.email_sender import AccountNotice
from types import SimpleNamespace

from src.application.use_cases.platform.account_mail import bs, feature_name, request_decided_mail
from src.infrastructure.services.email.templates import account_notice_email


def test_money_and_feature_names():
    assert bs(Decimal("1234.5")) == "Bs 1.234,50"
    assert bs(Decimal("15")) == "Bs 15,00"
    assert feature_name("consolidated_reports") == "Reportes consolidados"
    assert feature_name("nueva") == "nueva"


def test_the_template_escapes_and_builds_the_link():
    notice = AccountNotice(
        subject="Tu negocio «<b>X</b>» está listo\nBcc: otro@x.y",
        title="Listo",
        paragraphs=("Hola <script>alert(1)</script>", "Segundo"),
        button_label="Ver mi plan",
        button_path="/dashboard/settings/billing",
        details=("Respuesta: <i>ok</i>",),
    )
    content = account_notice_email(notice, site_url="https://app.test/", logo_url="https://app.test/logo.png")

    assert "\n" not in content.subject
    assert "<script>" not in content.html and "&lt;script&gt;" in content.html
    assert "<i>ok</i>" not in content.html
    assert 'href="https://app.test/dashboard/settings/billing"' in content.html
    assert "Respuesta: <i>ok</i>" in content.text and "https://app.test/dashboard/settings/billing" in content.text


def test_an_outside_link_is_not_allowed():
    notice = AccountNotice(subject="s", title="t", paragraphs=("p",), button_label="b", button_path="https://evil.test")
    content = account_notice_email(notice, site_url="https://app.test", logo_url="")
    assert "evil.test" not in content.html


def _request(kind, **kw):
    base = {"kind": kind, "store_name": None, "branches_wanted": None, "feature_key": None, "user_email": "Dueno@X.Y"}
    return SimpleNamespace(**{**base, **kw})


def test_each_request_kind_says_what_was_asked():
    branches = request_decided_mail(_request("more_branches", branches_wanted=2), True, "Listo", "Tienda A")
    feature = request_decided_mail(_request("feature", feature_key="transfers"), False, None, "Tienda A")
    store = request_decided_mail(_request("new_store", store_name="Kiosco"), False, "No", "Tienda A")

    assert branches.to == ("dueno@x.y",)
    assert "más sucursales (2) para «Tienda A»" in branches.notice.paragraphs[0]
    assert "la función Transferencias para «Tienda A»" in feature.notice.paragraphs[0] and feature.notice.details == ()
    assert "otro negocio («Kiosco»)" in store.notice.paragraphs[0] and "Tienda A" not in store.notice.paragraphs[0]


def test_the_charge_mail_shows_lines_and_math_but_not_the_internal_note():
    from src.application.use_cases.platform.account_mail import charge_mail

    store = SimpleNamespace(name="Doña Pau")
    lines = (SimpleNamespace(concept="Plan", amount=Decimal("5")), SimpleNamespace(concept="Extra", amount=Decimal("3.06")))
    charge = SimpleNamespace(amount=Decimal("8.06"), concept="Cambio al plan Multi", lines=lines, note="secreto")

    mail = charge_mail(store, ["d@x.y"], charge, "Bs 25,00 × 10 ÷ 31 días")

    assert mail.notice.subject == "Nuevo cargo en tu cuenta: Bs 8,06"
    assert mail.notice.details == ("Plan: Bs 5,00", "Extra: Bs 3,06", "Cuenta: Bs 25,00 × 10 ÷ 31 días")
    assert "secreto" not in " ".join((mail.notice.title, *mail.notice.paragraphs, *mail.notice.details))


async def test_staff_recipients_only_those_who_can_answer():
    from src.application.use_cases.platform.account_mail import new_request_staff_mail, staff_recipients

    class Users:
        async def list_platform_staff(self):
            return [SimpleNamespace(email="A@x.y", platform_role="admin"), SimpleNamespace(email="b@x.y", platform_role="billing"),
                    SimpleNamespace(email="s@x.y", platform_role="support"), SimpleNamespace(email="r@x.y", platform_role="raro")]

    assert await staff_recipients(Users()) == ("a@x.y", "b@x.y")
    request = SimpleNamespace(kind="new_store", store_name="Sucursal 2", user_email="d@x.y", note="  ", feature_key=None,
                              branches_wanted=None)
    mail = new_request_staff_mail(request, (), None)
    assert mail.to == () and mail.notice.details == ()
    assert mail.notice.paragraphs[0].startswith("Un dueño (d@x.y) pidió")
