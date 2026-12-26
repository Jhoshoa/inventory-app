import { parseMoney } from "@/lib/format/currency";

// Las validaciones viven en packages/core (plan móvil M4); acá queda lo que lee `FormData`.
export {
  validateCashMovementType,
  validateMoneyAmount,
  validateStoreDayNote,
  validateVoidReason,
  VOID_REASON_MAX_LENGTH,
} from "@inventory/core/cash";

export function noteValue(formData: FormData) {
  const value = formData.get("note");
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Monto listo para la API (con punto), o null si está vacío. Validar antes con validateMoneyAmount. */
export function moneyValue(formData: FormData, name: string, decimals = 2) {
  const value = formData.get(name);
  const parsed = parseMoney(typeof value === "string" ? value : null, decimals);
  return parsed.ok ? parsed.value : null;
}
