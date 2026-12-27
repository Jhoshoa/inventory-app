import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { getTransfer, getTransferSummary } from "@/features/transfers/api";
import { TransferDetail } from "@/features/transfers/components/TransferDetail";
import { canCancelTransfer } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Transferencia" };

export default async function TransferPage({ params }: { params: Promise<{ transferId: string }> }) {
  const { transferId } = await params;
  const session = await requireSession();
  const [result, summary] = await Promise.all([getTransfer(transferId), getTransferSummary()]);
  if (!result) return <ForbiddenState description="Tu sesión terminó. Vuelve a entrar." />;
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    if (result.error.status === 403) {
      return (
        <ForbiddenState
          description={result.error.message}
          actionHref="/dashboard/products/transferencias"
          actionLabel="Volver a Transferencias"
        />
      );
    }
    return <DataFetchError resource="la transferencia" error={result.error.message} />;
  }
  return (
    <TransferDetail
      transfer={result.data}
      branchId={session.branchId}
      canSend={summary?.can_send ?? false}
      canCancel={canCancelTransfer(session.role)}
    />
  );
}
