import type { Session } from "@/lib/auth/session";
import { AccessProvider } from "@/features/subscription/components/AccessProvider";
import { SubscriptionBanner } from "@/features/subscription/components/SubscriptionBanner";
import { TrialBanner } from "@/features/trial/components/TrialBanner";
import { OfflineScope } from "@/lib/offline/OfflineScope";
import { OfflinePages } from "@/lib/pwa/OfflinePages";
import { AppSidebar } from "./AppSidebar";
import { BranchReadOnlyStrip } from "@/features/transfers/components/BranchReadOnlyStrip";
import { ConnectionStrip } from "./ConnectionStrip";
import { MobileTabBar } from "./MobileTabBar";
import { PageContainer } from "./PageContainer";
import { ShellFrame } from "./ShellFrame";
import { ShortcutKeys } from "./ShortcutKeys";
import { StoreStrip } from "./StoreStrip";
import { EMPTY_SHELL_STATUS, type ShellStatus } from "./shellStatus";

export function AppShell({
  children,
  session,
  status = EMPTY_SHELL_STATUS,
}: {
  children: React.ReactNode;
  session: Session;
  status?: ShellStatus;
}) {
  const restricted = status.access.level !== "full";
  // Lo de la API está al día; la cookie de sesión es de cuando entró (puede tener días).
  const subscription = status.subscription ?? {
    status: session.subscriptionStatus,
    daysUntilTrialEnds: session.daysUntilTrialEnds,
    graceDaysRemaining: null,
    billingExempt: false,
  };
  return (
    <div className="theme-app min-h-screen font-app">
      {/* Primero: lo que sigue ya usa la base sin conexión de este negocio. */}
      <OfflineScope storeId={session.storeId} branchId={session.branchId} userId={session.userId} />
      <OfflinePages storeId={session.storeId} userId={session.userId} />
      <AccessProvider initial={status.access} userId={session.userId}>
        <ShortcutKeys />
        <AppSidebar session={session} status={status} />
        <ShellFrame>
          <div className="print-hidden mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 pt-3 empty:hidden sm:px-6 lg:px-8">
            {session.storesCount > 1 || session.branchesCount > 1 ? <StoreStrip session={session} /> : null}
            <ConnectionStrip />
            {status.transfers?.branch_read_only ? <BranchReadOnlyStrip branchName={session.branchName} /> : null}
            <SubscriptionBanner />
            {/* En consulta manda la franja nueva; la de prueba/gracia queda para avisar antes. */}
            {restricted ? null : (
              <TrialBanner
                subscriptionStatus={subscription.status}
                daysUntilTrialEnds={subscription.daysUntilTrialEnds}
                graceDaysRemaining={subscription.graceDaysRemaining}
                billingExempt={subscription.billingExempt}
              />
            )}
          </div>
          <PageContainer>{children}</PageContainer>
        </ShellFrame>
        <MobileTabBar pendingOrders={status.pendingOrders} />
      </AccessProvider>
    </div>
  );
}
