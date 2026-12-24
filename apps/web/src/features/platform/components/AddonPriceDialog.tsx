"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { normalizeAmount, setAddonPrice } from "../actions";
import { money } from "../format";
import type { FeatureCatalogItem } from "../types";

/**
 * Fase 5d: el precio al mes de una función como complemento. Una tienda lo paga solo si en
 * su ficha la marcan como cobrada; el precio nuevo vale desde el próximo cobro.
 */
export function AddonPriceButton({ feature }: { feature: FeatureCatalogItem }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const amount = normalizeAmount(price);
  const valid = reason.trim().length >= 3 && amount !== "" && Number(amount) > 0;

  function show() {
    setPrice(feature.addon_price ? feature.addon_price.replace(".", ",") : "");
    setReason("");
    setError(null);
    setOpen(true);
  }

  async function save(value: string | null) {
    if (saving) return;
    setSaving(true);
    setError(null);
    const result = await setAddonPrice(feature.key, value, reason.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(value ? `${feature.name}: ${money(value)}/mes` : `${feature.name} ya no se vende aparte`);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="secondary" className="h-9" onClick={show}>
        {feature.addon_price ? "Cambiar precio" : "Poner precio"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) void save(amount);
          }}
        >
          <DialogTitle close>Complemento: {feature.name}</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <p className="text-sm text-text-muted">
              Una tienda lo paga solo si en su ficha (Funciones) la marcas como “Cobrar como complemento”. Si su plan ya la
              trae, no se cobra aparte. El precio nuevo vale desde el próximo cobro; lo ya cobrado no cambia.
            </p>
            <div className="space-y-2">
              <Label htmlFor="addon-price">Precio al mes (Bs)</Label>
              <Input id="addon-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ej.: 15" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="addon-reason">Motivo</Label>
              <Textarea id="addon-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
              <p className="text-xs text-text-muted">Queda en el registro.</p>
            </div>
            {error ? (
              <p role="alert" className="text-sm font-semibold text-status-danger">
                {error}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter className="flex-col-reverse sm:flex-row">
            {feature.addon_price ? (
              <Button
                variant="secondary"
                className="w-full sm:mr-auto sm:w-auto"
                disabled={reason.trim().length < 3 || saving}
                onClick={() => void save(null)}
              >
                Quitar precio
              </Button>
            ) : null}
            <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={!valid || saving}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
