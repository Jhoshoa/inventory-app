"use client";

import Link from "next/link";
import { PLATFORM_ROLE_TEXT } from "@/lib/platformRoles";
import { useState } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { Dialog, DialogBody, DialogTitle } from "@/components/ui/Dialog";
import { BrandMark } from "@/features/marketing/components/BrandLogo";
import { BranchOptions } from "@/features/branches/components/BranchOptions";
import { StoreOptions, storeInitials } from "@/features/stores/StoreOptions";

export const initials = storeInitials;

export interface SpaceSwitcherProps {
  storeName: string;
  storeRoleText: string;
  platform: { role: string; openRequests: number | null } | null;
  /** Dónde está la persona ahora: en su tienda o en Plataforma. */
  current: "store" | "platform";
  /** Fase 2: tiendas donde trabaja hoy. Con 2 o más se listan las otras para cambiar. */
  storesCount?: number;
  currentStoreId?: string | null;
  /** Fase 3b: sucursal de ahora y cuántas tiene la persona aquí. Con 2 o más se listan. */
  branchName?: string | null;
  branchesCount?: number;
  currentBranchId?: string | null;
}

/**
 * "Tienda · Sucursal" cuando la persona tiene varias sucursales o trabaja fuera de la
 * Principal; si no, la tienda (con una sola sucursal, como siempre).
 */
export function placeName(storeName: string, branchName: string | null | undefined, branchesCount = 1, isPrimary = true) {
  return (branchesCount > 1 || !isPrimary) && branchName ? `${storeName} · ${branchName}` : storeName;
}

/**
 * Hoja "Cambiar de espacio" (mockup P1): Mis negocios y, al final, Plataforma solo para
 * quien tiene rol de plataforma. Desde la Fase 2 lista también las otras tiendas de la
 * persona (mockup M2): cambiar no cierra sesión.
 */
export function SpaceSwitcherSheet({
  open,
  onOpenChange,
  storeName,
  storeRoleText,
  platform,
  current,
  storesCount = 1,
  currentStoreId = null,
  branchName = null,
  branchesCount = 1,
  currentBranchId = null,
}: SpaceSwitcherProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const branches = branchesCount > 1 && current === "store" && currentStoreId;
  const title = platform ? "Cambiar de espacio" : storesCount > 1 ? "Cambiar de tienda" : "Cambiar de sucursal";
  return (
    <Dialog open={open} onOpenChange={onOpenChange} position="sheet" size="sm">
      <DialogTitle close>{title}</DialogTitle>
      <DialogBody className="flex flex-col gap-2 pb-5">
        <p className="mt-2 text-xs font-bold uppercase tracking-wide text-text-muted">Mis negocios</p>
        <SpaceRow
          href="/dashboard"
          badge={<span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand-50 text-sm font-extrabold text-brand-700">{initials(storeName)}</span>}
          title={storeName}
          subtitle={branches && branchName ? `${storeRoleText} · ${branchName}` : storeRoleText}
          active={current === "store"}
          onNavigate={() => onOpenChange(false)}
        />
        {open && branches ? (
          <>
            <p className="mt-3 text-xs font-bold uppercase tracking-wide text-text-muted">Sucursales de {storeName}</p>
            <BranchOptions
              storeId={currentStoreId}
              currentBranchId={currentBranchId}
              placeName={placeName(storeName, branchName, branchesCount)}
            />
            {storesCount > 1 ? <p className="mt-3 text-xs font-bold uppercase tracking-wide text-text-muted">Otras tiendas</p> : null}
          </>
        ) : null}
        {open && storesCount > 1 ? (
          <StoreOptions currentStoreId={currentStoreId} currentStoreName={placeName(storeName, branchName, branchesCount)} />
        ) : null}
        {platform ? (
          <>
            <p className="mt-3 text-xs font-bold uppercase tracking-wide text-text-muted">Plataforma</p>
            <SpaceRow
              href="/plataforma"
              badge={<BrandMark size={40} />}
              title="Panel de plataforma"
              subtitle={`${PLATFORM_ROLE_TEXT[platform.role] ?? platform.role}${
                platform.openRequests ? ` · ${platform.openRequests} por cobrar` : ""
              }`}
              count={platform.openRequests}
              active={current === "platform"}
              onNavigate={() => onOpenChange(false)}
            />
          </>
        ) : null}
      </DialogBody>
    </Dialog>
  );
}

function SpaceRow({
  href,
  badge,
  title,
  subtitle,
  count,
  active,
  onNavigate,
}: {
  href: string;
  badge: React.ReactNode;
  title: string;
  subtitle: string;
  count?: number | null;
  active: boolean;
  onNavigate: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-[60px] items-center gap-3 rounded-[14px] border p-2.5 ${
        active ? "border-brand-600 bg-brand-50" : "border-app-border hover:bg-app-surface-muted"
      }`}
    >
      {badge}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold text-text-strong">{title}</span>
        <span className="block truncate text-[13px] text-text-muted">{subtitle}</span>
      </span>
      {count ? (
        <span className="min-w-6 rounded-full bg-status-danger px-1.5 text-center text-xs font-bold leading-6 text-text-inverse">
          {count}
        </span>
      ) : null}
      {active ? (
        <Check className="h-5 w-5 text-brand-700" aria-label="Estás aquí" />
      ) : (
        <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
      )}
    </Link>
  );
}

/** Botón "Cambiar ▾" que abre la hoja. Sin rol de plataforma ni otra tienda no hay a dónde cambiar. */
export function SpaceSwitcherButton({
  className = "",
  children,
  ...props
}: SpaceSwitcherProps & { className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={`flex items-center gap-1 text-left ${className}`}
      >
        {children}
        <ChevronDown className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
      </button>
      <SpaceSwitcherSheet open={open} onOpenChange={setOpen} {...props} />
    </>
  );
}
