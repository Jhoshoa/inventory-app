import { storeLocaleFrom, type StoreLocale } from "@inventory/core/format";
import { create } from "zustand";
import type { SessionUser } from "./types";

export type SessionStatus = "restoring" | "signedOut" | "signedIn";

interface SessionState {
  status: SessionStatus;
  user: SessionUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  /** Entró con la última sesión guardada, sin poder validarla (sin red). */
  offline: boolean;
  /** La API pidió actualizar la app (426). */
  updateRequired: boolean;
  signIn: (tokens: { accessToken: string | null; refreshToken: string }, user: SessionUser, offline?: boolean) => void;
  setUser: (user: SessionUser) => void;
  signOut: () => void;
  setUpdateRequired: () => void;
}

export const useSession = create<SessionState>((set) => ({
  status: "restoring",
  user: null,
  accessToken: null,
  refreshToken: null,
  offline: false,
  updateRequired: false,
  signIn: ({ accessToken, refreshToken }, user, offline = false) =>
    set({ status: "signedIn", accessToken, refreshToken, user, offline }),
  setUser: (user) => set({ user }),
  signOut: () => set({ status: "signedOut", user: null, accessToken: null, refreshToken: null, offline: false }),
  setUpdateRequired: () => set({ updateRequired: true }),
}));

/** País, moneda y zona del negocio de la sesión (Bolivia si la sesión no los trae). */
export function useStoreLocale(): StoreLocale {
  const user = useSession((state) => state.user);
  return storeLocaleFrom(user);
}

/** Base local por negocio + sucursal (igual que la web): nunca se mezclan catálogos. */
export function sessionScope(user: SessionUser | null): { storeId: string; branchId: string | null } | null {
  return user?.store_id ? { storeId: user.store_id, branchId: user.branch_id ?? null } : null;
}
