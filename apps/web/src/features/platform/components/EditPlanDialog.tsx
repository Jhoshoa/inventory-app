"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { normalizeAmount, updatePlan } from "../actions";
import { money } from "../format";
import type { PlanItem } from "../types";

/**
 * Cambiar el precio de un plan (PLAN §6.6, mockup P6 C). Vale desde ahora: lo cobrado no
 * cambia. Opción para que las tiendas actuales se queden con el precio de antes.
 */
export function EditPlanButton({ plan, catalog }: { plan: PlanItem; catalog: { key: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(plan.monthly_price);
  const [extra, setExtra] = useState(plan.extra_branch_price ?? "");
  const [isPublic, setIsPublic] = useState(plan.is_public);
  const [description, setDescription] = useState(plan.description ?? "");
  const [features, setFeatures] = useState<string[]>(plan.features);
  const [keep, setKeep] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const normalizedPrice = normalizeAmount(price);
  const normalizedExtra = extra.trim() ? normalizeAmount(extra) : "";
  const priceChanged = normalizedPrice !== "" && normalizedPrice !== plan.monthly_price;
  const paying = plan.plan_price_stores;
  const ready = normalizedPrice !== "" && (extra.trim() === "" || normalizedExtra !== "") && reason.trim().length >= 3;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await updatePlan(plan.code, {
      monthly_price: normalizedPrice,
      ...(plan.extra_branch_price !== null || normalizedExtra ? { extra_branch_price: normalizedExtra || null } : {}),
      is_public: isPublic,
      description,
      features,
      keep_current_prices: priceChanged && keep,
      reason: reason.trim(),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (!result.data.changed) toast.info("No había nada que cambiar");
    else
      toast.success(
        result.data.kept_stores
          ? `${plan.name} guardado · ${result.data.kept_stores} tiendas siguen con ${money(plan.monthly_price)}`
          : `${plan.name} guardado`,
      );
    setOpen(false);
    setReason("");
    router.refresh();
  }

  return (
    <>
      <Button variant="secondary" className="h-9" onClick={() => setOpen(true)}>
        Editar
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit}>
          <DialogTitle close>Editar {plan.name}</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="plan-price">Precio mensual (Bs)</Label>
                <Input id="plan-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="text-lg font-bold" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="plan-extra">Por sucursal extra (Bs)</Label>
                <Input id="plan-extra" inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="No aplica" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-description">Qué incluye</Label>
              <Input id="plan-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-semibold text-text-strong">Funciones incluidas</legend>
              {catalog.map((f) => (
                <label key={f.key} className="flex min-h-10 items-center gap-3 text-sm text-text-body">
                  <input
                    type="checkbox"
                    checked={features.includes(f.key)}
                    onChange={(e) =>
                      setFeatures((current) => (e.target.checked ? [...current, f.key] : current.filter((k) => k !== f.key)))
                    }
                    className="h-5 w-5 accent-brand-700"
                  />
                  {f.name}
                </label>
              ))}
              {plan.features.some((k) => !features.includes(k)) && plan.stores > 0 ? (
                <p className="text-xs text-status-warning">
                  Las {plan.stores} tiendas del plan pierden lo que quites (salvo las que lo tengan a mano). Nada se borra: queda en
                  solo lectura.
                </p>
              ) : null}
            </fieldset>
            <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-text-strong">
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="h-5 w-5 accent-brand-700" />
              A la venta (se ofrece a tiendas nuevas)
            </label>

            {priceChanged ? (
              <div className="flex flex-col gap-2 rounded-control border border-status-warningBorder bg-status-warningBg p-3 text-sm text-status-warning">
                <p className="font-semibold">
                  Vale desde ahora: lo ya cobrado no cambia. Las tiendas con precio especial lo conservan.
                </p>
                {paying > 0 ? (
                  <label className="flex items-start gap-3 text-text-strong">
                    <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="mt-0.5 h-5 w-5 accent-brand-700" />
                    <span>
                      Mantener {money(plan.monthly_price)} a las {paying} {paying === 1 ? "tienda actual" : "tiendas actuales"}
                      <span className="block text-xs font-normal text-text-muted">
                        Quedan con precio especial; {money(normalizedPrice)} es para las tiendas nuevas.
                      </span>
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="plan-reason">Motivo</Label>
              <Textarea id="plan-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="Ej.: ajuste de precios 2027" />
              <p className="text-xs text-text-muted">Queda en el registro de la plataforma.</p>
            </div>
            {error ? (
              <p role="alert" className="text-sm font-semibold text-status-danger">
                {error}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter className="flex-col-reverse sm:flex-row">
            <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={!ready || saving}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
