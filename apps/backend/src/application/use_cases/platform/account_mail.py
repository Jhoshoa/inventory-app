"""Correos al dueño sobre su cuenta (Fase 5e, PLAN §14.12.14) y al equipo (Fase 5f, §14.12.15).

Tres momentos: la plataforma le creó un negocio, respondió una solicitud suya, o le sumó un
complemento cobrado. La pantalla de Plan ya lo muestra; el correo es para que se entere sin
entrar.

- El texto se arma aquí (sin datos internos: ni quién respondió ni la nota interna de un
  alta directa). La respuesta a una solicitud sí va, porque el dueño ya la ve en Plan.
- Se envía después de guardar (la ruta lo deja como tarea de fondo): si el correo falla,
  la acción ya quedó hecha y en el registro.
"""

import logging
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from src.application.ports.email_sender import AccountNotice, IEmailSender
from src.domain.entities.billing_charge import BILLING_TZ
from src.domain.entities.features import CATALOG_BY_KEY
from src.domain.entities.platform_access import PlatformPermission, permissions_for
from src.domain.entities.store_request import KIND_MORE_BRANCHES, KIND_NEW_STORE

logger = logging.getLogger(__name__)

PLAN_PATH = "/dashboard/settings/billing"
REQUESTS_PATH = "/plataforma/solicitudes"


@dataclass(frozen=True)
class AccountMail:
    to: tuple[str, ...]
    notice: AccountNotice


def bs(value: Decimal) -> str:
    """Bs 15,00 (cobro de la plataforma, en bolivianos)."""
    return f"Bs {value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def day(value: datetime | None) -> str:
    return value.astimezone(BILLING_TZ).strftime("%d/%m/%Y") if value else ""


def feature_name(key: str | None) -> str:
    feature = CATALOG_BY_KEY.get(key or "")
    return feature.name if feature else (key or "una función")


def _clean(emails) -> tuple[str, ...]:
    return tuple(sorted({e.strip().lower() for e in emails if e and e.strip()}))


async def billing_recipients(store, user_repo) -> tuple[str, ...]:
    """A quien paga: el correo de facturación o los dueños activos (como los avisos de cobro)."""
    if store.billing_email and store.billing_email.strip():
        return _clean([store.billing_email])
    users = await user_repo.list_active_by_store(store.id)
    return _clean(u.email for u in users if u.role == "owner")


def new_store_mail(store, owner_email: str) -> AccountMail:
    name = store.name
    paragraphs = [
        f"Ya creamos «{name}» en tu cuenta. Para entrar, toca el nombre de tu negocio arriba a la izquierda y elige «{name}».",
    ]
    if store.subscription_status == "trial" and store.trial_expires_at:
        paragraphs.append(
            f"Tiene prueba gratis hasta el {day(store.trial_expires_at)}. Después se cobra su plan; lo ves en Configuración → Plan y pagos."
        )
    elif store.grace_ends_at:
        paragraphs.append(
            f"No tiene prueba: su primer mes ya corre. Págalo hasta el {day(store.grace_ends_at)} para seguir usándolo con normalidad; "
            "después queda en solo consulta hasta que pagues."
        )
    paragraphs.append("Cada negocio se cobra por separado.")
    return AccountMail(
        _clean([owner_email]),
        AccountNotice(
            subject=f"Tu negocio «{name}» está listo",
            title=f"«{name}» está listo",
            paragraphs=tuple(paragraphs),
            button_label="Ver mi plan",
            button_path=PLAN_PATH,
        ),
    )


def _what(request) -> str:
    if request.kind == KIND_NEW_STORE:
        return f"otro negocio («{request.store_name}»)" if request.store_name else "otro negocio"
    if request.kind == KIND_MORE_BRANCHES:
        return f"más sucursales ({request.branches_wanted})" if request.branches_wanted else "más sucursales"
    return f"la función {feature_name(request.feature_key)}"


def request_decided_mail(request, approved: bool, note: str | None, store_name: str | None = None) -> AccountMail:
    what = _what(request)
    where = f" para «{store_name}»" if store_name and request.kind != KIND_NEW_STORE else ""
    if approved:
        subject = "Tu solicitud fue aprobada"
        paragraphs = (
            f"Aprobamos tu solicitud de {what}{where}.",
            "Si cambia lo que pagas al mes, lo ves en Configuración → Plan y pagos.",
        )
    else:
        subject = "Respuesta a tu solicitud"
        paragraphs = (
            f"Revisamos tu solicitud de {what}{where} y por ahora no la aprobamos.",
            "Puedes escribirnos o hacer otra solicitud desde Configuración → Plan y pagos.",
        )
    return AccountMail(
        _clean([request.user_email]),
        AccountNotice(
            subject=subject,
            title=subject,
            paragraphs=paragraphs,
            button_label="Ver mis solicitudes",
            button_path=PLAN_PATH,
            details=(f"Respuesta: {note}",) if note and note.strip() else (),
        ),
    )


def addon_mail(store, recipients, key: str, monthly_price: Decimal, charge_amount: Decimal | None) -> AccountMail:
    name = feature_name(key)
    paragraphs = [f"Desde ahora «{store.name}» tiene {name} como complemento, por {bs(monthly_price)} al mes."]
    if charge_amount:
        paragraphs.append(f"Hoy se cargaron {bs(charge_amount)} por los días que quedan del mes ya pagado. Lo ves en tu cuenta.")
    else:
        paragraphs.append("Se suma a lo que pagas desde tu próximo cobro.")
    return AccountMail(
        tuple(recipients),
        AccountNotice(
            subject=f"Se sumó {name} a tu plan",
            title=f"{name}: complemento activo",
            paragraphs=tuple(paragraphs),
            button_label="Ver mi plan",
            button_path=PLAN_PATH,
        ),
    )


def charge_mail(store, recipients, charge, how: str | None = None) -> AccountMail:
    """Fase 5f: la plataforma le cargó algo (un cambio de plan proporcional o un cargo a mano).
    Va el concepto (con su cuenta si es proporcional), no la nota interna del admin."""
    paragraphs = (
        f"Se agregó un cargo de {bs(charge.amount)} en «{store.name}»: {charge.concept}.",
        "Se suma a tu próximo pago. Lo ves con su detalle en Configuración → Plan y pagos.",
    )
    return AccountMail(
        tuple(recipients),
        AccountNotice(
            subject=f"Nuevo cargo en tu cuenta: {bs(charge.amount)}",
            title=f"Nuevo cargo de {bs(charge.amount)}",
            paragraphs=paragraphs,
            button_label="Ver mi cuenta",
            button_path=PLAN_PATH,
            details=(
                tuple(f"{line.concept}: {bs(line.amount)}" for line in charge.lines) if len(charge.lines) > 1 else ()
            )
            + ((f"Cuenta: {how}",) if how else ()),
        ),
    )


async def staff_recipients(user_repo, permission: PlatformPermission = PlatformPermission.BILLING_MANAGE) -> tuple[str, ...]:
    """El equipo de la plataforma que puede responder (activos, con el permiso)."""
    staff = await user_repo.list_platform_staff()
    return _clean(u.email for u in staff if permission in permissions_for(u.platform_role))


def new_request_staff_mail(request, recipients, store_name: str | None) -> AccountMail:
    """Fase 5f: un dueño hizo una solicitud; avisa al equipo para que no quede días sin ver."""
    what = _what(request)
    where = f"«{store_name}»" if store_name else "Un dueño"
    paragraphs = (
        f"{where} ({request.user_email}) pidió {what}.",
        "Respóndela desde Plataforma → Solicitudes: el dueño ve la respuesta y le llega por correo.",
    )
    details = (f"Nota del dueño: {request.note}",) if request.note and request.note.strip() else ()
    return AccountMail(
        tuple(recipients),
        AccountNotice(
            subject=f"Solicitud nueva: {what}",
            title="Solicitud nueva",
            paragraphs=paragraphs,
            button_label="Abrir Solicitudes",
            button_path=REQUESTS_PATH,
            details=details,
        ),
    )


class AccountMailer:
    def __init__(self, sender: IEmailSender | None):
        self._sender = sender

    async def send(self, mail: AccountMail | None) -> int:
        """Cuántos salieron. Nunca lanza: un correo que falla no deshace nada."""
        if mail is None or self._sender is None:
            return 0
        sent = 0
        for email in mail.to:
            try:
                await self._sender.send_account_notice(to_email=email, notice=mail.notice)
                sent += 1
            except Exception:
                logger.exception("No se pudo enviar el aviso de cuenta '%s'", mail.notice.subject)
        return sent


# Fase B2: borrar la cuenta.
PROFILE_PATH = "/dashboard/settings/perfil"
DELETIONS_PATH = "/plataforma/borrados"


def deletion_requested_mail(email: str, scheduled_for: datetime, stores_deleted: list[str]) -> AccountMail:
    """A la persona: la fecha, qué se borra y cómo cancelar (si no lo pidió ella, lo ve aquí)."""
    if stores_deleted:
        what = "Se borrarán también estos negocios, con sus productos, ventas y caja: " + ", ".join(stores_deleted) + "."
    else:
        what = "Ningún negocio se borra: solo sales de los negocios donde trabajas."
    return AccountMail(
        _clean([email]),
        AccountNotice(
            subject="Pediste borrar tu cuenta",
            title="Pediste borrar tu cuenta",
            paragraphs=(
                f"Tu cuenta se borrará desde el {day(scheduled_for)}. Hasta entonces puedes cancelar el pedido.",
                what,
                "Si no lo pediste tú, entra y cancélalo, y cambia tu clave.",
            ),
            button_label="Ver o cancelar el pedido",
            button_path=PROFILE_PATH,
        ),
    )


def deletion_staff_mail(recipients, email: str, scheduled_for: datetime, stores_deleted: int) -> AccountMail:
    return AccountMail(
        tuple(recipients),
        AccountNotice(
            subject="Pedido de borrado de cuenta",
            title="Pedido de borrado de cuenta",
            paragraphs=(
                f"{email} pidió borrar su cuenta ({stores_deleted} negocio(s) se borrarían).",
                f"Se puede ejecutar desde el {day(scheduled_for)}, después de descargar la exportación.",
            ),
            button_label="Abrir Borrados",
            button_path=DELETIONS_PATH,
        ),
    )


def deletion_rejected_mail(email: str, note: str) -> AccountMail:
    return AccountMail(
        _clean([email]),
        AccountNotice(
            subject="Respuesta a tu pedido de borrado",
            title="No borramos tu cuenta",
            paragraphs=(
                "Revisamos tu pedido de borrar la cuenta y por ahora no lo hicimos. Tu cuenta sigue como antes.",
                "Si quieres, escríbenos o vuelve a pedirlo desde Mi perfil.",
            ),
            button_label="Ir a Mi perfil",
            button_path=PROFILE_PATH,
            details=(f"Motivo: {note}",),
        ),
    )


def deletion_completed_mail(email: str) -> AccountMail:
    return AccountMail(
        _clean([email]),
        AccountNotice(
            subject="Tu cuenta fue borrada",
            title="Tu cuenta fue borrada",
            paragraphs=(
                "Borramos tu cuenta como pediste. Ya no puedes entrar con este correo.",
                "Guardamos solo lo que la ley pide sobre los cobros. Gracias por haber usado la app.",
            ),
            button_label="Ir al sitio",
            button_path="/",
        ),
    )
