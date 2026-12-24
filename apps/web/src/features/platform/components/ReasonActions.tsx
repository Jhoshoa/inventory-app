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
import {
  blockStore,
  dismissRequest,
  endPromotion,
  extendGrace,
  retirePlan,
  sendAccessLink,
  setDueDate,
  unblockStore,
  voidPayment,
  type ActionResult,
} from "../actions";
import { addDaysIso, daysBetween, DUE_DATE_MAX_DAYS, longDate, money, todayBo } from "../format";

/** Igual que la API: los días se suman al plazo actual, o a hoy si ya pasó. */
export function newGraceEnd(graceEndsAt: string | null | undefined, days: number, now = new Date()): string {
  const current = graceEndsAt ? new Date(graceEndsAt) : null;
  const base = current && current > now ? current : now;
  return new Date(base.getTime() + days * 86_400_000).toISOString();
}

/** Toda acción del personal lleva motivo (PLAN §9.2). La ventana es la misma; cambia lo de arriba. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  reasonLabel = "Motivo",
  placeholder,
  confirmLabel,
  danger = false,
  extraReady = true,
  children,
  onSubmit,
  success,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  reasonLabel?: string;
  placeholder?: string;
  confirmLabel: string;
  danger?: boolean;
  extraReady?: boolean;
  children?: React.ReactNode;
  onSubmit: (reason: string) => Promise<ActionResult>;
  success: string;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ready = reason.trim().length >= 3 && extraReady;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const result = await onSubmit(reason.trim());
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(success);
    setReason("");
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} position="sheet" size="sm">
      <form onSubmit={submit} className="contents">
        <DialogTitle close>{title}</DialogTitle>
        <DialogBody className="flex flex-col gap-4">
          {description ? <div className="text-sm text-text-muted">{description}</div> : null}
          {children}
          <div className="space-y-2">
            <Label htmlFor="action-reason">{reasonLabel}</Label>
            <Textarea
              id="action-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder={placeholder}
            />
            <p className="text-xs text-text-muted">Queda en el registro de la plataforma. El dueño no lo ve.</p>
          </div>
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
          <Button type="submit" variant={danger ? "danger" : "primary"} className="w-full sm:w-auto" disabled={!ready || saving}>
            {saving ? "Guardando…" : confirmLabel}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

function useOpen() {
  const [open, setOpen] = useState(false);
  return { open, setOpen };
}

export function VoidPaymentButton({ payment }: { payment: { id: string; reference: string; amount: string } }) {
  const { open, setOpen } = useOpen();
  return (
    <>
      <Button variant="ghost" className="h-9 px-2 text-status-danger hover:text-status-danger" onClick={() => setOpen(true)}>
        Anular
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Anular pago"
        description={
          <>
            {payment.reference} · {money(payment.amount)}. La tienda vuelve a la fecha de cobro que tenía antes. El pago no se
            borra: queda como anulado.
          </>
        }
        placeholder="Ej.: la referencia era de otra tienda"
        confirmLabel="Anular pago"
        danger
        onSubmit={(reason) => voidPayment(payment.id, reason)}
        success={`Pago ${payment.reference} anulado`}
      />
    </>
  );
}

/** Pestaña Personas: el enlace de "Olvidé mi contraseña" llega al correo de la persona. */
export function AccessLinkButton({ storeId, email }: { storeId: string; email: string }) {
  const { open, setOpen } = useOpen();
  return (
    <>
      <Button variant="ghost" className="h-9 px-2 text-sm" onClick={() => setOpen(true)}>
        Enviar enlace de acceso
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Enviar enlace de acceso"
        description={
          <>
            Le llega a <b className="text-text-strong">{email}</b> el mismo enlace de “Olvidé mi contraseña” para que elija una nueva.
            Nadie del equipo ve ni pone su contraseña.
          </>
        }
        placeholder="Ej.: llamó, no puede entrar"
        confirmLabel="Enviar enlace"
        onSubmit={(reason) => sendAccessLink(storeId, email, reason)}
        success={`Enlace enviado a ${email}`}
      />
    </>
  );
}

export function DismissRequestButton({ request }: { request: { id: string; store_name: string } }) {
  const { open, setOpen } = useOpen();
  return (
    <>
      <Button variant="ghost" className="h-11 px-3" onClick={() => setOpen(true)}>
        Descartar
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Descartar solicitud"
        description={`${request.store_name} sale de Por cobrar. Si vuelve a tocar "Pagar ahora", aparece de nuevo.`}
        reasonLabel="Nota"
        placeholder="Ej.: pagará el lunes"
        confirmLabel="Descartar"
        onSubmit={(note) => dismissRequest(request.id, note)}
        success="Solicitud descartada"
      />
    </>
  );
}

/** Corregir vencimiento (Planes v2 §3.1): fecha y estado juntos, como un pago sin monto. */
export function DueDateButton({
  store,
}: {
  store: { id: string; name: string; subscription_status: string; next_billing_date: string | null; trial_expires_at: string | null };
}) {
  const { open, setOpen } = useOpen();
  const trial = store.subscription_status === "trial";
  const currentIso = trial ? store.trial_expires_at : store.next_billing_date;
  const current = currentIso ? todayBo(new Date(currentIso)) : null;
  const today = todayBo();
  const max = addDaysIso(today, DUE_DATE_MAX_DAYS);
  const [day, setDay] = useState(current && current >= today ? current : addDaysIso(today, 30));
  const valid = day >= today && day <= max;
  const diff = current ? daysBetween(current, day) : null;
  const shown = (iso: string) => iso.split("-").reverse().join("/");
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Corregir vencimiento
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={trial ? "Corregir fin de la prueba" : "Corregir vencimiento"}
        description={
          trial ? (
            <>Cambia hasta cuándo dura la prueba de {store.name}.</>
          ) : (
            <>
              {store.name} queda <b className="text-text-strong">al día hasta la fecha elegida</b>, sin registrar un pago. Si
              pagó, usa <b className="text-text-strong">Registrar pago</b>. Se avisa por correo a los admins.
            </>
          )
        }
        placeholder={trial ? "Ej.: le damos una semana más para probar" : "Ej.: error en la fecha del pago de noviembre"}
        confirmLabel="Guardar fecha"
        extraReady={valid && day !== current}
        onSubmit={(reason) => setDueDate(store.id, day, reason)}
        success={`Vence el ${shown(day)}`}
      >
        <div className="space-y-2">
          <Label htmlFor="due-date">{trial ? "Fin de la prueba" : "Al día hasta"}</Label>
          <Input id="due-date" type="date" value={day} min={today} max={max} onChange={(e) => setDay(e.target.value)} />
          <p className="text-xs text-text-muted">
            {valid
              ? `${current ? `De ${shown(current)} a ` : "Hasta "}${shown(day)}${diff ? ` (${diff > 0 ? "+" : ""}${diff} días)` : ""} · vence a las 23:59`
              : `Elige un día entre hoy y ${shown(max)}`}
          </p>
        </div>
      </ReasonDialog>
    </>
  );
}

/** Retirar un plan (Planes v2 §3.3): solo sin tiendas. Deja de poder elegirse; su historia queda. */
export function RetirePlanButton({ plan }: { plan: { code: string; name: string; stores: number } }) {
  const { open, setOpen } = useOpen();
  if (plan.stores > 0 || plan.code === "standard") return null;
  return (
    <>
      <Button variant="secondary" className="h-9" onClick={() => setOpen(true)}>
        Retirar
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Retirar ${plan.name}`}
        description={<>Ya no se podrá elegir para ninguna tienda. Sus precios anteriores quedan en el historial.</>}
        placeholder="Ej.: lo reemplaza el plan Pro"
        confirmLabel="Retirar plan"
        danger
        onSubmit={(reason) => retirePlan(plan.code, reason)}
        success={`${plan.name} retirado`}
      />
    </>
  );
}

/** Terminar una promoción antes de su fecha: desde ahora, precio normal. Lo cobrado no cambia. */
export function EndPromotionButton({ promotion }: { promotion: { id: string; name: string; ends_at: string } }) {
  const { open, setOpen } = useOpen();
  return (
    <>
      <Button variant="secondary" className="h-9" onClick={() => setOpen(true)}>
        Terminar ahora
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Terminar ${promotion.name}`}
        description={
          <>
            Iba hasta el {longDate(promotion.ends_at)}. Desde ahora las tiendas pagan su precio normal; lo ya cobrado no cambia. Se avisa a
            los admins.
          </>
        }
        placeholder="Ej.: se cerró la campaña antes"
        confirmLabel="Terminar promoción"
        danger
        onSubmit={(reason) => endPromotion(promotion.id, reason)}
        success={`${promotion.name} terminada`}
      />
    </>
  );
}

export function ExtendGraceButton({
  store,
  maxDays,
}: {
  store: { id: string; name: string; grace_ends_at?: string | null; subscription_status?: string };
  maxDays: number;
}) {
  const current = store.subscription_status === "past_due" ? store.grace_ends_at : null;
  const { open, setOpen } = useOpen();
  const options = [3, 7, 15, 30].filter((value) => value <= maxDays);
  const [days, setDays] = useState(options[0] ?? 3);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Extender plazo
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Extender plazo"
        description={
          <>
            Se suman al plazo que tiene ahora (o a hoy, si ya venció).{" "}
            <span className="font-semibold text-text-strong">Nuevo plazo: {longDate(newGraceEnd(current, days))}</span>
          </>
        }
        placeholder="Ej.: pagará el viernes, lo confirmó por WhatsApp"
        confirmLabel={`Dar ${days} días más`}
        onSubmit={(reason) => extendGrace(store.id, days, reason)}
        success={`Plazo extendido ${days} días`}
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label="Días">
          {options.map((value) => (
            <Chip key={value} pressed={days === value} onClick={() => setDays(value)}>
              {value} días
            </Chip>
          ))}
        </div>
      </ReasonDialog>
    </>
  );
}

export function BlockStoreButton({ store }: { store: { id: string; name: string } }) {
  const { open, setOpen } = useOpen();
  const [typed, setTyped] = useState("");
  const matches = typed.trim().toLowerCase() === store.name.trim().toLowerCase();
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>
        Bloquear tienda
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setTyped("");
        }}
        title="Bloquear tienda"
        description="Nadie de esa tienda podrá entrar hasta que la desbloquees. No se borra nada."
        placeholder="Ej.: datos falsos, pedido del dueño"
        confirmLabel="Bloquear"
        danger
        extraReady={matches}
        onSubmit={(reason) => blockStore(store.id, reason, typed.trim())}
        success={`${store.name} bloqueada`}
      >
        <div className="space-y-2">
          <Label htmlFor="block-name">
            Escribe <span className="font-bold text-text-strong">{store.name}</span> para confirmar
          </Label>
          <Input id="block-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
      </ReasonDialog>
    </>
  );
}

export function UnblockStoreButton({ store }: { store: { id: string; name: string } }) {
  const { open, setOpen } = useOpen();
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Desbloquear
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Desbloquear tienda"
        description={`${store.name} vuelve a entrar con el estado de cobro que tenía.`}
        placeholder="Ej.: datos verificados"
        confirmLabel="Desbloquear"
        onSubmit={(reason) => unblockStore(store.id, reason)}
        success={`${store.name} desbloqueada`}
      >
        {null}
      </ReasonDialog>
    </>
  );
}
