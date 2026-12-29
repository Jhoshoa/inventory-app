"""Catálogo de funcionalidades de la app (docs/planes-v2/PLAN.md §3.2).

Todo lo que hace la app, por área, para que el equipo de plataforma lo conozca y
arme planes. "base" viene en todos los planes; "optional" es una función de
features.CATALOG (se incluye por plan o se prende a mano, con su global).

Vive en código y no en la base: describe lo que el código hace y se versiona con
él. Al agregar una funcionalidad nueva, agrégala aquí (AGENTS.md lo pide y un
test falla si una función opcional no está).
"""

from dataclasses import dataclass

from src.domain.entities.features import CATALOG_BY_KEY

BASE = "base"
OPTIONAL = "optional"
OWNER = "Dueño"
CASHIER = "Cajero"


@dataclass(frozen=True)
class Capability:
    key: str
    area: str
    name: str
    description: str
    who: tuple[str, ...] = (OWNER,)
    kind: str = BASE
    # Solo las opcionales: la clave en features.CATALOG.
    feature: str | None = None


AREAS = (
    "Ventas",
    "Productos y stock",
    "Caja",
    "Reportes",
    "Catálogo público",
    "Equipo",
    "Configuración",
    "Celular",
    "Sucursales",
)

CAPABILITIES: tuple[Capability, ...] = (
    Capability("pos", "Ventas", "Punto de venta",
               "Cobrar buscando por nombre o escaneando el código con la cámara, con descuentos dentro de los "
               "límites del dueño.", (OWNER, CASHIER)),
    Capability("offline_sales", "Ventas", "Vender sin internet",
               "Vender se abre y vende sin conexión en la web y el celular; las ventas se envían solas al volver.", (OWNER, CASHIER)),
    Capability("sales_history", "Ventas", "Historial de ventas",
               "Cada venta con su detalle y un comprobante para imprimir.", (OWNER, CASHIER)),
    Capability("products", "Productos y stock", "Productos con foto",
               "Alta y edición de productos con foto, precio, stock y categoría. El SKU se arma solo (con el "
               "prefijo de la categoría, o PRD000001… si no tiene) y se puede escribir a mano.", (OWNER, CASHIER)),
    Capability("product_discounts", "Productos y stock", "Descuentos por producto",
               "Un descuento en porcentaje o en monto fijo, con fecha de fin si quieres. En Productos se ven con "
               "«Con descuento» y en Inicio avisa los que terminan en los próximos 3 días.", (OWNER,)),
    Capability("csv_import", "Productos y stock", "Carga por CSV",
               "Subir muchos productos de una vez desde una planilla."),
    Capability("locations", "Productos y stock", "Lugares de la tienda",
               "Dónde está cada producto (estante, depósito) para encontrarlo rápido."),
    Capability("labels", "Productos y stock", "Etiquetas",
               "Imprimir etiquetas con nombre, precio y código."),
    Capability("stock_movements", "Productos y stock", "Movimientos de stock",
               "Entradas, salidas y ajustes de stock con su motivo.", (OWNER, CASHIER)),
    Capability("sale_void", "Ventas", "Anular ventas",
               "Anular una venta con su motivo; el stock vuelve. El dueño puede dejar que el cajero anule sus "
               "propias ventas mientras la caja del día sigue abierta, y ve en el cierre quién anuló cuánto.",
               (OWNER, CASHIER)),
    Capability("cash_register", "Caja", "Caja del día",
               "Abrir y cerrar la caja contando el efectivo; el cajero ve si está abierta.", (OWNER, CASHIER)),
    Capability("cash_movements", "Caja", "Movimientos de efectivo",
               "Ingresos y retiros de efectivo con motivo; se pueden anular."),
    Capability("sales_reports", "Reportes", "Reportes de ventas",
               "Totales del período comparados con el período anterior.", (OWNER, CASHIER)),
    Capability("store_days", "Reportes", "Cierres de caja",
               "El historial de cada día: lo vendido, lo contado y la diferencia."),
    Capability("exports", "Reportes", "Descargas",
               "Ventas, productos y movimientos en CSV para Excel o el contador."),
    Capability("storefront", "Catálogo público", "Catálogo público",
               "Una página para compartir (tutiendamiga…/t/mi-tienda) con los productos destacados."),
    Capability("storefront_orders", "Catálogo público", "Pedidos del catálogo",
               "Lo que los clientes piden desde el catálogo, para atenderlo desde la tienda.", (OWNER, CASHIER)),
    Capability("team", "Equipo", "Cajeros",
               "Invitar personas por correo; el cajero vende sin ver lo que es solo del dueño."),
    Capability("account_deletion", "Configuración", "Borrar mi cuenta",
               "Pedir el borrado de la cuenta desde Mi perfil (web) o desde Más (celular). Hay 30 días para "
               "cancelarlo; mientras tanto los negocios donde eres la única dueña quedan en solo lectura. "
               "Después la plataforma exporta los datos y los borra.", (OWNER, CASHIER)),
    Capability("store_settings", "Configuración", "Datos de la tienda",
               "Nombre, teléfono y datos de facturación (NIT, razón social)."),
    Capability("store_locale", "Configuración", "País y moneda",
               "País, moneda y zona horaria del negocio, elegidos al registrarse: montos, horas y "
               "documento fiscal del país (sin centavos en pesos chilenos); la moneda queda fija al "
               "abrir la primera caja."),
    Capability("discount_limits", "Configuración", "Límites de descuento",
               "Hasta cuánto se puede rebajar al cobrar y en cada producto."),
    Capability("exchange_rates", "Configuración", "Tipo de cambio",
               "El tipo de cambio del día a la vista en el inicio."),
    Capability("billing", "Configuración", "Plan y pagos",
               "El dueño ve su plan, su historial y toca \"Pagar ahora\"."),
    Capability("mobile_app", "Celular", "App del celular",
               "Inicio, vender y caja desde el celular, también sin conexión; ver las ventas del día o de la "
               "semana, compartir el recibo y anular con razón; atender los pedidos de la vitrina (WhatsApp, "
               "estado, pago y cobrarlos en Vender); ver el reporte de hoy, 7 días o el mes (cómo te pagaron, "
               "lo más vendido y, si el plan lo tiene, todas las sucursales juntas); el dueño crea y edita "
               "productos con foto, y suma o descuenta stock por lote, y los busca por código de barras; con "
               "varias sucursales, envía y recibe transferencias y carga stock desde una planilla CSV (con "
               "conexión); cierres de caja, movimientos de caja y de stock, y descarga de los CSV para "
               "compartir; el dueño ajusta la tienda (datos, vitrina, país, precios y descuentos), el equipo y "
               "las sucursales, las categorías y los lugares, imprime etiquetas con QR y ve su plan (sin pagar "
               "desde la app).",
               (OWNER, CASHIER)),
    Capability("multi_branch", "Sucursales", "Multi-sucursal",
               CATALOG_BY_KEY["multi_branch"].description, kind=OPTIONAL, feature="multi_branch"),
    Capability("transfers", "Sucursales", "Transferencias",
               CATALOG_BY_KEY["transfers"].description, kind=OPTIONAL, feature="transfers"),
    Capability("branch_stock_load", "Sucursales", "Cargar stock de una sucursal",
               "Subir una planilla con código y cantidad para sumar el stock que llegó a una sucursal; revisa "
               "cada fila antes y carga todo o nada, sin crear productos.", kind=OPTIONAL, feature="multi_branch"),
    Capability("branch_manager_role", "Sucursales", "Rol encargado",
               CATALOG_BY_KEY["branch_manager_role"].description, kind=OPTIONAL, feature="branch_manager_role"),
    Capability("consolidated_reports", "Sucursales", "Reportes consolidados",
               CATALOG_BY_KEY["consolidated_reports"].description, kind=OPTIONAL, feature="consolidated_reports"),
)
