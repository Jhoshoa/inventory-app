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

export interface StockLoadCheck {
  rows: StockLoadRow[];
  errors: number;
  units: number;
  applied: boolean;
  /** La clave de esta revisión: cargar con ella dos veces suma una sola vez. */
  load_key: string | null;
  /** Esta clave ya se había cargado (un reintento): no se sumó otra vez. */
  already_applied: boolean;
  /** El mismo contenido ya se cargó hace poco en esta sucursal. */
  repeat: { loaded_at: string; units: number } | null;
}

export type StockLoadResult = ({ ok: true } & StockLoadCheck) | { ok: false; message: string };

/**
 * Fase 4c: revisar (`apply=false`) o cargar (`apply=true`, solo si no hay errores) en la
 * sucursal de la sesión. Al cargar se manda la clave de la revisión, así un reintento no
 * suma dos veces; `confirmRepeat` suma aunque el mismo archivo ya se cargó hace poco.
 */
export async function loadBranchStockAction(
  rows: { line: number; code: string; quantity: number | null }[],
  apply: boolean,
  options: { loadKey?: string | null; confirmRepeat?: boolean } = {},
): Promise<StockLoadResult> {
  const token = await getAuthToken();
  if (!token) return SESSION_ENDED;
  const result = await apiRequest<StockLoadCheck>("/stock-loads", {
    method: "POST",
    token,
    body: { rows, apply, load_key: options.loadKey ?? null, confirm_repeat: options.confirmRepeat ?? false },
    timeoutMs: 60000,
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  if (result.data.applied) revalidatePath("/dashboard", "layout");
  return {
    ok: true,
    ...result.data,
    load_key: result.data.load_key ?? null,
    already_applied: result.data.already_applied ?? false,
    repeat: result.data.repeat ?? null,
  };
}
