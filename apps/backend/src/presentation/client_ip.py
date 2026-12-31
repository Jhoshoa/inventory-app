"""La IP del cliente, para los límites de peticiones y la auditoría.

Caminos hasta la API en producción:

- El celular → Traefik → API. Traefik agrega la IP real **al final** de
  `X-Forwarded-For`; lo que venga antes lo escribió el cliente y puede ser inventado.
- El navegador → Traefik → web (Next) → API por la red interna. La web toma la IP del
  mismo modo (`apps/web/src/lib/http/clientIp.ts`) y la manda sola en `X-Forwarded-For`.
- El servidor web armando el catálogo público → API por la red interna, sin
  `X-Forwarded-For`: eso es una llamada interna, no un visitante.

Por eso se toma el valor que dejó el último proxy de confianza (`TRUSTED_PROXY_HOPS`,
contando desde el final) y nunca el primero.
"""

import ipaddress

from starlette.requests import HTTPConnection

from src.config.settings import settings

UNKNOWN = "unknown"


def _valid_ip(value: str | None) -> str | None:
    if not value:
        return None
    candidate = value.strip()
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def client_ip(request: HTTPConnection) -> str:
    """IP del cliente tal como la vio el último proxy de confianza."""
    if settings.CLIENT_IP_HEADER:
        trusted = _valid_ip(request.headers.get(settings.CLIENT_IP_HEADER))
        if trusted:
            return trusted
    forwarded = request.headers.get("x-forwarded-for")
    hops = settings.TRUSTED_PROXY_HOPS
    if forwarded and hops > 0:
        parts = [part.strip() for part in forwarded.split(",") if part.strip()]
        if parts:
            ip = _valid_ip(parts[-min(hops, len(parts))])
            if ip:
                return ip
    if request.client and request.client.host:
        return _valid_ip(request.client.host) or request.client.host
    return UNKNOWN


def rate_limit_key(ip: str) -> str:
    """Llave para contar por IP. Con IPv6 un mismo equipo usa muchas direcciones de su
    red /64 (y las cambia seguido): se cuenta la red, no cada dirección."""
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        if not address.is_loopback:
            return str(ipaddress.ip_network(f"{address}/64", strict=False))
    return str(address)


def ip_key(request: HTTPConnection) -> str:
    """La IP del cliente, como llave para contar límites."""
    return rate_limit_key(client_ip(request))


def is_internal_call(request: HTTPConnection) -> bool:
    """El servidor web pidiendo por la red interna, no un visitante.

    Lo que llega de internet siempre pasa por Traefik, que agrega `X-Forwarded-For`.
    Sin esa cabecera y desde una IP privada es la web armando una página (p. ej. el
    catálogo público, cuyas peticiones se cachean por URL y no llevan la IP de cada
    visitante).
    """
    if request.headers.get("x-forwarded-for") or request.client is None:
        return False
    try:
        address = ipaddress.ip_address(request.client.host)
    except ValueError:
        return False
    return address.is_private or address.is_loopback
