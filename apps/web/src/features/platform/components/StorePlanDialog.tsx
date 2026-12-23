"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { normalizeAmount, updateStorePlan, type UpdateStorePlanInput } from "../actions";
import { money } from "../format";
import type { Plan } from "../types";

export interface StorePlanState {
  id: string;
  name: string;
  plan_code: string;
  custom_price: string | null;
  billing_exempt: boolean;
}

/** Lo que cambió, para mandar solo eso (la API no toca lo que no viene). */
export function storePlanChanges(
  store: StorePlanState,
  form: { planCode: string; special: boolean; price: string; exempt: boolean },
): Omit<UpdateStorePlanInput, "reason"> | null {
  const changes: Omit<UpdateStorePlanInput, "reason"> = {};
  if (form.planCode !== store.plan_code) changes.plan_code = form.planCode;
  const price = form.special ? normalizeAmount(form.price) : null;
  if (price !== store.custom_price) changes.custom_price = price;
  if (form.exempt !== store.billing_exempt) changes.billing_exempt = form.exempt;
  return Object.keys(changes).length ? changes : null;
}

/** Plan, precio especial y sin cobro de una tienda (mockup P6 A). Pide motivo. */
export function StorePlanButton({ store, plans }: { store: StorePlanState; plans: Plan[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [planCode, setPlanCode] = useState(store.plan_code);
  const [special, setSpecial] = useState(store.custom_price !== null);
  const [price, setPrice] = useState(store.custom_price ?? "");
  const [exempt, setExempt] = useState(store.billing_exempt);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const plan = plans.find((p) => p.code === planCode);
  const changes = storePlanChanges(store, { planCode, special, price, exempt });
  const priceOk = !special || normalizeAmount(price) !== "";
  const ready = changes !== null && priceOk && reason.trim().length >= 3;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || !changes || saving) return;
    setSaving(true);
    setError(null);
    const result = await updateStorePlan(store.id, { ...changes, reason: reason.trim() });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`Plan de ${store.name} guardado`);
    setOpen(false);
    setReason("");
    router.refresh();
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Cambiar plan o precio
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit}>
          <DialogTitle close>Plan y precio</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <p className="text-sm text-text-muted">{store.name}</p>
            <div className="space-y-2">
              <Label htmlFor="store-plan">Plan</Label>
              <Select id="store-plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
                {plans
                  .filter((p) => !p.retired_at || p.code === store.plan_code)
                  .map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name} · {money(p.monthly_price)}/mes{p.is_public ? "" : " (no a la venta)"}
                  </option>
                ))}
              </Select>
              {plan?.extra_branch_price ? (
                <p className="text-xs text-text-muted">+ {money(plan.extra_branch_price)} por sucursal extra, cuando haya sucursales.</p>
              ) : null}
            </div>

            <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-text-strong">
              <input type="checkbox" checked={special} onChange={(e) => setSpecial(e.target.checked)} className="h-5 w-5 accent-brand-700" />
              Precio especial (reemplaza el del plan para esta tienda)
            </label>
            {special ? (
              <div className="space-y-2">
                <Label htmlFor="store-price">Precio especial al mes (Bs)</Label>
                <Input id="store-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="text-lg font-bold" autoFocus />
              </div>
            ) : null}

            <label className="flex min-h-11 items-start gap-3 text-sm font-semibold text-text-strong">
              <input type="checkbox" checked={exempt} onChange={(e) => setExempt(e.target.checked)} className="mt-0.5 h-5 w-5 accent-brand-700" />
              <span>
                Sin cobro
                <span className="block text-xs font-normal text-text-muted">
                  Sin vencimiento, sin mora ni correos; no suma al ingreso.
                  {store.billing_exempt && !exempt ? " Al quitarlo, el próximo cobro queda en un mes." : ""}
                </span>
              </span>
            </label>

            <div className="space-y-2">
              <Label htmlFor="store-plan-reason">Motivo</Label>
              <Textarea id="store-plan-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="Ej.: descuento por ser cliente fundador" />
              <p className="text-xs text-text-muted">Queda en el registro. El dueño solo ve “Plan actualizado”.</p>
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
