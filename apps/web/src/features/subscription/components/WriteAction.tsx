"use client";

import { Lock } from "lucide-react";
import { useAccess } from "./AccessProvider";

/**
 * Envuelve un botón o enlace que escribe (crear, editar, borrar, ajustar...).
 * Con acceso completo no cambia nada. En modo consulta el botón se ve con
 * candado y, al tocarlo, abre la hoja que explica por qué y cómo pagar. No se
 * esconde: un botón que desaparece parece un error (PLAN.md §10).
 */
export function WriteAction({
  action,
  children,
  className = "",
}: {
  /** Lo que hace el botón, para el título de la hoja: "Editar", "Ajustar stock". */
  action: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { canWrite, explainLocked } = useAccess();
  if (canWrite) return <>{children}</>;

  return (
    <span
      data-write-locked=""
      title={`${action}: no disponible en modo consulta`}
      className={`relative inline-flex opacity-70 [&_*]:cursor-not-allowed ${className}`}
      onClickCapture={(event) => {
        event.preventDefault();
        event.stopPropagation();
        explainLocked(action);
      }}
    >
      {children}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-status-dangerBorder bg-app-surface text-status-danger shadow-sm"
      >
        <Lock className="h-3 w-3" />
      </span>
      <span className="sr-only">(no disponible en modo consulta)</span>
    </span>
  );
}
