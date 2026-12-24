"use server";

import { revalidatePath } from "next/cache";
import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type { DifferenceReason, Transfer } from "./types";

export type TransferActionResult = { ok: true; transfer: Transfer } | { ok: false; message: string };

export interface TransferLine {
  productId: string;
  quantity: number;
}

export interface ReceivedLine {
  productId: string;
  quantityReceived: number;
  reason: DifferenceReason | null;
}

const SESSION_ENDED = { ok: false as const, message: "Tu sesión terminó. Vuelve a entrar." };

async function send(path: string, method: "POST" | "PUT", body?: unknown): Promise<TransferActionResult> {
  const token = await getAuthToken();
  if (!token) return SESSION_ENDED;
  const result = await apiRequest<Transfer>(path, { method, token, body });
  if (!result.ok) return { ok: false, message: result.error.message };
  // El stock cambia en Productos, Inicio avisa lo que llega y la lista cambia de estado.
  revalidatePath("/dashboard", "layout");
  return { ok: true, transfer: result.data };
}

function lines(items: TransferLine[]) {
  return items.map((item) => ({ product_id: item.productId, quantity: item.quantity }));
}

function note(value: string) {
  const text = value.trim();
  return text ? text : null;
}

/** Crea el borrador. `clientKey` evita uno repetido si se toca dos veces o se reintenta. */
export async function createTransferAction(input: {
  toBranchId: string;
  items: TransferLine[];
  note: string;
  clientKey: string;
}) {
  return send("/stock-transfers", "POST", {
    to_branch_id: input.toBranchId,
    items: lines(input.items),
    note: note(input.note),
    client_key: input.clientKey,
  });
}

export async function updateTransferAction(id: string, input: { items: TransferLine[]; note: string }) {
  return send(`/stock-transfers/${encodeURIComponent(id)}`, "PUT", { items: lines(input.items), note: note(input.note) });
}

export async function sendTransferAction(id: string) {
  return send(`/stock-transfers/${encodeURIComponent(id)}/send`, "POST");
}

/** Sin líneas: llegó todo. Con líneas: lo que llegó de cada producto y por qué faltó. */
export async function receiveTransferAction(id: string, items: ReceivedLine[]) {
  return send(`/stock-transfers/${encodeURIComponent(id)}/receive`, "POST", {
    items: items.map((item) => ({
      product_id: item.productId,
      quantity_received: item.quantityReceived,
      reason: item.reason,
    })),
  });
}

export async function cancelTransferAction(id: string) {
  return send(`/stock-transfers/${encodeURIComponent(id)}/cancel`, "POST");
}

export interface StockLoadRow {
  line: number;
  code: string;
  quantity: number | null;
  product_id: string | null;
  product_name: string | null;
  current: number | null;
  error: string | null;
}

export type StockLoadResult =
  | { ok: true; rows: StockLoadRow[]; errors: number; units: number; applied: boolean }
  | { ok: false; message: string };

/** Fase 4c: revisar (`apply=false`) o cargar (`apply=true`, solo si no hay errores) en la sucursal de la sesión. */
export async function loadBranchStockAction(
  rows: { line: number; code: string; quantity: number | null }[],
  apply: boolean,
): Promise<StockLoadResult> {
  const token = await getAuthToken();
  if (!token) return SESSION_ENDED;
  const result = await apiRequest<{ rows: StockLoadRow[]; errors: number; units: number; applied: boolean }>("/stock-loads", {
    method: "POST",
    token,
    body: { rows, apply },
    timeoutMs: 60000,
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  if (result.data.applied) revalidatePath("/dashboard", "layout");
  return { ok: true, ...result.data };
}
