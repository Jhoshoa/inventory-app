from typing import Any


class ApplicationError(Exception):
    status_code = 400
    error = "application_error"

    def __init__(self, detail: str, extra: dict[str, Any] | None = None):
        self.detail = detail
        self.extra = extra or {}
        super().__init__(detail)


class NotFoundError(ApplicationError):
    status_code = 404
    error = "not_found"


class ConflictError(ApplicationError):
    status_code = 409
    error = "conflict"


class StockConflictError(ConflictError):
    error = "stock_conflict"

    def __init__(
        self,
        *,
        product_id: str,
        product_name: str,
        available_stock: int,
        requested_quantity: int,
    ):
        detail = (
            f"Stock insuficiente para {product_name}: "
            f"disponible {available_stock}, solicitado {requested_quantity}"
        )
        super().__init__(
            detail,
            extra={
                "stock_conflicts": [
                    {
                        "product_id": product_id,
                        "product_name": product_name,
                        "available_stock": available_stock,
                        "requested_quantity": requested_quantity,
                    }
                ]
            },
        )


class StoreContextMismatchError(ConflictError):
    """La petición dice ser de un negocio que no es el de la persona (cabecera X-Store-Id).

    Pasa con una pestaña vieja o con ventas sin conexión guardadas en otro negocio: no se
    aplican al negocio equivocado. La web no las pierde; espera a volver a ese negocio.
    """

    error = "store_context_mismatch"

    def __init__(self):
        super().__init__(
            "Esto es de otro negocio. Vuelve a cargar la página.",
            extra={"code": self.error},
        )


class BranchContextMismatchError(ConflictError):
    """La petición pide una sucursal (cabecera X-Branch-Id) que no es del negocio, está
    desactivada o la persona no trabaja ahí. No se aplica nada en otra sucursal."""

    error = "branch_context_mismatch"

    def __init__(self):
        super().__init__(
            "Esta sucursal no está disponible para ti. Vuelve a cargar la página.",
            extra={"code": self.error},
        )


class UnauthorizedError(ApplicationError):
    status_code = 401
    error = "unauthorized"


class ForbiddenError(ApplicationError):
    status_code = 403
    error = "forbidden"


class EmailDeliveryError(ApplicationError):
    status_code = 502
    error = "email_delivery_failed"


class StoreBlockedError(ApplicationError):
    """La tienda fue bloqueada por el administrador (abuso, fraude)."""

    status_code = 403
    error = "store_blocked"


class SubscriptionAccessError(ApplicationError):
    """La tienda esta en modo consulta o archivada y la accion no esta permitida.

    402 (no 401): la sesion sigue siendo valida, lo que falta es el pago. La web
    lo usa para mostrar la franja de pago en vez de mandar al login.
    """

    status_code = 402

    def __init__(self, *, access_level: str, can_pay: bool, reason: str = "ok"):
        archived = access_level == "archived"
        self.error = "subscription_archived" if archived else "subscription_read_only"
        if reason == "deletion_requested":
            # Fase B2: no es el pago, se pidió borrar la cuenta.
            detail = (
                "Pediste borrar tu cuenta: la tienda está en solo lectura. Cancela el pedido en Mi perfil para volver a vender y editar."
                if can_pay
                else "Se pidió borrar esta tienda: está en solo lectura."
            )
        elif archived:
            detail = "Tu tienda está archivada. Renueva tu plan para volver a usarla."
        else:
            detail = "Tu tienda está en modo consulta. Renueva tu plan para volver a vender y editar."
        super().__init__(
            detail,
            extra={"code": self.error, "access_level": access_level, "can_pay": can_pay, "reason": reason},
        )



class NoStoreForAppError(ApplicationError):
    """Entró con Google desde la app una cuenta sin tienda: en v1 la tienda se crea en la web."""

    status_code = 403
    error = "no_store"

    def __init__(self):
        super().__init__("Esta cuenta de Google todavía no tiene tienda. Créala en la web y vuelve a entrar aquí.")


class InvalidAmountError(ApplicationError):
    """Un monto con más decimales de los que usa la moneda del negocio (p. ej. centavos en CLP)."""

    status_code = 422
    error = "invalid_amount"
