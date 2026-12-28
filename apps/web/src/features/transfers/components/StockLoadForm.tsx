"use client";

import { useStoreFormat } from "@/lib/format/StoreFormatProvider";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { loadBranchStockAction, type StockLoadCheck } from "../actions";
import { MAX_LOAD_FILE_BYTES as MAX_FILE_BYTES } from "@inventory/core/transfers/stockLoad";
import { parseStockCsv, type ParsedRow } from "../stock-load";

/** `File.text()` no está en navegadores viejos: FileReader sirve en todos. */
function readText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

/**
 * Cargar el stock de la sucursal en la que se está desde una planilla (Fase 4c). Se elige
 * el archivo, se revisa fila por fila y, si nada tiene error, se suma todo de una vez. Con
 * un error no se carga nada: se corrige el archivo y se vuelve a elegir.
 *
 * Una sola vez: la carga va con la clave de la revisión, así "Reintentar" después de un
 * corte no suma dos veces. Si el mismo archivo ya se cargó hace poco, se avisa y hay que
 * confirmar ("Sí, sumar otra vez").
 */
export function StockLoadForm({ branchName }: { branchName: string }) {
  const { formatDateTimeShort } = useStoreFormat();
  const router = useRouter();
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedRow[] | null>(null);
  const [checked, setChecked] = useState<StockLoadCheck | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<"check" | "apply" | null>(null);
  // Lo que quedó cargado: en esta petición, o antes (un reintento de algo que ya entró).
  const [done, setDone] = useState<{ units: number; before: boolean } | null>(null);
  const [failed, setFailed] = useState(false);

  async function check(rows: ParsedRow[]) {
    setPending("check");
    try {
      const result = await loadBranchStockAction(rows, false);
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setChecked(result);
    } catch {
      setMessage("No se pudo revisar. Revisa tu conexión.");
    } finally {
      setPending(null);
    }
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setChecked(null);
    setParsed(null);
    setMessage(null);
    setDone(null);
    setFailed(false);
    setDone(null);
    if (!file) return;
    setFileName(file.name);
    if (file.size > MAX_FILE_BYTES) {
      setMessage("El archivo es muy grande (máximo 1 MB).");
      return;
    }
    let text: string;
    try {
      text = await readText(file);
    } catch {
      setMessage("No se pudo leer el archivo.");
      return;
    }
    const result = parseStockCsv(text);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    setParsed(result.rows);
    await check(result.rows);
  }

  async function apply() {
    if (!parsed || !checked || checked.errors > 0) return;
    setPending("apply");
    setMessage(null);
    try {
      const result = await loadBranchStockAction(parsed, true, {
        loadKey: checked.load_key,
        // El aviso estaba a la vista y el botón decía "Sí, sumar otra vez".
        confirmRepeat: checked.repeat !== null,
      });
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setFailed(false);
      setChecked(result);
      if (result.already_applied) {
        setDone({ units: result.units, before: true });
        toast.success(`Ya estaba cargado: ${result.units} u. en ${branchName}`);
        router.refresh();
        return;
      }
      if (!result.applied) {
        // Se cargó el mismo archivo mientras tanto (aviso nuevo), o algo cambió (filas en rojo).
        setMessage(
          result.repeat && result.errors === 0
            ? "Este archivo se acaba de cargar. Mira el aviso antes de sumar otra vez."
            : "Algo cambió desde que se revisó. No se cargó nada: mira las filas en rojo.",
        );
        return;
      }
      setDone({ units: result.units, before: false });
      toast.success(`Se sumaron ${result.units} u. a ${branchName}`);
      router.refresh();
    } catch {
      setFailed(true);
      setMessage("No se pudo confirmar la carga. Revisa tu conexión y toca «Reintentar»: si ya había entrado, no se suma dos veces.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-card border border-app-border bg-app-surface p-4 text-sm">
        <p className="text-text-body">
          Una planilla con dos columnas, <strong>codigo</strong> (SKU o código de barras) y <strong>cantidad</strong>. Se{" "}
          <strong>suma</strong> a lo que hay en <strong>{branchName}</strong>. No crea productos: si un código no existe, esa
          fila sale en rojo y no se carga nada hasta corregirla.
        </p>
        <pre className="w-fit rounded-control bg-app-surface-muted px-3 py-2 text-[13px] text-text-body">
          {"codigo,cantidad\nARR-1,24\n7771234567890,12"}
        </pre>
        <p className="text-[13px] text-text-muted">
          Si viene de otra sucursal, mejor usa una transferencia: así se descuenta de allá y los lotes viajan con su fecha.
        </p>
        <label className="inline-flex w-fit cursor-pointer items-center gap-2">
          <span className="inline-flex h-control items-center rounded-control border border-app-borderStrong bg-app-surface px-4 font-semibold text-text-strong shadow-sm hover:bg-app-surface-muted">
            {fileName ? "Elegir otro archivo" : "Elegir archivo CSV"}
          </span>
          <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label="Archivo CSV" onChange={(event) => void pick(event)} />
          {fileName ? <span className="text-[13px] text-text-muted">{fileName}</span> : null}
        </label>
      </section>

      {message ? (
        <p role="alert" className="rounded-control border border-status-dangerBorder bg-status-dangerBg p-3 text-sm text-status-danger">
          {message}
        </p>
      ) : null}
      {pending === "check" ? <p className="text-sm text-text-muted">Revisando…</p> : null}

      {checked ? (
        <section aria-labelledby="load-rows" className="rounded-card border border-app-border bg-app-surface p-4">
          <h2 id="load-rows" className="mb-2 text-[15px] font-bold text-text-strong">
            {checked.errors > 0
              ? `${checked.errors} ${checked.errors === 1 ? "fila tiene" : "filas tienen"} error · no se carga nada`
              : done !== null
                ? done.before
                  ? `Ya estaba cargado: ${done.units} u. (no se sumó otra vez)`
                  : `Listo: se sumaron ${done.units} u.`
                : `${checked.rows.length} ${checked.rows.length === 1 ? "producto" : "productos"} · ${checked.units} u.`}
          </h2>
          <ul className="divide-y divide-app-border text-sm">
            {checked.rows.map((row) => (
              <li key={row.line} className={`flex items-start justify-between gap-3 py-2 ${row.error ? "text-status-danger" : ""}`}>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-text-strong">
                    <span className="font-normal text-text-muted">Fila {row.line} · </span>
                    {row.product_name ?? row.code ?? "—"}
                  </p>
                  {row.error ? (
                    <p className="text-[13px] font-semibold text-status-danger">
                      {row.code ? `${row.code}: ` : ""}
                      {row.error}
                    </p>
                  ) : (
                    <p className="text-[13px] text-text-muted">{row.code}</p>
                  )}
                </div>
                {!row.error && row.quantity !== null ? (
                  <span className="shrink-0 text-right tabular-nums">
                    <strong className="text-text-strong">+{row.quantity}</strong>
                    {row.current !== null ? (
                      <span className="block text-[13px] text-text-muted">
                        {done?.before
                          ? `ahora ${row.current}`
                          : done !== null
                            ? `ahora ${row.current + row.quantity}`
                            : `${row.current} → ${row.current + row.quantity}`}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {checked && checked.errors === 0 && done === null && checked.repeat ? (
        <p role="status" className="rounded-control border border-status-warningBorder bg-status-warningBg p-3 text-sm text-text-body">
          <strong className="text-text-strong">Este archivo ya se cargó</strong> en {branchName} el{" "}
          {formatDateTimeShort(checked.repeat.loaded_at)} ({checked.repeat.units} u.). Si es otra mercadería que llegó igual,
          súmalo otra vez; si no, no hace falta.
        </p>
      ) : null}

      {checked && checked.errors === 0 && done === null ? (
        <div className="flex justify-end">
          <Button disabled={pending !== null} onClick={() => void apply()}>
            {pending === "apply"
              ? "Cargando…"
              : failed
                ? "Reintentar"
                : checked.repeat
                  ? `Sí, sumar otra vez ${checked.units} u.`
                  : `Sumar ${checked.units} u. a ${branchName}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
