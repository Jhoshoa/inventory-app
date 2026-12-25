import Link from "next/link";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { Pagination } from "@/components/ui/Pagination";
import { transferLastStep, transferSize, transferTag } from "../format";
import type { TransferBox, TransferList as TransferPage, TransferSummary } from "../types";

const BASE = "/dashboard/products/transferencias";

const TABS: { box: TransferBox; label: (summary: TransferSummary | null) => string }[] = [
  { box: "incoming", label: (s) => (s?.incoming ? `Por recibir · ${s.incoming}` : "Por recibir") },
  { box: "outgoing", label: (s) => (s?.outgoing ? `Enviadas · ${s.outgoing}` : "Enviadas") },
  { box: "all", label: () => "Todas" },
];

const EMPTY: Record<TransferBox, string> = {
  incoming: "No hay nada en camino a esta sucursal.",
  outgoing: "Esta sucursal no tiene nada en camino a otra.",
  all: "Todavía no hay transferencias en esta sucursal.",
};

/**
 * Transferencias de la sucursal en la que se está (tablero M6-A): "Por recibir" (lo que
 * viene), "Enviadas" (borradores y lo que va en camino) y "Todas".
 */
export function TransferList({
  box,
  page,
  summary,
  branchId,
  branchName,
  timeZone,
}: {
  box: TransferBox;
  page: { ok: true; data: TransferPage } | { ok: false; message: string };
  summary: TransferSummary | null;
  branchId: string | null;
  branchName: string | null;
  /** Zona del negocio (componente de servidor: se pasa desde la página). */
  timeZone?: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/dashboard/products" className="text-[13px] font-semibold text-text-muted hover:text-text-strong">
            ‹ Productos
          </Link>
          <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">Transferencias</h1>
          <p className="text-sm text-text-muted">
            {branchName ? `De y hacia ${branchName}. ` : ""}Mueve stock entre sucursales con sus lotes.
          </p>
        </div>
        {summary?.can_send ? (
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <Button variant="secondary" asChild>
              <Link href={`${BASE}/cargar`}>Cargar por CSV</Link>
            </Button>
            <Button asChild>
              <Link href={`${BASE}/nueva`}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nueva
              </Link>
            </Button>
          </div>
        ) : null}
      </header>

      <nav aria-label="Transferencias" className="flex gap-1 overflow-x-auto border-b border-app-border">
        {TABS.map((tab) => {
          const active = tab.box === box;
          return (
            <Link
              key={tab.box}
              href={tab.box === "incoming" ? BASE : `${BASE}?ver=${tab.box === "outgoing" ? "enviadas" : "todas"}`}
              aria-current={active ? "page" : undefined}
              className={`-mb-px inline-flex h-10 items-center whitespace-nowrap border-b-2 px-3.5 text-sm ${
                active ? "border-brand-700 font-bold text-text-strong" : "border-transparent font-semibold text-text-muted hover:text-text-strong"
              }`}
            >
              {tab.label(summary)}
            </Link>
          );
        })}
      </nav>

      {!page.ok ? (
        <DataFetchError resource="las transferencias" error={page.message} />
      ) : page.data.items.length === 0 ? (
        <p className="rounded-card border border-app-border bg-app-surface p-6 text-center text-sm text-text-muted">{EMPTY[box]}</p>
      ) : (
        <>
          <ul className="divide-y divide-app-border rounded-card border border-app-border bg-app-surface">
            {page.data.items.map((transfer) => {
              const tag = transferTag(transfer, branchId);
              return (
                <li key={transfer.id}>
                  <Link href={`${BASE}/${transfer.id}`} className="flex items-center justify-between gap-3 p-4 hover:bg-app-surface-muted">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-text-strong">
                        {transfer.code} · {transfer.from_branch_name} → {transfer.to_branch_name}
                      </p>
                      <p className="text-[13px] text-text-muted">
                        {transferSize(transfer)} · {transferLastStep(transfer, new Date(), timeZone)}
                      </p>
                    </div>
                    <Badge variant={tag.variant}>{tag.label}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Pagination
            basePath={BASE}
            searchParams={new URLSearchParams(box === "incoming" ? {} : { ver: box === "outgoing" ? "enviadas" : "todas" })}
            total={page.data.total}
            limit={page.data.limit}
            offset={page.data.offset}
          />
        </>
      )}
    </div>
  );
}
