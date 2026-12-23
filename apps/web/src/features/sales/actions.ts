"use server";

import { revalidatePath } from "next/cache";
import { revalidateStorefrontCatalog } from "@/features/storefront/revalidate";
import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import { validateVoidSale } from "./schemas";
import type { Sale, SaleActionState } from "./types";

export async function voidSaleAction(
  _previousState: SaleActionState,
  formData: FormData,
): Promise<SaleActionState> {
  const saleId = stringValue(formData, "sale_id");
  const reason = stringValue(formData, "reason");
  const fieldErrors = validateVoidSale(reason);

  if (!saleId) return { ok: false, message: "Venta inválida", fieldErrors: {} };
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const token = await getAuthToken();
  const result = await apiRequest<Sale>(`/sales/${saleId}/void`, {
    method: "POST",
    token: token ?? undefined,
    body: { reason },
  });

  // 409: ya estaba anulada (por ejemplo desde otro equipo); la pantalla la vuelve a leer.
  if (!result.ok) {
    return { ok: false, message: result.error.message, fieldErrors: {}, // 409: ya anulada. 403: ya no se puede (el día se cerró o el dueño quitó el
    // permiso mientras la pantalla estaba abierta): se cierra y se vuelve a leer.
    conflict: result.error.status === 409 || result.error.status === 403 };
  }

  await revalidateStorefrontCatalog();
  revalidatePath("/dashboard/sales");
  revalidatePath(`/dashboard/sales/${saleId}`);
  revalidatePath("/dashboard/products");
  revalidatePath("/dashboard");
  return { ok: true, message: "Venta anulada", fieldErrors: {}, sale: result.data };
}

function stringValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
