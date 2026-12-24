"use client";

import { Store } from "lucide-react";
import type { Session } from "@/lib/auth/session";
import { SpaceSwitcherButton, placeName } from "./SpaceSwitcher";

/**
 * Franja fina "Estás en Tienda B · Cambiar" (mockup M2, Fase 2): solo para quien trabaja en
 * más de una tienda o sucursal (Fase 3b: "Tienda · Sucursal"), y solo en celular y tableta
 * (en escritorio lo dice la barra lateral). Vender en el lugar equivocado es el error que evita.
 */
export function StoreStrip({ session }: { session: Session }) {
  return (
    <div className="lg:hidden">
      <SpaceSwitcherButton
        storeName={session.storeName}
        storeRoleText={session.role === "owner" ? "Dueño" : "Cajero"}
        platform={null}
        current="store"
        storesCount={session.storesCount}
        currentStoreId={session.storeId}
        branchName={session.branchName}
        branchesCount={session.branchesCount}
        currentBranchId={session.branchId}
        className="w-full rounded-[10px] border border-app-border bg-app-surface px-3 py-2 text-sm hover:bg-app-surface-muted"
      >
        <Store className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-text-muted">
          Estás en{" "}
          <strong className="font-bold text-text-strong">
            {placeName(session.storeName, session.branchName, session.branchesCount)}
          </strong>
        </span>
        <span className="font-semibold text-brand-700">Cambiar</span>
      </SpaceSwitcherButton>
    </div>
  );
}
