from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum


class BillingNoticeKind(StrEnum):
    """Correos del ciclo de cobro (PLAN.md §9)."""

    TRIAL_ENDING_SOON = "trial_ending_soon"  # faltan 7 dias
    TRIAL_ENDS_TOMORROW = "trial_ends_tomorrow"  # falta 1 dia
    PAYMENT_OVERDUE = "payment_overdue"  # empezo la gracia
    GRACE_ENDS_TOMORROW = "grace_ends_tomorrow"  # 1 dia antes del corte
    READ_ONLY = "read_only"  # paso a modo consulta
    ARCHIVE_SOON = "archive_soon"  # a 7 dias de archivar
    REACTIVATED = "reactivated"  # activa de nuevo


@dataclass(frozen=True)
class BillingNotice:
    kind: BillingNoticeKind
    store_name: str
    # La fecha que importa en cada aviso: fin de la prueba, corte, archivo o
    # proximo cobro (reactivada).
    date: datetime | None = None


@dataclass(frozen=True)
class AccountNotice:
    """Correo al dueño sobre su cuenta (Fase 5e): un negocio nuevo, la respuesta a una
    solicitud o un complemento sumado. Todo el texto llega armado; la plantilla lo escapa."""

    subject: str
    title: str
    paragraphs: tuple[str, ...]
    button_label: str
    # Ruta dentro de la app ("/dashboard/settings/billing"); el remitente le pone el sitio.
    button_path: str
    # Recuadro aparte (la respuesta de la plataforma), opcional.
    details: tuple[str, ...] = ()


class IEmailSender(ABC):
    @property
    @abstractmethod
    def enabled(self) -> bool:
        """False cuando el correo no sale de verdad (sin SMTP configurado)."""

    @abstractmethod
    async def send_invitation(
        self,
        *,
        to_email: str,
        store_name: str,
        invite_url: str,
        invited_by: str,
        role: str,
        expires_in_days: int,
        existing_account: bool = False,
    ) -> None:
        """`existing_account`: la persona ya usa la app (Fase 2); acepta entrando con su
        cuenta, sin crear otra."""

    async def send_billing_notice(self, *, to_email: str, notice: BillingNotice) -> None:
        raise NotImplementedError

    async def send_payment_request(self, *, to_email: str, store_name: str, requested_by: str) -> None:
        """Aviso al personal de cobro: un dueno pidio pagar (PLAN.md §6.4)."""
        raise NotImplementedError

    async def send_platform_alert(self, *, to_email: str, title: str, lines: list[str]) -> None:
        """Alerta a los admins de una accion sensible del personal (PLAN.md §9.1)."""
        raise NotImplementedError

    async def send_account_notice(self, *, to_email: str, notice: AccountNotice) -> None:
        """Aviso al dueño sobre su cuenta (Fase 5e)."""
        raise NotImplementedError
