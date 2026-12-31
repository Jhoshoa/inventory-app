"""Prueba de carga: cuántas personas trabajando a la vez aguanta la API.

Solo contra un entorno **local** (DEBUG=true, base desechable): usa los tokens de
desarrollo y crea ventas de verdad. Ver docs/despliegue/limites-de-peticiones.md.

Cada usuario virtual se porta como una persona en caja: elige una acción (ver
productos, buscar en Vender, sincronizar, ver el inicio, vender) y espera entre
`--think-min` y `--think-max` segundos antes de la siguiente. Con `--think-max 0`
pide sin parar (como un script), para ver el techo del servidor.

    python -m scripts.load_test --base http://localhost:8001 --users 10 25 50 100 --seconds 60

Imprime, por cada cantidad de usuarios, peticiones por segundo, tiempos (p50/p95/p99)
y errores. Lo razonable: p95 bajo 1 s y 0 errores.
"""

import argparse
import asyncio
import collections
import random
import statistics
import time
from datetime import UTC, datetime, timedelta

import httpx

TOKENS = ("dev-token-123", "dev-cashier-token-123")
PRODUCTS = (
    "11111111-1111-1111-1111-111111111111",
    "22222222-2222-2222-2222-222222222222",
    "33333333-3333-3333-3333-333333333333",
)
# (nombre, peso): lo que hace alguien en caja, más o menos en esta proporción.
ACTIONS = (("productos", 25), ("vender: buscar", 25), ("sincronizar", 15), ("inicio", 10), ("vender", 25))


class Stats:
    def __init__(self):
        self.latency: dict[str, list[float]] = collections.defaultdict(list)
        self.codes: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)

    def add(self, name: str, ms: float, code):
        self.latency[name].append(ms)
        self.codes[name][code] += 1


def _pct(values: list[float], p: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * p))]


async def _call(client: httpx.AsyncClient, stats: Stats, name: str, method: str, url: str, **kwargs) -> None:
    started = time.perf_counter()
    try:
        code = (await client.request(method, url, **kwargs)).status_code
    except httpx.HTTPError as exc:
        code = type(exc).__name__
    stats.add(name, (time.perf_counter() - started) * 1000, code)


async def _person(client, stats, api, index, until, think_min, think_max):
    headers = {"Authorization": f"Bearer {TOKENS[index % len(TOKENS)]}", "x-forwarded-for": f"200.0.{index // 250}.{index % 250}"}
    device = f"carga-{index}"
    names = [name for name, _ in ACTIONS]
    weights = [weight for _, weight in ACTIONS]
    rng = random.Random(index)
    # Las personas no empiezan todas en el mismo instante.
    if think_max > 0:
        await asyncio.sleep(rng.uniform(0, think_max))
    while time.monotonic() < until:
        action = rng.choices(names, weights)[0]
        if action == "productos":
            await _call(client, stats, action, "GET", f"{api}/products?page=1&page_size=50", headers=headers)
        elif action == "vender: buscar":
            await _call(client, stats, action, "GET", f"{api}/products/pos", headers=headers)
        elif action == "sincronizar":
            since = (datetime.now(UTC) - timedelta(minutes=5)).isoformat()
            await _call(client, stats, action, "POST", f"{api}/sync/pull", headers=headers, json={"device_id": device, "since": since})
        elif action == "inicio":
            await _call(client, stats, action, "GET", f"{api}/dashboard/summary", headers=headers)
        else:
            sale = {"items": [{"product_id": rng.choice(PRODUCTS), "quantity": 1}], "payment_method": "efectivo"}
            await _call(client, stats, action, "POST", f"{api}/sales", headers=headers, json=sale)
        if think_max > 0:
            await asyncio.sleep(rng.uniform(think_min, think_max))


async def _event_loop_probe(client, stats, base, until):
    """`/health/live` cada 0,2 s: si sube mucho, algo está trabando el event loop."""
    while time.monotonic() < until:
        await _call(client, stats, "health", "GET", f"{base}/health/live")
        await asyncio.sleep(0.2)


async def run(base: str, users: int, seconds: float, think_min: float, think_max: float) -> Stats:
    api = f"{base}/api/v1"
    stats = Stats()
    limits = httpx.Limits(max_connections=users + 10, max_keepalive_connections=users + 10)
    async with httpx.AsyncClient(timeout=30, limits=limits) as client:
        await client.post(f"{api}/store-day/open", headers={"Authorization": f"Bearer {TOKENS[0]}"})
        until = time.monotonic() + seconds
        started = time.monotonic()
        await asyncio.gather(
            _event_loop_probe(client, stats, base, until),
            *(_person(client, stats, api, i, until, think_min, think_max) for i in range(users)),
        )
        stats.elapsed = time.monotonic() - started
    return stats


def report(users: int, stats: Stats) -> None:
    total = sum(len(v) for k, v in stats.latency.items() if k != "health")
    errors = sum(n for k, c in stats.codes.items() if k != "health" for code, n in c.items() if code not in (200, 201))
    stock_conflicts = stats.codes["vender"].get(409, 0)
    print(f"\n== {users} usuarios · {stats.elapsed:.0f} s · {total} peticiones · {total / stats.elapsed:.1f}/s · errores {errors - stock_conflicts}"
          + (f" (+{stock_conflicts} sin stock)" if stock_conflicts else ""))
    for name in [n for n, _ in ACTIONS] + ["health"]:
        values = stats.latency.get(name)
        if not values:
            continue
        codes = dict(stats.codes[name])
        print(f"  {name:16} n={len(values):6}  p50={statistics.median(values):6.0f} ms  p95={_pct(values, .95):6.0f} ms"
              f"  p99={_pct(values, .99):6.0f} ms  {codes}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", default="http://localhost:8001")
    parser.add_argument("--users", type=int, nargs="+", default=[10, 25, 50])
    parser.add_argument("--seconds", type=float, default=60)
    parser.add_argument("--think-min", type=float, default=2)
    parser.add_argument("--think-max", type=float, default=8)
    args = parser.parse_args()
    if not any(host in args.base for host in ("localhost", "127.0.0.1", "lt-api", ".test")):
        raise SystemExit("Solo contra un entorno local: crea ventas y usa tokens de desarrollo.")
    for users in args.users:
        report(users, asyncio.run(run(args.base, users, args.seconds, args.think_min, args.think_max)))


if __name__ == "__main__":
    main()
