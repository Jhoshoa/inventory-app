"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, BadgePercent, HandCoins, House, Inbox, LogOut, ScrollText, Store, Tags, ToggleRight, UserX, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { LogoutButton } from "@/features/auth/components/LogoutButton";
import { BrandMark } from "@/features/marketing/components/BrandLogo";
import { MoreIcon } from "@/components/layout/navigation";
import { SpaceSwitcherButton } from "@/components/layout/SpaceSwitcher";
import { PLATFORM_ROLE_TEXT } from "@/lib/platformRoles";
import type { PlatformMe } from "../types";

interface Item {
  key: string;
  href: string;
  label: string;
  icon: LucideIcon;
  permission?: string;
}

const ITEMS: Item[] = [
  { key: "resumen", href: "/plataforma", label: "Resumen", icon: House },
  { key: "tiendas", href: "/plataforma/tiendas", label: "Tiendas", icon: Store },
  { key: "por-cobrar", href: "/plataforma/por-cobrar", label: "Por cobrar", icon: HandCoins },
  { key: "solicitudes", href: "/plataforma/solicitudes", label: "Solicitudes", icon: Inbox },
  // Fase B2: pedidos de borrar la cuenta (todo el personal ve; solo el admin actúa).
  { key: "borrados", href: "/plataforma/borrados", label: "Borrados", icon: UserX },
  { key: "planes", href: "/plataforma/planes", label: "Planes y precios", icon: Tags },
  { key: "promociones", href: "/plataforma/promociones", label: "Promociones", icon: BadgePercent },
  { key: "funciones", href: "/plataforma/funciones", label: "Funcionalidades", icon: ToggleRight },
  { key: "registro", href: "/plataforma/registro", label: "Registro", icon: ScrollText, permission: "platform.audit.read" },
  { key: "equipo", href: "/plataforma/equipo", label: "Equipo", icon: Users, permission: "platform.team.manage" },
];

export function isPlatformItemActive(pathname: string, href: string): boolean {
  if (href === "/plataforma") return pathname === "/plataforma";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Etiqueta amarilla PLATAFORMA: lo único que distingue este espacio (mismos colores que la app). */
export function PlatformTag() {
  return (
    <span className="inline-flex items-center rounded-[6px] border border-status-warningBorder bg-status-warningBg px-1.5 py-0.5 text-[11px] font-extrabold tracking-wide text-status-warning">
      PLATAFORMA
    </span>
  );
}

/**
 * Armazón de Plataforma (PLAN §4, mockup P1 B/D): menú propio en PC, barra de abajo propia
 * en el celular y la franja fija "Plataforma · Volver a mi tienda". Sin Vender ni Caja.
 */
export function PlatformShell({
  me,
  storeName,
  storeRoleText,
  openRequests,
  openStoreRequests = null,
  pendingDeletions = null,
  children,
}: {
  me: PlatformMe;
  storeName: string;
  storeRoleText: string;
  openRequests: number | null;
  openStoreRequests?: number | null;
  pendingDeletions?: number | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const items = ITEMS.filter((item) => !item.permission || me.permissions.includes(item.permission as never));
  const roleText = PLATFORM_ROLE_TEXT[me.role] ?? me.role;
  const badge = (item: Item) =>
    item.key === "por-cobrar" && openRequests
      ? openRequests
      : item.key === "solicitudes" && openStoreRequests
        ? openStoreRequests
        : item.key === "borrados" && pendingDeletions
          ? pendingDeletions
          : null;

  return (
    <div className="theme-app min-h-screen font-app">
      <aside
        aria-label="Menú de plataforma"
        data-nav="platform-sidebar"
        className="print-hidden fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-4 border-r border-app-border bg-app-surface px-3 py-4 lg:flex"
      >
        <SpaceSwitcherButton
          storeName={storeName}
          storeRoleText={storeRoleText}
          platform={{ role: me.role, openRequests }}
          current="platform"
          className="rounded-[10px] px-1.5 py-1 hover:bg-app-surface-muted"
        >
          <span className="flex min-w-0 flex-1 items-center gap-2.5">
            <BrandMark size={30} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-extrabold text-text-strong">Plataforma</span>
              <span className="block truncate text-xs text-text-muted">{roleText}</span>
            </span>
          </span>
        </SpaceSwitcherButton>
        <nav aria-label="Plataforma" className="flex flex-col gap-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = isPlatformItemActive(pathname, item.href);
            const count = badge(item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`group flex h-10 items-center gap-3 rounded-[10px] px-2.5 text-sm transition-colors ${
                  active
                    ? "bg-[#EEF0F4] font-bold text-text-strong"
                    : "font-medium text-text-body hover:bg-app-surface-muted hover:text-text-strong"
                }`}
              >
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${active ? "text-brand-700" : "text-text-muted group-hover:text-text-strong"}`}
                  aria-hidden="true"
                />
                <span className="flex-1">{item.label}</span>
                {count ? (
                  <span className="min-w-5 rounded-full bg-status-danger px-1.5 text-center text-xs font-bold leading-5 text-text-inverse">
                    {count}
                    <span className="sr-only"> por cobrar</span>
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto flex flex-col gap-3">
          <Link
            href="/dashboard"
            className="flex h-10 items-center gap-2 rounded-[10px] border border-app-border px-2.5 text-sm font-semibold text-text-body hover:bg-app-surface-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="truncate">Volver a {storeName}</span>
          </Link>
          <div className="flex items-center gap-2 border-t border-app-border px-1.5 pt-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-text-strong">{me.full_name || me.email}</p>
              <p className="truncate text-xs text-text-muted">{roleText}</p>
            </div>
            <LogoutButton variant="ghost" className="h-9 px-2" aria-label="Cerrar sesión">
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </LogoutButton>
          </div>
        </div>
      </aside>

      <div className="min-h-screen pb-28 lg:pb-0 lg:pl-60">
        {/* Franja fija: nunca se confunde "mi tienda" con "la tienda de otro". */}
        <div className="print-hidden sticky top-0 z-20 border-b border-app-border bg-app-surface/95 backdrop-blur">
          <div className="mx-auto flex h-12 w-full max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8">
            <PlatformTag />
            <span className="truncate text-[13px] font-semibold text-text-muted">{roleText}</span>
            <Link
              href="/dashboard"
              className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-[10px] px-2 text-[13px] font-bold text-brand-700 hover:bg-brand-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="whitespace-nowrap">
                <span className="hidden sm:inline">Volver a mi tienda</span>
                <span className="sm:hidden" aria-hidden="true">Mi tienda</span>
                <span className="sr-only sm:hidden">Volver a mi tienda</span>
              </span>
            </Link>
          </div>
        </div>
        <main className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 lg:px-8">{children}</main>
      </div>

      <nav
        aria-label="Plataforma"
        data-nav="platform-tabs"
        className="print-hidden fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-app-border bg-app-surface px-1.5 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-1.5 lg:hidden"
      >
        {[...ITEMS.slice(0, 3), { key: "mas", href: "/plataforma/mas", label: "Más", icon: MoreIcon }].map((item) => {
          const Icon = item.icon;
          const active =
            item.key === "mas"
              ? ["/plataforma/mas", "/plataforma/registro", "/plataforma/planes", "/plataforma/funciones", "/plataforma/equipo"].some((href) => isPlatformItemActive(pathname, href))
              : isPlatformItemActive(pathname, item.href);
          const count = badge(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-[3px] text-[11px] ${
                active ? "font-bold text-brand-700" : "font-semibold text-text-muted"
              }`}
            >
              <span className={`relative flex h-8 w-[60px] items-center justify-center rounded-full ${active ? "bg-brand-100" : ""}`}>
                <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
                {count ? (
                  <span className="absolute -top-1 right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-app-surface bg-status-danger px-1 text-[11px] font-extrabold text-text-inverse">
                    {count}
                    <span className="sr-only"> por cobrar</span>
                  </span>
                ) : null}
              </span>
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
