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
import { createPlan, normalizeAmount } from "../actions";
import { money } from "../format";
import type { PlanItem } from "../types";

/**
 * Plan nuevo (Planes v2 §3.3). Se copia de uno existente para no armarlo de cero; empieza
 * sin tiendas y, salvo que se marque, no a la venta: se asigna desde la ficha de cada tienda.
 */
export function CreatePlanButton({ plans, catalog }: { plans: PlanItem[]; catalog: { key: string; name: string }[] }) {
  const router = useRouter();
  const active = plans.filter((p) => !p.retired_at);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(active[0]?.code ?? "");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [extra, setExtra] = useState("");
  const [description, setDescription] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [isPublic, setIsPublic] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function copyFrom(code: string) {
    setSource(code);
    const plan = active.find((p) => p.code === code);
    setPrice(plan?.monthly_price ?? "");
    setExtra(plan?.extra_branch_price ?? "");
    setDescription(plan?.description ?? "");
    setFeatures(plan?.features ?? []);
  }

  function start() {
    copyFrom(source);
    setName("");
    setIsPublic(false);
    setReason("");
    setError(null);
    setOpen(true);
  }

  const normalizedPrice = normalizeAmount(price);
  const normalizedExtra = extra.trim() ? normalizeAmount(extra) : "";
  const taken = active.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
  const ready =
    name.trim().length >= 2 &&
    !taken &&
    normalizedPrice !== "" &&
    Number(normalizedPrice) > 0 &&
    (extra.trim() === "" || normalizedExtra !== "") &&
    reason.trim().length >= 3;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await createPlan({
      name: name.trim(),
      monthly_price: normalizedPrice,
      extra_branch_price: normalizedExtra || null,
      description: description.trim() || null,
      features,
      is_public: isPublic,
      copy_from: source || null,
      reason: reason.trim(),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`${result.data.name} creado · asígnalo desde la ficha de cada tienda`);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button onClick={start}>Crear plan</Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Crear plan</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="new-plan-name">Nombre</Label>
                <Input id="new-plan-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Ej.: Pro" />
                {taken ? <p className="text-xs text-status-danger">Ya hay un plan con ese nombre</p> : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-plan-source">Copiar de</Label>
                <Select id="new-plan-source" value={source} onChange={(e) => copyFrom(e.target.value)}>
                  {active.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name} · {money(p.monthly_price)}/mes
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-plan-price">Precio mensual (Bs)</Label>
                <Input id="new-plan-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="text-lg font-bold" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-plan-extra">Por sucursal extra (Bs)</Label>
                <Input id="new-plan-extra" inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="No aplica" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-plan-description">Qué incluye</Label>
              <Input id="new-plan-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-semibold text-text-strong">Funciones opcionales incluidas</legend>
              <p className="mb-1 text-xs text-text-muted">Lo básico (vender, productos, caja, reportes…) viene en todos los planes.</p>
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
            </fieldset>
            <label className="flex min-h-11 items-start gap-3 text-sm font-semibold text-text-strong">
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="mt-0.5 h-5 w-5 accent-brand-700" />
              <span>
                A la venta
                <span className="block text-xs font-normal text-text-muted">
                  Sin marcar, es solo para las tiendas que elijas desde su ficha.
                </span>
              </span>
            </label>
            <div className="space-y-2">
              <Label htmlFor="new-plan-reason">Motivo</Label>
              <Textarea id="new-plan-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="Ej.: plan para tiendas grandes" />
              <p className="text-xs text-text-muted">Queda en el registro de la plataforma. El nombre no se puede reusar mientras el plan exista.</p>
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
              {saving ? "Creando…" : "Crear plan"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
