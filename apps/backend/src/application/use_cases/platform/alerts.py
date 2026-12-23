"""Correo de alerta a todos los admins en acciones sensibles (docs/plataforma/PLAN.md §9.1).

Bloquear o desbloquear, cambios del equipo, anular un pago, cambiar precios de
un plan y marcar una tienda sin cobro. Sirve para notar a tiempo una cuenta del
personal usada por otra persona: por eso dice quién, desde qué IP y equipo.
Si el correo falla, la acción ya quedó hecha y en el registro.
"""

import logging

from src.application.ports.email_sender import IEmailSender
from src.application.use_cases.platform.get_platform_actor import PlatformActor
from src.domain.entities.platform_access import PlatformRole
from src.domain.repositories.user_repository import IUserRepository

logger = logging.getLogger(__name__)


class PlatformAlerts:
    def __init__(self, user_repo: IUserRepository, email_sender: IEmailSender | None):
        self._users = user_repo
        self._sender = email_sender

    async def notify(self, actor: PlatformActor, title: str, lines: list[str], reason: str | None = None) -> int:
        """Devuelve a cuántos admins se envió (0 si el correo falla o está apagado)."""
        if self._sender is None:
            return 0
        body = [*lines]
        if reason:
            body.append(f"Motivo: {reason}")
        body.append(f"Hecho por: {actor.email}")
        origin = " · ".join(v for v in [actor.ip, (actor.user_agent or "")[:120]] if v)
        if origin:
            body.append(f"Desde: {origin}")
        sent = 0
        try:
            admins = [u for u in await self._users.list_platform_staff() if u.platform_role == PlatformRole.ADMIN]
            for admin in admins:
                await self._sender.send_platform_alert(to_email=admin.email, title=title, lines=body)
                sent += 1
        except Exception:
            logger.exception("No se pudo enviar la alerta de plataforma: %s", title)
        return sent
