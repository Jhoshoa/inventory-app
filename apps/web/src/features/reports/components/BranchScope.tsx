"use client";

import Link from "next/link";
import { useStoreFormat } from "@/lib/format/StoreFormatProvider";
import { buildReportQueryString } from "../schemas";
import type { ReportSearchParams, SalesByBranch } from "../types";

/**
 * "Centro | Todas las sucursales" (Fase 3d, plan §6.8): solo el dueño con Reportes
 * consolidados y 2 o más sucursales. Cambia la dirección (`?sucursal=todas`), así el rango
 * y la vista se pueden compartir y volver con Atrás.
 */
export function BranchScopeSwitch({
  path,
  params,
  branchName,
}: {
  path: string;
  params: ReportSearchParams;
  branchName: string;
}) {
  const options = [
    { label: branchName, all: false },
    { label: "Todas las sucursales", all: true },
  ];
  return (
    <nav aria-label="Qué sucursales ver" className="flex">
      <ul className="inline-flex rounded-control border border-app-borderStrong bg-app-surface p-0.5">
        {options.map((option) => {
          const current = Boolean(params.all) === option.all;
          return (
            <li key={option.label}>
              <Link
                href={`${path}?${buildReportQueryString({ ...params, all: option.all })}`}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-9 items-center rounded-[10px] px-3 text-[13px] font-semibold ${
                  current ? "bg-brand-700 text-white" : "text-text-muted hover:text-text-strong"
                }`}
              >
                {option.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Cuánto vendió cada sucursal en el rango (reporte de todas juntas). */
export function SalesByBranchCard({ branches, total }: { branches: SalesByBranch[]; total: number }) {
  const { formatCurrency } = useStoreFormat();
  return (
    <section aria-labelledby="report-branches" className="rounded-card border border-app-border bg-app-surface p-4">
      <h2 id="report-branches" className="mb-3 text-[15px] font-bold text-text-strong">
        Por sucursal
      </h2>
      <ul className="flex flex-col gap-3">
        {branches.map((branch) => {
          const amount = Number(branch.total_sales);
          const share = total > 0 ? Math.round((amount / total) * 100) : 0;
          return (
            <li key={branch.branch_id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-semibold text-text-strong">
                  {branch.name}{" "}
                  <span className="font-normal text-text-muted">
                    · {branch.sales_count === 1 ? "1 venta" : `${branch.sales_count} ventas`}
                  </span>
                </span>
                <strong className="tabular-nums text-text-strong">{formatCurrency(amount)}</strong>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-app-surface-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-brand-700" style={{ width: `${share}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
