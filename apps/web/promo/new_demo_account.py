"""Crea una tienda demo limpia en el stack LOCAL y guarda sus datos en demo-account.local.json.

    python3 apps/web/promo/new_demo_account.py <correo>

Registra la cuenta, la confirma con el enlace que llega a Mailpit y libera el link del
catalogo (minimarket-dona-rosa) de la tienda demo anterior, si la habia. La anterior
queda en demo-account-old-<fecha>.local.json. Despues: seed_demo.py --sales N --order.
Solo apunta a localhost: no correr contra produccion.
"""

import json
import re
import secrets
import sys
import time
import urllib.request
from pathlib import Path

from seed_demo import API, call

HERE = Path(__file__).resolve().parent
MAILPIT = "http://localhost:8025/api/v1"
SLUG = "minimarket-dona-rosa"


def login(email: str, password: str) -> str:
    return call("POST", "/auth/login", {"email": email, "password": password})["access_token"]


def main() -> None:
    email = sys.argv[1]
    current = HERE / "demo-account.local.json"
    if current.exists():
        old = json.loads(current.read_text(encoding="utf-8"))
        token = login(old["email"], old["password"])
        call("PATCH", "/store", {"storefront_enabled": False, "storefront_slug": f"{SLUG}-{int(time.time())}"}, token=token)
        (HERE / f"demo-account-old-{int(time.time())}.local.json").write_text(json.dumps(old, indent=2), encoding="utf-8")

    account = {
        "email": email,
        "password": secrets.token_urlsafe(12) + "-Aa9",
        "full_name": "Rosa Mamani",
        "store_name": "Minimarket Doña Rosa",
    }
    call("POST", "/auth/register", {**account, "country": "BO"})

    link = None
    for _ in range(30):
        found = json.loads(urllib.request.urlopen(f"{MAILPIT}/search?query=to:{email}").read())
        if found["messages"]:
            message = json.loads(urllib.request.urlopen(f"{MAILPIT}/message/{found['messages'][0]['ID']}").read())
            match = re.search(r'href="([^"]*(?:verify|confirm)[^"]*)"', message["HTML"])
            link = match.group(1).replace("&amp;", "&") if match else None
            break
        time.sleep(1)
    if not link:
        raise SystemExit("No llego el correo de confirmacion a Mailpit")
    urllib.request.urlopen(link).read()

    token = login(email, account["password"])
    account["store_id"] = call("GET", "/store", token=token)["id"]
    current.write_text(json.dumps(account, indent=2), encoding="utf-8")
    print(f"tienda demo creada ({API}): {account['store_name']}")


if __name__ == "__main__":
    main()
