import { listStorefrontRequests } from "@/features/storefront-requests/api";
import { getCurrentClosingPreview, getCurrentStoreDay } from "@/features/store-day/api";
import { FULL_ACCESS, type AccessState, type SubscriptionNotice } from "@/features/subscription/access";
import { getMe } from "@/features/subscription/api";
import { listPaymentRequests } from "@/features/platform/api";
import { getTransferSummary } from "@/features/transfers/api";
import type { TransferSummary } from "@/features/transfers/types";
import { asksTransfers } from "@/features/transfers/visibility";
import { canOpenCloseStore } from "@/lib/auth/permissions";
import type { UserRole } from "@/lib/auth/types";

/** Lo que el marco del panel muestra en todas las páginas: caja, pedidos sin responder y suscripción. */
export interface ShellStatus {
  /** Modo consulta: franja, candados y pantallas de escritura (PLAN de suscripción §10). */
  access: AccessState;
  /** Para el aviso de prueba/gracia; null = la API no respondió (se usa la sesión). */
  subscription?: SubscriptionNotice | null;
  pendingOrders: number | null;
  cash: {
    isOpen: boolean;
    openedAt: string | null;
    // Solo el dueño ve montos de caja.
    expectedCash: string | null;
  } | null;
  /** Personal de plataforma: el selector "Cambiar" suma "Panel de plataforma" (PLAN de plataforma §4). */
  platform?: { role: string; openRequests: number | null } | null;
  /** Transferencias de la sucursal (Fase 4b); null = no tiene o no aplica. */
  transfers?: TransferSummary | null;
}

export const EMPTY_SHELL_STATUS: ShellStatus = {
  access: FULL_ACCESS,
  subscription: null,
  pendingOrders: null,
  cash: null,
  platform: null,
  transfers: null,
};

/** Nunca falla: si la API no responde, el marco se muestra sin esos datos. */
export async function loadShellStatus(role: UserRole, branchesCount = 1): Promise<ShellStatus> {
  const [me, requests, storeDay, transfers] = await Promise.all([
    getMe(),
    listStorefrontRequests(1, 0).catch(() => null),
    getCurrentStoreDay().catch(() => null),
    asksTransfers(role, branchesCount) ? getTransferSummary().catch(() => null) : Promise.resolve(null),
  ]);
  const isOpen = storeDay?.ok ? storeDay.data.status === "open" : null;
  let expectedCash: string | null = null;
  if (isOpen && canOpenCloseStore(role)) {
    const preview = await getCurrentClosingPreview().catch(() => null);
    expectedCash = preview?.ok ? preview.data.expected_cash_amount : null;
  }
  // Solo para el personal: cuántos pidieron pagar (una llamada más, nadie más la hace).
  const platformRequests = me.platformRole ? await listPaymentRequests("open").catch(() => null) : null;
  return {
    access: me.access,
    subscription: me.subscription,
    platform: me.platformRole
      ? { role: me.platformRole, openRequests: platformRequests?.ok ? platformRequests.data.items.length : null }
      : null,
    pendingOrders: requests?.ok ? requests.data.pending_count : null,
    transfers,
    cash:
      storeDay?.ok && isOpen !== null
        ? { isOpen, openedAt: storeDay.data.opened_at, expectedCash }
        : null,
  };
}
