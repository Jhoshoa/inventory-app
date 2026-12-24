"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { setStoreFeature } from "../actions";
import { canCharge, featureRequest, initialFeatureForm, wouldHave, type ExpiryChoice, type FeatureMode } from "../featureForm";
import { money } from "../format";
import type { StoreFeature } from "../types";

const EXPIRY: { key: ExpiryChoice; label: string }[] = [
  { key: "none", label: "Sin fecha" },
  { key: "30", label: "30 días" },
  { key: "90", label: "90 días" },
  { key: "custom", label: "Elegir…" },
];

/**
 * Prender o apagar una función a mano para una tienda (PLAN §8, mockup P6 B). La fila manual
 * gana sobre el plan; "Según el plan" la quita. Con fecha de fin vuelve sola a lo del plan.
 */
export function StoreFeatureButton({ storeId, storeName, feature }: { storeId: string; storeName: string; feature: StoreFeature }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => initialFeatureForm(feature));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const request = featureRequest(feature, form);
  const has = wouldHave(feature, form.mode);
  const losing = feature.entitled && !has;
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));

  function show() {
    setForm(initialFeatureForm(feature));
    setError(null);
    setOpen(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!request || saving) return;
    setSaving(true);
    setError(null);
    const result = await setStoreFeature(storeId, feature.key, request);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const charged = result.data.charge_amount ? ` · cargo de ${money(result.data.charge_amount)}` : "";
    toast[result.data.changed ? "success" : "info"](
      result.data.changed ? `${feature.name} guardado${charged}` : "No había nada que cambiar",
    );
    setOpen(false);
    router.refresh();
  }

  const modes: { key: FeatureMode; label: string; hint: string }[] = [
    { key: "plan", label: "Según el plan", hint: feature.in_plan ? "Su plan la incluye: prendida" : "Su plan no la incluye: apagada" },
    { key: "on", label: "Prendida a mano", hint: feature.in_plan ? "Igual que el plan, pero con límite o fecha propios" : "Regalo o prueba" },
    { key: "off", label: "Apagada a mano", hint: feature.in_plan ? "Se la quita aunque su plan la incluya" : "Igual que hoy" },
  ];

  return (
    <>
      <Button variant="secondary" className="h-9" onClick={show}>
        Cambiar
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>{feature.name}</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <p className="text-sm text-text-muted">
              {storeName} · {feature.in_plan ? "viene en su plan" : "no está en su plan: se prende a mano"}
            </p>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold text-text-strong">Estado</legend>
              {modes.map((m) => (
                <label
                  key={m.key}
                  className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-control border p-3 ${
                    form.mode === m.key ? "border-brand-700 bg-brand-50" : "border-app-border"
                  }`}
                >
                  <input
                    type="radio"
                    name="feature-mode"
                    value={m.key}
                    checked={form.mode === m.key}
                    onChange={() => set({ mode: m.key })}
                    className="mt-0.5 h-5 w-5 accent-brand-700"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-text-strong">{m.label}</span>
                    <span className="block text-xs text-text-muted">{m.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            {form.mode === "on" && feature.limit_label ? (
              <div className="space-y-2">
                <Label htmlFor="feature-limit">Límite de {feature.limit_label} (opcional)</Label>
                <Input
                  id="feature-limit"
                  inputMode="numeric"
                  value={form.limit}
                  onChange={(e) => set({ limit: e.target.value.replace(/\D/g, "").slice(0, 2) })}
                  placeholder="Sin límite"
                />
              </div>
            ) : null}

            {form.mode === "on" && canCharge(feature) ? (
              <div className="space-y-2 rounded-control border border-app-border p-3">
                <label className="flex min-h-11 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={form.charged}
                    onChange={(e) => set({ charged: e.target.checked })}
                    className="mt-0.5 h-5 w-5 accent-brand-700"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-text-strong">
                      Cobrar como complemento · {money(feature.addon_price)}/mes
                    </span>
                    <span className="block text-xs text-text-muted">
                      Sin marcar es regalo o prueba: no se cobra. Marcado, se suma a lo que paga cada mes.
                    </span>
                  </span>
                </label>
                {form.charged && !feature.charged ? (
                  <div className="flex flex-wrap gap-2 pl-8">
                    <Chip pressed={form.billing === "next"} onClick={() => set({ billing: "next" })}>
                      Desde el próximo cobro
                    </Chip>
                    <Chip pressed={form.billing === "prorated"} onClick={() => set({ billing: "prorated" })}>
                      Cobrar hoy los días que faltan
                    </Chip>
                  </div>
                ) : null}
                {form.charged && !feature.charged && form.billing === "prorated" ? (
                  <p className="pl-8 text-xs text-text-muted">
                    Se crea un cargo por los días que quedan del período pagado (si la tienda está en prueba, no se puede).
                  </p>
                ) : null}
                {!form.charged && feature.charged ? (
                  <p className="pl-8 text-xs text-status-warning">Deja de cobrarse desde el próximo cobro; lo ya cobrado no cambia.</p>
                ) : null}
              </div>
            ) : null}

            {form.mode !== "plan" ? (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-text-strong">Hasta (opcional)</p>
                <div className="flex flex-wrap gap-2">
                  {EXPIRY.map((e) => (
                    <Chip key={e.key} pressed={form.expiry === e.key} onClick={() => set({ expiry: e.key })}>
                      {e.label}
                    </Chip>
                  ))}
                </div>
                {form.expiry === "custom" ? (
                  <Input type="date" aria-label="Fecha de fin" value={form.date} onChange={(e) => set({ date: e.target.value })} />
                ) : null}
                {form.expiry !== "none" ? (
                  <p className="text-xs text-text-muted">Al vencer, vuelve sola a lo que diga su plan.</p>
                ) : null}
              </div>
            ) : null}

            {has && !feature.global_on ? (
              <p className="rounded-control border border-status-warningBorder bg-status-warningBg p-3 text-sm text-status-warning">
                El interruptor global de {feature.name.toLowerCase()} está apagado en el servidor: no se verá hasta encenderlo.
              </p>
            ) : null}
            {losing ? (
              <p className="rounded-control border border-status-warningBorder bg-status-warningBg p-3 text-sm text-status-warning">
                Se la quita a la tienda. Nada se borra: lo que use esta función queda en solo lectura.
              </p>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="feature-reason">Nota interna</Label>
              <Textarea
                id="feature-reason"
                value={form.reason}
                onChange={(e) => set({ reason: e.target.value })}
                rows={2}
                maxLength={500}
                placeholder="Ej.: evaluando plan anual"
              />
              <p className="text-xs text-text-muted">Queda en el registro. El dueño solo ve “Funciones actualizadas”.</p>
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
            <Button type="submit" className="w-full sm:w-auto" disabled={!request || saving}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
