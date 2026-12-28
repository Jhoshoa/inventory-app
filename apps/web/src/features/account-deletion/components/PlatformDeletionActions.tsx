"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { emailMatches, executeDeletion, exportDeletion, rejectDeletion, retryAuthDeletion } from "../actions";
import type { PlatformDeletion } from "../types";

/**
 * Acciones de Plataforma → Borrados (solo el rol admin: platform.accounts.delete). El orden es
 * el que pide la API: exportar → (pasados 30 días) borrar escribiendo el correo.
 */
export function PlatformDeletionActions({ item }: { item: PlatformDeletion }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function download() {
    if (busy) return;
    setBusy(true);
    const result = await exportDeletion(item.id);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`Descargado: ${result.data.filename}`);
    router.refresh();
  }

  async function retry() {
    if (busy) return;
    setBusy(true);
    const result = await retryAuthDeletion(item.id);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("Acceso borrado");
    router.refresh();
  }

  if (item.status === "completed") {
    return item.auth_deleted_at ? null : (
      <Button variant="secondary" className="h-9" onClick={retry} disabled={busy}>
        Reintentar borrar el acceso
      </Button>
    );
  }
  if (item.status !== "pending") return null;
  return (
    <>
      <Button variant="secondary" className="h-9" onClick={download} disabled={busy}>
        {item.exported_at ? "Descargar de nuevo" : "Exportar datos"}
      </Button>
      <RejectButton item={item} />
      <ExecuteButton item={item} />
    </>
  );
}

function RejectButton({ item }: { item: PlatformDeletion }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (note.trim().length < 3 || saving) return;
    setSaving(true);
    const result = await rejectDeletion(item.id, note.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Pedido rechazado: la tienda vuelve a funcionar");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="ghost" className="h-9" onClick={() => setOpen(true)}>
        Rechazar
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="sm">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Rechazar el pedido</DialogTitle>
          <DialogBody className="flex flex-col gap-3">
            <p className="text-sm text-text-body">
              Por ejemplo, si hay un cobro en revisión. La tienda sale de solo lectura y la persona recibe el motivo.
            </p>
            <Label htmlFor={`reject-${item.id}`}>Motivo (lo ve la persona)</Label>
            <Textarea id={`reject-${item.id}`} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} />
            {error ? (
              <p role="alert" className="text-sm font-semibold text-status-danger">
                {error}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter className="flex-col-reverse sm:flex-row">
            <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              Volver
            </Button>
            <Button type="submit" variant="danger" className="w-full sm:w-auto" disabled={note.trim().length < 3 || saving}>
              Rechazar
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}

/** Por qué todavía no se puede borrar (null = se puede). La API vuelve a revisarlo. */
export function executeBlocker(item: Pick<PlatformDeletion, "due" | "exported_at" | "status">): string | null {
  if (item.status !== "pending") return "Este pedido ya no está pendiente.";
  if (!item.due) return "Todavía no pasaron los 30 días.";
  if (!item.exported_at) return "Primero exporta los datos.";
  return null;
}

function ExecuteButton({ item }: { item: PlatformDeletion }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const blocker = executeBlocker(item);
  const matches = emailMatches(typed, item.user_email);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!matches || saving || blocker) return;
    setSaving(true);
    setError(null);
    const result = await executeDeletion(item.id, typed.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const { deleted_stores, auth_deleted } = result.data;
    toast.success(
      `Cuenta borrada${deleted_stores ? ` con ${deleted_stores} ${deleted_stores === 1 ? "tienda" : "tiendas"}` : ""}.` +
        (auth_deleted ? "" : " Falta borrar el acceso: reintenta en un rato."),
    );
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="danger" className="h-9" onClick={() => setOpen(true)} disabled={Boolean(blocker)} title={blocker ?? undefined}>
        Borrar
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="sm">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Borrar la cuenta</DialogTitle>
          <DialogBody className="flex flex-col gap-3">
            <p className="text-sm text-text-body">
              Se borran {item.deleted_store_count
                ? `${item.deleted_store_count} ${item.deleted_store_count === 1 ? "tienda" : "tiendas"} con todos sus datos`
                : "solo el usuario"}{" "}
              y la persona sale de las demás. <strong>No se puede deshacer.</strong>
            </p>
            <Label htmlFor={`confirm-${item.id}`}>Escribe el correo de la cuenta para confirmar</Label>
            <Input
              id={`confirm-${item.id}`}
              type="email"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={item.user_email}
            />
            {error ? (
              <p role="alert" className="text-sm font-semibold text-status-danger">
                {error}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter className="flex-col-reverse sm:flex-row">
            <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              Volver
            </Button>
            <Button type="submit" variant="danger" className="w-full sm:w-auto" disabled={!matches || saving}>
              {saving ? "Borrando…" : "Borrar para siempre"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
