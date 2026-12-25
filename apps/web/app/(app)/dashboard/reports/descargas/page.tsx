import type { Metadata } from "next";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { reportBranchScope } from "@/features/reports/branchScope";
import { BranchScopeSwitch } from "@/features/reports/components/BranchScope";
import { DownloadsPanel } from "@/features/reports/components/DownloadsPanel";
import { ReportsHeader } from "@/features/reports/components/ReportsHeader";
import { parseReportSearchParams } from "@/features/reports/schemas";
import { canExport } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";
import { storeFormat } from "@/lib/format/storeFormat";

export const metadata: Metadata = { title: "Descargas" };

// Reportes › Descargas (tablero P08, solo el dueño, como la API).
export default async function ReportDownloadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  if (!canExport(session.role)) {
    return <ForbiddenState description="Las descargas son solo del dueño de la tienda." />;
  }
  const { canSeeAll, params } = await reportBranchScope(session, parseReportSearchParams(await searchParams, new Date(), storeFormat(session.storeLocale).timeZone));
  return (
    <div className="flex flex-col gap-3">
      <ReportsHeader section="descargas" role={session.role} params={params} />
      {canSeeAll ? (
        <BranchScopeSwitch path="/dashboard/reports/descargas" params={params} branchName={session.branchName ?? "Esta sucursal"} />
      ) : null}
      <DownloadsPanel params={params} />
    </div>
  );
}
