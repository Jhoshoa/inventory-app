import { canViewCashMovements } from "@inventory/core/auth";
import { movementTypeLabel } from "@inventory/core/cash";
import { CASH_MOVEMENT_FILTERS } from "@inventory/core/reports/movements";
import { businessDateKey, saleWhen } from "@inventory/core/sales/list";
import { useState } from "react";
import { useCashMovementReport, usePeopleNames } from "@/data/queries/reportSections";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Card, EmptyState, ListRow } from "@/ui";
import { FilterChips, RangeChips, SectionBody, SectionScroll, useSectionRange } from "./sections";

type CashFilter = (typeof CASH_MOVEMENT_FILTERS)[number]["value"];

/** Reportes › Movimientos de caja: entradas, gastos, salidas, retiros y depósitos (solo el dueño). */
export function CashMovementsScreen() {
  const role = useSession((state) => state.user?.role);
  if (!canViewCashMovements(role)) return <EmptyState title="Solo el dueño" body="Los movimientos de caja los ve el dueño de la tienda." />;
  return <CashMovements />;
}

function CashMovements() {
  const fmt = useStoreFormat();
  const online = useIsOnline() !== false;
  const { preset, setPreset, range, timeZone } = useSectionRange("7d");
  const [type, setType] = useState<CashFilter>("all");
  const query = useCashMovementReport(range, type, online);
  const names = usePeopleNames(online);
  const items = query.data?.items ?? [];
  const today = businessDateKey(new Date(), timeZone);
  const totals = items.reduce(
    (sum, movement) => (movement.direction === "in" ? { ...sum, in: sum.in + Number(movement.amount) } : { ...sum, out: sum.out + Number(movement.amount) }),
    { in: 0, out: 0 },
  );
  return (
    <SectionScroll refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <RangeChips preset={preset} onChange={setPreset} />
      <FilterChips label="Tipo de movimiento" options={CASH_MOVEMENT_FILTERS} value={type} onChange={setType} />
      <SectionBody query={query} empty={items.length === 0} total={query.data?.total} shown={items.length}>
        <AppText variant="bodyStrong" testID="cash-report-totals">
          Entró {fmt.formatCurrency(totals.in)} · salió {fmt.formatCurrency(totals.out)}
        </AppText>
        <Card padded={false}>
          {items.map((movement) => {
            const who = movement.created_by_user_id ? names.data?.[movement.created_by_user_id] : undefined;
            return (
              <ListRow
                key={movement.id}
                title={`${movementTypeLabel(movement.movement_type)}${movement.note ? ` · ${movement.note}` : ""}`}
                subtitle={[saleWhen(movement.occurred_at, today, timeZone), who].filter(Boolean).join(" · ")}
                subtitleLines={2}
                right={
                  <AppText variant="bodyStrong" tone={movement.direction === "in" ? "success" : "strong"}>
                    {movement.direction === "in" ? "+" : "−"} {fmt.formatCurrency(movement.amount)}
                  </AppText>
                }
                testID={`cash-report-${movement.id}`}
              />
            );
          })}
        </Card>
      </SectionBody>
    </SectionScroll>
  );
}
