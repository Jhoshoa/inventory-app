"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { BILLING_PATH, DELETION_PATH, formatSinceDate, isDeletionRequested } from "../access";
import { useAccess } from "./AccessProvider";

/**
 * Pantallas que solo sirven para escribir (Vender): con la tienda en consulta
 * se reemplazan por esta explicación en lugar de llenarse de candados.
 */
export function RequireWriteAccess({
  verb,
  children,
}: {
  /** "vender", "importar productos"... */
  verb: string;
  children: React.ReactNode;
}) {
  const { canWrite } = useAccess();
  if (canWrite) return <>{children}</>;
  return <ReadOnlyScreen verb={verb} />;
}

export function ReadOnlyScreen({ verb }: { verb: string }) {
  const access = useAccess();
  const { canPay, level, readOnlySince } = access;
  if (isDeletionRequested(access)) return <DeletionScreen verb={verb} canCancel={canPay} />;
  const since = formatSinceDate(readOnlySince);
  const state = level === "archived" ? "archivada" : "en modo consulta";

  return (
    <section
      aria-labelledby="read-only-title"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-card border border-app-border bg-app-surface px-6 py-10 text-center shadow-sm"
    >
      <span
        aria-hidden="true"
        className="grid h-14 w-14 place-items-center rounded-full bg-status-dangerBg text-2xl font-bold text-status-danger"
      >
        !
      </span>
      {canPay ? (
        <>
          <h1 id="read-only-title" className="text-lg font-bold text-text-strong">
            Para {verb}, renueva tu plan
          </h1>
          <p className="text-sm text-text-body">
            Tu tienda está {state}
            {since ? ` desde el ${since}` : ""}. Puedes ver tus productos y ventas, pero no registrar cambios
            nuevos.
          </p>
          <div className="mt-2 flex w-full flex-col gap-2">
            <Button asChild variant="danger">
              <Link href={BILLING_PATH}>Pagar ahora</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/dashboard/products">Ver productos</Link>
            </Button>
          </div>
          <p className="text-xs text-text-muted">Al confirmar el pago se reactiva al instante.</p>
        </>
      ) : (
        <>
          <h1 id="read-only-title" className="text-lg font-bold text-text-strong">
            Por ahora no se puede {verb}
          </h1>
          <p className="text-sm text-text-body">
            El plan de la tienda no está al día. Avísale al dueño; cuando lo renueve, podrás {verb} de nuevo sin
            hacer nada.
          </p>
          <Button asChild variant="secondary" className="mt-2 w-full">
            <Link href="/dashboard/products">Ver productos y precios</Link>
          </Button>
        </>
      )}
    </section>
  );
}

/** Fase B2: en vez de "renueva tu plan", el pedido de borrado y cómo cancelarlo. */
function DeletionScreen({ verb, canCancel }: { verb: string; canCancel: boolean }) {
  return (
    <section
      aria-labelledby="read-only-title"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-card border border-app-border bg-app-surface px-6 py-10 text-center shadow-sm"
    >
      <span
        aria-hidden="true"
        className="grid h-14 w-14 place-items-center rounded-full bg-status-dangerBg text-2xl font-bold text-status-danger"
      >
        !
      </span>
      <h1 id="read-only-title" className="text-lg font-bold text-text-strong">
        Por ahora no se puede {verb}
      </h1>
      <p className="text-sm text-text-body">
        {canCancel
          ? "Pediste borrar tu cuenta, así que la tienda está en solo lectura. Si cambiaste de opinión, cancela el pedido y vuelve a usarla al instante."
          : "La dueña o el dueño pidió borrar esta tienda, así que está en solo lectura. Puedes ver productos y ventas."}
      </p>
      <div className="mt-2 flex w-full flex-col gap-2">
        {canCancel ? (
          <Button asChild variant="danger">
            <Link href={DELETION_PATH}>Cancelar el borrado</Link>
          </Button>
        ) : null}
        <Button asChild variant="secondary">
          <Link href="/dashboard/products">Ver productos</Link>
        </Button>
      </div>
    </section>
  );
}
