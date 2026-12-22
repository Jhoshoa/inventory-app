from src.application.ports.email_sender import IEmailSender
from src.config.settings import settings
from src.infrastructure.services.email.noop_email_sender import NoopEmailSender
from src.infrastructure.services.email.smtp_email_sender import SmtpConfig, SmtpEmailSender


def build_email_sender() -> IEmailSender:
    """El remitente segun la configuracion (lo usan la API y los trabajos diarios)."""
    if not settings.EMAIL_ENABLED:
        return NoopEmailSender()
    return SmtpEmailSender(
        SmtpConfig(
            host=settings.SMTP_HOST.strip(),
            port=settings.SMTP_PORT,
            username=settings.SMTP_USERNAME.strip(),
            password=settings.SMTP_PASSWORD,
            security=settings.SMTP_SECURITY,
            from_email=settings.SMTP_FROM_EMAIL.strip(),
            from_name=settings.SMTP_FROM_NAME.strip(),
            timeout_seconds=settings.SMTP_TIMEOUT_SECONDS,
            logo_url=settings.email_logo_url,
            site_url=settings.FRONTEND_URL,
        )
    )
