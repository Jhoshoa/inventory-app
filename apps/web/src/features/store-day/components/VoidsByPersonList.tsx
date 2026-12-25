"use client";

import { useStoreFormat } from "@/lib/format/StoreFormatProvider";
import type { VoidsByPerson } from "../types";

/**
 * Quién anuló cuánto en la jornada (control del dueño): "Ana · 2 ventas · Bs 40,00". Se
 * muestra en Caja antes de cerrar y en el detalle del cierre. Nada si no hubo anuladas.
 */
export function VoidsByPersonList({ people }: { people?: VoidsByPerson[] }) {
  const { formatCurrency } = useStoreFormat();
  if (!people || people.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[13px] font-semibold text-text-strong">Anuladas por persona</p>
      <ul aria-label="Anuladas por persona" className="flex flex-col gap-1">
        {people.map((person) => (
          <li key={person.user_id ?? "sin-nombre"} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-text-body">
              {person.name ?? "Sin nombre"} · {person.count} {person.count === 1 ? "venta" : "ventas"}
            </span>
            <span className="font-semibold tabular-nums text-text-strong">{formatCurrency(person.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
