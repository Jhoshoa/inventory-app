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
