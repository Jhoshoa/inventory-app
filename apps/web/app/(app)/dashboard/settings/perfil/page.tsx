import type { Metadata } from "next";
import { AccountDeletionSection } from "@/features/account-deletion/components/AccountDeletionSection";
import { getMyDeletion } from "@/features/account-deletion/api";
import { ProfilePanel } from "@/features/settings/components/ProfilePanel";
import { SettingsHeader } from "@/features/settings/components/SettingsHeader";
import { getMe } from "@/features/subscription/api";
import { initials } from "@/features/users/list";
import { canExport, canViewSettings, roleText } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Mi perfil" };

// Mi perfil (tablero P12): el dueño llega desde Configuración, el cajero desde Más.
export default async function ProfilePage() {
  const session = await requireSession();
  const owner = canViewSettings(session.role);
  const user = { full_name: session.fullName, email: session.email };
  const [me, deletion] = await Promise.all([getMe(), getMyDeletion().catch(() => null)]);
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader section="perfil" backHref={owner ? "/dashboard/settings" : "/dashboard/mas"} backLabel={owner ? "Configuración" : "Más"} />
      <ProfilePanel
        name={session.fullName?.trim() || session.email.split("@")[0]}
        email={session.email}
        roleLabel={roleText(session.role)}
        storeName={session.storeName}
        initials={initials(user)}
      />
      {me.platformRole ? (
        // B2: el personal de plataforma no se borra desde aquí (el backend lo rechaza).
        <p className="rounded-card border border-app-border bg-app-surface p-4 text-sm text-text-muted">
          Eres parte del equipo de plataforma: para borrar tu cuenta, primero te tienen que quitar del equipo.
        </p>
      ) : deletion?.ok ? (
        <AccountDeletionSection initial={deletion.data} canExport={canExport(session.role)} />
      ) : null}
    </div>
  );
}
