import type { Metadata } from "next";
import Link from "next/link";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { getTransferSummary } from "@/features/transfers/api";
import { StockLoadForm } from "@/features/transfers/components/StockLoadForm";
import { canAdjustStock } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Cargar stock por CSV" };

/** Fase 4c: sumar el stock que llegó a la sucursal en la que se está, desde una planilla. */
export default async function StockLoadPage() {
  const session = await requireSession();
  // `can_send` = Multi-sucursal activa y Dueño o Encargado: lo mismo que pide la API para cargar.
  const summary = canAdjustStock(session.role) ? await getTransferSummary() : null;
  if (!summary?.can_send) {
    return (
      <ForbiddenState
        description="Cargar stock por sucursal es del dueño y del encargado, con Multi-sucursal."
        actionHref="/dashboard/products/transferencias"
        actionLabel="Volver a Transferencias"
      />
    );
  }
  const branchName = session.branchName ?? "esta sucursal";
  return (
    <div className="flex flex-col gap-4">
      <header>
        <Link href="/dashboard/products/transferencias" className="text-[13px] font-semibold text-text-muted hover:text-text-strong">
          ‹ Transferencias
        </Link>
        <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">Cargar stock de {branchName}</h1>
      </header>
      <StockLoadForm branchName={branchName} />
    </div>
  );
}
