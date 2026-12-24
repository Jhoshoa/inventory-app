import type { Metadata } from "next";
import Link from "next/link";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { listTransferDestinations } from "@/features/transfers/api";
import { TransferForm } from "@/features/transfers/components/TransferForm";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Nueva transferencia" };

/** Nueva transferencia (tablero M6-B): sale de la sucursal en la que se está. */
export default async function NewTransferPage() {
  const session = await requireSession();
  const destinations = await listTransferDestinations();
  if (!destinations?.ok) {
    return (
      <ForbiddenState
        description={destinations?.error.message ?? "Tu sesión terminó. Vuelve a entrar."}
        actionHref="/dashboard/products/transferencias"
        actionLabel="Volver a Transferencias"
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <header>
        <Link href="/dashboard/products/transferencias" className="text-[13px] font-semibold text-text-muted hover:text-text-strong">
          ‹ Transferencias
        </Link>
        <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">Nueva transferencia</h1>
      </header>
      {destinations.data.items.length === 0 ? (
        <p className="rounded-card border border-app-border bg-app-surface p-6 text-center text-sm text-text-muted">
          No hay otra sucursal activa a la que enviar.
        </p>
      ) : (
        <TransferForm originName={session.branchName ?? "esta sucursal"} destinations={destinations.data.items} />
      )}
    </div>
  );
}
