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
import { newChargeKey } from "../account";
import { createStoreForAccount, decideStoreRequest, lookupAccountStores, normalizeAmount } from "../actions";
import { money } from "../format";
import { startText, suggestedTrial, TRIAL_CHOICES, validDays } from "../storeRequests";
import type { AccountStore, Plan, PlatformStoreRequest } from "../types";

/** Rechazar (con motivo que ve el dueño) o marcar aprobada una solicitud de sucursales o función. */
export function DecideRequestButton({ request, approve }: { request: PlatformStoreRequest; approve: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (note.trim().length < 3 || saving) return;
    setSaving(true);
    const result = await decideStoreRequest(request.id, approve, note.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(approve ? "Solicitud aprobada" : "Solicitud rechazada");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant={approve ? "secondary" : "ghost"} className="h-9" onClick={() => setOpen(true)}>
        {approve ? "Marcar aprobada" : "Rechazar"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="sm">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>{approve ? "Marcar aprobada" : "Rechazar solicitud"}</DialogTitle>
          <DialogBody className="flex flex-col gap-3">
            {approve ? (
              <p className="text-sm text-text-body">Haz primero el cambio en la ficha de la tienda (plan, función o tope). Esto solo responde al dueño.</p>
            ) : null}
            <Label htmlFor="decide-note">Respuesta (la ve el dueño)</Label>
            <Textarea id="decide-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} />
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
            <Button type="submit" variant={approve ? "primary" : "danger"} className="w-full sm:w-auto" disabled={note.trim().length < 3 || saving}>
              {approve ? "Aprobar" : "Rechazar"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}

/**
 * Crear un negocio para una cuenta (Fase 5c): desde una solicitud o directo (por correo).
 * Días de prueba (0 a 90) o sin prueba con N días para pagar el primer mes. La clave evita
 * crear dos con un doble toque.
 */
export function CreateStoreButton({ request, plans }: { request?: PlatformStoreRequest; plans: Plan[] }) {
  const router = useRouter();
  const available = plans.filter((p) => !p.retired_at);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(request?.user_email ?? "");
  const [account, setAccount] = useState<AccountStore[] | null>(request ? request.account_stores : null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [name, setName] = useState(request?.store_name ?? "");
  const [planCode, setPlanCode] = useState(available[0]?.code ?? "standard");
  const [trial, setTrial] = useState(String(suggestedTrial(request?.account_stores ?? [])));
  const [payDays, setPayDays] = useState("7");
  const [special, setSpecial] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [key, setKey] = useState(newChargeKey);

  useEffect(() => {
    if (request || !open) return;
    setAccount(null);
    setLookupError(null);
    const value = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(value)) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const result = await lookupAccountStores(value);
      if (!alive) return;
      if (result.ok) {
        setAccount(result.data);
        setTrial(String(suggestedTrial(result.data)));
      } else setLookupError(result.message);
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [email, open, request]);

  const trialDays = validDays(trial, 0, 90);
  const pay = validDays(payDays, 1, 30);
  const price = special.trim() ? normalizeAmount(special) : "";
  const ready =
    name.trim().length >= 3 &&
    account !== null &&
    trialDays !== null &&
    (trialDays > 0 || pay !== null) &&
    (special.trim() === "" || price !== "") &&
    reason.trim().length >= 3;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving || trialDays === null) return;
    setSaving(true);
    setError(null);
    const result = await createStoreForAccount({
      store_name: name.trim(),
      plan_code: planCode,
      ...(request ? { request_id: request.id } : { owner_email: email.trim() }),
      trial_days: trialDays,
      pay_days: pay ?? 7,
      custom_price: price || null,
      reason: reason.trim(),
      idempotency_key: key,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`${result.data.name} creado para ${result.data.owner_email}`);
    setOpen(false);
    setKey(newChargeKey());
    router.refresh();
  }

  return (
    <>
      <Button className="h-9" onClick={() => setOpen(true)}>
        {request ? "Crear negocio" : "Crear negocio para una cuenta"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Crear negocio para esta cuenta</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <div className="space-y-2">
              <Label htmlFor="cs-email">Correo del dueño</Label>
              <Input id="cs-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={Boolean(request)} />
              {lookupError ? <p className="text-xs font-semibold text-status-danger">{lookupError}</p> : null}
              {account ? (
                <div className="rounded-control bg-app-surface-muted p-2 text-xs text-text-body">
                  <p className="font-semibold text-text-strong">Negocios de esta cuenta</p>
                  {account.length === 0 ? <p>Ninguno.</p> : null}
                  {account.map((s) => (
                    <p key={s.store_id}>
                      {s.name} · {s.plan_code} · {s.subscription_status}
                      {s.had_trial ? " · ya tuvo prueba" : ""}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="cs-name">Nombre del negocio</Label>
              <Input id="cs-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cs-plan">Plan</Label>
              <Select id="cs-plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
                {available.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name} · {money(p.monthly_price)}/mes
                  </option>
                ))}
              </Select>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold text-text-strong">Días de prueba</legend>
              <div className="flex flex-wrap gap-2">
                {TRIAL_CHOICES.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setTrial(String(d))}
                    className={`h-9 rounded-control border px-3 text-sm font-semibold ${
                      trial === String(d) ? "border-brand-700 bg-brand-50 text-brand-800" : "border-app-border text-text-body"
                    }`}
                  >
                    {d === 0 ? "Sin prueba" : `${d} días`}
                  </button>
                ))}
                <Input aria-label="Otro número de días (0 a 90)" inputMode="numeric" value={trial} onChange={(e) => setTrial(e.target.value)} className="h-9 w-20" />
              </div>
              {trialDays === 0 ? (
                <div className="flex items-center gap-2">
                  <Label htmlFor="cs-pay">Días para pagar el primer mes</Label>
                  <Input id="cs-pay" inputMode="numeric" value={payDays} onChange={(e) => setPayDays(e.target.value)} className="h-9 w-20" />
                </div>
              ) : null}
              {trialDays !== null && (trialDays > 0 || pay !== null) ? (
                <p className="rounded-control bg-brand-50 p-2 text-sm text-brand-800">{startText(trialDays, pay ?? 7)}</p>
              ) : (
                <p className="text-xs font-semibold text-status-danger">Prueba de 0 a 90 días; para pagar, de 1 a 30.</p>
              )}
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor="cs-price">Precio especial al mes (opcional, Bs)</Label>
              <Input id="cs-price" inputMode="decimal" value={special} onChange={(e) => setSpecial(e.target.value)} placeholder="Ej.: descuento por segundo negocio" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cs-reason">Motivo</Label>
              <Textarea id="cs-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
              <p className="text-xs text-text-muted">Queda en el registro. Si viene de una solicitud, el dueño lo ve como respuesta.</p>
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
              {saving ? "Creando…" : "Crear negocio"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
