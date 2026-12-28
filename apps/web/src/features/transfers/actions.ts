"use server";

import { revalidatePath } from "next/cache";
import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import {
  createTransferPayload,
  receiveTransferPayload,
  updateTransferPayload,
  type ReceivedLine,
  type TransferLine,
} from "@inventory/core/transfers/payload";
import { normalizeStockLoad, stockLoadBody, type StockLoadCheck } from "@inventory/core/transfers/stockLoad";
import type { Transfer } from "./types";

export type TransferActionResult = { ok: true; transfer: Transfer } | { ok: false; message: string };

export type { ReceivedLine, TransferLine } from "@inventory/core/transfers/payload";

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

/** Crea el borrador. `clientKey` evita uno repetido si se toca dos veces o se reintenta. */
export async function createTransferAction(input: {
  toBranchId: string;
  items: TransferLine[];
  note: string;
  clientKey: string;
}) {
  return send("/stock-transfers", "POST", createTransferPayload(input));
}

export async function updateTransferAction(id: string, input: { items: TransferLine[]; note: string }) {
  return send(`/stock-transfers/${encodeURIComponent(id)}`, "PUT", updateTransferPayload(input));
}

export async function sendTransferAction(id: string) {
  return send(`/stock-transfers/${encodeURIComponent(id)}/send`, "POST");
}

/** Sin líneas: llegó todo. Con líneas: lo que llegó de cada producto y por qué faltó. */
export async function receiveTransferAction(id: string, items: ReceivedLine[]) {
  return send(`/stock-transfers/${encodeURIComponent(id)}/receive`, "POST", receiveTransferPayload(items));
}

export async function cancelTransferAction(id: string) {
  return send(`/stock-transfers/${encodeURIComponent(id)}/cancel`, "POST");
}

export type { StockLoadCheck, StockLoadRow } from "@inventory/core/transfers/stockLoad";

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
    body: stockLoadBody(rows, apply, options),
    timeoutMs: 60000,
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  if (result.data.applied) revalidatePath("/dashboard", "layout");
  return { ok: true, ...normalizeStockLoad(result.data) };
}
