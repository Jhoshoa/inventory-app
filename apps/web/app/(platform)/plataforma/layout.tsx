import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listAccountDeletions } from "@/features/account-deletion/api";
import { PlatformShell } from "@/features/platform/components/PlatformShell";
import { getPlatformMe, listPaymentRequests, listStoreRequests } from "@/features/platform/api";
import { requireSession } from "@/lib/auth/session";
import { inter } from "@/lib/fonts";
import { roleText } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Plataforma",
  robots: { index: false, follow: false },
};

/**
 * Plataforma no mira el plan de la tienda propia (PLAN §4): solo la sesión y el rol.
 * Quien no tiene rol ve "no existe" (no se anuncia que hay un panel).
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const me = await getPlatformMe();
  if (!me.ok) notFound();
  const [requests, storeRequests, deletions] = await Promise.all([
    listPaymentRequests("open").catch(() => null),
    listStoreRequests("open").catch(() => null),
    listAccountDeletions("pending").catch(() => null),
  ]);

  return (
    <div className={inter.variable}>
      <PlatformShell
        me={me.data}
        storeName={session.storeName}
        storeRoleText={roleText(session.role)}
        openRequests={requests?.ok ? requests.data.items.length : null}
        openStoreRequests={storeRequests?.ok ? storeRequests.data.open_count : null}
        pendingDeletions={deletions?.ok ? deletions.data.pending_count : null}
      >
        {children}
      </PlatformShell>
    </div>
  );
}
