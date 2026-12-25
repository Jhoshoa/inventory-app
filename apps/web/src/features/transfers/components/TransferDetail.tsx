"use client";

import { useStoreFormat } from "@/lib/format/StoreFormatProvider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { QuantityStepper } from "@/components/ui/QuantityStepper";
import { formatExpiryDate } from "@/features/products/batches";
import { cancelTransferAction, receiveTransferAction, sendTransferAction, type TransferActionResult } from "../actions";
import { REASON_TEXT, receivedLines, stepWhen, transferTag } from "../format";
import type { DifferenceReason, Transfer } from "../types";

const REASONS: DifferenceReason[] = ["missing", "damaged", "other"];

/**
 * Una transferencia (tableros M6-C y M6-D). Lo que se puede hacer depende de la sucursal
 * en la que se está: en la que envía, enviar el borrador o cancelar mientras no llegue; en
 * la destino, recibir (con lo que faltó y por qué). La API vuelve a revisar todo.
 */
export function TransferDetail({
  transfer,
  branchId,
  canSend,
  canCancel,
}: {
  transfer: Transfer;
  /** La sucursal de la sesión. */
  branchId: string | null;
  /** Puede enviar ahora (permiso y Multi-sucursal activa). */
  canSend: boolean;
  /** Puede cancelar (Dueño o Encargado; no hace falta la función: lo que está en camino vuelve). */
  canCancel: boolean;
}) {
  const { timeZone } = useStoreFormat();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const isOrigin = transfer.from_branch_id === branchId;
  const isDestination = transfer.to_branch_id === branchId;
  const tag = transferTag(transfer, branchId);
  const items = transfer.items ?? [];

  async function run(action: () => Promise<TransferActionResult>, done: (t: Transfer) => string) {
    setPending(true);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(done(result.transfer));
      router.refresh();
    } catch {
      toast.error("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <Link href="/dashboard/products/transferencias" className="text-[13px] font-semibold text-text-muted hover:text-text-strong">
          ‹ Transferencias
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">{transfer.code}</h1>
          <Badge variant={tag.variant}>{tag.label}</Badge>
        </div>
        <p className="text-sm text-text-muted">
          {transfer.from_branch_name} → {transfer.to_branch_name}
          {transfer.note ? ` · nota: ${transfer.note}` : ""}
        </p>
      </header>

      {transfer.status === "sent" && isDestination ? (
        <ReceivePanel transfer={transfer} pending={pending} onReceive={(lines) =>
          run(
            () => receiveTransferAction(transfer.id, lines),
            (t) => `Recibida: entraron ${t.units - t.missing} u. a ${t.to_branch_name}`,
          )
        } />
      ) : (
        <section aria-labelledby="transfer-items" className="rounded-card border border-app-border bg-app-surface p-4">
          <h2 id="transfer-items" className="mb-2 text-[15px] font-bold text-text-strong">
            Productos
          </h2>
          <ul className="divide-y divide-app-border">
            {items.map((item) => {
              const short = item.quantity_received !== null && item.quantity_received < item.quantity;
              return (
                <li key={item.product_id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-text-strong">{item.product_name}</p>
                    {item.batches.length > 0 ? (
                      <p className="text-[13px] text-text-muted">
                        {item.batches.map((batch) => `${batch.quantity} vence ${formatExpiryDate(batch.expires_on)}`).join(" · ")}
                      </p>
                    ) : null}
                    {short ? (
                      <p className="text-[13px] font-semibold text-status-danger">
                        Llegaron {item.quantity_received} de {item.quantity}
                        {item.difference_reason ? ` · ${REASON_TEXT[item.difference_reason]}` : ""}
                      </p>
                    ) : null}
                  </div>
                  <strong className="shrink-0 tabular-nums text-text-strong">{item.quantity}</strong>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="transfer-history" className="rounded-card border border-app-border bg-app-surface p-4 text-sm">
        <h2 id="transfer-history" className="mb-2 text-[15px] font-bold text-text-strong">
          Historial
        </h2>
        <ul className="flex flex-col gap-1 text-text-body">
          <li>
            {stepWhen(transfer.created_at, new Date(), timeZone)} · {transfer.created.name ?? "Alguien"} creó el borrador
          </li>
          {transfer.sent?.at ? (
            <li>
              {stepWhen(transfer.sent.at, new Date(), timeZone)} · {transfer.sent.name ?? "Alguien"} la envió
            </li>
          ) : null}
          {transfer.received?.at ? (
            <li>
              {stepWhen(transfer.received.at, new Date(), timeZone)} · {transfer.received.name ?? "Alguien"} la recibió
              {transfer.missing > 0 ? ` (faltaron ${transfer.missing} u.)` : ""}
            </li>
          ) : null}
          {transfer.cancelled?.at ? (
            <li>
              {stepWhen(transfer.cancelled.at, new Date(), timeZone)} · {transfer.cancelled.name ?? "Alguien"} la canceló
            </li>
          ) : null}
        </ul>
      </section>

      {isOrigin && (transfer.status === "draft" || transfer.status === "sent") ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          {canCancel ? (
            <ConfirmDialog
              title={`¿Cancelar ${transfer.code}?`}
              description={
                transfer.status === "sent"
                  ? `Las ${transfer.units} u. vuelven a ${transfer.from_branch_name}, a los mismos lotes.`
                  : "El borrador se cancela. El stock no cambia."
              }
              triggerLabel="Cancelar transferencia"
              confirmLabel="Sí, cancelar"
              cancelLabel="No"
              pendingLabel="Cancelando…"
              onConfirm={() => run(() => cancelTransferAction(transfer.id), (t) => `${t.code} cancelada`)}
            />
          ) : null}
          {transfer.status === "draft" && canSend ? (
            <>
              <Button variant="secondary" asChild>
                <Link href={`/dashboard/products/transferencias/${transfer.id}/editar`}>Editar</Link>
              </Button>
              <Button
                disabled={pending}
                onClick={() => void run(() => sendTransferAction(transfer.id), (t) => `${t.code} enviada a ${t.to_branch_name}`)}
              >
                {pending ? "Enviando…" : `Enviar ${transfer.units} u.`}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {isOrigin && transfer.status === "sent" ? (
        <p className="text-[13px] text-text-muted">Cancelar devuelve las {transfer.units} u. a {transfer.from_branch_name}. Solo mientras no se haya recibido.</p>
      ) : null}
    </div>
  );
}

function ReceivePanel({
  transfer,
  pending,
  onReceive,
}: {
  transfer: Transfer;
  pending: boolean;
  onReceive: (lines: NonNullable<ReturnType<typeof receivedLines>>) => void;
}) {
  const items = transfer.items ?? [];
  const [arrived, setArrived] = useState<Record<string, number>>({});
  const [reasons, setReasons] = useState<Record<string, DifferenceReason | undefined>>({});
  const lines = receivedLines(items, arrived, reasons);
  const total = items.reduce((sum, item) => sum + Math.min(item.quantity, arrived[item.product_id] ?? item.quantity), 0);

  function set(productId: string, sent: number, value: number) {
    setArrived((current) => ({ ...current, [productId]: Math.max(0, Math.min(sent, value)) }));
  }

  return (
    <section aria-labelledby="receive-title" className="flex flex-col gap-3 rounded-card border border-app-border bg-app-surface p-4">
      <div>
        <h2 id="receive-title" className="text-[15px] font-bold text-text-strong">
          Recibir
        </h2>
        <p className="text-[13px] text-text-muted">
          De {transfer.from_branch_name}
          {transfer.sent?.name ? ` · envió ${transfer.sent.name}` : ""}. Si llegó menos, baja la cantidad y di por qué.
        </p>
      </div>
      <ul className="divide-y divide-app-border">
        {items.map((item) => {
          const value = Math.min(item.quantity, arrived[item.product_id] ?? item.quantity);
          const missing = item.quantity - value;
          return (
            <li key={item.product_id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-text-strong">{item.product_name}</p>
                  <p className="text-[13px] text-text-muted">Enviaron {item.quantity}</p>
                </div>
                <QuantityStepper
                  value={value}
                  min={0}
                  max={item.quantity}
                  incrementDisabled={value >= item.quantity}
                  onIncrement={() => set(item.product_id, item.quantity, value + 1)}
                  onDecrement={() => set(item.product_id, item.quantity, value - 1)}
                  onValueChange={(next) => set(item.product_id, item.quantity, next)}
                />
              </div>
              {missing > 0 ? (
                <fieldset className="flex flex-wrap items-center gap-2 text-[13px]">
                  <legend className="mb-1 font-semibold text-status-danger">
                    Falta {missing} {item.product_name}
                  </legend>
                  {REASONS.map((reason) => (
                    <label
                      key={reason}
                      className={`cursor-pointer rounded-full border px-3 py-1 ${
                        reasons[item.product_id] === reason
                          ? "border-brand-700 bg-brand-50 font-semibold text-brand-700"
                          : "border-app-border text-text-body"
                      }`}
                    >
                      <input
                        type="radio"
                        className="sr-only"
                        name={`reason-${item.product_id}`}
                        value={reason}
                        checked={reasons[item.product_id] === reason}
                        onChange={() => setReasons((current) => ({ ...current, [item.product_id]: reason }))}
                      />
                      {REASON_TEXT[reason]}
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-[13px] text-text-muted">
        Entran {total} u. a {transfer.to_branch_name}. La diferencia queda registrada en la transferencia.
      </p>
      <Button disabled={pending || lines === null} onClick={() => lines && onReceive(lines)}>
        {pending ? "Recibiendo…" : lines === null ? "Di por qué faltó" : "Confirmar recepción"}
      </Button>
    </section>
  );
}
