"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QuantityStepper } from "@/components/ui/QuantityStepper";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { PRODUCT_SEARCH_DEBOUNCE_MS } from "@/lib/constants/ui";
import { createTransferAction, sendTransferAction, updateTransferAction } from "../actions";
import type { Transfer, TransferDestination } from "../types";

const MIN_QUERY_LENGTH = 3;
export const MAX_LINES = 300;
const MAX_QUANTITY = 100_000;
const NOTE_MAX = 200;

interface ProductOption {
  id: string;
  name: string;
  stock: number;
  unit: string | null;
}

export interface FormLine {
  productId: string;
  name: string;
  unit: string | null;
  /** Lo que hay en la sucursal que envía; null si no se sabe (borrador guardado antes). */
  stock: number | null;
  quantity: number;
}

/** Los productos que piden más de lo que hay en la sucursal que envía. */
export function shortLines(lines: FormLine[]) {
  return lines.filter((line) => line.stock !== null && line.quantity > line.stock);
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
}

/**
 * Nueva transferencia o editar un borrador (tablero M6-B). Sale de la sucursal en la que
 * se está; se busca el producto (nombre o código), se pone cuánto y se guarda como
 * borrador o se envía. Con más de lo que hay, la fila se pone en rojo y no se envía (la
 * API se niega igual: si algo no alcanza, no sale nada).
 */
export function TransferForm({
  originName,
  destinations,
  transfer = null,
}: {
  originName: string;
  destinations: TransferDestination[];
  /** Borrador a editar (el destino ya no cambia). */
  transfer?: Transfer | null;
}) {
  const router = useRouter();
  const [toBranchId, setToBranchId] = useState(transfer?.to_branch_id ?? (destinations.length === 1 ? destinations[0].id : ""));
  const [lines, setLines] = useState<FormLine[]>(
    () =>
      transfer?.items?.map((item) => ({
        productId: item.product_id,
        name: item.product_name,
        unit: item.unit,
        stock: null,
        quantity: item.quantity,
      })) ?? [],
  );
  const [note, setNote] = useState(transfer?.note ?? "");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductOption[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [pending, setPending] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Una por pantalla: dos toques en "Guardar" crean un solo borrador.
  const [clientKey] = useState(newKey);
  const [savedId, setSavedId] = useState<string | null>(transfer?.id ?? null);

  const trimmed = query.trim();
  const short = useMemo(() => shortLines(lines), [lines]);
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);

  useEffect(() => {
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setResults([]);
      setSearchError(null);
      return;
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const response = await fetch(`/api/products/pos?q=${encodeURIComponent(trimmed)}&limit=8&offset=0`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("No se pudo buscar productos");
        const data = (await response.json()) as { items: ProductOption[] };
        setResults(data.items);
        setSearchError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setSearchError(err instanceof Error ? err.message : "No se pudo buscar productos");
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, PRODUCT_SEARCH_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [trimmed]);

  function add(product: ProductOption) {
    setLines((current) => {
      const existing = current.find((line) => line.productId === product.id);
      if (existing) {
        return current.map((line) =>
          line.productId === product.id ? { ...line, stock: product.stock, quantity: Math.min(MAX_QUANTITY, line.quantity + 1) } : line,
        );
      }
      if (current.length >= MAX_LINES) return current;
      return [...current, { productId: product.id, name: product.name, unit: product.unit, stock: product.stock, quantity: 1 }];
    });
    setQuery("");
    setResults([]);
  }

  function setQuantity(productId: string, quantity: number) {
    setLines((current) =>
      current.map((line) => (line.productId === productId ? { ...line, quantity: Math.max(1, Math.min(MAX_QUANTITY, quantity)) } : line)),
    );
  }

  function remove(productId: string) {
    setLines((current) => current.filter((line) => line.productId !== productId));
  }

  async function save(andSend: boolean) {
    setError(null);
    if (!toBranchId) {
      setError("Elige a qué sucursal va.");
      return;
    }
    if (lines.length === 0) {
      setError("Agrega al menos un producto.");
      return;
    }
    setPending(andSend ? "send" : "draft");
    try {
      const items = lines.map((line) => ({ productId: line.productId, quantity: line.quantity }));
      const saved = savedId
        ? await updateTransferAction(savedId, { items, note })
        : await createTransferAction({ toBranchId, items, note, clientKey });
      if (!saved.ok) {
        setError(saved.message);
        return;
      }
      setSavedId(saved.transfer.id);
      if (!andSend) {
        toast.success(`Borrador ${saved.transfer.code} guardado`);
        router.push(`/dashboard/products/transferencias/${saved.transfer.id}`);
        return;
      }
      const sent = await sendTransferAction(saved.transfer.id);
      if (!sent.ok) {
        // El borrador quedó guardado: se corrige y se vuelve a enviar.
        setError(`${sent.message} El borrador ${saved.transfer.code} quedó guardado.`);
        return;
      }
      toast.success(`${sent.transfer.code} enviada a ${sent.transfer.to_branch_name}`);
      router.push(`/dashboard/products/transferencias/${sent.transfer.id}`);
    } catch {
      setError("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 rounded-card border border-app-border bg-app-surface p-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label>Desde</Label>
          <p className="flex h-control items-center rounded-control border border-app-border bg-app-surface-muted px-3 text-sm font-semibold text-text-strong">
            {transfer?.from_branch_name ?? originName}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="transfer-to">Hacia</Label>
          {transfer ? (
            <p className="flex h-control items-center rounded-control border border-app-border bg-app-surface-muted px-3 text-sm font-semibold text-text-strong">
              {transfer.to_branch_name}
            </p>
          ) : (
            <Select id="transfer-to" value={toBranchId} onChange={(event) => setToBranchId(event.target.value)}>
              <option value="">Elige la sucursal</option>
              {destinations.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          )}
        </div>
      </div>

      <section aria-labelledby="transfer-products" className="flex flex-col gap-3 rounded-card border border-app-border bg-app-surface p-4">
        <h2 id="transfer-products" className="text-[15px] font-bold text-text-strong">
          Productos
        </h2>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <Input
            aria-label="Buscar o escanear producto"
            placeholder="Buscar o escanear producto…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="pl-9"
          />
        </div>
        {trimmed.length > 0 && trimmed.length < MIN_QUERY_LENGTH ? (
          <p className="text-[13px] text-text-muted">Escribe al menos {MIN_QUERY_LENGTH} letras.</p>
        ) : null}
        {isSearching ? <p className="text-[13px] text-text-muted">Buscando…</p> : null}
        {searchError ? <p className="text-[13px] text-status-danger">{searchError}</p> : null}
        {results.length > 0 ? (
          <ul aria-label="Resultados" className="divide-y divide-app-border rounded-control border border-app-border">
            {results.map((product) => (
              <li key={product.id}>
                <button
                  type="button"
                  onClick={() => add(product)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-app-surface-muted"
                >
                  <span className="min-w-0 truncate font-semibold text-text-strong">{product.name}</span>
                  <span className="shrink-0 text-[13px] text-text-muted">Hay {product.stock}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {lines.length === 0 ? (
          <p className="py-4 text-center text-sm text-text-muted">Todavía no agregaste productos.</p>
        ) : (
          <ul aria-label="Productos de la transferencia" className="divide-y divide-app-border">
            {lines.map((line) => {
              const over = line.stock !== null && line.quantity > line.stock;
              return (
                <li key={line.productId} className={`flex flex-wrap items-center justify-between gap-3 py-3 ${over ? "text-status-danger" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-text-strong">{line.name}</p>
                    {line.stock === null ? null : (
                      <p className={`text-[13px] ${over ? "font-semibold text-status-danger" : "text-text-muted"}`}>
                        Hay {line.stock} en {transfer?.from_branch_name ?? originName}
                        {over ? `: pides ${line.quantity}` : ""}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <QuantityStepper
                      value={line.quantity}
                      min={1}
                      max={MAX_QUANTITY}
                      onIncrement={() => setQuantity(line.productId, line.quantity + 1)}
                      onDecrement={() => setQuantity(line.productId, line.quantity - 1)}
                      onValueChange={(value) => setQuantity(line.productId, value)}
                    />
                    <Button variant="icon" aria-label={`Quitar ${line.name}`} onClick={() => remove(line.productId)}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-1.5 rounded-card border border-app-border bg-app-surface p-4">
        <Label htmlFor="transfer-note">
          Nota <span className="font-normal text-text-muted">(opcional)</span>
        </Label>
        <Textarea
          id="transfer-note"
          value={note}
          maxLength={NOTE_MAX}
          rows={2}
          placeholder="Ej. va en la camioneta de la tarde"
          onChange={(event) => setNote(event.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-control border border-status-dangerBorder bg-status-dangerBg p-3 text-sm text-status-danger">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <p className="text-[13px] text-text-muted sm:mr-auto">
          {lines.length > 0 ? `${lines.length} ${lines.length === 1 ? "producto" : "productos"} · ${units} u.` : null}
        </p>
        <Button variant="secondary" disabled={pending !== null} onClick={() => void save(false)}>
          {pending === "draft" ? "Guardando…" : "Guardar borrador"}
        </Button>
        <Button disabled={pending !== null || short.length > 0} onClick={() => void save(true)}>
          {pending === "send"
            ? "Enviando…"
            : short.length > 0
              ? `Corrige ${short.length} ${short.length === 1 ? "producto" : "productos"}`
              : "Enviar"}
        </Button>
      </div>
    </div>
  );
}
