"""Límites de peticiones en memoria, por proceso.

Alcanza mientras el backend corre en un solo servidor: cada worker cuenta aparte, así que
con WORKERS=2 el tope real queda entre 1x y 2x el número configurado (nunca menos: a nadie
se le corta antes). Con varios servidores habría que pasar el conteo a Redis sin cambiar
`hit` / `is_allowed`.

Hay dos tipos:

- `InMemoryRateLimiter`: exacto (guarda la hora de cada petición en la ventana). Para los
  límites chicos de endpoints sensibles: login, recuperar contraseña, formularios.
- `SlidingWindowCounter`: aproximado con 2 contadores por llave (esta ventana y la
  anterior, como Cloudflare o nginx). Memoria fija por llave sin importar el máximo: para
  los límites altos por persona y por IP.

Los dos borran solos las llaves que dejaron de usarse y tienen un tope de llaves, así que
nadie puede llenar la memoria inventando IPs o tokens.

Revisar un límite es buscar una llave en un diccionario: microsegundos, sin red ni disco.
"""

import math
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from threading import Lock

from src.config.settings import settings

# Cada cuántas peticiones se barren las llaves viejas (también cuando se llega al tope).
_SWEEP_EVERY = 1024
DEFAULT_MAX_KEYS = 100_000


@dataclass(frozen=True, slots=True)
class RateDecision:
    allowed: bool
    # Segundos hasta que vuelva a haber cupo (0 si se permitió). Va en `Retry-After`.
    retry_after: int = 0


_ALLOWED = RateDecision(True, 0)


class _Limiter:
    def __init__(
        self,
        *,
        max_requests: int,
        window_seconds: float,
        max_keys: int = DEFAULT_MAX_KEYS,
        clock: Callable[[], float] = time.monotonic,
    ):
        if max_requests < 1 or window_seconds <= 0:
            raise ValueError("max_requests >= 1 y window_seconds > 0")
        self.max_requests = max_requests
        self.window_seconds = float(window_seconds)
        self._max_keys = max_keys
        self._clock = clock
        self._lock = Lock()
        self._hits_since_sweep = 0

    def is_allowed(self, key: str) -> bool:
        return self.hit(key).allowed

    def hit(self, key: str) -> RateDecision:  # pragma: no cover - abstracto
        raise NotImplementedError

    def reset(self) -> None:  # pragma: no cover - abstracto
        raise NotImplementedError

    def _maybe_sweep(self, now: float, size: int) -> None:
        self._hits_since_sweep += 1
        if self._hits_since_sweep >= _SWEEP_EVERY or size >= self._max_keys:
            self._hits_since_sweep = 0
            self._sweep(now)

    def _sweep(self, now: float) -> None:  # pragma: no cover - abstracto
        raise NotImplementedError


class InMemoryRateLimiter(_Limiter):
    """Ventana deslizante exacta: en los últimos `window_seconds`, a lo más `max_requests`.

    Las peticiones rechazadas no suman: quien espera recupera el cupo.
    """

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self._hits: dict[str, deque[float]] = {}

    def hit(self, key: str) -> RateDecision:
        now = self._clock()
        with self._lock:
            hits = self._hits.get(key)
            if hits is None:
                self._maybe_sweep(now, len(self._hits))
                hits = self._hits[key] = deque()
            while hits and now - hits[0] >= self.window_seconds:
                hits.popleft()
            if len(hits) >= self.max_requests:
                return RateDecision(False, max(1, math.ceil(self.window_seconds - (now - hits[0]))))
            hits.append(now)
            return _ALLOWED

    def peek(self, key: str) -> RateDecision:
        """Como `hit`, pero sin contar: ¿esta llave ya agotó su cupo?"""
        now = self._clock()
        with self._lock:
            hits = self._hits.get(key)
            if not hits:
                return _ALLOWED
            while hits and now - hits[0] >= self.window_seconds:
                hits.popleft()
            if len(hits) >= self.max_requests:
                return RateDecision(False, max(1, math.ceil(self.window_seconds - (now - hits[0]))))
            return _ALLOWED

    def _sweep(self, now: float) -> None:
        stale = [key for key, hits in self._hits.items() if not hits or now - hits[-1] >= self.window_seconds]
        for key in stale:
            del self._hits[key]
        # Tope duro: si aun así sobran, se olvidan las más antiguas (pierden su cuenta, nada más).
        overflow = len(self._hits) - self._max_keys + 1
        for key in list(self._hits)[: max(0, overflow)]:
            del self._hits[key]

    def reset(self) -> None:
        """Limpia todo el estado acumulado. Uso exclusivo de tests."""
        with self._lock:
            self._hits.clear()

    def __len__(self) -> int:
        return len(self._hits)


class SlidingWindowCounter(_Limiter):
    """Ventana deslizante aproximada con 2 contadores por llave.

    Estima las peticiones de los últimos `window_seconds` como
    `anterior × (parte de la ventana anterior que sigue dentro) + actual`. Error de unos
    pocos por ciento, memoria fija por llave.
    """

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        # llave -> [número de ventana, cuenta de la anterior, cuenta de la actual]
        self._windows: dict[str, list[float]] = {}

    def hit(self, key: str) -> RateDecision:
        now = self._clock()
        window = self.window_seconds
        index = math.floor(now / window)
        with self._lock:
            state = self._windows.get(key)
            if state is None:
                self._maybe_sweep(now, len(self._windows))
                state = self._windows[key] = [index, 0, 0]
            elif state[0] != index:
                # Pasó a la ventana siguiente (la actual pasa a ser la anterior) o más allá.
                state[1] = state[2] if state[0] == index - 1 else 0
                state[2] = 0
                state[0] = index
            elapsed = now - index * window
            previous_weight = 1 - elapsed / window
            estimate = state[1] * previous_weight + state[2]
            if estimate >= self.max_requests:
                return RateDecision(False, self._retry_after(state[1], state[2], elapsed))
            state[2] += 1
            return _ALLOWED

    def _retry_after(self, previous: float, current: float, elapsed: float) -> int:
        window = self.window_seconds
        if current >= self.max_requests or previous <= 0:
            # La ventana actual sola ya llenó el cupo: hay que esperar a la siguiente.
            return max(1, math.ceil(window - elapsed))
        # Cuándo baja el peso de la anterior lo suficiente: previous × (1 - t/w) + current < max.
        free_at = window * (1 - (self.max_requests - current) / previous)
        return max(1, math.ceil(free_at - elapsed))

    def _sweep(self, now: float) -> None:
        index = math.floor(now / self.window_seconds)
        # Una llave sin peticiones en esta ventana ni en la anterior ya no pesa nada.
        stale = [key for key, state in self._windows.items() if state[0] < index - 1]
        for key in stale:
            del self._windows[key]
        overflow = len(self._windows) - self._max_keys + 1
        for key in list(self._windows)[: max(0, overflow)]:
            del self._windows[key]

    def reset(self) -> None:
        """Limpia todo el estado acumulado. Uso exclusivo de tests."""
        with self._lock:
            self._windows.clear()

    def __len__(self) -> int:
        return len(self._windows)


# --- Límites generales (middleware, ver presentation/middleware/rate_limit.py) ---

# Con sesión, por persona (la huella de su token). Solo lo alcanza un script o un bug
# en bucle: el uso normal intenso es de 30 a 60 por minuto.
user_rate_limiter = SlidingWindowCounter(
    max_requests=settings.RATE_LIMIT_USER_MAX,
    window_seconds=settings.RATE_LIMIT_USER_WINDOW_SECONDS,
)
# Sin sesión, por IP: catálogo, formularios, login. Configurable via RATE_LIMIT_GLOBAL_*.
global_rate_limiter = SlidingWindowCounter(
    max_requests=settings.RATE_LIMIT_GLOBAL_MAX,
    window_seconds=settings.RATE_LIMIT_GLOBAL_WINDOW_SECONDS,
)
# Techo por IP para todo: un WiFi con muchas personas trabajando no llega; una
# inundación desde una IP, sí.
ip_rate_limiter = SlidingWindowCounter(max_requests=settings.RATE_LIMIT_IP_MAX, window_seconds=60)
# Tokens rechazados (401) por IP: quien inventa tokens para tener cupo nuevo en cada
# petición queda frenado aquí.
bad_token_rate_limiter = InMemoryRateLimiter(max_requests=settings.RATE_LIMIT_BAD_TOKEN_MAX, window_seconds=60)

# --- Endpoints sensibles (cada router) ---

# Login por IP: alto para que todo un equipo pueda entrar a la vez desde el mismo WiFi.
login_rate_limiter = InMemoryRateLimiter(
    max_requests=settings.RATE_LIMIT_LOGIN_MAX,
    window_seconds=settings.RATE_LIMIT_LOGIN_WINDOW_SECONDS,
)
# Login por cuenta (correo): lo que de verdad frena probar contraseñas de una persona,
# venga de una IP o de mil.
login_account_rate_limiter = InMemoryRateLimiter(
    max_requests=settings.RATE_LIMIT_LOGIN_ACCOUNT_MAX,
    window_seconds=settings.RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_SECONDS,
)
# Crear una tienda (registro) por IP: nadie abre 10 tiendas en una hora.
register_rate_limiter = InMemoryRateLimiter(max_requests=10, window_seconds=3600)
# Recuperación de contraseña (pedir el enlace / fijar la nueva clave), por IP. Aparte de
# login para que quien intenta recuperar su cuenta no gaste el cupo de login (ni al revés).
password_reset_rate_limiter = InMemoryRateLimiter(max_requests=10, window_seconds=600)
# Enlaces de recuperación por correo: que nadie use el endpoint para llenar la bandeja de
# entrada de otra persona (también los que manda el personal de la plataforma).
password_reset_email_rate_limiter = InMemoryRateLimiter(max_requests=3, window_seconds=900)
# Aceptar invitación, por IP: el token es largo y aleatorio (no se adivina), así que el
# límite es para no dejar probar en bucle. Alto porque un equipo puede aceptar junto.
invitation_accept_rate_limiter = InMemoryRateLimiter(max_requests=20, window_seconds=600)
# Formulario de contacto: suficiente para un formulario legítimo (con reintentos) y
# disuade a bots simples.
lead_rate_limiter = InMemoryRateLimiter(max_requests=5, window_seconds=600)
# Catálogo público (storefront): dos límites independientes. Por IP, para frenar un
# scraper; por tienda, para que ninguna consuma la cuota de las demás ni sea tumbada por
# tráfico dirigido solo a ella. Generosos: es navegación legítima de clientes finales.
# Exactos: son pocos por IP y pocas tiendas, y así el tope es justo el número.
storefront_ip_rate_limiter = InMemoryRateLimiter(max_requests=120, window_seconds=60)
storefront_slug_rate_limiter = InMemoryRateLimiter(max_requests=600, window_seconds=60)
# Pedidos y "Solicitar" del catálogo público, por IP.
storefront_request_rate_limiter = InMemoryRateLimiter(max_requests=10, window_seconds=600)

# Plataforma (docs/plataforma/PLAN.md §9.1), por persona del personal: una persona no
# registra 30 pagos por minuto; más que eso es un script o una cuenta robada. Lecturas
# generosas: cada página pide varias cosas.
platform_write_rate_limiter = InMemoryRateLimiter(max_requests=30, window_seconds=60)
platform_read_rate_limiter = SlidingWindowCounter(max_requests=300, window_seconds=60)

# Exportaciones CSV de una tienda en modo consulta o archivada: por tienda y tipo de
# archivo, READ_ONLY_EXPORTS_PER_DAY por día (PLAN de suscripción §6.1).
restricted_export_rate_limiter = InMemoryRateLimiter(
    max_requests=settings.READ_ONLY_EXPORTS_PER_DAY,
    window_seconds=24 * 60 * 60,
)

ALL_LIMITERS: tuple[_Limiter, ...] = (
    user_rate_limiter,
    global_rate_limiter,
    ip_rate_limiter,
    bad_token_rate_limiter,
    login_rate_limiter,
    login_account_rate_limiter,
    register_rate_limiter,
    password_reset_rate_limiter,
    password_reset_email_rate_limiter,
    invitation_accept_rate_limiter,
    lead_rate_limiter,
    storefront_ip_rate_limiter,
    storefront_slug_rate_limiter,
    storefront_request_rate_limiter,
    platform_write_rate_limiter,
    platform_read_rate_limiter,
    restricted_export_rate_limiter,
)


def reset_all() -> None:
    """Uso exclusivo de tests: el estado es un singleton por proceso."""
    for limiter in ALL_LIMITERS:
        limiter.reset()
