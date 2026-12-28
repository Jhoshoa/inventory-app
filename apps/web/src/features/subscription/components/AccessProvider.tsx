"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import {
  accessFromMe,
  BILLING_PATH,
  canWrite,
  DELETION_PATH,
  isDeletionRequested,
  FULL_ACCESS,
  type AccessLevel,
  type AccessState,
  type MeAccessPayload,
} from "../access";

/** Cada cuánto se vuelve a leer el estado con la app abierta y visible. */
export const ACCESS_RECHECK_MS = 60_000;
export const REACTIVATED_TOAST = "Tu tienda está activa de nuevo";
export const READ_ONLY_TOAST = "Tu tienda pasó a modo consulta";
/** Evento para pedir una relectura inmediata (p. ej. tras un 402). */
export const ACCESS_CHANGED_EVENT = "subscription:recheck";

interface AccessContextValue extends AccessState {
  canWrite: boolean;
  /** Abre la hoja que explica por qué `action` no está disponible. */
  explainLocked: (action?: string) => void;
}

const AccessContext = createContext<AccessContextValue | null>(null);

/** Fuera del panel (tests, páginas sueltas) todo se comporta como acceso completo. */
export function useAccess(): AccessContextValue {
  return (
    useContext(AccessContext) ?? {
      ...FULL_ACCESS,
      canWrite: true,
      explainLocked: () => {},
    }
  );
}

/** Pide releer el estado ya (lo usa quien recibe un 402 de la API). */
export function requestAccessRecheck() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));
}

function storageKey(userId: string) {
  return `tiendastock:access-level:${userId}`;
}

function readStoredLevel(userId: string): AccessLevel | null {
  try {
    const value = window.localStorage.getItem(storageKey(userId));
    return value === "full" || value === "read_only" || value === "archived" ? value : null;
  } catch {
    return null;
  }
}

function storeLevel(userId: string, level: AccessLevel) {
  try {
    window.localStorage.setItem(storageKey(userId), level);
  } catch {
    // Sin almacenamiento (modo privado): el aviso puede repetirse, nada más.
  }
}

export function AccessProvider({
  initial,
  userId,
  children,
}: {
  initial: AccessState;
  userId: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [access, setAccess] = useState<AccessState>(initial);
  const [lockedAction, setLockedAction] = useState<string | null>(null);
  const levelRef = useRef(initial.level);
  const reasonRef = useRef(initial.reason);

  // El servidor vuelve a renderizar el marco (navegación, router.refresh): manda él.
  useEffect(() => {
    setAccess(initial);
  }, [initial]);

  // Avisos al cambiar de estado. Se recuerda el último nivel visto por persona y
  // equipo: "activa de nuevo" sale una sola vez, al abrir la app después del pago.
  useEffect(() => {
    const previous = readStoredLevel(userId);
    if (previous && previous !== access.level) {
      if (access.level === "full") {
        toast.success(REACTIVATED_TOAST, { duration: 6000 });
      } else if (previous === "full" && access.reason !== "deletion_requested") {
        // Con un pedido de borrado (B2) no: lo acaba de pedir y la franja ya lo explica.
        toast.warning(READ_ONLY_TOAST, { id: READ_ONLY_TOAST });
      }
    }
    storeLevel(userId, access.level);
    levelRef.current = access.level;
  }, [access.level, access.reason, userId]);

  useEffect(() => {
    reasonRef.current = access.reason;
  }, [access.reason]);

  const recheck = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    let payload: MeAccessPayload | null = null;
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store" });
      if (!response.ok) return;
      payload = (await response.json()) as MeAccessPayload;
    } catch {
      return;
    }
    const next = accessFromMe(payload);
    if (next.level !== levelRef.current || next.reason !== reasonRef.current) {
      setAccess(next);
      // Las páginas del servidor vuelven a leer datos y candados con el estado nuevo.
      router.refresh();
    }
  }, [router]);

  useEffect(() => {
    const onFocus = () => void recheck();
    window.addEventListener("focus", onFocus);
    window.addEventListener(ACCESS_CHANGED_EVENT, onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const interval = window.setInterval(onFocus, ACCESS_RECHECK_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(ACCESS_CHANGED_EVENT, onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(interval);
    };
  }, [recheck]);

  const value = useMemo<AccessContextValue>(
    () => ({
      ...access,
      canWrite: canWrite(access.level),
      explainLocked: (action?: string) => setLockedAction(action ?? ""),
    }),
    [access],
  );

  return (
    <AccessContext.Provider value={value}>
      {children}
      <LockedActionDialog
        action={lockedAction}
        access={access}
        onClose={() => setLockedAction(null)}
      />
    </AccessContext.Provider>
  );
}

function LockedActionDialog({
  action,
  access,
  onClose,
}: {
  action: string | null;
  access: AccessState;
  onClose: () => void;
}) {
  const open = action !== null;
  const title = action ? `${action} no está disponible` : "No disponible en modo consulta";
  const archived = access.level === "archived";
  if (isDeletionRequested(access)) {
    return (
      <Dialog open={open} onOpenChange={(next) => !next && onClose()} position="sheet" size="sm">
        <DialogTitle close>
          <span className="inline-flex items-center gap-2">
            <Lock className="h-4 w-4 text-status-danger" aria-hidden="true" />
            {action ? `${action} no está disponible` : "No disponible en solo lectura"}
          </span>
        </DialogTitle>
        <DialogBody>
          <p className="text-sm text-text-body">
            {access.canPay
              ? "Pediste borrar tu cuenta, así que la tienda está en solo lectura. Si cancelas el pedido, vuelves a vender y editar al instante."
              : "La dueña o el dueño pidió borrar esta tienda, así que está en solo lectura."}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose} data-autofocus>
            Entendido
          </Button>
          {access.canPay ? (
            <Button asChild variant="danger">
              <Link href={DELETION_PATH} onClick={onClose}>
                Cancelar el borrado
              </Link>
            </Button>
          ) : null}
        </DialogFooter>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} position="sheet" size="sm">
      <DialogTitle close>
        <span className="inline-flex items-center gap-2">
          <Lock className="h-4 w-4 text-status-danger" aria-hidden="true" />
          {title}
        </span>
      </DialogTitle>
      <DialogBody>
        <p className="text-sm text-text-body">
          {archived
            ? "Tu tienda está archivada porque el plan no se renovó. Tus datos siguen guardados."
            : "Tu tienda está en modo consulta porque el plan no se renovó. Puedes seguir viendo todo."}{" "}
          {access.canPay
            ? "Para volver a vender y editar, renueva tu plan."
            : "Pídele al dueño que renueve el plan; cuando lo haga, podrás seguir sin hacer nada."}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} data-autofocus>
          Entendido
        </Button>
        {access.canPay ? (
          <Button asChild variant="danger">
            <Link href={BILLING_PATH} onClick={onClose}>
              Pagar ahora
            </Link>
          </Button>
        ) : null}
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Para menús, filas de hojas y botones flotantes, donde envolver con
 * <WriteAction> rompería el diseño: devuelve un manejador que, en modo
 * consulta, cancela la acción y abre la hoja explicativa.
 */
export function useWriteGuard() {
  const { canWrite: writable, explainLocked } = useAccess();
  return {
    locked: !writable,
    guard:
      <E extends { preventDefault: () => void }>(action: string, run?: (event?: E) => void) =>
      (event?: E) => {
        if (!writable) {
          event?.preventDefault();
          explainLocked(action);
          return;
        }
        run?.(event);
      },
  };
}
