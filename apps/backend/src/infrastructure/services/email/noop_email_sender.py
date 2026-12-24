import logging

from src.application.ports.email_sender import AccountNotice, BillingNotice, IEmailSender

logger = logging.getLogger(__name__)


class NoopEmailSender(IEmailSender):
    """Con EMAIL_ENABLED=false: no envía nada y deja la invitación en el log. La API
    devuelve el enlace para que el dueño lo comparta (ver `enabled`)."""

    @property
    def enabled(self) -> bool:
        return False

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
        logger.info(
            "Correo desactivado (EMAIL_ENABLED=false): invitacion para %s a '%s' como %s (invito %s): %s",
            to_email,
            store_name,
            role,
            invited_by,
            invite_url,
        )

    async def send_billing_notice(self, *, to_email: str, notice: BillingNotice) -> None:
        logger.info("Correo desactivado (EMAIL_ENABLED=false): aviso %s para %s", notice.kind, to_email)

    async def send_platform_alert(self, *, to_email: str, title: str, lines: list[str]) -> None:
        logger.info("Correo desactivado (EMAIL_ENABLED=false): alerta de plataforma '%s' a %s", title, to_email)

    async def send_account_notice(self, *, to_email: str, notice: AccountNotice) -> None:
        logger.info("Correo desactivado (EMAIL_ENABLED=false): aviso de cuenta '%s' para %s", notice.subject, to_email)

    async def send_payment_request(self, *, to_email: str, store_name: str, requested_by: str) -> None:
        logger.info("Correo desactivado (EMAIL_ENABLED=false): %s pidio pagar (%s), aviso a %s", store_name, requested_by, to_email)
