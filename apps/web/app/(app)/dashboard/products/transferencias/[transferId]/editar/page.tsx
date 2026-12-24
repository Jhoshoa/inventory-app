import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { getTransfer, getTransferSummary } from "@/features/transfers/api";
import { TransferForm } from "@/features/transfers/components/TransferForm";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Editar transferencia" };

/** Editar un borrador: productos, cantidades y nota (el destino no cambia). */
export default async function EditTransferPage({ params }: { params: Promise<{ transferId: string }> }) {
  const { transferId } = await params;
  const session = await requireSession();
  const [result, summary] = await Promise.all([getTransfer(transferId), getTransferSummary()]);
  if (!result?.ok) {
    if (result?.error.status === 404) notFound();
    return <ForbiddenState description={result?.error.message ?? "Tu sesión terminó. Vuelve a entrar."} />;
  }
  const transfer = result.data;
  // Lo enviado o cancelado no se edita; en otra sucursal tampoco.
  if (transfer.status !== "draft" || transfer.from_branch_id !== session.branchId || !summary?.can_send) {
    redirect(`/dashboard/products/transferencias/${transfer.id}`);
  }
  return (
    <div className="flex flex-col gap-4">
      <header>
        <Link href={`/dashboard/products/transferencias/${transfer.id}`} className="text-[13px] font-semibold text-text-muted hover:text-text-strong">
          ‹ {transfer.code}
        </Link>
        <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">Editar {transfer.code}</h1>
      </header>
      <TransferForm originName={transfer.from_branch_name} destinations={[]} transfer={transfer} />
    </div>
  );
}
