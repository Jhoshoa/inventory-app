import { storeFormat } from "@/lib/format/storeFormat";
import type { Metadata } from "next";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { getTransferSummary, listTransfers } from "@/features/transfers/api";
import { TransferList } from "@/features/transfers/components/TransferList";
import type { TransferBox } from "@/features/transfers/types";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Transferencias" };

const BOXES: Record<string, TransferBox> = { enviadas: "outgoing", todas: "all" };

/** Productos › Transferencias (tablero M6-A), de la sucursal en la que se está. */
export default async function TransfersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ver = typeof params.ver === "string" ? params.ver : "";
  const box = BOXES[ver] ?? "incoming";
  const offset = Math.max(0, Number(typeof params.offset === "string" ? params.offset : 0) || 0);
  const session = await requireSession();
  const [summary, page] = await Promise.all([getTransferSummary(), listTransfers(box, offset)]);

  if (page && !page.ok && page.error.status === 403) {
    return (
      <ForbiddenState
        description="Las transferencias las ven el dueño, el encargado y el cajero al que el dueño le deja recibirlas."
        actionHref="/dashboard/products"
        actionLabel="Volver a Productos"
      />
    );
  }
  return (
    <TransferList
      box={box}
      summary={summary}
      branchId={session.branchId}
      timeZone={storeFormat(session.storeLocale).timeZone}
      branchName={session.branchesCount > 1 ? session.branchName : null}
      page={page?.ok ? { ok: true, data: page.data } : { ok: false, message: page ? page.error.message : "Tu sesión terminó." }}
    />
  );
}
