"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { amountMismatch, normalizeAmount, previewPayment, recordPayment, type RecordPaymentInput } from "../actions";
import { longDate, money, monthsLabel } from "../format";
import type { PaymentPreview } from "../types";

const MONTHS = [1, 3, 6, 12];
const METHODS: { key: RecordPaymentInput["method"]; label: string }[] = [
  { key: "qr", label: "QR" },
  { key: "transfer", label: "Transferencia" },
  { key: "cash", label: "Efectivo" },
];

function todayInBolivia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/La_Paz" }).format(new Date());
}

function suggested(monthly: string | null, months: number): string {
  return monthly ? (Number(monthly) * months).toFixed(2) : "";
}

export interface PayableStore {
  id: string;
  name: string;
  monthly_amount: string | null;
}

/**
 * Registrar pago (PLAN §6.5, mockup P5): hoja en el celular, ventana en PC. Monto ya
 * llenado, y antes de confirmar "Queda al día hasta ... · se aplicarán N ventas en espera".
 */
export function RecordPaymentDialog({
  store,
  open,
  onOpenChange,
}: {
  store: PayableStore;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [reference, setReference] = useState("");
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState(suggested(store.monthly_amount, 1));
  const [amountTouched, setAmountTouched] = useState(false);
  const [method, setMethod] = useState<RecordPaymentInput["method"]>("qr");
  const [paidOn, setPaidOn] = useState(todayInBolivia());
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<PaymentPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    previewPayment(store.id, months).then((result) => {
      if (!alive) return;
      if (result.ok) {
        setPreview(result.data);
        // El monto de la API va mes por mes (promociones con fin): se usa si no lo tocaron.
        if (!amountTouched && result.data.suggested_amount) setAmount(result.data.suggested_amount);
      }
      else {
        setPreview(null);
        if (result.status === 409) setError(result.message);
      }
    });
    return () => {
      alive = false;
    };
    // amountTouched solo decide si se pisa el monto; no debe volver a pedir la vista previa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, months, store.id]);

  function pickMonths(value: number) {
    setMonths(value);
    if (!amountTouched) setAmount(suggested(store.monthly_amount, value));
  }

  const normalized = normalizeAmount(amount);
  // Mientras llega la vista previa de estos meses, no se compara contra un monto viejo.
  const expected = preview?.suggested_amount ?? null;
  const mismatch = amountMismatch(normalized, store.monthly_amount, months, expected);
  const breakdown = preview?.breakdown ?? null;
  const ready = reference.trim().length >= 3 && normalized !== "" && Number(normalized) > 0 && (!mismatch || note.trim().length >= 3);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await recordPayment(store.id, {
      reference: reference.trim(),
      amount: normalized,
      months,
      method,
      // Hoy: la API pone la hora del registro. Otro día: mediodía de Bolivia de esa fecha.
      paid_on: paidOn === todayInBolivia() ? undefined : paidOn,
      internal_note: note.trim() || null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`Pago registrado · ${store.name} al día hasta ${longDate(preview?.next_billing_date)}`);
    onOpenChange(false);
    setReference("");
    setNote("");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} position="sheet" size="md">
      <form onSubmit={submit} className="contents">
        <DialogTitle close>Registrar pago</DialogTitle>
        <DialogBody className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">{store.name}</p>

          <div className="space-y-2">
            <Label htmlFor="pay-reference">Referencia del banco</Label>
            <Input
              id="pay-reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Pégala desde la app del banco"
              autoComplete="off"
              maxLength={120}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <p className="text-sm font-semibold text-text-strong">Meses</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Meses">
              {MONTHS.map((value) => (
                <Chip key={value} pressed={months === value} onClick={() => pickMonths(value)}>
                  {monthsLabel(value)}
                </Chip>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="pay-amount">Monto (Bs)</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setAmountTouched(true);
                }}
                className="text-lg font-bold"
              />
              {breakdown && expected ? (
                <p className="text-xs text-text-muted">
                  Esperado: {money(expected)} ({breakdown.promo_months} × {money(breakdown.promo_price)} de {breakdown.promotion_name}
                  {breakdown.regular_months ? ` + ${breakdown.regular_months} × ${money(breakdown.regular_price)}` : ""})
                </p>
              ) : store.monthly_amount ? (
                <p className="text-xs text-text-muted">
                  Esperado: {money(expected ?? suggested(store.monthly_amount, months))} ({money(store.monthly_amount)} ×{" "}
                  {monthsLabel(months)})
                </p>
              ) : (
                <p className="text-xs text-text-muted">Sin pagos anteriores: escribe el monto acordado.</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-date">Fecha del pago</Label>
              <Input id="pay-date" type="date" value={paidOn} max={todayInBolivia()} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-semibold text-text-strong">Método</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Método">
              {METHODS.map((item) => (
                <Chip key={item.key} pressed={method === item.key} onClick={() => setMethod(item.key)}>
                  {item.label}
                </Chip>
              ))}
            </div>
          </div>

          {mismatch ? (
            <div className="flex flex-col gap-2 rounded-control border border-status-warningBorder bg-status-warningBg p-3">
              <p className="flex items-start gap-2 text-sm font-semibold text-status-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                El monto no es el esperado. Puede ser un descuento: escribe por qué.
              </p>
              <Label htmlFor="pay-note" className="sr-only">
                Nota interna
              </Label>
              <Textarea
                id="pay-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="Ej.: descuento por pagar 6 meses"
              />
            </div>
          ) : null}

          {preview && preview.balance && Number(preview.balance) !== 0 ? (
            <p className="rounded-control bg-status-warningBg p-3 text-sm text-status-warning">
              {Number(preview.balance) < 0
                ? `El sugerido suma ${money(String(-Number(preview.balance)))} que debe (cargos pendientes).`
                : `El sugerido descuenta ${money(preview.balance)} de saldo a favor.`}
              {preview.months_amount ? ` Los meses solos: ${money(preview.months_amount)}.` : ""}
            </p>
          ) : null}

          {preview ? (
            <p className="rounded-control bg-brand-50 p-3 text-sm font-semibold text-brand-800" aria-live="polite">
              Queda al día hasta el {longDate(preview.next_billing_date)}
              {preview.held_sales
                ? ` · se aplicarán ${preview.held_sales} ${preview.held_sales === 1 ? "venta" : "ventas"} en espera`
                : ""}
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="text-sm font-semibold text-status-danger">
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter className="flex-col-reverse sm:flex-row">
          <Button variant="secondary" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="submit" className="w-full sm:w-auto" disabled={!ready || saving}>
            {saving ? "Registrando…" : `Registrar ${normalized ? money(normalized) : "pago"}`}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
