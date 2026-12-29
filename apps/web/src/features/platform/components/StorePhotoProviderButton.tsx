"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { setStorePhotoProvider } from "../actions";
import { initialPhotoChoice, photoChoices, type PhotoChoice } from "../photoProvider";
import type { StorePhotoProvider } from "../types";

/** Elegir dónde se guardan las fotos NUEVAS de una tienda. Las que ya tiene no se mueven. */
export function StorePhotoProviderButton({
  storeId,
  storeName,
  current,
}: {
  storeId: string;
  storeName: string;
  current: StorePhotoProvider;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<PhotoChoice>(() => initialPhotoChoice(current));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const unchanged = choice === initialPhotoChoice(current);
  const ready = !unchanged && reason.trim().length >= 3;

  function show() {
    setChoice(initialPhotoChoice(current));
    setReason("");
    setError(null);
    setOpen(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await setStorePhotoProvider(storeId, choice, reason.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Guardado: las fotos nuevas van al lugar elegido");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="secondary" className="h-9" onClick={show}>
        Cambiar
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Dónde se guardan las fotos</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <p className="text-sm text-text-muted">
              {storeName} · solo cambia a dónde van las fotos nuevas. Las que ya tiene se siguen viendo donde están.
            </p>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold text-text-strong">Lugar</legend>
              {photoChoices(current).map((c) => (
                <label
                  key={c.key}
                  className={`flex min-h-11 items-start gap-3 rounded-control border p-3 ${
                    c.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${choice === c.key ? "border-brand-700 bg-brand-50" : "border-app-border"}`}
                >
                  <input
                    type="radio"
                    name="photo-provider"
                    value={c.key}
                    checked={choice === c.key}
                    disabled={c.disabled}
                    onChange={() => setChoice(c.key)}
                    className="mt-0.5 h-5 w-5 accent-brand-700"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-text-strong">{c.label}</span>
                    <span className="block text-xs text-text-muted">{c.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor="photo-provider-reason">Motivo</Label>
              <Textarea
                id="photo-provider-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder="Queda en el registro"
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-status-danger">
                {error}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!ready || saving}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
