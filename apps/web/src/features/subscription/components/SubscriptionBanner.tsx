"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { BILLING_PATH, DELETION_PATH, isDeletionRequested } from "../access";
import { useAccess } from "./AccessProvider";

/**
 * Franja fija del modo consulta (mockups S1/S2): fondo claro y texto rojo; solo
 * el botón "Pagar ahora" en rojo fuerte. No se puede cerrar. El cajero no ve el
 * botón: se le pide que avise al dueño.
 */
export function SubscriptionBanner() {
  const access = useAccess();
  const { level, canPay } = access;
  if (level === "full") return null;
  if (isDeletionRequested(access)) return <DeletionBanner canPay={canPay} />;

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

/**
 * Fase B2: la tienda quedó en solo lectura porque se pidió borrar la cuenta. Quien la paga
 * (la dueña) ve cómo cancelarlo; el resto, que lo pidió la dueña.
 */
function DeletionBanner({ canPay }: { canPay: boolean }) {
  return (
    <div
      role="status"
      data-testid="subscription-banner"
      className="flex items-center gap-2 rounded-control border border-status-dangerBorder bg-status-dangerBg px-3 py-2 text-sm font-semibold text-status-danger"
    >
      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="flex-1">
        {canPay
          ? "Pediste borrar tu cuenta: la tienda está en solo lectura."
          : "La dueña o el dueño pidió borrar esta tienda: está en solo lectura."}
      </span>
      {canPay ? (
        <Link
          href={DELETION_PATH}
          className="inline-flex min-h-9 shrink-0 items-center rounded-[10px] border border-status-dangerBorder bg-app-surface px-3 text-[13px] font-bold text-status-danger hover:bg-status-dangerBg"
        >
          Cancelar el borrado
        </Link>
      ) : null}
    </div>
  );
}
