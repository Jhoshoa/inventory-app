"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { normalizeAmount, previewPlanChange, updateStorePlan, type UpdateStorePlanInput } from "../actions";
import { money } from "../format";
import type { Plan, PlanChangePreview } from "../types";

type ChangeMode = "next_period" | "prorated" | "trial";

/** Lo que se manda según la opción elegida: la prueba no cambia el plan ni el precio. */
export function planChangeBody(
  changes: Omit<UpdateStorePlanInput, "reason">,
  mode: ChangeMode,
  trialDays: number,
): Omit<UpdateStorePlanInput, "reason"> {
  if (!changes.plan_code || mode === "next_period") return changes;
  if (mode === "trial") return { plan_code: changes.plan_code, change_mode: "trial", trial_days: trialDays };
  return { ...changes, change_mode: "prorated" };
}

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
  const [mode, setMode] = useState<ChangeMode>("next_period");
  const [trialDays, setTrialDays] = useState("15");
  const [preview, setPreview] = useState<PlanChangePreview | null>(null);

  const plan = plans.find((p) => p.code === planCode);
  const changes = storePlanChanges(store, { planCode, special, price, exempt });
  const priceOk = !special || normalizeAmount(price) !== "";
  const planChanged = planCode !== store.plan_code;
  const days = Number(trialDays);
  const modeOk =
    mode === "next_period" ||
    (mode === "prorated" && preview?.proration != null) ||
    (mode === "trial" && (preview?.trial_features.length ?? 0) > 0 && Number.isInteger(days) && days >= 1 && days <= 90);
  const ready = changes !== null && priceOk && modeOk && reason.trim().length >= 3;

  useEffect(() => {
    setPreview(null);
    setMode("next_period");
    if (!open || !planChanged) return;
    let alive = true;
    previewPlanChange(store.id, planCode).then((result) => {
      if (alive && result.ok) setPreview(result.data);
    });
    return () => {
      alive = false;
    };
  }, [open, planChanged, planCode, store.id]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || !changes || saving) return;
    setSaving(true);
    setError(null);
    const result = await updateStorePlan(store.id, { ...planChangeBody(changes, mode, days), reason: reason.trim() });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.data.trial_ends_at) toast.success(`Prueba activada para ${store.name}`);
    else if (result.data.charge_amount) toast.success(`Plan guardado · cargo de ${money(result.data.charge_amount)}`);
    else toast.success(`Plan de ${store.name} guardado`);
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
        <form onSubmit={submit} className="contents">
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

            {planChanged && preview ? (
              <fieldset className="flex flex-col gap-2 rounded-control border border-app-border p-3">
                <legend className="px-1 text-sm font-semibold text-text-strong">Cuándo vale el cambio</legend>
                <p className="text-xs text-text-muted">
                  Hoy paga {preview.current_amount ? money(preview.current_amount) : "—"} al mes; con el plan nuevo,{" "}
                  {preview.new_amount ? money(preview.new_amount) : "—"}.
                </p>
                <label className="flex items-start gap-3 text-sm text-text-body">
                  <input type="radio" name="change-mode" checked={mode === "next_period"} onChange={() => setMode("next_period")} className="mt-0.5 h-5 w-5 accent-brand-700" />
                  <span>
                    Desde el próximo período
                    <span className="block text-xs text-text-muted">Se activa hoy; el precio nuevo empieza en la próxima fecha de cobro. Sin cargo hoy.</span>
                  </span>
                </label>
                <label className={`flex items-start gap-3 text-sm ${preview.proration ? "text-text-body" : "text-text-disabled"}`}>
                  <input type="radio" name="change-mode" disabled={!preview.proration} checked={mode === "prorated"} onChange={() => setMode("prorated")} className="mt-0.5 h-5 w-5 accent-brand-700" />
                  <span>
                    Cobrar la diferencia por los días que faltan
                    <span className="block text-xs text-text-muted">
                      {preview.proration
                        ? `Cargo hoy: ${money(preview.proration.amount)} = ${preview.proration.explanation} (cuenta el día de hoy)`
                        : preview.prorate_blocked}
                    </span>
                  </span>
                </label>
                <label className={`flex items-start gap-3 text-sm ${preview.trial_features.length ? "text-text-body" : "text-text-disabled"}`}>
                  <input type="radio" name="change-mode" disabled={!preview.trial_features.length} checked={mode === "trial"} onChange={() => setMode("trial")} className="mt-0.5 h-5 w-5 accent-brand-700" />
                  <span>
                    Prueba sin cobro
                    <span className="block text-xs text-text-muted">
                      El plan no cambia: lo que suma se activa hasta una fecha y después vuelve atrás solo.
                    </span>
                  </span>
                </label>
                {mode === "trial" ? (
                  <div className="ml-8 flex items-center gap-2">
                    <Label htmlFor="trial-days">Días</Label>
                    <Input id="trial-days" inputMode="numeric" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} className="w-20" />
                  </div>
                ) : null}
              </fieldset>
            ) : null}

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
