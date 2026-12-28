import Link from "next/link";
import { ArrowLeft, BadgePercent, ChevronRight, LogOut, ScrollText, Tags, ToggleRight, UserX, Users } from "lucide-react";
import { LogoutButton } from "@/features/auth/components/LogoutButton";
import { getPlatformMe } from "@/features/platform/api";
import { PLATFORM_ROLE_TEXT } from "@/lib/platformRoles";
import { requireSession } from "@/lib/auth/session";

/** Más de Plataforma en el celular: Registro, volver a mi tienda y la cuenta. */
export default async function PlatformMorePage() {
  const [session, me] = await Promise.all([requireSession(), getPlatformMe()]);
  const canAudit = me.ok && me.data.permissions.includes("platform.audit.read");
  const canTeam = me.ok && me.data.permissions.includes("platform.team.manage");
  const row = "flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-app-surface-muted";

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-extrabold tracking-tight text-text-strong">Más</h1>
      <ul className="overflow-hidden rounded-card border border-app-border bg-app-surface">
        <li>
          <Link href="/plataforma/planes" className={row}>
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
              <Tags className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block text-[15px] font-semibold text-text-strong">Planes y precios</span>
              <span className="block text-xs text-text-muted">Precio de cada plan y su historia</span>
            </span>
            <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
          </Link>
        </li>
        <li className="border-t border-[#F2F4F7]">
          <Link href="/plataforma/promociones" className={row}>
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
              <BadgePercent className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block text-[15px] font-semibold text-text-strong">Promociones</span>
              <span className="block text-xs text-text-muted">Precios rebajados con fecha de fin</span>
            </span>
            <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
          </Link>
        </li>
        <li className="border-t border-[#F2F4F7]">
          <Link href="/plataforma/borrados" className={row}>
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
              <UserX className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block text-[15px] font-semibold text-text-strong">Borrados</span>
              <span className="block text-xs text-text-muted">Pedidos de borrar la cuenta</span>
            </span>
            <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
          </Link>
        </li>
        <li className="border-t border-[#F2F4F7]">
          <Link href="/plataforma/funciones" className={row}>
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
              <ToggleRight className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block text-[15px] font-semibold text-text-strong">Funcionalidades</span>
              <span className="block text-xs text-text-muted">Todo lo que hace la app y qué trae cada plan</span>
            </span>
            <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
          </Link>
        </li>
        {canAudit ? (
          <li className="border-t border-[#F2F4F7]">
            <Link href="/plataforma/registro" className={row}>
              <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
                <ScrollText className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <span className="flex-1">
                <span className="block text-[15px] font-semibold text-text-strong">Registro</span>
                <span className="block text-xs text-text-muted">Lo que hizo el personal</span>
              </span>
              <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
            </Link>
          </li>
        ) : null}
        {canTeam ? (
          <li className="border-t border-[#F2F4F7]">
            <Link href="/plataforma/equipo" className={row}>
              <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
                <Users className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <span className="flex-1">
                <span className="block text-[15px] font-semibold text-text-strong">Equipo</span>
                <span className="block text-xs text-text-muted">Quién entra a Plataforma y con qué rol</span>
              </span>
              <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
            </Link>
          </li>
        ) : null}
        <li className="border-t border-[#F2F4F7]">
          <Link href="/dashboard" className={row}>
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-brand-50 text-brand-700">
              <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block text-[15px] font-semibold text-text-strong">Volver a {session.storeName}</span>
              <span className="block text-xs text-text-muted">Tu tienda</span>
            </span>
            <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
          </Link>
        </li>
      </ul>
      <section aria-label="Tu cuenta" className="flex flex-col gap-3 rounded-card border border-app-border bg-app-surface p-4">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-text-strong">{session.fullName || session.email}</p>
          <p className="truncate text-[13px] text-text-muted">
            {me.ok ? (PLATFORM_ROLE_TEXT[me.data.role] ?? me.data.role) : ""} de la plataforma
          </p>
        </div>
        <LogoutButton className="w-full">
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Cerrar sesión
        </LogoutButton>
      </section>
    </div>
  );
}
