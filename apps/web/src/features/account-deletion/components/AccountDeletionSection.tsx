"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  DELETION_REASON_MAX,
  DELETION_WAIT_DAYS,
  deletionCountdown,
  deletionImpact,
  deletionStoreEffect,
  normalizeDeletionReason,
  type DeletionStoreImpact,
  type MyDeletion,
} from "@inventory/core/account";
import { formatDateLong } from "@inventory/core/format";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { requestAccessRecheck } from "@/features/subscription/components/AccessProvider";
import { cancelDeletion, requestDeletion } from "../actions";

/**
 * Borrar mi cuenta (fase B2, docs/mobile/PLAN.md §8). La persona lo pide y tiene 30 días para
 * cancelar; mientras tanto las tiendas donde es la única dueña quedan en solo lectura. Lo
 * ejecuta la plataforma, después de guardar una copia. Desde la app es la misma regla.
 */
export function AccountDeletionSection({ initial, canExport }: { initial: MyDeletion; canExport: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<MyDeletion>(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function cancel() {
    if (busy) return;
    setBusy(true);
    const result = await cancelDeletion();
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setState(result.data);
    toast.success("Cancelaste el borrado. Tu cuenta sigue como antes.");
    requestAccessRecheck();
    router.refresh();
  }

  const request = state.request;
  return (
    <section
      id="borrar-cuenta"
      aria-labelledby="borrar-cuenta-title"
      className="scroll-mt-24 rounded-card border border-app-border bg-app-surface p-4"
    >
      <h2 id="borrar-cuenta-title" className="text-base font-bold text-text-strong">
        Borrar mi cuenta
      </h2>
      {request ? (
        <div className="mt-2 flex flex-col gap-3">
          <div role="status" className="rounded-control border border-status-dangerBorder bg-status-dangerBg px-3 py-2 text-sm text-status-danger">
            <p className="font-bold">Pediste borrar tu cuenta el {formatDateLong(request.requested_at)}.</p>
            <p>
              Se puede borrar desde el {formatDateLong(request.scheduled_for)}. {deletionCountdown(request.scheduled_for)}.
            </p>
          </div>
          <ImpactList stores={state.stores} />
          <p className="text-sm text-text-body">Si cambiaste de opinión, cancélalo y todo vuelve a funcionar al instante.</p>
          <Button variant="primary" className="w-full sm:w-auto sm:self-start" onClick={cancel} disabled={busy}>
            {busy ? "Cancelando…" : "Cancelar el borrado"}
          </Button>
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-3">
          <p className="text-sm text-text-body">
            Pides borrar tu cuenta y tienes {DELETION_WAIT_DAYS} días para arrepentirte. Pasado ese plazo la borramos.
          </p>
          {state.last?.decision_note ? (
            <p className="rounded-control bg-app-surface-muted px-3 py-2 text-sm text-text-body">
              Respuesta a tu pedido anterior: “{state.last.decision_note}”
            </p>
          ) : null}
          <Button variant="secondary" className="w-full text-status-danger sm:w-auto sm:self-start" onClick={() => setOpen(true)}>
            Borrar mi cuenta
          </Button>
        </div>
      )}
      <RequestDialog
        open={open}
        onOpenChange={setOpen}
        stores={state.stores}
        canExport={canExport}
        onDone={(next) => {
          setState(next);
          setOpen(false);
          requestAccessRecheck();
          router.refresh();
        }}
      />
    </section>
  );
}

function ImpactList({ stores }: { stores: DeletionStoreImpact[] }) {
  if (stores.length === 0) return <p className="text-sm text-text-muted">No trabajas en ninguna tienda: solo se borra tu usuario.</p>;
  return (
    <ul className="flex flex-col divide-y divide-app-border rounded-control border border-app-border">
      {stores.map((store) => (
        <li key={store.store_id} className="px-3 py-2">
          <p className="text-sm font-bold text-text-strong">{store.name}</p>
          <p className={`text-xs ${store.deleted ? "font-semibold text-status-danger" : "text-text-muted"}`}>{deletionStoreEffect(store)}</p>
        </li>
      ))}
    </ul>
  );
}

function RequestDialog({
  open,
  onOpenChange,
  stores,
  canExport,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stores: DeletionStoreImpact[];
  canExport: boolean;
  onDone: (next: MyDeletion) => void;
}) {
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { deleted } = deletionImpact(stores);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!understood || saving) return;
    setSaving(true);
    setError(null);
    const result = await requestDeletion(normalizeDeletionReason(reason));
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Listo. Te enviamos un correo con los pasos para cancelar.");
    onDone(result.data);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} position="sheet" size="sm">
      <form onSubmit={submit} className="contents">
        <DialogTitle close>Borrar mi cuenta</DialogTitle>
        <DialogBody className="flex flex-col gap-3">
          <ImpactList stores={stores} />
          <ul className="list-disc space-y-1 pl-5 text-sm text-text-body">
            <li>
              Tienes {DELETION_WAIT_DAYS} días para cancelar.
              {deleted.length ? " Mientras tanto, esas tiendas quedan en solo lectura: no se puede vender ni editar." : ""}
            </li>
            <li>Pasado el plazo, la plataforma borra tus datos. Eso ya no se puede deshacer.</li>
            <li>Los pagos que ya hiciste quedan registrados en la plataforma.</li>
          </ul>
          {deleted.length && canExport ? (
            <p className="text-sm text-text-body">
              Si quieres guardar tus productos o ventas, descárgalos antes en{" "}
              <Link href="/dashboard/reports/descargas" className="font-semibold text-brand-700 hover:underline">
                Descargas
              </Link>
              .
            </p>
          ) : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="deletion-reason">¿Por qué te vas? (opcional)</Label>
            <Textarea
              id="deletion-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={DELETION_REASON_MAX}
            />
          </div>
          <label className="flex items-start gap-2 text-sm font-semibold text-text-strong">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-status-danger"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            Entiendo que, pasados {DELETION_WAIT_DAYS} días, se borra para siempre.
          </label>
          {error ? (
            <p role="alert" className="text-sm font-semibold text-status-danger">
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter className="flex-col-reverse sm:flex-row">
          <Button variant="secondary" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
            No, volver
          </Button>
          <Button type="submit" variant="danger" className="w-full sm:w-auto" disabled={!understood || saving}>
            {saving ? "Enviando…" : "Pedir el borrado"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
