import base64
import json
import time


def unverified_claims(token: str) -> dict | None:
    """Lee los claims de un JWT SIN verificar su firma.

    Solo para decisiones que no son de seguridad por si solas (cuanto tiempo
    cachear un token ya validado contra Supabase, o cuan reciente es). Nunca
    usar el resultado para autenticar.
    """
    parts = token.split(".")
    if len(parts) != 3:
        return None
    payload = parts[1]
    try:
        padded = payload + "=" * (-len(payload) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except (ValueError, UnicodeError):
        return None
    return data if isinstance(data, dict) else None


def is_expired(token: str, now: float | None = None) -> bool:
    """¿El token dice que ya venció (`exp` en el pasado)?

    Sin verificar la firma, pero sirve para **rechazar**: un token vencido no es válido
    tenga la firma que tenga, así que no hace falta preguntarle a Supabase. Un token sin
    `exp` legible devuelve False (lo decide Supabase).
    """
    claims = unverified_claims(token)
    exp = claims.get("exp") if claims else None
    if not isinstance(exp, (int, float)) or isinstance(exp, bool):
        return False
    return exp <= (time.time() if now is None else now)
