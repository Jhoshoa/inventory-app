import { canViewStoreDayReports } from "@inventory/core/auth";
import { closingDay, closingDifference, closingHours, nonCashSales } from "@inventory/core/reports/closings";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { CloseReport } from "@/data/queries/cash";
import { useClosings, usePeopleNames } from "@/data/queries/reportSections";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Badge, Card, EmptyState, Separator, theme } from "@/ui";
import { RangeChips, SectionBody, SectionScroll, useSectionRange } from "./sections";

/** Reportes › Cierres de caja: cada día cerrado, si cuadró, y el detalle al tocarlo (solo el dueño). */
export function ClosingsScreen() {
  const role = useSession((state) => state.user?.role);
  if (!canViewStoreDayReports(role)) return <EmptyState title="Solo el dueño" body="Los cierres de caja los ve el dueño de la tienda." />;
  return <Closings />;
}

function Closings() {
  const online = useIsOnline() !== false;
  const { preset, setPreset, range, timeZone } = useSectionRange("7d");
  const query = useClosings(range, online);
  const names = usePeopleNames(online);
  const [open, setOpen] = useState<string | null>(null);
  const items = query.data?.items ?? [];
  return (
    <SectionScroll refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <RangeChips preset={preset} onChange={setPreset} />
      <SectionBody query={query} empty={items.length === 0} total={query.data?.total} shown={items.length}>
        {items.map((report) => (
          <ClosingCard
            key={report.business_day_id}
            report={report}
            timeZone={timeZone}
            closedBy={report.closed_by_user_id ? names.data?.[report.closed_by_user_id] : undefined}
            expanded={open === report.business_day_id}
            onToggle={() => setOpen((current) => (current === report.business_day_id ? null : report.business_day_id))}
          />
        ))}
      </SectionBody>
    </SectionScroll>
  );
}

function DifferenceBadge({ report }: { report: CloseReport }) {
  const fmt = useStoreFormat();
  const diff = closingDifference(report);
  if (diff.kind === "uncounted") return <Badge label="Sin conteo" tone="neutral" />;
  if (diff.kind === "even") return <Badge label="Cuadra" tone="success" />;
  return <Badge label={`${diff.kind === "short" ? "Falta" : "Sobra"} ${fmt.formatCurrency(diff.amount)}`} tone={diff.kind === "short" ? "danger" : "warning"} />;
}

function ClosingCard({ report, timeZone, closedBy, expanded, onToggle }: { report: CloseReport; timeZone: string; closedBy?: string; expanded: boolean; onToggle: () => void }) {
  const fmt = useStoreFormat();
  const money = (value: string | number) => fmt.formatCurrency(value);
  return (
    <Card padded={false}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded }} style={styles.head} testID={`closing-${report.business_day_id}`}>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{closingDay(report.business_date)}</AppText>
          <AppText variant="caption">
            {closingHours(report, timeZone)} · {report.sales_count === 1 ? "1 venta" : `${report.sales_count} ventas`}
          </AppText>
        </View>
        <View style={styles.right}>
          <AppText variant="bodyStrong">{money(report.sales_total)}</AppText>
          <DifferenceBadge report={report} />
        </View>
      </Pressable>
      {expanded ? (
        <View style={styles.detail} testID={`closing-detail-${report.business_day_id}`}>
          <Separator />
          <Line label="Abrió con" value={money(report.opening_cash_amount)} />
          <Line label="Ventas en efectivo" value={money(report.cash_sales_total)} />
          <Line label="Entradas de caja" value={`+ ${money(report.cash_movements_in_total)}`} />
          <Line label="Salidas y gastos" value={`− ${money(report.cash_movements_out_total)}`} />
          <Line label="Debía haber" value={money(report.expected_cash_amount)} strong />
          <Line label="Contó" value={report.counted_cash_amount === null ? "Sin conteo" : money(report.counted_cash_amount)} strong />
          <Separator />
          <Line label="QR, transferencia y tarjeta" value={money(nonCashSales(report))} />
          {report.voided_sales_count ? <Line label="Ventas anuladas" value={String(report.voided_sales_count)} /> : null}
          {closedBy ? <Line label="Cerró" value={closedBy} /> : null}
          {report.closing_note ? (
            <AppText variant="caption" tone="muted">
              Nota: {report.closing_note}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.line}>
      <AppText variant={strong ? "bodyStrong" : "body"} style={styles.flex}>
        {label}
      </AppText>
      <AppText variant={strong ? "bodyStrong" : "body"}>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: theme.space.md, padding: theme.space.lg },
  right: { alignItems: "flex-end", gap: theme.space.xs },
  flex: { flex: 1, minWidth: 0 },
  detail: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.lg, gap: theme.space.sm },
  line: { flexDirection: "row", gap: theme.space.md },
});
