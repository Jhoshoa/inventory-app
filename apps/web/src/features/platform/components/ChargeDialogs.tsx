"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { newChargeKey } from "../account";
import { createCharge, normalizeAmount, quoteCharge, voidCharge } from "../actions";
import { money } from "../format";
import type { Proration } from "../types";

/**
 * Un cargo a mano (Fase 5b): un monto fijo, o un monto mensual por los días que faltan del
 * período (por ejemplo una sucursal que se abrió a mitad de mes). Muestra la cuenta antes de
 * confirmar; la clave evita crear dos con un doble toque.
 */
export function AddChargeButton({ storeId, storeName }: { storeId: string; storeName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"fixed" | "prorated">("fixed");
  const [concept, setConcept] = useState("");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [quote, setQuote] = useState<{ amount: string; proration: Proration | null } | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [key, setKey] = useState(newChargeKey);
  const amount = normalizeAmount(value);

  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!open || !amount) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const result = await quoteCharge(storeId, mode === "fixed" ? { amount } : { monthly_amount: amount });
      if (!alive) return;
      if (result.ok) setQuote(result.data);
      else setQuoteError(result.message);
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, amount, mode, storeId]);

  const ready = concept.trim().length >= 3 && quote !== null && reason.trim().length >= 3;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await createCharge(storeId, {
      concept: concept.trim(),
      ...(mode === "fixed" ? { amount } : { monthly_amount: amount }),
      reason: reason.trim(),
      idempotency_key: key,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`Cargo de ${money(result.data.charge.amount)} para ${storeName}`);
    setOpen(false);
    setConcept("");
    setValue("");
    setReason("");
    setKey(newChargeKey());
    router.refresh();
  }

  return (
    <>
      <Button variant="secondary" className="h-9" onClick={() => setOpen(true)}>
        Agregar cargo
      </Button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Agregar cargo</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <p className="text-sm text-text-muted">{storeName}</p>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold text-text-strong">Cómo se cobra</legend>
              <label className="flex min-h-10 items-center gap-3 text-sm text-text-body">
                <input type="radio" name="charge-mode" checked={mode === "fixed"} onChange={() => setMode("fixed")} className="h-5 w-5 accent-brand-700" />
                Un monto fijo
              </label>
              <label className="flex min-h-10 items-center gap-3 text-sm text-text-body">
                <input type="radio" name="charge-mode" checked={mode === "prorated"} onChange={() => setMode("prorated")} className="h-5 w-5 accent-brand-700" />
                Un monto mensual, por los días que faltan del período
              </label>
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor="charge-concept">Concepto (lo ve el dueño)</Label>
              <Input id="charge-concept" value={concept} onChange={(e) => setConcept(e.target.value)} maxLength={120} placeholder="Ej.: Sucursal Centro, días de enero" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="charge-amount">{mode === "fixed" ? "Monto (Bs)" : "Monto al mes (Bs)"}</Label>
              <Input id="charge-amount" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="text-lg font-bold" />
            </div>
            {quote ? (
              <p className="rounded-control bg-brand-50 p-3 text-sm font-semibold text-brand-800" aria-live="polite">
                Cargo: {money(quote.amount)}
                {quote.proration ? (
                  <span className="block text-xs font-normal">
                    {quote.proration.explanation} (del {quote.proration.period_start} al {quote.proration.period_end}, cuenta el día de hoy)
                  </span>
                ) : null}
              </p>
            ) : quoteError ? (
              <p role="alert" className="text-sm font-semibold text-status-danger">
                {quoteError}
              </p>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="charge-reason">Motivo</Label>
              <Textarea id="charge-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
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
              {saving ? "Guardando…" : quote ? `Crear cargo de ${money(quote.amount)}` : "Crear cargo"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}

/** Anular un ajuste (los meses se anulan anulando su pago). */
export function VoidChargeButton({ chargeId, concept }: { chargeId: string; concept: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (reason.trim().length < 3 || saving) return;
    setSaving(true);
    const result = await voidCharge(chargeId, reason.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Cargo anulado");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className="text-xs font-bold text-status-danger hover:underline" onClick={() => setOpen(true)}>
        Anular
      </button>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="sm">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Anular cargo</DialogTitle>
          <DialogBody className="flex flex-col gap-3">
            <p className="text-sm text-text-body">{concept}</p>
            <Label htmlFor="void-charge-reason">Motivo</Label>
            <Textarea id="void-charge-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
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
            <Button type="submit" variant="danger" className="w-full sm:w-auto" disabled={reason.trim().length < 3 || saving}>
              Anular cargo
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
