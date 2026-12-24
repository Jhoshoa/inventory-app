"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { Chip } from "@/components/ui/Chip";
import { createPromotion, normalizeAmount } from "../actions";
import { addDaysIso, money, todayBo } from "../format";

/** Igual que la API: hasta 12 meses desde hoy. */
export const PROMOTION_MAX_DAYS = 366;

export interface PromotionPlanOption {
  code: string;
  name: string;
  monthly_price: string;
}

export interface PromotionStoreOption {
  id: string;
  name: string;
  plan_code: string;
  custom_price: string | null;
  billing_exempt: boolean;
}

/**
 * Promoción nueva (Planes v2 §3.4): precio rebajado con inicio y fin obligatorio, para todo
 * un plan o tiendas elegidas. Avisa qué tiendas no cambian (precio especial o sin cobro).
 */
export function CreatePromotionButton({ plans, stores }: { plans: PromotionPlanOption[]; stores: PromotionStoreOption[] }) {
  const router = useRouter();
  const today = todayBo();
  const max = addDaysIso(today, PROMOTION_MAX_DAYS);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [planCode, setPlanCode] = useState(plans[0]?.code ?? "");
  const [price, setPrice] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(addDaysIso(today, 30));
  const [target, setTarget] = useState<"plan" | "stores">("plan");
  const [chosen, setChosen] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const plan = plans.find((p) => p.code === planCode);
  const onPlan = useMemo(() => stores.filter((s) => s.plan_code === planCode), [stores, planCode]);
  const affected = target === "plan" ? onPlan : onPlan.filter((s) => chosen.includes(s.id));
  const unchanged = affected.filter((s) => s.billing_exempt || s.custom_price !== null);
  const normalized = normalizeAmount(price);
  const priceOk = normalized !== "" && plan !== undefined && Number(normalized) >= 1 && Number(normalized) < Number(plan.monthly_price);
  const datesOk = startsOn >= today && endsOn >= startsOn && endsOn <= max;
  const ready =
    name.trim().length >= 2 && priceOk && datesOk && (target === "plan" || chosen.length > 0) && reason.trim().length >= 3;

  function pickPlan(code: string) {
    setPlanCode(code);
    setChosen([]);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await createPromotion({
      name: name.trim(),
      plan_code: planCode,
      monthly_price: normalized,
      starts_on: startsOn,
      ends_on: endsOn,
      store_ids: target === "stores" ? chosen : [],
      reason: reason.trim(),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`${result.data.promotion.name} creada · se avisó a los admins`);
    setOpen(false);
    setName("");
    setPrice("");
    setReason("");
    setChosen([]);
    router.refresh();
  }

  const shown = (iso: string) => iso.split("-").reverse().join("/");
  const visible = onPlan.filter((s) => s.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={!plans.length}>
        Crear promoción
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Crear promoción</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="promo-name">Nombre</Label>
                <Input id="promo-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Ej.: Verano 2027" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="promo-plan">Plan</Label>
                <Select id="promo-plan" value={planCode} onChange={(e) => pickPlan(e.target.value)}>
                  {plans.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name} · {money(p.monthly_price)}/mes
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="promo-price">Precio de promoción (Bs al mes)</Label>
                <Input id="promo-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="text-lg font-bold" />
                <p className={`text-xs ${normalized && !priceOk ? "text-status-danger" : "text-text-muted"}`}>
                  {plan ? `De Bs 1 a menos de ${money(plan.monthly_price)}. Para que no pague, usa Sin cobro.` : ""}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-2">
                  <Label htmlFor="promo-start">Desde</Label>
                  <Input id="promo-start" type="date" value={startsOn} min={today} max={max} onChange={(e) => setStartsOn(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="promo-end">Hasta</Label>
                  <Input id="promo-end" type="date" value={endsOn} min={startsOn} max={max} onChange={(e) => setEndsOn(e.target.value)} />
                </div>
                <p className={`col-span-2 text-xs ${datesOk ? "text-text-muted" : "text-status-danger"}`}>
                  {datesOk ? `Termina sola el ${shown(endsOn)} a las 23:59.` : `Elige días entre hoy y ${shown(max)}, el fin después del inicio.`}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-semibold text-text-strong">Para</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Para">
                <Chip pressed={target === "plan"} onClick={() => setTarget("plan")}>
                  Todo el plan ({onPlan.length})
                </Chip>
                <Chip pressed={target === "stores"} onClick={() => setTarget("stores")}>
                  Tiendas elegidas{chosen.length ? ` (${chosen.length})` : ""}
                </Chip>
              </div>
              {target === "stores" ? (
                <div className="rounded-control border border-app-border p-2">
                  <Input aria-label="Buscar tienda" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Buscar tienda" />
                  <ul className="mt-2 max-h-48 overflow-y-auto">
                    {visible.map((s) => (
                      <li key={s.id}>
                        <label className="flex min-h-10 items-center gap-3 text-sm text-text-body">
                          <input
                            type="checkbox"
                            checked={chosen.includes(s.id)}
                            onChange={(e) =>
                              setChosen((current) => (e.target.checked ? [...current, s.id] : current.filter((x) => x !== s.id)))
                            }
                            className="h-5 w-5 accent-brand-700"
                          />
                          {s.name}
                          {s.custom_price ? <span className="text-xs text-text-muted">precio especial</span> : null}
                          {s.billing_exempt ? <span className="text-xs text-text-muted">sin cobro</span> : null}
                        </label>
                      </li>
                    ))}
                    {!visible.length ? <li className="py-2 text-sm text-text-muted">No hay tiendas en este plan.</li> : null}
                  </ul>
                </div>
              ) : null}
              {unchanged.length ? (
                <p className="text-xs text-status-warning">
                  No cambia para {unchanged.length} {unchanged.length === 1 ? "tienda" : "tiendas"} (precio especial o sin cobro):{" "}
                  {unchanged
                    .slice(0, 3)
                    .map((s) => s.name)
                    .join(", ")}
                  {unchanged.length > 3 ? "…" : ""}
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="promo-reason">Motivo</Label>
              <Textarea id="promo-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="Ej.: campaña para tiendas nuevas" />
              <p className="text-xs text-text-muted">Queda en el registro y se avisa por correo a los admins. El dueño no ve precios.</p>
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
              {saving ? "Creando…" : "Crear promoción"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
