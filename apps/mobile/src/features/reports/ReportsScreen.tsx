import {
  averageTicket,
  branchShares,
  datesForReportRange,
  firstDayNote,
  paymentShares,
  RANGE_CHIPS,
  salesCountText,
  soldLabel,
  validateReportRange,
} from "@inventory/core/reports/summary";
import type { ReportRangePreset, SalesComparison, SalesReport } from "@inventory/core/reports/types";
import { businessDateKey, paymentLabel } from "@inventory/core/sales/list";
import { canExport, canViewCashMovements, canViewStoreDayReports } from "@inventory/core/auth";
import { useRouter, type Href } from "expo-router";
import { ArrowDown, ArrowUp, BarChart3, Download, Package, Receipt, Wallet } from "lucide-react-native";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useCanSeeAllBranches, useSalesReport } from "@/data/queries/reports";
import { useIsOnline } from "@/features/sync/useConnection";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { dateFromIso } from "@/ui/DateField";
import { AppText, Banner, Card, Chip, ChipRow, DateField, EmptyState, ListRow, Skeleton, theme } from "@/ui";

type Preset = Exclude<ReportRangePreset, "custom" | "30d">;

type Role = Parameters<typeof canExport>[0];

/** Las otras secciones de Reportes; el cajero ve Movimientos de stock (como en la web). */
export const REPORT_SECTIONS: { key: string; href: Href; title: string; subtitle: string; icon: (color: string) => React.ReactNode; visible: (role: Role) => boolean }[] = [
  { key: "cierres", href: "/reportes/cierres", title: "Cierres de caja", subtitle: "Cada día: si cuadró y el detalle", icon: (c) => <Receipt size={20} color={c} />, visible: canViewStoreDayReports },
  { key: "caja", href: "/reportes/caja", title: "Movimientos de caja", subtitle: "Entradas, gastos y retiros", icon: (c) => <Wallet size={20} color={c} />, visible: canViewCashMovements },
  { key: "stock", href: "/reportes/stock", title: "Movimientos de stock", subtitle: "Qué entró y salió, y cuánto quedó", icon: (c) => <Package size={20} color={c} />, visible: () => true },
  { key: "descargas", href: "/reportes/descargas", title: "Descargas", subtitle: "Archivos CSV para Excel", icon: (c) => <Download size={20} color={c} />, visible: canExport },
];

/** En el celular se muestran los primeros; la lista completa está en la web. */
const TOP_ON_PHONE = 10;

/**
 * Reportes › Ventas en el celular (plan móvil M6.2): cuánto vendiste en el rango y contra
 * el período anterior, ticket promedio, anuladas, cómo te pagaron, más vendidos y, para el
 * dueño con varias sucursales, cada sucursal. Abajo, las otras secciones (plan móvil F5):
 * cierres, movimientos de caja y de stock, y descargas, según lo que puede ver cada rol.
 */
export function ReportsScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const zone = fmt.locale.timezone;
  const branchName = useSession((state) => state.user?.branch_name);
  const online = useIsOnline();
  const offline = online === false;
  const [preset, setPreset] = useState<Preset>("today");
  const [all, setAll] = useState(false);
  const canSeeAll = useCanSeeAllBranches(!offline);
  const today = businessDateKey(new Date(), zone);
  // Como la web: "Fechas" abre Desde / Hasta; un chip vuelve a su rango.
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const dates = custom ?? datesForReportRange(preset, new Date(), zone);
  const shown = draft ?? dates;

  function applyDates(from: string, to: string) {
    setDraft({ from, to });
    const invalid = validateReportRange(from, to);
    setDateError(invalid);
    if (!invalid) setCustom({ from, to });
  }
  const range = { ...dates, all: canSeeAll && all };
  const query = useSalesReport(range, !offline);
  const result = query.data;

  const role = useSession((state) => state.user?.role);
  const sections = REPORT_SECTIONS.filter((section) => section.visible(role));

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={query.isRefetching}
          onRefresh={() => void query.refetch()}
          colors={[theme.colors.brand[600]]}
          tintColor={theme.colors.brand[600]}
        />
      }
    >
      {offline ? (
        <Banner variant="offline" title="Sin conexión">
          Los reportes se calculan en el servidor: se ven con internet.
        </Banner>
      ) : null}

      <ChipRow label="Rango" radio>
        {RANGE_CHIPS.map((chip) => (
          <Chip
            key={chip.value}
            label={chip.label}
            active={!custom && !customOpen && preset === chip.value}
            radio
            onPress={() => {
              setCustom(null);
              setDraft(null);
              setDateError(null);
              setCustomOpen(false);
              setPreset(chip.value);
            }}
            testID={`report-range-${chip.value}`}
          />
        ))}
        <Chip label="Fechas" active={customOpen || !!custom} radio onPress={() => setCustomOpen((open) => !open)} testID="report-range-custom" />
      </ChipRow>
      {customOpen ? (
        <View style={styles.dates} testID="report-dates">
          <View style={styles.flex}>
            <DateField
              label="Desde"
              value={shown.from}
              display={(iso) => iso.split("-").reverse().join("/")}
              maximumDate={dateFromIso(today)}
              onChange={(iso) => applyDates(iso, shown.to)}
              testID="report-from"
            />
          </View>
          <View style={styles.flex}>
            <DateField
              label="Hasta"
              value={shown.to}
              display={(iso) => iso.split("-").reverse().join("/")}
              maximumDate={dateFromIso(today)}
              onChange={(iso) => applyDates(shown.from, iso)}
              testID="report-to"
            />
          </View>
        </View>
      ) : null}
      {dateError ? (
        <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite" testID="report-dates-error">
          {dateError}
        </AppText>
      ) : null}

      {canSeeAll ? (
        <View style={styles.segment} accessibilityRole="tablist">
          {[
            { label: branchName ?? "Esta sucursal", value: false, testID: "report-scope-branch" },
            { label: "Todas las sucursales", value: true, testID: "report-scope-all" },
          ].map((option) => {
            const active = all === option.value;
            return (
              <Pressable
                key={option.testID}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setAll(option.value)}
                style={[styles.segmentItem, active && styles.segmentActive]}
                testID={option.testID}
              >
                <AppText variant="bodyStrong" tone={active ? "strong" : "muted"} numberOfLines={1}>
                  {option.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {offline && !result ? null : query.isPending ? (
        <View style={styles.gap}>
          <Skeleton height={120} radius={theme.radius.card} />
          <Skeleton height={160} radius={theme.radius.card} />
        </View>
      ) : query.isError ? (
        <EmptyState title="No se pudo cargar el reporte" body={query.error.message} actionLabel="Reintentar" onAction={() => void query.refetch()} />
      ) : result?.kind === "before-opening" ? (
        <Card>
          <AppText style={styles.center} testID="report-before-opening">
            Tu tienda todavía no vendía en esas fechas. Elige un rango desde que abriste.
          </AppText>
        </Card>
      ) : result ? (
        <ReportBody
          report={result.report}
          comparison={result.comparison}
          voided={result.voided}
          requestedFrom={range.from}
          today={today}
          onSell={() => router.navigate("/vender")}
        />
      ) : null}

      <Card padded={false}>
        {sections.map((section) => (
          <ListRow
            key={section.key}
            left={section.icon(theme.colors.brand[600])}
            title={section.title}
            subtitle={section.subtitle}
            onPress={() => router.push(section.href)}
            testID={`report-section-${section.key}`}
          />
        ))}
      </Card>
    </ScrollView>
  );
}

function ReportBody({
  report,
  comparison,
  voided,
  requestedFrom,
  today,
  onSell,
}: {
  report: SalesReport;
  comparison: SalesComparison | null;
  voided: number | null;
  requestedFrom: string;
  today: string;
  onSell: () => void;
}) {
  const fmt = useStoreFormat();
  const note = firstDayNote(requestedFrom, report.from_date);
  const methods = paymentShares(report);
  const branches = report.by_branch?.length ? branchShares(report.by_branch, report.total_sales) : [];
  const empty = report.sales_count === 0;

  return (
    <View style={styles.gapLg}>
      {note ? (
        <AppText variant="caption" testID="report-first-day">
          {note}
        </AppText>
      ) : null}

      <Card style={styles.gap} testID="report-summary">
        <AppText variant="label">{soldLabel(report.from_date.slice(0, 10), report.to_date.slice(0, 10), today)}</AppText>
        <AppText variant="display" style={styles.money} testID="report-total">
          {fmt.formatCurrency(report.total_sales)}
        </AppText>
        {/* Sin "artículos": la API cuenta líneas por venta (2 productos distintos = 2), no
            unidades, y el número engaña (vender 11 aguas y 2 arroces da "2"). */}
        <AppText variant="caption">{salesCountText(report.sales_count)}</AppText>
        {comparison ? <ComparisonLine comparison={comparison} /> : null}
      </Card>

      <View style={styles.kpis}>
        <Card style={[styles.kpi, styles.gapSm]}>
          <AppText variant="label">Ticket promedio</AppText>
          <AppText variant="heading" style={styles.money} testID="report-ticket">
            {fmt.formatCurrency(averageTicket(report.total_sales, report.sales_count))}
          </AppText>
        </Card>
        <Card style={[styles.kpi, styles.gapSm]}>
          <AppText variant="label">Anuladas</AppText>
          <AppText variant="heading" testID="report-voided">
            {voided === null ? "—" : String(voided)}
          </AppText>
        </Card>
      </View>

      {branches.length > 0 ? (
        <Card style={styles.gap} testID="report-branches">
          <AppText variant="heading" accessibilityRole="header">
            Por sucursal
          </AppText>
          {branches.map((branch) => (
            <ShareRow
              key={branch.branch_id}
              title={branch.name}
              detail={salesCountText(branch.sales_count)}
              amount={fmt.formatCurrency(branch.total_sales)}
              share={branch.share}
            />
          ))}
        </Card>
      ) : null}

      {empty ? (
        <EmptyState
          icon={<BarChart3 size={32} color={theme.colors.brand[600]} />}
          title="Sin ventas en este rango"
          body="Prueba con otras fechas o registra ventas en Vender."
          actionLabel="Ir a Vender"
          onAction={onSell}
        />
      ) : (
        <>
          <Card style={styles.gap} testID="report-methods">
            <AppText variant="heading" accessibilityRole="header">
              Cómo te pagaron
            </AppText>
            {methods.map((method) => (
              <ShareRow
                key={method.payment_method}
                title={paymentLabel(method.payment_method)}
                detail={salesCountText(method.count)}
                amount={fmt.formatCurrency(method.total)}
                share={method.share}
              />
            ))}
          </Card>

          <Card style={styles.gapSm} testID="report-top">
            <AppText variant="heading" accessibilityRole="header">
              Más vendidos
            </AppText>
            {report.top_products.slice(0, TOP_ON_PHONE).map((product, index) => (
              <View
                key={product.product_id}
                style={[styles.topRow, index > 0 && styles.topDivider]}
                accessible
                accessibilityLabel={`${index + 1}. ${product.product_name}: ${product.quantity} unidades, ${fmt.formatCurrency(product.total)}`}
              >
                <AppText style={styles.flex} numberOfLines={2}>
                  <AppText tone="muted">{`${index + 1}. `}</AppText>
                  {product.product_name}
                </AppText>
                <AppText variant="caption">{`${product.quantity} u.`}</AppText>
                <AppText variant="bodyStrong" style={styles.money}>
                  {fmt.formatCurrency(product.total)}
                </AppText>
              </View>
            ))}
          </Card>
        </>
      )}
    </View>
  );
}

function ComparisonLine({ comparison }: { comparison: SalesComparison }) {
  const up = comparison.percent > 0;
  const flat = comparison.percent === 0;
  const Icon = up ? ArrowUp : ArrowDown;
  const color = flat ? theme.colors.text.muted : up ? theme.colors.status.success : theme.colors.status.warning;
  return (
    <View style={styles.comparison} testID="report-comparison" accessible accessibilityLabel={`${flat ? "Igual" : `${up ? "Subió" : "Bajó"} ${Math.abs(comparison.percent)}%`} ${comparison.label}`}>
      {flat ? null : <Icon size={16} color={color} />}
      <AppText variant="caption" style={{ color, fontWeight: "600" }}>
        {`${flat ? "Igual" : `${Math.abs(comparison.percent)}%`} ${comparison.label}`}
      </AppText>
    </View>
  );
}

function ShareRow({ title, detail, amount, share }: { title: string; detail: string; amount: string; share: number }) {
  return (
    <View style={styles.gapXs} accessible accessibilityLabel={`${title}, ${detail}: ${amount}, ${share}%`}>
      <View style={styles.shareHead}>
        <AppText variant="bodyStrong" style={styles.flex} numberOfLines={1}>
          {title} <AppText variant="caption">· {detail}</AppText>
        </AppText>
        <AppText variant="bodyStrong" style={styles.money}>
          {amount}
        </AppText>
      </View>
      <View style={styles.track}>
        <View style={[styles.bar, { width: `${share}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.md },
  gapLg: { gap: theme.space.lg },
  gapSm: { gap: theme.space.sm },
  gapXs: { gap: theme.space.xs },
  center: { textAlign: "center" },
  money: { fontVariant: ["tabular-nums"] },
  flex: { flex: 1 },
  dates: { flexDirection: "row", gap: theme.space.sm },
  kpis: { flexDirection: "row", gap: theme.space.md },
  kpi: { flex: 1 },
  comparison: { flexDirection: "row", alignItems: "center", gap: 4 },
  shareHead: { flexDirection: "row", alignItems: "baseline", gap: theme.space.md },
  track: { height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: theme.colors.app.surfaceMuted },
  bar: { height: "100%", borderRadius: 4, backgroundColor: theme.colors.brand[700] },
  topRow: { flexDirection: "row", alignItems: "center", gap: theme.space.md, paddingVertical: theme.space.sm },
  topDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.app.border },
  segment: { flexDirection: "row", gap: 4, padding: 4, borderRadius: theme.radius.control, backgroundColor: theme.colors.app.surfaceMuted },
  segmentItem: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.control, paddingHorizontal: theme.space.sm },
  segmentActive: { backgroundColor: theme.colors.app.surface },
});
