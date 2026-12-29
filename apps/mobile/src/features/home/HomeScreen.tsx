import { canManageProducts } from "@inventory/core/auth";
import { timezoneLabel } from "@inventory/core/cash";
import {
  HOME_PERIODS,
  HOME_SALES_LABEL,
  attentionItems,
  comparisonRange,
  longDate,
  percentChange,
  periodRange,
  saleProducts,
  storeToday,
  timeAgo,
  type AttentionKey,
  type HomePeriod,
} from "@inventory/core/reports/home";
import type { SalesReport } from "@inventory/core/reports/types";
import { type Href, useRouter } from "expo-router";
import { ArrowRight, ArrowRightLeft, CalendarClock, ChevronRight, PackageMinus, PackagePlus, Percent, ShoppingBag, type LucideIcon } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useDashboardSummary, usePendingOrdersAge, useSalesTotals, useStoreDay, type DashboardSummary } from "@/data/queries/home";
import { useStoreLocale } from "@/data/queries/cash";
import { useTransferSummary } from "@/data/queries/transfers";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { greeting, PAYMENT_LABELS, useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { AppText, Banner, Card, EmptyState, Skeleton, theme } from "@/ui";

const ATTENTION_ROUTE: Record<AttentionKey, Href> = {
  lotes: { pathname: "/(app)/(tabs)/productos", params: { stock: "expiring" } },
  stock: { pathname: "/(app)/(tabs)/productos", params: { stock: "low" } },
  pedidos: "/pedidos",
  descuentos: { pathname: "/(app)/(tabs)/productos", params: { stock: "discount" } },
};
const ATTENTION_ICON: Record<AttentionKey, LucideIcon> = {
  lotes: CalendarClock,
  stock: PackageMinus,
  pedidos: ShoppingBag,
  descuentos: Percent,
};

/**
 * Inicio, como la web en el celular: caja y pedidos arriba, el periodo (Hoy, 7 días, Mes),
 * lo vendido con su comparación, cómo te pagaron, lo que necesita atención y las últimas ventas.
 */
export function HomeScreen() {
  const user = useSession((state) => state.user);
  const fmt = useStoreFormat();
  const router = useRouter();
  const [period, setPeriod] = useState<HomePeriod>("today");
  const today = storeToday(new Date(), fmt.timeZone);
  const range = useMemo(() => periodRange(period, today), [period, today]);
  const comparison = useMemo(() => comparisonRange(period, today), [period, today]);
  const summary = useDashboardSummary(period, today);
  const sales = useSalesTotals(range);
  const previous = useSalesTotals(comparison);
  const storeDay = useStoreDay();
  const transfers = useTransferSummary();
  const orders = usePendingOrdersAge();
  // Como la web: mientras la moneda se puede cambiar, se le avisa al dueño (es quien la cambia).
  const locale = useStoreLocale(user?.role === "owner").data;
  const notice = locale && !locale.currency_locked ? locale : null;
  const [refreshing, setRefreshing] = useState(false);
  const firstName = (user?.full_name || "").split(" ")[0];

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.allSettled([summary.refetch(), sales.refetch(), previous.refetch(), storeDay.refetch(), transfers.refetch(), orders.refetch()]);
    setRefreshing(false);
  }, [summary, sales, previous, storeDay, transfers, orders]);

  const data = summary.data;
  const day = storeDay.data;
  const incoming = transfers.data?.incoming ?? 0;
  const pending = orders.data ?? null;
  const open = day?.status === "open";

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.brand[600]]} tintColor={theme.colors.brand[600]} />}
      >
        {/* Como la web en el celular: la caja y los pedidos en dos fichas arriba. */}
        <View style={styles.chips}>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Abre la caja"
            onPress={() => router.push("/caja")}
            style={[styles.chip, open ? styles.chipOpen : styles.chipClosed]}
            testID="home-cash"
          >
            <View style={[styles.dot, { backgroundColor: open ? theme.colors.status.success : theme.colors.app.borderStrong }]} />
            <AppText variant="label" style={{ color: open ? theme.colors.status.success : theme.colors.text.body }}>
              {storeDay.isPending ? "Caja…" : open ? `Caja abierta${day?.opened_at ? ` desde ${fmt.formatTimeShort(day.opened_at)}` : ""}` : "Caja cerrada"}
            </AppText>
          </Pressable>
          {pending?.count ? (
            <Pressable accessibilityRole="button" onPress={() => router.push("/pedidos")} style={[styles.chip, styles.chipWarn]} testID="home-orders">
              <AppText variant="label" style={{ color: theme.colors.status.warning }}>
                {pending.count} {pending.count === 1 ? "pedido" : "pedidos"}
              </AppText>
            </Pressable>
          ) : null}
        </View>

        <View>
          <AppText variant="caption">{longDate(today)}</AppText>
          <AppText variant="title" accessibilityRole="header">
            Inicio
          </AppText>
          <AppText variant="body" tone="muted">
            {greeting(new Date(), fmt.timeZone)}
            {firstName ? `, ${firstName}` : ""}.{user?.branch_name && (user?.branches_count ?? 0) > 1 ? ` ${user.branch_name}.` : ""}
          </AppText>
        </View>

        <PeriodTabs period={period} onChange={setPeriod} />

        <SessionBanners />

        {notice ? (
          <View testID="home-locale">
            <Banner variant="warning" actionLabel="Cambiar país y moneda" onAction={() => router.push("/ajustes/pais")}>
            {`Tu negocio está en ${notice.countries.find((country) => country.code === notice.country)?.name ?? notice.country}: precios en ${fmt.currencySymbol} (${notice.currency}) y hora de ${timezoneLabel(notice.timezone ?? fmt.timeZone)}. Si no es así, cámbialo antes de abrir la primera caja; después la moneda queda fija.`}
            </Banner>
          </View>
        ) : null}

        {incoming > 0 ? (
          <Pressable accessibilityRole="button" onPress={() => router.push("/transferencias")} style={({ pressed }) => [styles.incoming, pressed && styles.pressed]} testID="home-transfers">
            <ArrowRightLeft size={20} color={theme.colors.status.warning} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">{incoming === 1 ? "Tienes 1 transferencia por recibir" : `Tienes ${incoming} transferencias por recibir`}</AppText>
              <AppText variant="caption" tone="body">
                Cuando llegue, confírmala para que el stock entre a esta sucursal.
              </AppText>
            </View>
            <ArrowRight size={16} color={theme.colors.text.muted} />
          </Pressable>
        ) : null}

        {summary.error && !data ? (
          <Banner variant="danger" title="No se pudo cargar el Inicio" actionLabel="Reintentar" onAction={onRefresh}>
            {summary.error.message}
          </Banner>
        ) : summary.isPending ? (
          <Card>
            <Skeleton width="50%" height={14} />
            <Skeleton width="70%" height={30} style={styles.gapTop} />
          </Card>
        ) : data ? (
          <HomeContent
            data={data}
            period={period}
            sales={sales.data ?? null}
            salesLoaded={!sales.isPending}
            previous={previous.data ?? null}
            comparisonLabel={comparison.label}
            pending={orders.isError ? null : pending}
            canAddProducts={canManageProducts(user?.role)}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function PeriodTabs({ period, onChange }: { period: HomePeriod; onChange: (period: HomePeriod) => void }) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Periodo">
      {HOME_PERIODS.map((option) => {
        const active = option.value === period;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={[styles.tab, active && styles.tabActive]}
            testID={`home-period-${option.value}`}
          >
            <AppText variant="label" style={{ color: active ? theme.colors.text.strong : theme.colors.text.muted }}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function HomeContent({
  data,
  period,
  sales,
  salesLoaded,
  previous,
  comparisonLabel,
  pending,
  canAddProducts,
}: {
  data: DashboardSummary;
  period: HomePeriod;
  sales: SalesReport | null;
  salesLoaded: boolean;
  previous: SalesReport | null;
  comparisonLabel: string;
  pending: { count: number; oldestAt: string | null } | null;
  canAddProducts: boolean;
}) {
  const fmt = useStoreFormat();
  const router = useRouter();

  if (data.products_total === 0 && data.sales_today_count === 0 && data.latest_sales.length === 0) {
    return canAddProducts ? (
      <EmptyState
        icon={<PackagePlus size={40} color={theme.colors.text.muted} />}
        title="Tu tienda todavía no tiene productos"
        body="Agrega tu primer producto (o impórtalos desde un CSV) para empezar a vender."
        actionLabel="Agregar productos"
        onAction={() => router.push("/productos/nuevo")}
      />
    ) : (
      <EmptyState icon={<PackagePlus size={40} color={theme.colors.text.muted} />} title="La tienda todavía no tiene productos" body="Cuando el dueño los agregue, aquí verás las ventas del día." />
    );
  }

  const count = data.sales_today_count;
  const total = data.sales_today_total;
  const average = count > 0 ? (Number(total) / count).toFixed(2) : null;
  const change = previous ? percentChange(total, previous.total_sales) : null;
  const attention = attentionItems(data, pending);

  return (
    <>
      <View style={styles.hero} testID="home-total" accessible accessibilityLabel={`${HOME_SALES_LABEL[period]}: ${fmt.formatCurrency(total)}`}>
        <AppText variant="caption" style={styles.heroLabel}>
          {HOME_SALES_LABEL[period]}
        </AppText>
        <AppText variant="display" style={styles.heroAmount}>
          {fmt.formatCurrency(total)}
        </AppText>
        <AppText variant="caption" style={{ color: change?.direction === "down" ? "#FECDCA" : "#A6F4C5" }} testID="home-change">
          {change
            ? `${change.direction === "up" ? "↑" : change.direction === "down" ? "↓" : "="} ${change.percent}% vs. ${comparisonLabel}`
            : `Sin ventas para comparar con ${comparisonLabel}`}
        </AppText>
      </View>

      <View style={styles.kpis}>
        <Kpi label="Tickets" value={String(count)} hint={average ? `Promedio ${fmt.formatCurrency(average)}` : "Sin ventas todavía"} testID="home-kpi-tickets" />
        {/* items_count cuenta productos distintos por venta, no unidades (como la web). */}
        <Kpi
          label="Productos vendidos"
          value={sales ? String(sales.items_count) : "—"}
          hint={sales ? `Distintos, en ${count} ${count === 1 ? "venta" : "ventas"}` : salesLoaded ? "No se pudo cargar" : "…"}
          testID="home-kpi-items"
        />
      </View>
      <Kpi
        label="Pedidos sin responder"
        value={pending ? String(pending.count) : "—"}
        hint={pending?.count && pending.oldestAt ? `El más antiguo ${timeAgo(pending.oldestAt)}` : pending ? "Nada pendiente" : "No se pudo cargar"}
        warn={!!pending?.count}
        onPress={() => router.push("/pedidos")}
        testID="home-kpi-orders"
      />

      <PaymentBreakdown sales={sales} loaded={salesLoaded} />

      <Card style={styles.section} testID="home-attention">
        <AppText variant="heading" accessibilityRole="header">
          Necesita atención
        </AppText>
        {attention.length === 0 ? (
          <AppText variant="body" tone="muted">
            Todo en orden: sin lotes por vencer, sin stock bajo y sin pedidos pendientes.
          </AppText>
        ) : (
          attention.map((item) => {
            const Icon = ATTENTION_ICON[item.key];
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                onPress={() => router.push(ATTENTION_ROUTE[item.key])}
                style={({ pressed }) => [styles.attention, item.warn && styles.attentionWarn, pressed && styles.pressed]}
                testID={`home-attention-${item.key}`}
              >
                <Icon size={20} color={item.warn ? theme.colors.status.warning : theme.colors.text.muted} />
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">{item.title}</AppText>
                  <AppText variant="caption" numberOfLines={1}>
                    {item.detail}
                  </AppText>
                </View>
                <AppText variant="label" tone="brand">
                  {item.action}
                </AppText>
              </Pressable>
            );
          })
        )}
      </Card>

      <Card padded={false}>
        <View style={styles.salesHeader}>
          <AppText variant="heading" accessibilityRole="header">
            Últimas ventas
          </AppText>
          <Pressable accessibilityRole="link" onPress={() => router.navigate("/ventas")} hitSlop={10} style={styles.seeAll} testID="home-all-sales">
            <AppText variant="label" tone="brand">
              Ver todas
            </AppText>
            <ArrowRight size={14} color={theme.colors.brand[700]} />
          </Pressable>
        </View>
        {data.latest_sales.length === 0 ? (
          <AppText variant="body" tone="muted" style={styles.listPad}>
            Todavía no hay ventas. Las que hagas en Vender aparecen aquí.
          </AppText>
        ) : (
          data.latest_sales.map((sale) => {
            const voided = sale.status === "voided";
            return (
              <Pressable
                key={sale.id}
                style={({ pressed }) => [styles.saleRow, pressed && styles.pressed]}
                accessibilityRole="button"
                onPress={() => router.push(`/ventas/${sale.id}`)}
                testID={`home-sale-${sale.id}`}
              >
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {saleProducts(sale)}
                  </AppText>
                  <AppText variant="caption">
                    {sale.created_at ? fmt.formatTimeShort(sale.created_at) : ""}
                    {sale.payment_method ? ` · ${PAYMENT_LABELS[sale.payment_method] ?? sale.payment_method}` : ""}
                    {voided ? " · Anulada" : ""}
                  </AppText>
                </View>
                <AppText variant="bodyStrong" style={voided ? styles.voided : undefined}>
                  {fmt.formatCurrency(sale.total)}
                </AppText>
              </Pressable>
            );
          })
        )}
      </Card>

      {data.exchange_rates?.length ? (
        <Card style={styles.section} testID="home-rates">
          <AppText variant="heading" accessibilityRole="header">
            Tipo de cambio
          </AppText>
          {data.exchange_rates.map((rate, index) => (
            <View key={`${rate.source}-${index}`} style={styles.rate}>
              <AppText variant="body" tone="muted">
                {rate.source}
              </AppText>
              <AppText variant="bodyStrong">
                {[rate.buy_price ? `Compra ${rate.buy_price}` : null, rate.sell_price ? `Venta ${rate.sell_price}` : null].filter(Boolean).join(" · ")}
              </AppText>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}

function Kpi({ label, value, hint, warn = false, onPress, testID }: { label: string; value: string; hint: string; warn?: boolean; onPress?: () => void; testID?: string }) {
  const body = (
    <>
      <AppText variant="caption">{label}</AppText>
      <AppText variant="title" style={warn ? { color: theme.colors.status.warning } : undefined}>
        {value}
      </AppText>
      <AppText variant="caption" numberOfLines={1}>
        {hint}
      </AppText>
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.kpi, warn && styles.kpiWarn, pressed && styles.pressed]} testID={testID}>
      <View style={styles.flex}>{body}</View>
      <ChevronRight size={18} color={theme.colors.text.muted} />
    </Pressable>
  ) : (
    <View style={[styles.kpi, styles.flex]} testID={testID}>
      <View style={styles.flex}>{body}</View>
    </View>
  );
}

function PaymentBreakdown({ sales, loaded }: { sales: SalesReport | null; loaded: boolean }) {
  const fmt = useStoreFormat();
  const methods = sales?.by_payment_method.filter((method) => Number(method.total) > 0) ?? [];
  const max = Math.max(...methods.map((method) => Number(method.total)), 0);
  return (
    <Card style={styles.section} testID="home-payments">
      <AppText variant="heading" accessibilityRole="header">
        Cómo te pagaron
      </AppText>
      {!sales ? (
        <AppText variant="body" tone="muted">
          {loaded ? "No se pudo cargar. Desliza hacia abajo para intentar de nuevo." : "Cargando…"}
        </AppText>
      ) : methods.length === 0 ? (
        <AppText variant="body" tone="muted">
          Todavía no hay ventas en este periodo.
        </AppText>
      ) : (
        methods.map((method) => (
          <View key={method.payment_method} style={styles.method}>
            <View style={styles.methodLine}>
              <AppText variant="body">
                {PAYMENT_LABELS[method.payment_method] ?? method.payment_method}
                <AppText variant="caption"> · {method.count} {method.count === 1 ? "venta" : "ventas"}</AppText>
              </AppText>
              <AppText variant="bodyStrong">{fmt.formatCurrency(method.total)}</AppText>
            </View>
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${max > 0 ? Math.max(4, (Number(method.total) / max) * 100) : 0}%` }]} />
            </View>
          </View>
        ))
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  gapTop: { marginTop: theme.space.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
  chip: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: theme.space.md, borderRadius: 999, borderWidth: 1 },
  chipOpen: { backgroundColor: theme.colors.status.successBg, borderColor: theme.colors.status.successBorder },
  chipClosed: { backgroundColor: theme.colors.app.surface, borderColor: theme.colors.app.borderStrong },
  chipWarn: { backgroundColor: theme.colors.status.warningBg, borderColor: theme.colors.status.warningBorder },
  dot: { width: 8, height: 8, borderRadius: 4 },
  tabs: { flexDirection: "row", alignSelf: "flex-start", backgroundColor: "#EEF0F4", borderRadius: 10, padding: 3 },
  tab: { minHeight: 36, paddingHorizontal: theme.space.lg, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: theme.colors.app.surface, elevation: 1, shadowColor: "#101828", shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  incoming: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    padding: theme.space.lg,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.status.warningBorder,
    backgroundColor: theme.colors.status.warningBg,
  },
  hero: { gap: 4, borderRadius: theme.radius.card, backgroundColor: theme.colors.text.strong, padding: 18 },
  heroLabel: { color: "#D0D5DD" },
  heroAmount: { color: theme.colors.text.inverse, fontVariant: ["tabular-nums"] },
  kpis: { flexDirection: "row", gap: theme.space.md },
  kpi: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    padding: theme.space.lg,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surface,
  },
  kpiWarn: { borderColor: theme.colors.status.warningBorder },
  section: { gap: theme.space.md },
  method: { gap: 6 },
  methodLine: { flexDirection: "row", justifyContent: "space-between", gap: theme.space.md },
  bar: { height: 8, borderRadius: 4, backgroundColor: theme.colors.app.surfaceMuted, overflow: "hidden" },
  barFill: { height: 8, borderRadius: 4, backgroundColor: theme.colors.brand[600] },
  attention: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    padding: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
  },
  attentionWarn: { borderColor: theme.colors.status.warningBorder, backgroundColor: theme.colors.status.warningBg },
  salesHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: theme.space.lg, paddingBottom: theme.space.sm },
  seeAll: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 },
  listPad: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.lg },
  saleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.app.border,
  },
  voided: { color: theme.colors.text.disabled, textDecorationLine: "line-through" },
  rate: { flexDirection: "row", justifyContent: "space-between", gap: theme.space.md },
});
