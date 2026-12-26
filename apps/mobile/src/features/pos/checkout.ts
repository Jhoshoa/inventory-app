import type { CartItem, PaymentMethod } from "@inventory/core/pos";
import type { PendingSale, QueueSaleInput } from "@inventory/core/sync";

/** Lo que necesita el cobro (en la app: syncEngine; en las pruebas, el motor con SQLite). */
export interface CheckoutDeps {
  queueSale(input: QueueSaleInput): Promise<PendingSale>;
  flushNow(): Promise<void>;
  getSale(id: string): Promise<PendingSale | undefined>;
  discardSale(id: string): Promise<void>;
}

export type CheckoutResult =
  /** El servidor la registró. */
  | { kind: "registered"; sale: PendingSale }
  /** Quedó en el teléfono (sin red o el servidor no respondió): se envía sola después. */
  | { kind: "saved"; sale: PendingSale }
  /** La tienda está en consulta: el servidor la guardó y la registra al renovar. */
  | { kind: "held"; sale: PendingSale }
  /** El servidor no la aceptó (stock, caja cerrada…): no queda nada; se ajusta y se cobra de nuevo. */
  | { kind: "rejected"; message: string };

/**
 * Cobrar (plan móvil M3). Toda venta entra por la cola del sync, con o sin red: lleva su
 * propio id, así que si la red se corta después de que el servidor la registró, reenviarla
 * no la duplica (con POST /sales una venta que expiró podía quedar dos veces).
 */
export async function completeSale(
  deps: CheckoutDeps,
  { items, paymentMethod, customerName }: { items: CartItem[]; paymentMethod: PaymentMethod; customerName: string },
): Promise<CheckoutResult> {
  const total = items.reduce((sum, item) => sum + Number(item.product.effective_price) * item.quantity, 0);
  const queued = await deps.queueSale({
    items: items.map((item) => ({
      product_id: item.product.id,
      product_name: item.product.name,
      quantity: item.quantity,
      unit_price: item.product.effective_price,
    })),
    paymentMethod,
    customerName: customerName.trim() || null,
    discountType: null,
    discountValue: "0",
    discountSourceOverride: null,
    totalEstimate: total.toFixed(2),
  });

  let sale = await sendAndRead(deps, queued.id);
  // Si ya corría un envío (sin esta venta), se manda en el siguiente.
  if (sale?.status === "pending") sale = await sendAndRead(deps, queued.id);
  if (!sale) return { kind: "saved", sale: queued };

  if (sale.status === "synced") return { kind: "registered", sale };
  if (sale.status === "held") return { kind: "held", sale };
  if (sale.status === "conflict" || sale.status === "rejected") {
    // El servidor no la creó: se devuelve el stock al catálogo local y se ajusta la venta.
    await deps.discardSale(sale.id);
    return { kind: "rejected", message: sale.errorMessage ?? "No se pudo registrar la venta." };
  }
  return { kind: "saved", sale };
}

async function sendAndRead(deps: CheckoutDeps, id: string) {
  try {
    await deps.flushNow();
  } catch {
    // Sin red: la venta queda guardada.
  }
  return deps.getSale(id);
}
