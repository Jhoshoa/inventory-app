"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { BILLING_PATH } from "../access";
import { useAccess } from "./AccessProvider";

/**
 * Franja fija del modo consulta (mockups S1/S2): fondo claro y texto rojo; solo
 * el botón "Pagar ahora" en rojo fuerte. No se puede cerrar. El cajero no ve el
 * botón: se le pide que avise al dueño.
 */
export function SubscriptionBanner() {
  const { level, canPay } = useAccess();
  if (level === "full") return null;

  const message =
    level === "archived"
      ? canPay
        ? "Tienda archivada: renueva tu plan para volver a usarla."
        : "Tienda archivada: pídele al dueño que renueve el plan."
      : canPay
        ? "Modo consulta: no puedes vender ni editar."
        : "Modo consulta: pídele al dueño que renueve el plan.";

  return (
    <div
      role="status"
      data-testid="subscription-banner"
      className="flex items-center gap-2 rounded-control border border-status-dangerBorder bg-status-dangerBg px-3 py-2 text-sm font-semibold text-status-danger"
    >
      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="flex-1">{message}</span>
      {canPay ? (
        <Link
          href={BILLING_PATH}
          className="inline-flex min-h-9 shrink-0 items-center rounded-[10px] bg-status-danger px-3 text-[13px] font-bold text-text-inverse hover:bg-status-dangerHover"
        >
          Pagar ahora
        </Link>
      ) : null}
    </div>
  );
}
